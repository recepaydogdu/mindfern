import { CalendarBlank, Graph, GridNine, Plant, Presentation, SquaresFour, Table } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import type { Translate } from "../i18n";
import type { SampleKind } from "../samples/build";
import { SIDEBAR_PARTS, type SidebarPart } from "./sidebarParts";

/** Kenar çubuğunda durmayan bir özellik; Daha fazlası'nda ve aramada çıkar. */
export interface Extra {
  id: string;
  label: string;
  icon: ReactNode;
  /** Aramada adından başka bulunacağı sözcükler. */
  words: string;
  run: () => void;
}

/** Gizli bölümlerdeki özellikler. Yeni sayfa, sabitlenenler ve çöp özellik sayılmaz; yerleri başkadır. */
export function extrasOf(hidden: ReadonlySet<SidebarPart>, t: Translate, run: Record<"today" | "assistant" | "map" | "templates", () => void>, onAddNew: (kind: SampleKind) => void): Extra[] {
  const all: (Extra & { part: SidebarPart })[] = [
    { part: "today", id: "today", label: t("home.today"), icon: <CalendarBlank />, words: "günlük journal daily today", run: run.today },
    { part: "assistant", id: "assistant", label: t("assistant.title"), icon: <Plant />, words: "yapay zeka sohbet ai chat assistant", run: run.assistant },
    { part: "map", id: "map", label: t("map.title"), icon: <Graph />, words: "harita bağlantılar mind map graph", run: run.map },
    { part: "templates", id: "templates", label: t("templates.title"), icon: <SquaresFour />, words: "şablon hazır sayfa template", run: run.templates },
    { part: "create", id: "database", label: t("action.newDatabase"), icon: <Table />, words: "veritabanı tablo pano kanban takvim database table board calendar", run: () => onAddNew("database") },
    { part: "create", id: "board", label: t("action.newBoard"), icon: <Presentation />, words: "beyaz tahta çizim şema whiteboard canvas diagram", run: () => onAddNew("board") },
    { part: "create", id: "sheet", label: t("action.newSheet"), icon: <GridNine />, words: "hesap tablosu excel formül bütçe spreadsheet sheet", run: () => onAddNew("sheet") },
  ];
  return all.filter(({ part }) => hidden.has(part) && SIDEBAR_PARTS.includes(part));
}
