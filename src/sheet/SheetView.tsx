import {
  ArrowDown, ArrowUp, Columns, Copy, Eraser, Function as FunctionIcon, Hash, Minus, PaintBucket, PencilSimple, Plus, Rows, SnowflakeIcon, SortAscending, SortDescending,
  TextAlignCenter, TextAlignLeft, TextAlignRight, TextAUnderline, TextB, TextItalic, TextStrikethrough, Trash, X, Clipboard, Scissors,
} from "@phosphor-icons/react";
import {
  type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import { system } from "../shell/system";
import { TAG_COLORS, type TagColor } from "../store/look";
import type { Page } from "../store/types";
import { Confirm } from "../ui/Confirm";
import { Layer } from "../ui/Layer";
import { type Anchor, fold, Menu, type MenuItem, usePlace } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import type { Book, Choice } from "./book";
import { usedSize } from "./calc";
import { areaRef, caretIn, type Clip, copyArea, functionName, jump, PASTE_WARNING, pasteArea, pasteCells, pointedAreas, readClip, readPlain, readTable, sortArea, sortRows, suggest, summary, typedCell } from "./edit";
import { FUNCTIONS } from "./functions";
import { boxOf, Cells, colAt, ColumnHeads, edges, fitting, ROW, RowHeads, SIDE, textWidth } from "./Grid";
import { ALIGNS, type Cell, cellAt, clearCells, fillCells, freeName, NARROWEST, newSheet, putCells, renameSheet, resize, type Sheet, spots, styleCells, WIDEST } from "./model";
import { shiftRefs } from "./parse";
import { type Area, areaName, areaOf, areaSize, holds, MOST_COLS, MOST_ROWS, readArea, type Spot, spotName } from "./ref";
import { editText, type Format, FORMATS, show } from "./value";
import "./sheet.css";
import { keyText, mainKey, otherKey } from "../actions/modifier";

const CLIPBOARD = "application/x-mindfern-sheet";
const MORE_ROWS = 100;
const EDGE = 28;

interface Editing {
  text: string;
  spot: Spot;
  /** Doğrudan yazılarak başlandıysa oklar yazıyı bitirip gezer. */
  quick: boolean;
  caret: number;
  /** Tıklanarak eklenen adresin yazıdaki yeri. */
  pointed?: { at: number; end: number; from: Spot; to: Spot };
}
type Drag = { type: "select" | "point"; side?: "row" | "col" } | { type: "fill"; from: Area } | { type: "resize"; col: number; x: number; width: number };
type Panel = { name: "cells" | "format" | "color" | "fill" | "functions" | "tab" | "rows" | "sort"; anchor: Anchor; tab?: string };

interface Props {
  page: Page;
  book: Book;
  language: Language;
  notify: (text: string) => void;
}

export function SheetView({ page, book, language, notify }: Props) {
  const t = useTranslate();
  useSyncExternalStore(book.subscribe, () => book.version);
  const { sheet, choice, area } = book;
  const calc = book.calc(language);
  const editable = !page.locked;
  const lefts = useMemo(() => edges(sheet), [sheet.cols, sheet.widths]);
  const grid = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const bar = useRef<HTMLTextAreaElement>(null);
  const [view, setView] = useState({ top: 0, left: 0, width: 0, height: 0 });
  const [editing, setEditing] = useState<Editing>();
  const [fill, setFill] = useState<Area>();
  const [panel, setPanel] = useState<Panel>();
  const [renaming, setRenaming] = useState<string>();
  const [picked, setPicked] = useState(0);
  const [asking, setAsking] = useState<{ title: string; body: string; action: string; danger?: boolean; run: () => void }>();
  const [place, setPlace] = useState<string>();
  const drag = useRef<Drag>(undefined);
  const pointer = useRef({ x: 0, y: 0 });
  /** Tab'la gidilen satırın başladığı sütun; Enter oraya döner. */
  const lineStart = useRef<number>(undefined);
  const draft = useRef(editing);
  draft.current = editing;

  const at = choice.from;
  const cell = cellAt(sheet, at.row, at.col);
  const shownText = cell?.f ?? (cell?.v === undefined ? "" : editText(cell.v, cell.s?.n ?? "auto", language));
  const wholeRows = area.left === 0 && area.right === sheet.cols - 1;
  const wholeCols = area.top === 0 && area.bottom === sheet.rows - 1;

  useLayoutEffect(() => {
    const element = grid.current!;
    const read = () => setView({ top: element.scrollTop, left: element.scrollLeft, width: element.clientWidth, height: element.clientHeight });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const bodyHeight = view.height - ROW;
  const firstRow = Math.max(0, Math.floor(view.top / ROW) - 4);
  const lastRow = Math.min(sheet.rows - 1, Math.ceil((view.top + bodyHeight) / ROW) + 4);
  const firstCol = colAt(lefts, view.left);
  const lastCol = colAt(lefts, view.left + view.width);

  const reveal = ({ row, col }: Spot, across = true) => {
    const element = grid.current!;
    const over = ROW * (sheet.frozen && row > 0 ? 2 : 1);
    const y = row * ROW;
    if (y < element.scrollTop + over - ROW) element.scrollTop = y - over + ROW;
    else if (y + 2 * ROW > element.scrollTop + element.clientHeight) element.scrollTop = y + 2 * ROW - element.clientHeight;
    if (!across) return;
    const [x, end] = [lefts[col]!, lefts[col + 1]!];
    if (x < element.scrollLeft || end - x > element.clientWidth - SIDE) element.scrollLeft = x;
    else if (end + SIDE > element.scrollLeft + element.clientWidth) element.scrollLeft = end + SIDE - element.clientWidth;
  };
  const inside = ({ row, col }: Spot): Spot => ({ row: Math.max(0, Math.min(sheet.rows - 1, row)), col: Math.max(0, Math.min(sheet.cols - 1, col)) });
  const awaited = useRef<Spot>(undefined);
  useLayoutEffect(() => {
    if (awaited.current) reveal(awaited.current);
    awaited.current = undefined;
  });
  const go = (spot: Spot, extend = false) => {
    const next = inside(spot);
    book.choose(extend ? choice.from : next, next);
    reveal(next);
  };

  useEffect(() => {
    // Yeni sayfanın adı yazılıyorsa odak orada kalır.
    if (!document.activeElement?.matches(".whole-title")) input.current!.focus({ preventScroll: true });
    reveal(at);
  }, []);
  /** Yazılanı hücreye koyar. */
  const commit = (all = false) => {
    const now = draft.current;
    if (!now) return;
    draft.current = undefined;
    setEditing(undefined);
    const target = book.sheet;
    const cells = all ? book.area : areaOf(now.spot);
    const before = cellAt(target, now.spot.row, now.spot.col);
    const same = now.text === (before?.f ?? (before?.v === undefined ? "" : editText(before.v, before.s?.n ?? "auto", language)));
    if (same && !all) return;
    const changes = [...spots(cells)].map((spot): [Spot, Cell] => {
      const next = typedCell(now.text, cellAt(target, spot.row, spot.col), language);
      return [spot, next.f === undefined ? next : { ...next, f: shiftRefs(next.f, spot.row - now.spot.row, spot.col - now.spot.col) }];
    });
    book.edit((each) => putCells(each, changes));
  };
  const cancel = () => {
    draft.current = undefined;
    setEditing(undefined);
  };
  const settle = useRef(commit);
  settle.current = commit;
  useEffect(() => {
    const save = () => settle.current();
    book.settle = save;
    return () => {
      save();
      if (book.settle === save) book.settle = undefined;
    };
  }, [book]);

  const begin = (text: string, quick: boolean, spot = at) => {
    if (!editable) return;
    setPicked(0);
    setEditing({ text, spot, quick, caret: text.length });
    reveal(spot);
  };
  const write = (text: string, caret: number, pointed?: Editing["pointed"]) => {
    setPicked(0);
    setEditing((now) => ({ spot: now?.spot ?? at, quick: now?.quick ?? true, text, caret, pointed }));
  };
  // Adres ya da işlev eklenince imleç eklenen yerin ardında durmalı.
  useLayoutEffect(() => {
    const field = document.activeElement === bar.current ? bar.current : input.current;
    if (editing && field && document.activeElement === field && field.selectionStart !== editing.caret) field.setSelectionRange(editing.caret, editing.caret);
  }, [editing]);

  const caret = editing ? caretIn(editing.text, editing.caret) : {};
  const canPoint = !!(editing?.pointed ?? caret.point);
  const point = (from: Spot, to: Spot) => {
    const now = draft.current;
    const slot = now?.pointed ?? (now && caretIn(now.text, now.caret).point);
    if (!now || !slot) return;
    const ref = areaRef(areaOf(from, to));
    const next = { ...now, text: now.text.slice(0, slot.at) + ref + now.text.slice(slot.end), caret: slot.at + ref.length, pointed: { at: slot.at, end: slot.at + ref.length, from, to } };
    draft.current = next;
    setEditing(next);
    reveal(to);
  };
  const suggested = editing && caret.name && !editing.pointed ? suggest(caret.name.text, language) : [];
  const accept = (index: number) => {
    const found = suggested[index];
    if (!found || !editing || !caret.name) return;
    const rest = editing.text.slice(editing.caret);
    const text = `${editing.text.slice(0, caret.name.at)}${found.name}${rest.startsWith("(") ? "" : "("}${rest}`;
    write(text, caret.name.at + found.name.length + 1);
  };
  /** Hücrenin üstündeki, yoksa solundaki bitişik sayılar. */
  const numbersBeside = (): string => {
    const isNumber = (row: number, col: number) => row >= 0 && col >= 0 && typeof calc.value(sheet, row, col) === "number";
    let { row: top, col: left } = at;
    while (isNumber(top - 1, at.col)) top--;
    if (top < at.row) return areaRef(areaOf({ row: top, col: at.col }, { row: at.row - 1, col: at.col }));
    while (isNumber(at.row, left - 1)) left--;
    return left < at.col ? areaRef(areaOf({ row: at.row, col: left }, { row: at.row, col: at.col - 1 })) : "";
  };
  const insertFunction = (name: string, inside = "") => {
    const now = draft.current;
    const base = now?.text.startsWith("=") ? now.text : "=";
    const where = now?.text.startsWith("=") ? now.caret : 1;
    const from = now ? (caretIn(base, where).name?.at ?? where) : where;
    setEditing({ spot: now?.spot ?? at, quick: false, text: `${base.slice(0, from)}${name}(${inside}${inside && ")"}${base.slice(where)}`, caret: from + name.length + 1 + inside.length });
    requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
  };

  // --- Hücre işlemleri
  const style = (change: Parameters<typeof styleCells>[2], key?: string) => {
    commit();
    book.edit((now) => styleCells(now, book.area, change), { key });
  };
  const toggle = (name: "b" | "i" | "x") => style({ [name]: cellAt(book.sheet, at.row, at.col)?.s?.[name] ? undefined : true });
  const clear = () => book.edit((now) => clearCells(now, area));
  const fillFrom = (side: "down" | "right") => {
    commit();
    const [size, first] = side === "down" ? [area.bottom - area.top, area.top] : [area.right - area.left, area.left];
    // Tek satır seçiliyse üstündeki hücre kopyalanır.
    if (!size && !first) return;
    const start = size ? first : first - 1;
    const from = side === "down" ? { ...area, top: start, bottom: start } : { ...area, left: start, right: start };
    const to = side === "down" ? { ...area, top: start } : { ...area, left: start };
    book.edit((now) => fillCells(now, from, to, false));
  };
  const resizeBy = (side: "row" | "col", index: number, count: number) => {
    commit();
    const next = resize(book.sheets, sheet.id, side, index, count);
    if (!next) return notify(t(count > 0 ? "sheet.full" : "sheet.lastLine"));
    book.change(next);
  };
  const sort = (down: boolean) => {
    commit();
    const target = sortArea(book.sheet, book.area);
    book.edit((now) => sortRows(now, target, Math.max(target.left, Math.min(target.right, at.col)), down, book.calc(language), language));
  };
  const freeze = () => book.edit((now) => ({ ...now, frozen: !now.frozen }));
  const setWidth = (col: number, width: number | undefined, key?: string) =>
    book.edit((now) => {
      const { [col]: _, ...widths } = now.widths;
      return { ...now, widths: width === undefined ? widths : { ...widths, [col]: Math.max(NARROWEST, Math.min(WIDEST, Math.round(width))) } };
    }, { key });

  const paste = (clip: Clip) => {
    const to = pasteArea(clip, area);
    const target = { ...to, bottom: Math.min(to.bottom, MOST_ROWS - 1), right: Math.min(to.right, MOST_COLS - 1) };
    const run = () => {
      const { from } = clip;
      const source = clip.cut && !clipUsed.current ? { ...from, bottom: from.row + clip.rows - 1, right: from.col + clip.cols - 1 } : undefined;
      book.edit((now) => pasteCells(now, source ? clip : { ...clip, cut: false }, target), { choice: { from: { row: target.top, col: target.left }, to: { row: target.bottom, col: target.right } } });
      if (source) clipUsed.current = true;
      if (target.bottom < to.bottom || target.right < to.right) notify(t("sheet.pasteCut"));
    };
    const size = areaSize(target);
    if (size > PASTE_WARNING) setAsking({ title: t("sheet.bigPaste"), body: t("sheet.bigPasteHelp", { count: size.toLocaleString(language) }), action: t("sheet.pasteAnyway"), run });
    else run();
  };
  /** Kesilen hücreler ilk yapıştırmada taşınır, sonrakilerde kopyalanır. */
  const clipUsed = useRef(false);
  const clip = useRef<Record<"copy" | "paste", (event: ClipboardEvent) => void>>(null!);
  clip.current = {
    copy: (event) => {
      event.preventDefault();
      const cut = event.type === "cut" && editable;
      const css = getComputedStyle(grid.current!);
      const made = copyArea(sheet, area, cut, calc, language, (color, back) => css.getPropertyValue(`--tag-${color}${back ? "-fill" : ""}`).trim());
      event.clipboardData!.setData(CLIPBOARD, JSON.stringify(made.clip));
      event.clipboardData!.setData("text/html", made.html);
      event.clipboardData!.setData("text/plain", made.text);
      clipUsed.current = false;
      if (cut) clear();
    },
    paste: (event) => {
      event.preventDefault();
      if (!editable) return;
      const data = event.clipboardData!;
      const own = data.getData(CLIPBOARD);
      const html = data.getData("text/html");
      const found = (own && readClip(own)) || (html && readTable(html, language)) || readPlain(data.getData("text/plain"), language);
      if (found) paste(found);
    },
  };
  useEffect(() => {
    const active = () => document.activeElement === input.current && !draft.current;
    const allow = (event: Event) => active() && event.preventDefault();
    const copy = (event: ClipboardEvent) => active() && clip.current.copy(event);
    const put = (event: ClipboardEvent) => active() && clip.current.paste(event);
    const before = ["beforecopy", "beforecut", "beforepaste"];
    for (const name of before) document.addEventListener(name, allow);
    document.addEventListener("copy", copy);
    document.addEventListener("cut", copy);
    document.addEventListener("paste", put);
    return () => {
      for (const name of before) document.removeEventListener(name, allow);
      document.removeEventListener("copy", copy);
      document.removeEventListener("cut", copy);
      document.removeEventListener("paste", put);
    };
  }, []);

  // --- Fare
  const spotAt = (x: number, y: number): Spot => {
    const element = grid.current!;
    const box = element.getBoundingClientRect();
    const [dx, dy] = [x - box.left, y - box.top - ROW];
    const row = sheet.frozen && dy >= 0 && dy < ROW ? 0 : Math.floor((dy + element.scrollTop) / ROW);
    return inside({ row, col: colAt(lefts, Math.max(0, dx - SIDE + element.scrollLeft)) });
  };
  const track = () => {
    const now = drag.current;
    if (!now) return;
    const { x, y } = pointer.current;
    if (now.type === "resize") return setWidth(now.col, now.width + x - now.x, `width:${now.col}`);
    const spot = spotAt(x, y);
    if (now.type === "fill") {
      const { from } = now;
      const [up, down, left, right] = [from.top - spot.row, spot.row - from.bottom, from.left - spot.col, spot.col - from.right];
      const most = Math.max(up, down, left, right);
      return setFill(most <= 0 ? from : most === up ? { ...from, top: spot.row } : most === down ? { ...from, bottom: spot.row } : most === left ? { ...from, left: spot.col } : { ...from, right: spot.col });
    }
    const to = now.side === "row" ? { row: spot.row, col: sheet.cols - 1 } : now.side === "col" ? { row: sheet.rows - 1, col: spot.col } : spot;
    if (now.type === "point") {
      const start = draft.current?.pointed?.from;
      if (start) point(start, to);
    } else {
      const { from, to: old } = book.choice;
      if (old.row !== to.row || old.col !== to.col) book.choose(from, to);
    }
  };
  const latest = useRef(track);
  latest.current = track;
  const release = useRef<() => void>(undefined);
  /** Sürükleme sürerken kenara gelince tablo kayar. */
  const startDrag = (next: Drag, event: { clientX: number; clientY: number }) => {
    release.current?.();
    drag.current = next;
    pointer.current = { x: event.clientX, y: event.clientY };
    const move = (event: PointerEvent) => {
      pointer.current = { x: event.clientX, y: event.clientY };
      latest.current();
    };
    const timer = setInterval(() => {
      if (next.type === "resize") return;
      const element = grid.current!;
      const box = element.getBoundingClientRect();
      const { x, y } = pointer.current;
      const by = (low: number, high: number) => (low < 0 ? Math.max(-ROW, low) : high > 0 ? Math.min(ROW, high) : 0);
      const down = "side" in next && next.side === "col" ? 0 : by(y - box.top - ROW, y - box.bottom + EDGE);
      const right = "side" in next && next.side === "row" ? 0 : by(x - box.left - SIDE, x - box.right + EDGE);
      if (!down && !right) return;
      element.scrollBy(right, down);
      latest.current();
    }, 40);
    const stop = (event?: PointerEvent) => {
      clearInterval(timer);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", stop);
      removeEventListener("pointercancel", stop);
      release.current = undefined;
      drag.current = undefined;
      if (next.type === "fill") {
        setFill((to) => {
          if (event?.type === "pointerup" && to && areaName(to) !== areaName(next.from)) {
            queueMicrotask(() => book.edit((now) => fillCells(now, next.from, to), { choice: { from: { row: to.top, col: to.left }, to: { row: to.bottom, col: to.right } } }));
          }
          return undefined;
        });
      }
    };
    release.current = stop;
    addEventListener("pointermove", move);
    addEventListener("pointerup", stop);
    addEventListener("pointercancel", stop);
  };
  useEffect(() => () => release.current?.(), []);

  /** Son basış parmakla mıydı? Tablo kaydırılıyor olabilir; hücre ancak dokunuş bitince seçilir. */
  const tapped = useRef(false);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const { resize, fill } = (event.target as HTMLElement).dataset;
    tapped.current = event.pointerType === "touch" && resize === undefined && fill === undefined;
    if (!tapped.current) press(event, startDrag);
  };
  const press = (event: React.MouseEvent<HTMLDivElement>, startDrag: (next: Drag, event: { clientX: number; clientY: number }) => void) => {
    const target = event.target as HTMLElement;
    if (target === input.current && editing) return;
    const box = grid.current!.getBoundingClientRect();
    // Kaydırma çubuğu.
    if (event.clientX > box.left + grid.current!.clientWidth || event.clientY > box.top + grid.current!.clientHeight) return;
    if (target.closest("button")) return;
    event.preventDefault();
    const [dx, dy] = [event.clientX - box.left, event.clientY - box.top];
    const spot = spotAt(event.clientX, event.clientY);
    const side = dy < ROW ? "col" : dx < SIDE ? "row" : undefined;
    const edge = target.dataset.resize;
    if (edge !== undefined && event.button === 0) {
      commit();
      return startDrag({ type: "resize", col: Number(edge), x: event.clientX, width: lefts[Number(edge) + 1]! - lefts[Number(edge)]! }, event);
    }
    if (event.button === 0 && target.dataset.fill !== undefined && editable) {
      commit();
      setFill(area);
      return startDrag({ type: "fill", from: area }, event);
    }
    const from: Spot = side === "col" ? { row: 0, col: spot.col } : side === "row" ? { row: spot.row, col: 0 } : spot;
    const to: Spot = side === "col" ? { row: sheet.rows - 1, col: spot.col } : side === "row" ? { row: spot.row, col: sheet.cols - 1 } : spot;
    if (editing && canPoint && event.button === 0) {
      point(event.shiftKey && editing.pointed ? editing.pointed.from : from, to);
      return startDrag({ type: "point", side }, event);
    }
    commit();
    input.current!.focus({ preventScroll: true });
    lineStart.current = undefined;
    if (dx < SIDE && dy < ROW) return book.choose({ row: 0, col: 0 }, { row: sheet.rows - 1, col: sheet.cols - 1 });
    if (event.button === 2 && holds(area, side === "col" ? { row: area.top, col: spot.col } : side === "row" ? { row: spot.row, col: area.left } : spot)) return;
    book.choose(event.shiftKey ? choice.from : from, to);
    if (event.button === 0) startDrag({ type: "select", side }, event);
  };
  const onDoubleClick = (event: React.MouseEvent) => {
    const target = event.target as HTMLElement;
    if (target === input.current && editing) return;
    if (target.dataset.resize !== undefined) {
      const col = Number(target.dataset.resize);
      return setWidth(col, fitting(sheet, col, calc, language));
    }
    if (target.dataset.fill !== undefined) return fillDown();
    const box = grid.current!.getBoundingClientRect();
    if (event.clientX - box.left < SIDE || event.clientY - box.top < ROW || target.closest("button")) return;
    if (!editing) begin(shownText, false);
  };
  /** Tutamaca çift tıklayınca yandaki dolu sütunun sonuna kadar doldurur. */
  const fillDown = () => {
    if (!editable) return;
    const beside = [area.left - 1, area.right + 1].find((col) => cellAt(sheet, area.bottom + 1, col));
    if (beside === undefined) return;
    let bottom = area.bottom;
    while (cellAt(sheet, bottom + 1, beside)) bottom++;
    book.edit((now) => fillCells(now, area, { ...area, bottom }), { choice: { from: { row: area.top, col: area.left }, to: { row: bottom, col: area.right } } });
  };

  // --- Klavye
  const step = (key: string): [number, number] | undefined => ({ ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } as Record<string, [number, number]>)[key];
  const finish = (down: number, right: number, all = false) => {
    commit(all);
    input.current!.focus({ preventScroll: true });
    if (all) return;
    const from = editing?.spot ?? at;
    if (right) lineStart.current ??= from.col;
    const col = down && lineStart.current !== undefined ? lineStart.current : from.col + right;
    if (down) lineStart.current = undefined;
    go({ row: from.row + down, col });
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    const { key, shiftKey, altKey } = event;
    const [main, other] = [mainKey(event), otherKey(event)];
    const run = (job: () => void) => {
      event.preventDefault();
      event.stopPropagation();
      job();
    };
    const arrow = step(key);
    if (editing) {
      if (suggested.length && !main && !other) {
        if (key === "ArrowDown" || key === "ArrowUp") return run(() => setPicked((picked + (key === "ArrowDown" ? 1 : suggested.length - 1)) % suggested.length));
        if (key === "Tab" || (key === "Enter" && !altKey)) return run(() => accept(picked));
      }
      if (key === "Escape") return run(() => (cancel(), input.current!.focus({ preventScroll: true })));
      if (key === "Enter" && altKey) return run(() => { const { selectionStart: a, selectionEnd: b } = event.target as HTMLTextAreaElement; write(`${editing.text.slice(0, a)}\n${editing.text.slice(b)}`, a + 1); });
      if (key === "Enter") return run(() => finish(shiftKey ? -1 : 1, 0, main));
      if (key === "Tab") return run(() => finish(0, shiftKey ? -1 : 1));
      if (arrow && !main && !altKey && !other && event.target === input.current) {
        if (canPoint && (editing.quick || editing.pointed)) {
          return run(() => {
            const now = editing.pointed ?? { from: editing.spot, to: editing.spot };
            const to = inside({ row: now.to.row + arrow[0], col: now.to.col + arrow[1] });
            point(shiftKey && editing.pointed ? now.from : to, to);
          });
        }
        if (editing.quick && !shiftKey) return run(() => (commit(), (lineStart.current = undefined), go({ row: editing.spot.row + arrow[0], col: editing.spot.col + arrow[1] })));
      }
      return;
    }
    if (event.target !== input.current) return;
    const command = main && !other && !altKey;
    if (arrow && !altKey && !other) {
      return run(() => {
        lineStart.current = undefined;
        const from = shiftKey ? choice.to : at;
        go(main ? jump(sheet, from, ...arrow) : { row: from.row + arrow[0], col: from.col + arrow[1] }, shiftKey);
      });
    }
    if (command) {
      const jobs: Record<string, (() => void) | undefined> = {
        a: () => { const { rows, cols } = usedSize(sheet); const whole = !rows || (area.bottom === rows - 1 && area.right === cols - 1 && !area.top && !area.left); book.choose({ row: 0, col: 0 }, { row: (whole ? sheet.rows : rows) - 1, col: (whole ? sheet.cols : cols) - 1 }); },
        b: () => toggle("b"),
        i: () => toggle("i"),
        d: () => fillFrom("down"),
        r: () => fillFrom("right"),
        Home: () => go({ row: 0, col: 0 }, shiftKey),
        End: () => { const { rows, cols } = usedSize(sheet); go({ row: rows - 1, col: cols - 1 }, shiftKey); },
      };
      const job = key.toLowerCase() === "x" && shiftKey ? () => toggle("x") : shiftKey && key.length === 1 ? undefined : (jobs[key] ?? jobs[key.toLowerCase()]);
      if (job && (editable || ["a", "Home", "End"].includes(key))) run(job);
      return;
    }
    if (other || altKey) return;
    const page = Math.max(1, Math.floor(bodyHeight / ROW) - 1);
    const from = shiftKey ? choice.to : at;
    if (key === "Tab") return run(() => finish(0, shiftKey ? -1 : 1));
    if (key === "Enter") return run(() => finish(shiftKey ? -1 : 1, 0));
    if (key === "Home") return run(() => go({ row: from.row, col: 0 }, shiftKey));
    if (key === "End") return run(() => go({ row: from.row, col: Math.max(0, ...(sheet.cells.get(from.row)?.keys() ?? [])) }, shiftKey));
    if (key === "PageDown" || key === "PageUp") return run(() => go({ row: from.row + (key === "PageDown" ? page : -page), col: from.col }, shiftKey));
    if ((key === "F10" && shiftKey) || key === "ContextMenu") {
      const box = grid.current!.getBoundingClientRect();
      return run(() => setPanel({ name: "cells", anchor: { x: box.left + SIDE + lefts[at.col]! - view.left + 20, y: box.top + ROW + at.row * ROW - view.top + ROW } }));
    }
    if (!editable) return key.length === 1 ? run(() => {}) : undefined;
    if (key === "F2") return run(() => begin(shownText, false));
    if (key === "Backspace" || key === "Delete") return run(clear);
  };

  // --- Menüler
  const openPanel = (name: Panel["name"], tab?: string) => (event: { currentTarget: Element }) => {
    const box = event.currentTarget.getBoundingClientRect();
    setPanel({ name, tab, anchor: { x: box.left, y: name === "tab" ? box.top - 130 : box.bottom + 6 } });
  };
  const item = (id: string, icon: ReactElement, label: string, run: () => void, more: Partial<Exclude<MenuItem, "-">> = {}): MenuItem => ({ id, icon, label, run, ...more });
  const edit = (action: "cut" | "copy" | "paste") => {
    // Menü önce kapanır; komut odaktaki hücreye gider.
    flushSync(() => setPanel(undefined));
    input.current?.focus({ preventScroll: true });
    void system.edit(action);
  };
  const clipItems = (): MenuItem[] => [
    ...(editable ? [item("cut", <Scissors />, t("sheet.cut"), () => edit("cut"), { keys: keyText("⌘X") })] : []),
    item("copy", <Copy />, t("sheet.copy"), () => edit("copy"), { keys: keyText("⌘C") }),
    ...(editable ? [item("paste", <Clipboard />, t("sheet.paste"), () => edit("paste"), { keys: keyText("⌘V") })] : []),
  ];
  const [high, wide] = [area.bottom - area.top + 1, area.right - area.left + 1];
  const lineItems = (): MenuItem[] => [
    ...(wholeCols && !wholeRows
      ? []
      : [
          item("above", <Rows />, t("sheet.rowAbove"), () => resizeBy("row", area.top, 1)),
          item("below", <Rows />, t("sheet.rowBelow"), () => resizeBy("row", area.bottom + 1, 1)),
        ]),
    ...(wholeRows && !wholeCols
      ? []
      : [
          item("before", <Columns />, t("sheet.colBefore"), () => resizeBy("col", area.left, 1)),
          item("after", <Columns />, t("sheet.colAfter"), () => resizeBy("col", area.right + 1, 1)),
        ]),
    "-",
    ...(wholeCols && !wholeRows ? [] : [item("deleteRow", <Minus />, high > 1 ? t("sheet.deleteRows", { count: String(high) }) : t("sheet.deleteRow"), () => resizeBy("row", area.top, -high))]),
    ...(wholeRows && !wholeCols ? [] : [item("deleteCol", <Minus />, wide > 1 ? t("sheet.deleteCols", { count: String(wide) }) : t("sheet.deleteCol"), () => resizeBy("col", area.left, -wide))]),
  ];
  const sortItems = (): MenuItem[] => [
    item("up", <SortAscending />, t("sheet.sortUp"), () => sort(false)),
    item("down", <SortDescending />, t("sheet.sortDown"), () => sort(true)),
  ];
  const formatNow: Format = cell?.s?.n ?? "auto";
  const setFormat = (n: Format) => style({ n: n === "auto" ? undefined : n });
  const sample = (format: Format) => (format === "auto" || format === "text" ? undefined : show(format === "percent" ? 0.125 : format === "date" || format === "time" ? 46381.625 : 1234.5, format, language));
  const tabMenu = (id: string): MenuItem[] => {
    const index = book.sheets.findIndex((each) => each.id === id);
    const target = book.sheets[index]!;
    return [
      item("rename", <PencilSimple />, t("page.rename"), () => setRenaming(id)),
      item("duplicate", <Copy />, t("page.duplicate"), () => {
        const copy: Sheet = { ...target, id: newSheet("").id, name: uniqueName(book.sheets, target.name) };
        book.change([...book.sheets.slice(0, index + 1), copy, ...book.sheets.slice(index + 1)], { active: copy.id });
      }),
      ...(book.sheets.length > 1
        ? ([
            "-",
            item("delete", <Trash />, t("sheet.deleteTab"), () => {
              const rest = book.sheets.filter((each) => each.id !== id);
              book.change(rest, { active: book.active === id ? rest[Math.max(0, index - 1)]!.id : book.active });
            }, { danger: true }),
          ] as MenuItem[])
        : []),
    ];
  };
  const addTab = () => {
    commit();
    const made = newSheet(freeName(book.sheets, t("sheet.tab")));
    book.change([...book.sheets, made], { active: made.id, choice: { from: { row: 0, col: 0 }, to: { row: 0, col: 0 } } });
    grid.current!.scrollTo(0, 0);
    input.current!.focus({ preventScroll: true });
  };
  const endRename = (id: string, name: string) => {
    setRenaming(undefined);
    const next = name.trim();
    const old = book.sheets.find((each) => each.id === id);
    if (!old || !next || next === old.name) return;
    if (book.sheets.some((each) => each.id !== id && each.name.toLocaleLowerCase() === next.toLocaleLowerCase())) return notify(t("sheet.nameTaken"));
    book.change(renameSheet(book.sheets, id, next));
  };
  const travel = (text: string) => {
    const wanted = readArea(text);
    // Tablonun dışındaki adrese gidilince tablo oraya kadar büyür.
    let sheets: Sheet[] | undefined = [...book.sheets];
    const [down, across] = wanted ? [wanted.bottom + 1 - sheet.rows, wanted.right + 1 - sheet.cols] : [0, 0];
    if (wanted && down > 0) sheets = resize(sheets, sheet.id, "row", sheet.rows, down);
    if (sheets && across > 0) sheets = resize(sheets, sheet.id, "col", sheet.cols, across);
    if (!wanted || !sheets || (!editable && (down > 0 || across > 0))) return notify(t("sheet.noPlace"));
    // Yeni satır ve sütunlar çizilmeden oraya kaydırılamaz.
    if (down > 0 || across > 0) (book.change(sheets), (awaited.current = { row: wanted.top, col: wanted.left }));
    const next: Choice = { from: { row: wanted.top, col: wanted.left }, to: { row: wanted.bottom, col: wanted.right } };
    book.choose(next.from, next.to);
    reveal(next.from);
    input.current!.focus({ preventScroll: true });
  };

  const total = useMemo(() => (areaSize(area) > 1 ? summary(sheet, area, calc, language) : undefined), [sheet, calc, language, area.top, area.left, area.bottom, area.right]);
  const areas = editing ? pointedAreas(editing.text, sheet) : [];
  const spotNow = editing?.spot ?? at;
  const spoken = `${spotName(at)} ${show(calc.value(sheet, at.row, at.col), calc.format(sheet, at.row, at.col), language)}`;
  const button = (id: string, icon: ReactElement, label: string, onClick: (event: React.MouseEvent<HTMLButtonElement>) => void, pressed?: boolean): ReactNode => (
    <button key={id} type="button" className="sheet-tool" aria-label={label} title={label} aria-pressed={pressed} disabled={!editable} onClick={onClick}>
      {icon}
    </button>
  );
  const marks = (strip: boolean) => {
    const seen = (each: Area) => !strip || each.top === 0;
    return (
      <>
        {areas.filter(seen).map((each, i) => <div key={i} className="sheet-range" style={boxOf(each, lefts)} />)}
        {seen(area) && <div className="sheet-choice" data-many={areaSize(area) > 1 || undefined} style={boxOf(area, lefts)} />}
        {seen(areaOf(at)) && areaSize(area) > 1 && <div className="sheet-active" style={boxOf(areaOf(at), lefts)} />}
        {fill && seen(fill) && <div className="sheet-fill" style={boxOf(fill, lefts)} />}
        {editable && !editing && !(strip && area.bottom > 0) && !(!strip && sheet.frozen && area.bottom === 0) && (
          <i className="sheet-handle" data-fill="" style={{ top: (area.bottom + 1) * ROW - (strip ? 4 : 0), left: lefts[area.right + 1] }} />
        )}
      </>
    );
  };
  const lines = editing?.text.split("\n") ?? [];
  const room = Math.max(160, view.width - SIDE - 8);
  const inStrip = sheet.frozen && spotNow.row === 0;
  const editor = (
    <textarea
      ref={input}
      key="input"
      className="sheet-input"
      data-editing={editing ? "" : undefined}
      data-whole-focus
      aria-label={t("sheet.cell", { name: spotName(spotNow) })}
      {...PLAIN_TYPING}
      rows={1}
      readOnly={!editable}
      value={editing?.text ?? ""}
      style={{ top: ROW + spotNow.row * ROW, left: SIDE + lefts[spotNow.col]!, width: Math.max(lefts[spotNow.col + 1]! - lefts[spotNow.col]!, Math.min(room, Math.max(0, ...lines.map((line) => textWidth(line))) + 24)),
        height: ROW - 20 + 20 * lines.reduce((sum, line) => sum + Math.max(1, Math.ceil((textWidth(line) + 24) / room)), 0) }}
      onChange={(event) => write(event.target.value, event.target.selectionStart)}
      onSelect={(event) => {
        const { selectionStart, selectionEnd } = event.currentTarget;
        if (editing && selectionStart === selectionEnd && selectionStart !== editing.caret) setEditing({ ...editing, caret: selectionStart, pointed: undefined });
      }}
    />
  );

  return (
    <div
      className="sheet"
      data-sheet={page.id}
      data-editing={editing ? "" : undefined}
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        // Başka uygulamaya geçince yazılan yarım kalmasın diye beklenir; tabloda başka yere geçilince kaydedilir.
        if (!editing || !document.hasFocus() || event.currentTarget.contains(event.relatedTarget)) return;
        requestAnimationFrame(() => {
          const now = document.activeElement;
          if (now !== input.current && now !== bar.current && !document.querySelector("dialog[open]")) settle.current();
        });
      }}
    >
      <div className="sheet-tools" role="toolbar" aria-label={t("sheet.tools")} onMouseDown={(event) => event.preventDefault()}>
        <button type="button" className="sheet-tool sheet-format" title={t("sheet.format")} disabled={!editable} onClick={openPanel("format")}>
          <Hash aria-hidden />
          {t(`sheet.format.${formatNow}`)}
        </button>
        <hr />
        {button("bold", <TextB />, `${t("style.bold")} ${keyText("⌘B")}`, () => toggle("b"), !!cell?.s?.b)}
        {button("italic", <TextItalic />, `${t("style.italic")} ${keyText("⌘I")}`, () => toggle("i"), !!cell?.s?.i)}
        {button("strike", <TextStrikethrough />, `${t("style.strike")} ${keyText("⇧⌘X")}`, () => toggle("x"), !!cell?.s?.x)}
        <hr />
        {ALIGNS.map((side) =>
          button(side, { left: <TextAlignLeft />, center: <TextAlignCenter />, right: <TextAlignRight /> }[side], t(`sheet.align.${side}`), () => style({ a: cell?.s?.a === side ? undefined : side }), cell?.s?.a === side),
        )}
        <hr />
        {button("color", <TextAUnderline style={cell?.s?.color && { color: `var(--tag-${cell.s.color})` }} />, t("sheet.color"), openPanel("color"))}
        {button("fill", <PaintBucket weight={cell?.s?.fill ? "fill" : "regular"} style={cell?.s?.fill && { color: `var(--tag-${cell.s.fill}-fill)` }} />, t("sheet.fill"), openPanel("fill"))}
        <hr />
        {button("rows", <Rows />, t("sheet.lines"), openPanel("rows"))}
        {button("sort", <SortAscending />, t("sheet.sort"), openPanel("sort"))}
        {button("freeze", <SnowflakeIcon />, t("sheet.freeze"), freeze, sheet.frozen)}
      </div>
      <div className="sheet-bar">
        <input
          className="sheet-place"
          aria-label={t("sheet.goTo")}
          title={t("sheet.goTo")}
          {...PLAIN_TYPING}
          value={place ?? areaName(area)}
          onFocus={(event) => event.target.select()}
          onChange={(event) => setPlace(event.target.value)}
          onBlur={() => setPlace(undefined)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === "Enter") travel(event.currentTarget.value);
            else input.current!.focus({ preventScroll: true });
          }}
        />
        <button type="button" className="sheet-tool" aria-label={t("sheet.functions")} title={t("sheet.functions")} disabled={!editable} onMouseDown={(event) => event.preventDefault()} onClick={openPanel("functions")}>
          <FunctionIcon />
        </button>
        <textarea
          ref={bar}
          rows={1}
          className="sheet-formula"
          aria-label={t("sheet.formula")}
          {...PLAIN_TYPING}
          readOnly={!editable}
          value={editing ? editing.text : shownText}
          onFocus={(event) => {
            if (!draft.current && editable) setEditing({ text: shownText, spot: at, quick: false, caret: event.target.selectionStart });
          }}
          onChange={(event) => write(event.target.value, event.target.selectionStart)}
          onSelect={(event) => {
            const { selectionStart, selectionEnd } = event.currentTarget;
            if (editing && selectionStart === selectionEnd && selectionStart !== editing.caret) setEditing({ ...editing, caret: selectionStart, pointed: undefined });
          }}
        />
        {editing && (
          <button type="button" className="sheet-tool" aria-label={t("dialog.cancel")} title={`${t("dialog.cancel")} Esc`} onMouseDown={(event) => event.preventDefault()} onClick={() => (cancel(), input.current!.focus({ preventScroll: true }))}>
            <X />
          </button>
        )}
      </div>
      <div
        ref={grid}
        className="sheet-grid"
        onScroll={({ currentTarget: { scrollTop: top, scrollLeft: left } }) => setView((now) => ({ ...now, top, left }))}
        onPointerDown={onPointerDown}
        // Tıklanan yer odağı yazı kutusundan almasın.
        onMouseDown={(event) => !(event.target === input.current && editing) && event.preventDefault()}
        onClick={(event) => tapped.current && press(event, () => {})}
        onDoubleClick={onDoubleClick}
        onContextMenu={(event) => {
          if (event.target === input.current && editing) return;
          event.preventDefault();
          setPanel({ name: "cells", anchor: { x: event.clientX, y: event.clientY } });
        }}
      >
        <div className="sheet-canvas" style={{ width: SIDE + lefts.at(-1)! + 44, height: ROW * (sheet.rows + 1) + 46 }}>
          <div className="sheet-write" data-strip={inStrip || undefined}>{editor}</div>
          <div className="sheet-top" data-frozen={sheet.frozen || undefined}>
            <div className="sheet-heads" style={{ width: lefts.at(-1) }}>
              <ColumnHeads from={firstCol} to={lastCol} first={area.left} last={area.right} whole={wholeCols} lefts={lefts} resizable={editable} />
              {editable && sheet.cols < MOST_COLS && (
                <button type="button" className="sheet-more-cols" aria-label={t("sheet.addCol")} title={t("sheet.addCol")} style={{ left: lefts.at(-1) }} onClick={() => resizeBy("col", sheet.cols, 1)}>
                  <Plus />
                </button>
              )}
            </div>
            {sheet.frozen && (
              <div className="sheet-strip" style={{ width: lefts.at(-1) }}>
                {lefts.slice(firstCol + 1, lastCol + 2).map((left) => (
                  <i key={left} className="sheet-line" style={{ left: left - 1 }} />
                ))}
                <Cells {...{ sheet, calc, language, lefts }} top={0} bottom={0} left={firstCol} right={lastCol} />
                {marks(true)}
              </div>
            )}
            <button type="button" className="sheet-corner" aria-label={t("menu.selectAll")} onClick={() => book.choose({ row: 0, col: 0 }, { row: sheet.rows - 1, col: sheet.cols - 1 })} />
            {sheet.frozen && (
              <div className="sheet-first">
                <RowHeads from={0} to={0} first={area.top} last={area.bottom} whole={wholeRows} />
              </div>
            )}
          </div>
          <div className="sheet-side" style={{ height: sheet.rows * ROW }}>
            <RowHeads from={firstRow} to={lastRow} first={area.top} last={area.bottom} whole={wholeRows} />
          </div>
          <div className="sheet-body" style={{ width: lefts.at(-1), height: sheet.rows * ROW }}>
            {lefts.slice(firstCol + 1, lastCol + 2).map((left) => (
              <i key={left} className="sheet-line" style={{ left: left - 1 }} />
            ))}
            <Cells {...{ sheet, calc, language, lefts }} top={firstRow} bottom={lastRow} left={firstCol} right={lastCol} />
            {marks(false)}
          </div>
          {editable && sheet.rows < MOST_ROWS && (
            <button type="button" className="sheet-more" style={{ top: ROW * (sheet.rows + 1) + 8 }} onClick={() => resizeBy("row", sheet.rows, Math.min(MORE_ROWS, MOST_ROWS - sheet.rows))}>
              <Plus aria-hidden />
              {t("sheet.addRows", { count: String(Math.min(MORE_ROWS, MOST_ROWS - sheet.rows)) })}
            </button>
          )}
        </div>
      </div>
      {suggested.length > 0 && (
        <Suggested anchor={(document.activeElement === bar.current ? bar : input).current!}>
          {suggested.map(({ fn, name }, i) => (
            <div key={fn.en} role="option" aria-selected={i === picked} onPointerDown={(event) => (event.preventDefault(), accept(i))}>
              <b>{name}</b>
              <span>{t(`sheet.fn.${fn.en}` as MessageKey)}</span>
            </div>
          ))}
        </Suggested>
      )}
      <div className="sheet-foot">
        <div className="sheet-tabs" role="tablist" aria-label={t("sheet.tabs")}>
          {book.sheets.map(({ id, name }) =>
            renaming === id ? (
              <input
                key={id}
                autoFocus
                className="sheet-rename"
                aria-label={t("page.rename")}
                {...PLAIN_TYPING}
                defaultValue={name}
                maxLength={60}
                size={Math.max(6, name.length)}
                onFocus={(event) => event.target.select()}
                onBlur={(event) => endRename(id, event.target.value)}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key !== "Enter" && event.key !== "Escape") return;
                  // Odak hücreye geçince basılan tuş oraya yazılmasın.
                  event.preventDefault();
                  if (event.key === "Escape") event.currentTarget.value = name;
                  input.current!.focus({ preventScroll: true });
                }}
              />
            ) : (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={id === sheet.id}
                className="sheet-tab"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (id === sheet.id) return;
                  commit();
                  book.show(id);
                  grid.current!.scrollTo(0, 0);
                }}
                onDoubleClick={() => editable && setRenaming(id)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  if (!editable) return;
                  commit();
                  book.show(id);
                  openPanel("tab", id)(event);
                }}
              >
                {name}
              </button>
            ),
          )}
          {editable && (
            <button type="button" className="sheet-tool" aria-label={t("sheet.addTab")} title={t("sheet.addTab")} onClick={addTab}>
              <Plus />
            </button>
          )}
        </div>
        {total && total.count > 0 && (
          <p className="sheet-total">
            {total.sum !== undefined && <span>{t("sheet.sum")} <b>{total.sum}</b></span>}
            {total.average !== undefined && <span>{t("sheet.average")} <b>{total.average}</b></span>}
            <span>{t("sheet.count")} <b>{total.count.toLocaleString(language)}</b></span>
          </p>
        )}
      </div>
      <p className="sheet-spoken" role="status">{editing ? "" : spoken}</p>
      {panel?.name === "format" && (
        <Menu label={t("sheet.format")} anchor={panel.anchor} onClose={() => setPanel(undefined)}
          items={FORMATS.map((format) => ({ id: format, label: t(`sheet.format.${format}`), detail: sample(format), checked: format === formatNow, run: () => setFormat(format) }))} />
      )}
      {panel?.name === "rows" && <Menu label={t("sheet.lines")} anchor={panel.anchor} onClose={() => setPanel(undefined)} items={lineItems()} />}
      {panel?.name === "sort" && <Menu label={t("sheet.sort")} anchor={panel.anchor} onClose={() => setPanel(undefined)} items={sortItems()} />}
      {panel?.name === "tab" && <Menu label={sheet.name} anchor={panel.anchor} onClose={() => setPanel(undefined)} items={tabMenu(panel.tab!)} />}
      {panel?.name === "cells" && (
        <Menu label={areaName(area)} anchor={panel.anchor} onClose={() => setPanel(undefined)}
          items={!editable ? clipItems() : [...clipItems(), "-", ...lineItems(), "-", ...sortItems(), item("down", <ArrowDown />, t("sheet.fillDown"), () => fillFrom("down"), { keys: keyText("⌘D") }), item("right", <ArrowUp style={{ rotate: "90deg" }} />, t("sheet.fillRight"), () => fillFrom("right"), { keys: keyText("⌘R") }), "-", item("clear", <Eraser />, t("sheet.clear"), clear)]} />
      )}
      {panel?.name === "functions" && (
        <Menu searchable wide label={t("sheet.functions")} anchor={panel.anchor} onClose={() => setPanel(undefined)}
          items={[...FUNCTIONS].sort((a, b) => functionName(a, language).localeCompare(functionName(b, language), language)).map((fn) => ({
            id: fn.en,
            label: functionName(fn, language),
            detail: t(`sheet.fn.${fn.en}` as MessageKey),
            words: fold(`${fn.en} ${t(`sheet.fn.${fn.en}` as MessageKey)}`),
            run: () => insertFunction(functionName(fn, language), !editing && ["SUM", "AVERAGE", "MIN", "MAX", "COUNT"].includes(fn.en) ? numbersBeside() : ""),
          }))} />
      )}
      {(panel?.name === "color" || panel?.name === "fill") && (
        <Palette label={t(panel.name === "color" ? "sheet.color" : "sheet.fill")} none={t(panel.name === "color" ? "color.none" : "sheet.noFill")} anchor={panel.anchor} value={cell?.s?.[panel.name]}
          onPick={(color) => style({ [panel.name]: color })} onClose={() => setPanel(undefined)} />
      )}
      {asking && <Confirm {...asking} onConfirm={asking.run} onClose={() => setAsking(undefined)} />}
    </div>
  );
}

