import { breath, DOZING, MOVES, OWN, RISE, seeking, talking } from "./moves";
import { mix, type Pose, REST, rig } from "./rig";
import type { Mascot } from "./settings";

/*
 * Pil: sahne çoğu zaman yalnız nefes alır ve saniyede on kez çizilir; ekranın kendi hızında (60) yalnız bir hareket,
 * söz ya da fareyi izleme sürerken çalışır. Hiç durmayan bir CSS canlandırması, ekran kartını her karede uyandırırdı.
 * Pencere arkadayken, üstünde başka pencere varken ve kişi başında değilken hiçbir şey çalışmaz.
 */
const SLOW = 100;
/** 120 Hz ekranda da saniyede 60'tan çok çizilmez. */
const FAST = 15;
/** Fare durduktan bu kadar sonra yeniden sana bakarlar. */
const LOOK_FOR = 3500;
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
    this.actors = svgs.map(({ kind, svg }, i) => ({ kind, svg, draw: rig(kind, svg), now: structuredClone(REST), rose: arrives(kind) ? Number.POSITIVE_INFINITY : -1e9, blink: now + between(1200, 4000), next: now + between(2500, 6000) + 1500 * i, face: { x: 0, y: 0 } }));
    this.paint(now, 0);
  }

  set(mood: Mood) {
    this.mood = mood;
    if (mood.still) this.halt();
    this.paint(performance.now(), 0);
    if (this.running) this.plan();
  }
  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.actors.forEach((actor, i) => {
      if (actor.rose === Number.POSITIVE_INFINITY) actor.rose = this.last + 160 * i;
    });
    this.plan();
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
    this.spot = { x, y, until: performance.now() + long };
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
    if (this.mood.still) this.paint(now, 0);
    this.hurry();
  }
  doze(on: boolean) {
    if (on === this.asleep) return;
    this.asleep = on;
    if (on) this.settles = performance.now() + 900;
    else for (const actor of this.actors) actor.blink = performance.now() + 500;
    this.hurry();
  }

  /** Bekleyen yavaş adım varsa onu atlayıp hemen çizer. */
  private hurry() {
    if (!this.running || this.frame || this.mood.still) return;
    this.halt();
    this.last = Math.max(this.last, performance.now() - SLOW);
    this.frame = requestAnimationFrame(this.tick);
  }
  private plan() {
    if (!this.running || this.mood.still || this.frame || this.timer) return;
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (time: number) => {
    this.frame = 0;
    if (!this.running) return;
    // rAF'ın verdiği an, `performance.now()` ile kurulan başlangıçlardan bir kare geride kalabilir.
    const now = Math.max(time, this.last);
    let busy = true;
    if (now - this.last >= FAST) {
      busy = this.paint(now, Math.min(0.12, (now - this.last) / 1000));
      this.last = now;
    }
    if (busy) this.frame = requestAnimationFrame(this.tick);
    // Uyuyunca son kare kalır; fare ya da tuş uyandırana kadar çalışan bir şey yoktur.
    else if (!this.asleep)
      this.timer = window.setTimeout(() => {
        this.timer = 0;
        this.tick(performance.now());
      }, SLOW);
  };

  private measure(now: number) {
    if (now - this.measured < 1000 && this.measured) return;
    this.measured = now;
    for (const actor of this.actors) {
      const box = actor.svg.getBoundingClientRect();
      actor.face = { x: box.left + box.width / 2, y: box.top + box.height * 0.7 };
    }
  }

  /** Bir kareyi çizer; hızlı sürmesi gerekiyorsa doğru döner. */
  private paint(now: number, dt: number): boolean {
    const { still, lively, apart } = this.mood;
    let busy = now < this.settles;
    if (this.spot && now > this.spot.until) this.spot = undefined;
    if (this.spot) this.measure(now);
    const speaker = this.actors.find(({ talks }) => talks && now < talks.to);
    this.actors.forEach((actor, i) => {
      const { kind } = actor;
      const t = now / 1000;
      const goal: Partial<Pose> = {};
      const add = (part: Partial<Pose>) => {
        // Nefes, hareketin ve bakışın altında sürer.
        const bend = (goal.bend ?? 0) + (part.bend ?? 0);
        const squash = (goal.squash ?? 0) + (part.squash ?? 0);
        const rot = (goal.rot ?? 0) + (part.rot ?? 0);
        Object.assign(goal, part, { bend, squash, rot });
      };
      if (still) {
        if (actor.talks) add({ mouth: [7, 5, 4], ...(kind === "potto" ? { rw: [50, -64, 1] as [number, number, number] } : { l: [-19, -6] as [number, number], r: [19, -6] as [number, number] }) });
        actor.draw({ ...REST, ...goal });
        return;
      }
      if (this.asleep) add(DOZING);
      else {
        add(breath(kind, t));
        if (this.spot) {
          const [dx, dy] = [this.spot.x - actor.face.x, this.spot.y - actor.face.y];
          const far = Math.max(140, Math.hypot(dx, dy));
          const [gx, gy] = [dx / far, dy / far];
          add({ gaze: [gx, gy], turn: gx * 0.75, bend: gx * 7, rot: gx * 3 });
        }
        if (this.seeks !== undefined) {
          add(seeking(kind, (now - this.seeks) / 1000));
          busy = true;
        }
        if (speaker && speaker !== actor) {
          // Dinleyen, konuşana bakar.
          const side = Math.sign(this.actors.indexOf(speaker) - i);
          add({ turn: side * 0.8, gaze: [side * 0.8, 0], brow: kind === "ferni" ? 1 : 0.4 });
        }
        if (speaker === actor) {
          const other = this.actors.length > 1 ? (i ? -1 : 1) : 0;
          add(talking(kind, (now - actor.talks!.from) / 1000, other));
          busy = true;
        }
        if (now >= actor.next) {
          actor.next = now + between(7000, 15_000);
          // Bir seferde yalnız biri oynar; konuşma ve arama sürerken kendi oyunlarını bırakırlar.
          if (lively && !speaker && this.seeks === undefined && !this.actors.some(({ move }) => move)) {
            const { alone, together } = OWN[kind];
            const list = this.actors.length > 1 && !apart ? together : alone;
            actor.move = { name: list[Math.floor(Math.random() * list.length)]!, from: now };
          }
        }
        if (actor.move) {
          const move = MOVES[kind][actor.move.name]!;
          const at = Math.max(0, now - actor.move.from) / 1000;
          if (at >= move.long) actor.move = undefined;
          else {
            add(move.pose(at));
            busy = true;
            // Dürtülen irkilir.
            if (actor.move.name === "poke" && at > 0.36) {
              const other = this.actors.find((each) => each !== actor);
              if (other && !other.move) other.move = { name: "flinch", from: now };
            }
          }
        }
        if (now >= actor.blink) {
          if (now < actor.blink + BLINK) {
            goal.open = 0;
            busy = true;
          } else actor.blink = now + (Math.random() < 0.18 ? 120 : between(2200, 6200));
        }
      }

      const old = actor.now;
      // Hareketler anahtar karelerini gecikmeden izler; geri kalan geçişler yumuşar.
      const by = dt ? 1 - Math.exp(-(actor.move ? 30 : 13) * dt) : 1;
      let left = 0;
      for (const key of NUMBERS) {
        const to = goal[key] ?? REST[key];
        // Göz kapağı ve adım yumuşatılmaz; yoksa kırpma görünmez.
        const next = key === "step" || key === "happy" ? to : mix(old[key], to, key === "open" && dt ? 1 - Math.exp(-45 * dt) : by);
        if (key === "turn" || key === "open") left = Math.max(left, Math.abs(to - next));
        old[key] = next;
      }
      for (const key of LISTS) {
        const to = goal[key] ?? (key === "lw" || key === "rw" ? [old[key][0], old[key][1], 0] : REST[key]);
        for (let n = 0; n < to.length; n++) old[key][n] = mix(old[key][n]!, to[n]!, by);
      }
      if (left > 0.03) busy = true;
      const risen = (now - actor.rose) / 1000;
      if (risen < RISE.long && risen > -1) busy = true;
      actor.draw(risen < RISE.long ? { ...old, y: old.y + RISE.y(Math.max(0, risen)) } : old);
    });
    return busy;
  }
}
