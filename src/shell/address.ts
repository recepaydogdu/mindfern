import { useEffect, useRef } from "react";
import { abilities } from "./abilities";
import { isLayer } from "./backLayer";
import { current, type History, isScreen, START, visit } from "./history";
import { activeTab, mapTabs, MOST_TABS, readTabs, type Tab, type Tabs } from "./tabs";

/*
 * Web sürümünde her sayfanın adresi: `/s/<sayfa>`, birden çok alan varsa `/a/<alan>/s/<sayfa>`.
 * Adreste sayfanın başlığı değil yalnız kimliği vardır; başlık tarayıcının geçmişine yazılmaz.
 */
const FIRST = "ilk";

export function readAddress(path: string): { space?: string; place: string | null } {
  const [, space, place] = /^(?:\/a\/([a-z0-9-]{1,40}))?(?:\/s\/([\w-]{1,200}))?\/?$/.exec(path) ?? [];
  return { space: space ?? (place && FIRST), place: place ?? null };
}
/** `space` yalnız gerekiyorsa yazılır: tek alan varsa adres kısa kalır. */
export const addressOf = (space: string, place: string | null, many: boolean) => `${many || space !== FIRST ? `/a/${space}` : ""}${place === null ? "" : `/s/${place}`}` || "/";

/** Tarayıcı geçmişindeki bir adımın hangi sekmenin hangi yeri olduğu. */
interface Mark {
  tab: string;
  place: string | null;
  /** Kaçıncı adım olduğu. */
  n: number;
}
const TABS = "tabs ";
const TRAIL = "trail";
const read = (key: string): unknown => {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
};
const markNow = () => window.history.state as Mark | null;

/** Yenilenen sayfa, tarayıcı sekmesinde duran sekmelerle ve adresteki yerde açılır. */
export function tabsFromAddress(space: string, exists: (id: string) => boolean): Tabs {
  const { list, active } = (read(TABS + space) ?? {}) as { list?: Tab[]; active?: string };
  const kept = (Array.isArray(list) ? list : []).slice(0, MOST_TABS).filter(({ history }) => {
    const place = current(history);
    return place === null || isScreen(place) || exists(place);
  });
  const tabs: Tabs = kept.length ? { list: kept, active: activeTab({ list: kept, active: active ?? "" }).id } : readTabs(undefined, exists);
  const { place } = readAddress(location.pathname);
  // Boş adres "son kaldığın yer"dir; tek sekmede ana sayfadır.
  return mapTabs(tabs, (history, { id }) => (id === tabs.active ? (kept.length ? visit(history, place) : place === null ? START : { places: [place], at: 0 }) : history));
}

/** Açık yeri adrese, tarayıcının geri ve ileri düğmelerini ekrana bağlar. */
export function useAddress(space: string, many: boolean, tabs: Tabs, setTabs: (tabs: Tabs) => void) {
  // Alanı bilinmeyen notların adresi de yazılamaz.
  const on = abilities.address && space !== "";
  const place = current(activeTab(tabs).history);
  const latest = useRef(tabs);
  latest.current = tabs;
  /** Tarayıcının geçmişindeki adımlarımız. */
  const trail = useRef<Mark[]>(on ? ((read(TRAIL) as Mark[] | null) ?? []) : []);

  useEffect(() => {
    if (!on) return;
    sessionStorage.setItem(TABS + space, JSON.stringify(tabs));
  }, [on, space, tabs]);

  const first = useRef(true);
  useEffect(() => {
    if (!on) return;
    const path = addressOf(space, place, many) + location.search;
    const now = markNow();
    const starting = first.current;
    first.current = false;
    const mark: Mark = { tab: tabs.active, place, n: now?.n ?? 0 };
    if (starting || (now?.tab === mark.tab && now.place === place)) window.history.replaceState(mark, "", path);
    else if (isLayer(now)) {
      // Çekmeceden seçilen sayfa, çekmecenin adımının yerine geçer.
      window.history.replaceState(mark, "", path);
      trail.current.length = Math.min(trail.current.length, mark.n);
    } else {
      mark.n++;
      window.history.pushState(mark, "", path);
      trail.current.length = Math.min(trail.current.length, mark.n);
    }
    trail.current[mark.n] = mark;
    sessionStorage.setItem(TRAIL, JSON.stringify(trail.current));
  }, [on, space, many, tabs.active, place]);

  useEffect(() => {
    if (!on) return;
    const moved = ({ state }: PopStateEvent) => {
      const now = latest.current;
      const mark = state as Mark | null;
      const wanted = mark ? mark.place : readAddress(location.pathname).place;
      // Adımın sekmesi kapatılmış olabilir; o zaman yer, açık sekmede gösterilir.
      const active = now.list.find(({ id }) => id === mark?.tab)?.id ?? now.active;
      window.history.replaceState({ tab: active, place: wanted, n: mark?.n ?? 0 } satisfies Mark, "");
      setTabs(mapTabs({ ...now, active }, (history, { id }) => (id === active ? goBackTo(history, wanted) : history)));
    };
    addEventListener("popstate", moved);
    return () => removeEventListener("popstate", moved);
  }, [on, setTabs]);

  /** Uygulamanın geri ve ileri düğmesi tarayıcınınkiyle aynı adımı atar. Yapamıyorsa `false`. */
  return (by: 1 | -1, to: History): boolean => {
    const next = on ? trail.current[(markNow()?.n ?? 0) + by] : undefined;
    if (!next || next.tab !== tabs.active || next.place !== current(to)) return false;
    window.history.go(by);
    return true;
  };
}

/** Yer, sekmenin gezdikleri arasındaysa en yakınına dönülür; değilse yeni adım olur. */
function goBackTo(history: History, place: string | null): History {
  const near = history.places.flatMap((each, at) => (each === place ? [at] : [])).sort((a, b) => Math.abs(a - history.at) - Math.abs(b - history.at))[0];
  return near === undefined ? visit(history, place) : { ...history, at: near };
}