function uniqueName(sheets: readonly Sheet[], name: string): string {
  const base = name.replace(/ \d+$/, "");
  return freeName(sheets, base);
}

function Palette({ label, none, anchor, value, onPick, onClose }: { label: string; none: string; anchor: Anchor; value?: TagColor; onPick: (color: TagColor | undefined) => void; onClose: () => void }) {
  const t = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const place = usePlace(box, anchor);
  const pick = (color: TagColor | undefined) => (onPick(color), onClose());
  return (
    <Layer label={label} className="menu" style={{ left: place.x, top: place.y }} onClose={onClose}>
      <div ref={box} className="menu-body sheet-palette">
        <div className="colors" role="group" aria-label={label}>
          {TAG_COLORS.map((name, i) => (
            <button key={name} type="button" data-autofocus={i === 0 ? "" : undefined} aria-label={t(`color.${name}`)} title={t(`color.${name}`)} aria-pressed={name === value} style={{ background: `var(--tag-${name}-fill)` }} onClick={() => pick(name)} />
          ))}
        </div>
        <button type="button" className="menu-row" onClick={() => pick(undefined)}>
          {none}
        </button>
      </div>
    </Layer>
  );
}

/** Yazarken çıkan işlev önerileri; yazılan kutunun altında durur. */
function Suggested({ anchor, children }: { anchor: HTMLElement; children: ReactNode }) {
  const t = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const { left, bottom, top } = anchor.getBoundingClientRect();
  const [up, setUp] = useState(false);
  useLayoutEffect(() => setUp(bottom + 6 + box.current!.offsetHeight > innerHeight - 8), [bottom]);
  return (
    <div ref={box} className="sheet-suggest" role="listbox" aria-label={t("sheet.functions")} style={up ? { left, bottom: innerHeight - top + 6 } : { left, top: bottom + 6 }}>
      {children}
    </div>
  );
}
