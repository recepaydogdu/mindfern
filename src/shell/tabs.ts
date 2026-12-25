import type { Json } from "../store/types";
import { current, type History, isScreen, START, visit } from "./history";

export const MOST_TABS = 20;

export interface Tab {
  id: string;
  /** Her sekme kendi gezdiği yerleri hatırlar. */
  history: History;
}
/** Açık sekmeler. Değişmez; her işlem yenisini döndürür. En az bir sekme hep vardır. */
export interface Tabs {
  list: readonly Tab[];
  active: string;
}

const newTab = (place: string | null): Tab => ({ id: crypto.randomUUID(), history: place === null ? START : { places: [place], at: 0 } });
export const activeTab = ({ list, active }: Tabs): Tab => list.find(({ id }) => id === active) ?? list[0]!;
const at = (tabs: Tabs) => tabs.list.indexOf(activeTab(tabs));

/** Yeni sekme, açık olanın hemen yanında açılır. Yer kalmadıysa `undefined`. */
export function openTab(tabs: Tabs, place: string | null): Tabs | undefined {
  if (tabs.list.length >= MOST_TABS) return undefined;
  const tab = newTab(place);
  return { list: tabs.list.toSpliced(at(tabs) + 1, 0, tab), active: tab.id };
}

export function closeTab(tabs: Tabs, id: string): Tabs {
  const index = tabs.list.findIndex((tab) => tab.id === id);
  if (index < 0 || tabs.list.length === 1) return tabs;
  const list = tabs.list.toSpliced(index, 1);
  return { list, active: id === tabs.active ? list[Math.min(index, list.length - 1)]!.id : tabs.active };
}

export const closeOthers = (tabs: Tabs, id: string): Tabs => ({ list: tabs.list.filter((tab) => tab.id === id), active: id });

export function moveTab(tabs: Tabs, id: string, to: number): Tabs {
  const tab = tabs.list.find((each) => each.id === id);
  if (!tab || tabs.list[to] === tab || to < 0 || to >= tabs.list.length) return tabs;
  return { ...tabs, list: tabs.list.filter((each) => each !== tab).toSpliced(to, 0, tab) };
}

export function nextTab(tabs: Tabs, by: 1 | -1): Tabs {
  const { length } = tabs.list;
  return { ...tabs, active: tabs.list[(at(tabs) + by + length) % length]!.id };
}

/** Sekmelerin gezinmesini değiştirir. */
export const mapTabs = (tabs: Tabs, change: (history: History, tab: Tab) => History): Tabs => ({
  ...tabs,
  list: tabs.list.map((tab) => {
    const history = change(tab.history, tab);
    return history === tab.history ? tab : { ...tab, history };
  }),
});

/** Saklanan sekmeler; silinmiş sayfaların sekmesi açılmaz. Tek sekme saklanmaz. */
export function readTabs(value: Json | undefined, exists: (id: string) => boolean): Tabs {
  const { places, at: open } = (typeof value === "object" && value !== null ? value : {}) as { places?: unknown; at?: unknown };
  const kept = (Array.isArray(places) ? places : [])
    .map((place, index) => ({ place, index }))
    .filter((each): each is { place: string | null; index: number } => each.place === null || (typeof each.place === "string" && (isScreen(each.place) || exists(each.place))))
    .slice(0, MOST_TABS)
    .map(({ place, index }) => ({ index, tab: { id: crypto.randomUUID() as string, history: place === null ? START : visit(START, place) } }));
  if (kept.length < 2) {
    const tab = newTab(null);
    return { list: [tab], active: tab.id };
  }
  return { list: kept.map(({ tab }) => tab), active: (kept.find(({ index }) => index === open) ?? kept[0]!).tab.id };
}

export const storeTabs = (tabs: Tabs): NonNullable<Json> =>
  tabs.list.length < 2 ? {} : ({ places: tabs.list.map(({ history }) => current(history)), at: at(tabs) } as NonNullable<Json>);
