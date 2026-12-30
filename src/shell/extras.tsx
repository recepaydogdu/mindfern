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
  /** Aramada adından başka bulunacağı sözcükler; ayrı ve bitişik yazılışlar da. Çoğul ekini arama kendisi atar. */
  words: string;
  run: () => void;
}

/** Gizli bölümlerdeki özellikler. Yeni sayfa, sabitlenenler ve çöp özellik sayılmaz; yerleri başkadır. */
export function extrasOf(hidden: ReadonlySet<SidebarPart>, t: Translate, run: Record<"today" | "assistant" | "map" | "templates", () => void>, onAddNew: (kind: SampleKind) => void): Extra[] {
  const all: (Extra & { part: SidebarPart })[] = [
    { part: "today", id: "today", label: t("home.today"), icon: <CalendarBlank />, words: "günlük journal daily today days", run: run.today },
    { part: "assistant", id: "assistant", label: t("assistant.title"), icon: <Plant />, words: "yapay zeka yapayzeka sohbet ai chat assistant", run: run.assistant },
    { part: "map", id: "map", label: t("map.title"), icon: <Graph />, words: "harita zihinharitası bağlantı mind map maps mindmap graph", run: run.map },
    { part: "templates", id: "templates", label: t("templates.title"), icon: <SquaresFour />, words: "şablon hazır sayfa template", run: run.templates },
    { part: "create", id: "database", label: t("action.newDatabase"), icon: <Table />, words: "veritabanı veri tabanı tablo pano kanban takvim database data base table board calendar", run: () => onAddNew("database") },
    { part: "create", id: "board", label: t("action.newBoard"), icon: <Presentation />, words: "beyaz tahta beyaztahta çizim şema whiteboard white board canvas canvases diagram", run: () => onAddNew("board") },
    { part: "create", id: "sheet", label: t("action.newSheet"), icon: <GridNine />, words: "hesap tablosu hesaptablosu excel formül bütçe spreadsheet spread sheet", run: () => onAddNew("sheet") },
  ];
  return all.filter(({ part }) => hidden.has(part) && SIDEBAR_PARTS.includes(part));
}
