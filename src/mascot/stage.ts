import { BREATH, breath, DOZING, MOVES, OWN, RISE, seeking, talking } from "./moves";
import { mix, type Pose, REST, rig, shift } from "./rig";
import type { Mascot } from "./settings";

/*
 * Pil: bedeli belirleyen boyanan yer değil, ekranın kaç kez yenilendiğidir. Bu yüzden çizilecek bir şey yokken hiçbir şey
 * çalışmaz: nefes, kırpma ve oyun arasında sıradaki ana kadar beklenir. Sürerken de bir sonraki kare, gözle görülecek kadar
 * kımıldayacakları anda çizilir: zıplarken saniyede otuz, nefes alırken altı yedi kez. Hiç durmayan bir CSS canlandırması,
 * ekran kartını her karede uyandırırdı.
 * Pencere arkadayken, üstünde başka pencere varken ve kişi başında değilken hiçbir şey çalışmaz.
 */
const SLOW = 140;
/** Bu boyda bir çizimde saniyede 30'un üstü göze görünmez, pile görünür. */
const FAST = 30;
/** Bundan küçük bir kayma (kenar çubuğunda bir noktanın üçte ikisi) için yeni kare çizilmez; en çok altı kare atlanır. */
const SEEN = 2;
const SKIP = 6;
/** Hedefe bu kadar kalınca geçiş biter. */
const CLOSE = 0.5;
/** İki nefesin ve iki kırpmanın arası. Sakinken ikisi de seyrektir. */
const PACE = {
  lively: { pause: 7000, blinks: [2200, 6200] },
  calm: { pause: 34_000, blinks: [6000, 13_000] },
} as const;
/** Fare durduktan bu kadar sonra yeniden sana bakarlar. */
const LOOK_FOR = 3500;
const NUDGE = 24;
const BLINK = 160;

export interface Mood {
  still: boolean;
  lively: boolean;
  /** Uzakta duruyorlar; biri öbürüne değemez. */
  apart?: boolean;
}

interface Actor {
  kind: Mascot;
  svg: SVGSVGElement;
  draw: (pose: Pose) => void;
  now: Pose;
  move?: { name: string; from: number };
  /** Belirmeye başladığı an. */
  rose: number;
  blink: number;
  next: number;
  /** Son çizildiği ve yeniden çizileceği an; `may`den sonra öbürü çizilirse beklemeden ona katılır. */
  drawn: number;
  due: number;
  may: number;
  talks?: { from: number; to: number };
  /** Yüzünün ekrandaki yeri. */
  face: { x: number; y: number };
}

const between = (least: number, most: number) => least + (most - least) * Math.random();
const NUMBERS = ["x", "y", "rot", "squash", "turn", "bend", "curl", "step", "walk", "open", "happy", "brow"] as const;
const LISTS = ["l", "r", "lw", "rw", "gaze", "mouth"] as const;

export class Stage {
  private readonly actors: Actor[];
  private timer = 0;
  private frame = 0;
  private running = false;
  private last = 0;
  /** Sıradaki ya da süren nefesin başı. */
  private breath = 0;
  private spot: { x: number; y: number; until: number } | undefined;
  private measured = 0;
  private seeks: number | undefined;
  private asleep = false;
  /** Uykuya dalarken yaprakların sarkması bu ana kadar sürer. */
  private settles = 0;

  constructor(
    svgs: readonly { kind: Mascot; svg: SVGSVGElement }[],
    private mood: Mood,
    /** Belirerek mi gelsin, yoksa zaten orada mıydı? */
    arrives: (kind: Mascot) => boolean,
  ) {
    const now = performance.now();
    this.actors = svgs.map(({ kind, svg }, i) => ({ kind, svg, draw: rig(kind, svg), now: structuredClone(REST), rose: arrives(kind) ? Number.POSITIVE_INFINITY : -1e9, blink: now + between(1200, 4000), next: now + between(2500, 6000) + 1500 * i, drawn: now, due: 0, may: 0, face: { x: 0, y: 0 } }));
    this.paint(now, true);
  }

