import { useCallback, useEffect, useRef, useState } from "react";
import type { Calendars } from "../calendar/calendars";
import type { Commands } from "../commands";
import { minuteId } from "../home/agenda";
import { type Language, useTranslate } from "../i18n";
import type { system as realSystem } from "../shell/system";
import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";
import { type Allowed, dueBetween, planNotices, readSnoozed, reminded, SNOOZED } from "./plan";

const TICK = 20_000;
/** İzin sorulduktan sonra yanıtın beklendiği süre. */
const WAIT = 5 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Uygulamanın hatırlatmalara en son baktığı an; kapalıyken gelenler bundan bulunur. */
const SEEN = "remindersSeen";

export type Due = ReturnType<typeof dueBetween>[number];

interface Setup {
  space: Workspace;
  commands: Commands;
  calendars: Calendars;
  language: Language;
  notices: (typeof realSystem)["notices"];
  /** Boş kimlik ana sayfadır. */
  onOpen: (page: string) => void;
  notify: (text: string) => void;
  todos: readonly string[];
}

/** Hatırlatmaları sisteme kurar, bildirimdeki düğmeleri uygular ve kaçanları toplar. */
export function useReminders({ space, commands, calendars, language, notices, onOpen, notify, todos }: Setup) {
  const t = useTranslate();
  const [allowed, setAllowed] = useState<Allowed>();
  const [asking, setAsking] = useState(false);
  const [missed, setMissed] = useState<Due[]>([]);
  const [tick, setTick] = useState(0);
  const sent = useRef("");
  const testing = useRef(false);

  const check = useCallback(
    () =>
      notices.allowed().then(setAllowed, (error) => {
        console.error("Bildirim izni okunamadı", error);
        setAllowed("unsupported");
      }),
    [notices],
  );
  useEffect(() => {
    void check();
    // İzin, Sistem Ayarları'nda değiştirilip geri dönülmüş olabilir.
    const again = () => void check();
    addEventListener("focus", again);
    return () => removeEventListener("focus", again);
  }, [check]);
  useEffect(() => {
    // macOS, sorusu ekranda beklerken de "kapalı" diyebilir; izin gelene kadar bakılır.
    if (!asking || allowed === "granted" || allowed === "unsupported") return;
    const timer = setInterval(() => void check(), 1000);
    const end = setTimeout(() => clearInterval(timer), WAIT);
    return () => {
      clearInterval(timer);
      clearTimeout(end);
    };
  }, [asking, allowed, check]);
  const ask = useCallback(() => {
    setAsking(true);
    notices.ask().then(setAllowed, (error) => console.error("Bildirim izni sorulamadı", error));
  }, [notices]);

  const sync = () => {
    const now = new Date();
    if (allowed === "undecided" && !asking && reminded(space).length) return ask();
    if (allowed !== "granted") return void (sent.current = "");
    const list = planNotices({ space, calendars, t, language, now, todos });
    const text = JSON.stringify(list);
    if (text === sent.current) return;
    sent.current = text;
    notices.plan(list, { done: t("notice.done"), later: t("notice.later") }, minuteId(new Date(now.getTime() - 60_000)), minuteId(now)).catch((error) => {
      console.error("Hatırlatmalar kurulamadı", error);
      // Sonraki bakışta yeniden denensin.
      sent.current = "";
    });
  };
  const latest = useRef({ sync });
  const [version, feeds] = [space.version, calendars.version];
  useEffect(() => {
    const timer = setTimeout(() => latest.current.sync(), 800);
    return () => clearTimeout(timer);
  }, [version, feeds, language, allowed, tick, todos.length]);

  const last = useRef<Date>(undefined);
  const look = () => {
    if (!allowed) return;
    const now = new Date();
    const saved = space.setting(SEEN);
    const seen = typeof saved === "number" ? saved : now.getTime();
    const opening = !last.current;
    const from = last.current ?? new Date(Math.max(seen, now.getTime() - DAY));
    const due = dueBetween(space, from, now);
    last.current = now;
    // Uygulama açıkken bildirimi macOS gösterir; izin yoksa burada görünür.
    if (due.length && (opening || allowed !== "granted")) setMissed((old) => [...old.filter(({ row }) => !due.some((each) => each.row.id === row.id)), ...due]);
    if (due.length || typeof saved !== "number" || now.getTime() - seen > HOUR) space.putSetting(SEEN, now.getTime());
  };
  const looking = useRef(look);
  looking.current = look;
  useEffect(() => {
    if (!allowed) return;
    looking.current();
    const timer = setInterval(() => {
      looking.current();
      setTick((count) => count + 1);
    }, TICK);
    return () => clearInterval(timer);
  }, [allowed]);

  const drop = (page: string) => setMissed((old) => old.filter(({ row }) => row.id !== page));
  const answer = (page: string, action: string) => {
    drop(page);
    if (action === "open") return onOpen(page);
    const row = space.page(page);
    if (!row || !space.isLive(page)) return;
    if (action === "later") {
      const now = Date.now();
      const kept = Object.entries(readSnoozed(space.setting(SNOOZED))).filter(([, at]) => at > minuteId(new Date(now - DAY)));
      space.putSetting(SNOOZED, { ...Object.fromEntries(kept), [page]: minuteId(new Date(now + HOUR)) } as NonNullable<Json>);
      sync();
    } else if (action === "done") {
      if (row.locked || (row.parent && space.page(row.parent)?.locked)) {
        notify(t("notice.locked", { title: row.title || t("page.untitled") }));
        return onOpen(page);
      }
      commands.setDone(page, true);
    }
    // Pencere gizli olabilir; kayıt beklemeden yazılır.
    void space.saver.flush();
  };
  latest.current = { sync };
  const answering = useRef(answer);
  answering.current = answer;
  useEffect(() => {
    const take = () =>
      void notices.answers().then(
        (list) => {
          for (const { page, action } of list) answering.current(page, action);
        },
        (error) => console.error("Bildirim yanıtı okunamadı", error),
      );
    const listening = notices.onAnswer(take);
    // Uygulamayı açan bildirimin yanıtı, dinlemeye başlamadan önce gelmiştir.
    void listening.then(take);
    return () => void listening.then((stop) => stop());
  }, [notices]);

  const show = useCallback(() => {
    notices
      .show({ id: `|deneme|${Date.now()}`, at: null, title: t("notice.test"), body: t("notice.testBody"), kind: "digest" })
      .catch((error) => {
        console.error("Deneme bildirimi gönderilemedi", error);
        notify(t("notice.failed"));
      });
  }, [notices, notify, t]);
  useEffect(() => {
    if (allowed !== "granted" || !testing.current) return;
    testing.current = false;
    show();
  }, [allowed, show]);
  /** İzin henüz sorulmadıysa önce sorar; verilince deneme kendiliğinden gelir. */
  const test = () => {
    if (allowed === "granted") return show();
    testing.current = true;
    ask();
  };

  return { allowed, ask, watch: () => setAsking(true), test, missed, answer, clearMissed: () => setMissed([]) };
}