  set(mood: Mood) {
    this.mood = mood;
    if (mood.still) this.halt();
    this.paint(performance.now(), true);
    if (this.running) this.hurry();
  }
  start() {
    if (this.running) return;
    this.running = true;
    this.last = this.breath = performance.now();
    this.actors.forEach((actor, i) => {
      if (actor.rose === Number.POSITIVE_INFINITY) actor.rose = this.last + 160 * i;
    });
    this.hurry();
  }
  stop() {
    if (!this.running) return;
    this.running = false;
    this.halt();
    // Zıplarken ya da belirirken yarıda donup kalmasınlar.
    for (const actor of this.actors) {
      actor.move = actor.talks = undefined;
      actor.rose = -1e9;
      actor.now = structuredClone(REST);
      actor.draw(actor.now);
    }
  }
  private halt() {
    clearTimeout(this.timer);
    cancelAnimationFrame(this.frame);
    this.timer = this.frame = 0;
  }

  /** Ekrandaki bir yere bakarlar; süresi dolunca yeniden sana dönerler. */
  look(x: number, y: number, long = LOOK_FOR) {
    const now = performance.now();
    const until = now + long;
    // Gözlerin yerini gözle görülecek kadar değiştirmeyen kıpırtı yeniden çizdirmez.
    if (this.spot && now < this.spot.until && Math.hypot(x - this.spot.x, y - this.spot.y) < NUDGE) return void (this.spot.until = Math.max(until, this.spot.until));
    this.spot = { x, y, until };
    this.hurry();
  }
  seek(on: boolean) {
    if (on === (this.seeks !== undefined)) return;
    this.seeks = on ? performance.now() : undefined;
    this.hurry();
  }
  act(kind: Mascot, name: string) {
    const actor = this.actors.find((each) => each.kind === kind);
    if (!actor || this.mood.still) return;
    actor.move = { name, from: performance.now() };
    this.hurry();
  }
  talk(kind: Mascot | undefined, long = 0) {
    const now = performance.now();
    for (const actor of this.actors) actor.talks = actor.kind === kind ? { from: now, to: now + long } : undefined;
    if (this.mood.still) this.paint(now, true);
    this.hurry();
  }
  doze(on: boolean) {
    if (on === this.asleep) return;
    this.asleep = on;
    if (on) this.settles = performance.now() + 900;
    else for (const actor of this.actors) actor.blink = performance.now() + 500;
    this.hurry();
  }

  /** Beklenen an varsa onu atlayıp hemen çizer. */
  private hurry() {
    const now = performance.now();
    for (const actor of this.actors) {
      actor.due = 0;
      // Uzun bekleyişten sonra bakış bir karede sıçramasın.
      actor.drawn = Math.max(actor.drawn, now - SLOW / 2);
    }
    if (!this.running || this.frame || this.mood.still) return;
    this.halt();
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (time: number) => {
    this.frame = 0;
    if (!this.running) return;
    // rAF'ın verdiği an, `performance.now()` ile kurulan başlangıçlardan bir kare geride kalabilir.
    const now = Math.max(time, this.last);
    if (now - this.last >= FAST) {
      this.paint(now);
      this.last = now;
    }
    const wait = Math.min(...this.actors.map(({ due }) => due)) - now;
    if (wait <= FAST) this.frame = requestAnimationFrame(this.tick);
    // Uyuyunca son kare kalır; fare ya da tuş uyandırana kadar çalışan bir şey yoktur.
    else if (wait < Number.POSITIVE_INFINITY)
      this.timer = window.setTimeout(() => {
        this.timer = 0;
        this.tick(performance.now());
        // Tarayıcı küsuratı atar; erken uyanıp boşuna kare istemesin.
      }, Math.ceil(wait));
  };

  private measure(now: number) {
    if (now - this.measured < 1000 && this.measured) return;
    this.measured = now;
    for (const actor of this.actors) {
      const box = actor.svg.getBoundingClientRect();
      actor.face = { x: box.left + box.width / 2, y: box.top + box.height * 0.7 };
    }
  }

  /** Sırası gelenleri çizer ve ne zaman yeniden çizileceklerini yazar. `jump`: ikisi de yeni duruşa beklemeden geçer. */
  private paint(now: number, jump = false) {
    const { still, lively, apart } = this.mood;
    const { pause, blinks } = PACE[lively ? "lively" : "calm"];
    if (this.spot && now >= this.spot.until) this.spot = undefined;
    if (this.spot) this.measure(now);
    for (const { talks } of this.actors) {
      if (still || !talks || now < talks.to) continue;
      // Kol bir karede inmesin: son çizimden beri geçen süre geçişe sayılmaz.
      for (const actor of this.actors) {
        actor.talks = undefined;
        actor.drawn = Math.max(actor.drawn, now - FAST);
      }
    }
    const speaker = this.actors.find(({ talks }) => talks && now < talks.to);
    // Nefes biter ya da araya bir oyun, söz girerse sıradaki yeniden beklenir.
    const breathed = (now - this.breath) / 1000;
    if (breathed >= BREATH || (breathed < 0 && (speaker || this.seeks !== undefined || this.actors.some(({ move }) => move)))) this.breath = now + pause;
    this.actors.forEach((actor, i) => {
      if (!jump && now < actor.due && now < actor.may) return;
      const { kind } = actor;
      const dt = jump ? 0 : Math.min(0.12, Math.max(0, now - actor.drawn) / 1000);
      actor.drawn = now;
      actor.due = actor.may = Number.POSITIVE_INFINITY;
      const until = (at: number) => void (actor.due = Math.min(actor.due, at));
      const goal: Partial<Pose> = {};
      const add = (part: Partial<Pose>) => {
        // Nefes, hareketin ve bakışın altında sürer.
        const bend = (goal.bend ?? 0) + (part.bend ?? 0);
        const squash = (goal.squash ?? 0) + (part.squash ?? 0);
        const rot = (goal.rot ?? 0) + (part.rot ?? 0);
        Object.assign(goal, part, { bend, squash, rot });
      };
      /** Süren hareketler: `ahead` saniye sonraki duruşları. */
      const acts: ((ahead: number) => Partial<Pose>)[] = [];
      const play = (act: (ahead: number) => Partial<Pose>) => {
        acts.push(act);
        add(act(0));
      };
      if (still) {
        if (actor.talks) add({ mouth: [7, 5, 4], ...(kind === "potto" ? { rw: [50, -64, 1] as [number, number, number] } : { l: [-19, -6] as [number, number], r: [19, -6] as [number, number] }) });
        actor.draw({ ...REST, ...goal });
        return;
      }
      if (this.asleep) {
        add(DOZING);
        if (now < this.settles) until(now);
      } else {
        const t = (now - this.breath) / 1000;
        if (t < 0) until(this.breath);
        else play((ahead) => breath(kind, t + ahead));
        if (this.spot) {
          until(this.spot.until);
          const [dx, dy] = [this.spot.x - actor.face.x, this.spot.y - actor.face.y];
          const far = Math.max(140, Math.hypot(dx, dy));
          const [gx, gy] = [dx / far, dy / far];
          add({ gaze: [gx, gy], turn: gx * 0.75, bend: gx * 7, rot: gx * 3 });
        }
        if (this.seeks !== undefined) {
          const at = (now - this.seeks) / 1000;
          play((ahead) => seeking(kind, at + ahead));
        }
        if (speaker && speaker !== actor) {
          until(speaker.talks!.to);
          // Dinleyen, konuşana bakar.
          const side = Math.sign(this.actors.indexOf(speaker) - i);
          add({ turn: side * 0.8, gaze: [side * 0.8, 0], brow: kind === "ferni" ? 1 : 0.4 });
        }
        if (speaker === actor) {
          const other = this.actors.length > 1 ? (i ? -1 : 1) : 0;
          const at = (now - actor.talks!.from) / 1000;
          play((ahead) => talking(kind, at + ahead, other));
          until(actor.talks!.to);
        }
        if (now >= actor.next) {
          actor.next = now + between(9000, 19_000);
          // Bir seferde yalnız biri oynar; konuşma ve arama sürerken kendi oyunlarını bırakırlar.
          if (lively && !speaker && this.seeks === undefined && !this.actors.some(({ move }) => move)) {
            const { alone, together } = OWN[kind];
            const list = this.actors.length > 1 && !apart ? together : alone;
            actor.move = { name: list[Math.floor(Math.random() * list.length)]!, from: now };
          }
        }
        if (lively) until(actor.next);
        if (actor.move) {
          const move = MOVES[kind][actor.move.name]!;
          const at = Math.max(0, now - actor.move.from) / 1000;
          if (at >= move.long) actor.move = undefined;
          else {
            play((ahead) => move.pose(at + ahead));
            until(actor.move.from + move.long * 1000);
            // Dürtülen irkilir.
            if (actor.move.name === "poke" && at > 0.36) {
              const other = this.actors.find((each) => each !== actor);
              if (other && !other.move) {
                other.move = { name: "flinch", from: now };
                other.due = 0;
                other.drawn = Math.max(other.drawn, now - FAST);
              }
            }
          }
        }
        if (now >= actor.blink) {
          if (now < actor.blink + BLINK) goal.open = 0;
          else actor.blink = now + (Math.random() < 0.18 ? 120 : between(blinks[0], blinks[1]));
        }
        until(now < actor.blink ? actor.blink : actor.blink + BLINK);
        // Sıradaki kare, gözle görülecek kadar kımıldayacakları an.
        let skip = 0;
        while (skip < SKIP && acts.every((act) => shift(act(0), act((skip + 2) / 30)) < SEEN)) skip++;
        if (acts.length) {
          const next = skip ? now + ((skip + 1) * 1000) / 30 : now;
          until(next);
          actor.may = (now + next) / 2;
        }
      }

      const old = actor.now;
      // Hareketler anahtar karelerini gecikmeden izler; geri kalan geçişler yumuşar.
      const near = Math.exp(-(actor.move ? 30 : 13) * dt);
      const by = dt && near * shift(old, { ...goal, open: old.open }) > CLOSE ? 1 - near : 1;
      let left = 0;
      for (const key of NUMBERS) {
        const to = goal[key] ?? REST[key];
        // Göz kapağı ve adım yumuşatılmaz; yoksa kırpma görünmez.
        const lid = dt ? Math.exp(-45 * dt) : 0;
        const next = key === "step" || key === "happy" ? to : mix(old[key], to, key === "open" ? (lid * Math.abs(to - old.open) * 9 > CLOSE ? 1 - lid : 1) : by);
        if (key === "turn" || key === "open") left = Math.max(left, Math.abs(to - next));
        old[key] = next;
      }
      for (const key of LISTS) {
        const to = goal[key] ?? (key === "lw" || key === "rw" ? [old[key][0], old[key][1], 0] : REST[key]);
        for (let n = 0; n < to.length; n++) old[key][n] = mix(old[key][n]!, to[n]!, by);
      }
      if (left > 0.03) until(now);
      // Yeni duruşa yerleşene kadar yavaş yavaş sürer; yerleşince durur.
      else if (by < 1 && !this.asleep) until(now + SLOW);
      const risen = (now - actor.rose) / 1000;
      if (risen < RISE.long && risen > -1) until(now);
      actor.draw(risen < RISE.long ? { ...old, y: old.y + RISE.y(Math.max(0, risen)) } : old);
    });
  }
}
