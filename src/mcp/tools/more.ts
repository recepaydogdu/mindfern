import { BOARD } from "../../board/model";
import { type DateValue, DATABASE, readFields, type Value } from "../../database/model";
import { nextDate } from "../../database/repeat";
import { textOf } from "../../database/values";
import { addDays, dayDate, dayId } from "../../editor/dates";
import { type StoredBlock, type StoredContent, summarize } from "../../editor/format";
import { isCounted, readItems } from "../../home/agenda";
import { isStarterRow, isStarterTask } from "../../samples/starter";
import { SHEET } from "../../sheet/model";
import type { Json, Page } from "../../store/types";
import { buildTemplate, LIBRARY } from "../../templates/library";
import { seedOf } from "../../templates/seed";
import { CHOICES, choosePaper, currentPaper, type InkId, INKS, type PaperId, PAPERS, type Style, STYLES } from "../../theme/look";
import { changeLook, lookOf } from "../../spaces/own";
import { type ModeChoice, readMode } from "../../theme/mode";
import { ToolError } from "../schema";
import { lineOf } from "../text";
import { contentOf, livePage, nameOf, openPage, PAGE_ID, putText, tool, type Change, type Tools, tracked, write } from "../tool";
import { parentFor } from "./pages";

const DAY = { type: "string", description: "Local date, 2026-12-25." } as const;
const isDay = (text: string) => /^\d{4}-\d\d-\d\d$/.test(text) && dayId(dayDate(text)) === text;
const MOST = 200;
const when = (time: number) => new Date(time).toISOString().slice(0, 16).replace("T", " ");

/** Sürümleri birbirinden ayırmaya yetecek kadarı. */
function glance(content: Json): string {
  try {
    const { text } = summarize(content as unknown as StoredContent);
    const line = text.replace(/\s+/g, " ").trim();
    return ` · ${text.length} characters${line && `, starts "${line.slice(0, 80)}${line.length > 80 ? "…" : ""}"`}`;
  } catch {
    return "";
  }
}

/** `sayfa#blok` yazıdaki yapılacak, yalnız `sayfa` veritabanı satırıdır. */
const TASK_ID = { type: "string", description: "Task id from list_tasks." } as const;

function findTodo(blocks: readonly StoredBlock[], id: string): StoredBlock | undefined {
  for (const block of blocks) {
    const found = block.id === id ? block : findTodo(block.children ?? [], id);
    if (found) return found;
  }
  return undefined;
}

/** Görevin satırı ve veritabanı. */
function taskRow(tools: Tools, id: string) {
  const row = openPage(tools, id);
  const database = row.parent === null ? undefined : tools.space.page(row.parent);
  if (database?.kind !== DATABASE) throw new ToolError(`"${row.title}" is not a task. Use an id from list_tasks.`);
  openPage(tools, database.id);
  return { row, database, fields: readFields(database.fields) };
}

export const moreTools = [
  tool<{ page_id?: string; include_done?: boolean }>({
    name: "list_tasks",
    group: "read",
    description: "List tasks: unfinished to-dos written in pages, and rows of databases that have a status or checkbox. Limit to one page or database with page_id. A task marked \"sample\" is an example that came with the app, not the user's own.",
    input: { type: "object", properties: { page_id: PAGE_ID, include_done: { type: "boolean", description: "Also list finished database rows." } } },
    run: async ({ page_id, include_done = false }, tools) => {
      const { space, backend, language } = tools;
      const only = page_id === undefined ? undefined : livePage(tools, page_id).id;
      await space.saver.flush();
      const blocks = (await backend.openTasks()).filter(({ host }) => (only ? host === only : space.isLive(host) && !space.inTemplate(host) && isCounted(space.page(host))));
      const rows = readItems(space).filter(({ done, database }) => done !== undefined && (include_done || !done) && (!only || database.id === only));
      const lines = [
        ...rows.map(({ row, database, date, done }) => {
          const day = date && textOf(row, date, language);
          return `- [${done ? "x" : " "}] ${nameOf(tools, row)}${day ? ` · ${day}` : ""} · in ${nameOf(tools, database)} (${isStarterRow(row) ? "sample, " : ""}task id: ${row.id})`;
        }),
        ...blocks.map((task) => `- [ ] ${task.text || "(empty)"} · in ${nameOf(tools, space.page(task.host))} (${isStarterTask(space, task) ? "sample, " : ""}task id: ${task.page}#${task.block})`),
      ];
      return { text: lines.length ? `${lines.slice(0, MOST).join("\n")}${lines.length > MOST ? `\n(${lines.length - MOST} more. Give a page_id to narrow it down.)` : ""}` : "No tasks." };
    },
  }),

  tool<{ task_id: string; done?: boolean; title?: string; date?: string }>({
    name: "set_task",
    group: "edit",
    description: "Mark a task done or not done, rename it, or change its date. Finishing a repeating task creates the next one.",
    input: {
      type: "object",
      properties: { task_id: TASK_ID, done: { type: "boolean" }, title: { type: "string", maxLength: 2000 }, date: { type: "string", description: 'Local date or date and time: 2026-12-25 or 2026-12-25T14:30. "" removes it. Only for tasks in a database.' } },
      required: ["task_id"],
    },
    about: async ({ task_id, done, title, date }, tools) => {
      const [page = "", block] = task_id.split("#");
      const name = block ? nameOf(tools, openPage(tools, page)) : nameOf(tools, taskRow(tools, page).row);
      const { t } = tools;
      return { title: t(done === undefined ? "did.task" : done ? "did.taskDone" : "did.taskOpen", { page: name }), detail: [title, date].filter(Boolean).join("\n") || undefined, ...(block && { change: await todoChange(tools, page, block, { done, title, date }) }) };
    },
    run: async ({ task_id, done, title, date }, tools, shown) => {
      const { commands } = tools;
      if (done === undefined && title === undefined && date === undefined) throw new ToolError("Nothing to change. Give done, title or date.");
      const [id = "", block] = task_id.split("#");
      if (block) return write(tools, shown ?? (await todoChange(tools, id, block, { done, title, date })));
      const { row, fields } = taskRow(tools, id);
      const field = fields.find(({ type }) => type === "date");
      if (date !== undefined && !field) throw new ToolError("This database has no date field.");
      if (date && !/^\d{4}-\d\d-\d\d(T\d\d:\d\d)?$/.test(date)) throw new ToolError("date must look like 2026-12-25 or 2026-12-25T14:30.");
      let next: string | undefined;
      const { undo } = tracked(tools, () => {
        if (title !== undefined) commands.renamePage(row.id, title);
        if (date !== undefined) {
          const old = (row.props as Record<string, Json> | null)?.[field!.id] as DateValue | undefined;
          const { end: _, ...kept } = old ?? ({} as DateValue);
          commands.setValue(row.id, field!.id, date ? ({ ...kept, start: date } as Value) : undefined);
        }
        if (done !== undefined) next = commands.setDone(row.id, done);
      });
      return { text: `Task updated.${next ? ` The next one was created (task id: ${next}).` : ""}`, page: row.id, undo };
    },
  }),

  tool<{ from?: string; to?: string }>({
    name: "list_schedule",
    group: "read",
    description: "List what is on the calendar between two days: dated database rows and events of subscribed calendars. Default: the next 7 days. An entry marked \"sample\" is an example that came with the app, not the user's own.",
    input: { type: "object", properties: { from: DAY, to: DAY } },
    run: ({ from = dayId(new Date()), to }, tools) => {
      if (!isDay(from)) throw new ToolError("from must look like 2026-12-25.");
      const until = to ?? dayId(addDays(dayDate(from), 7));
      if (!isDay(until) || until < from) throw new ToolError("to must be a day like 2026-12-31, not before from.");
      if (until > dayId(addDays(dayDate(from), 366))) throw new ToolError("Ask for at most one year at a time.");
      const entries: [string, string][] = tools.calendars.between(from, until).map(({ start, end, title, place, calendar }) => [start, `${title}${place ? ` @ ${place}` : ""}${end && end !== start ? ` (until ${end})` : ""} · calendar ${calendar.name}`]);
      for (const { row, database, value, done } of readItems(tools.space)) {
        if (!value) continue;
        const line = `${nameOf(tools, row)}${done === undefined ? "" : done ? " · done" : " · not done"} · in ${nameOf(tools, database)} (${isStarterRow(row) ? "sample, " : ""}id: ${row.id})`;
        let turn: DateValue | undefined = value;
        // Tekrar eden kayıt, istenen günlerin içindeki her seferiyle yazılır.
        for (let i = 0; turn && i < 400 && turn.start.slice(0, 10) <= until; i++) {
          if ((turn.end ?? turn.start).slice(0, 10) >= from) entries.push([turn.start, `${line}${turn.end ? ` (until ${turn.end})` : ""}`]);
          if (!turn.repeat) break;
          const day = turn.start.slice(0, 10) < from ? dayDate(from) : addDays(dayDate(turn.start.slice(0, 10)), 1);
          const following: DateValue = nextDate(turn, turn.repeat, day);
          turn = following.start > turn.start ? { ...following, repeat: turn.repeat } : undefined;
        }
      }
      entries.sort(([a], [b]) => a.localeCompare(b));
      return { text: entries.length ? entries.slice(0, MOST).map(([start, line]) => `- ${start.replace("T", " ")}  ${line}`).join("\n") + (entries.length > MOST ? `\n(${entries.length - MOST} more. Ask for fewer days.)` : "") : `Nothing between ${from} and ${until}.` };
    },
  }),

  tool<{ page_id: string }>({
    name: "read_comments",
    group: "read",
    description: "Read the margin notes (comments) of a page and their replies.",
    input: { type: "object", properties: { page_id: PAGE_ID }, required: ["page_id"] },
    run: async ({ page_id }, tools) => {
      const page = livePage(tools, page_id);
      await tools.notes.open(page.id);
      const lines = tools.notes.threads(page.id).flatMap(({ note, replies }) => [
        `- ${note.anchor?.quote ? `on "${note.anchor.quote}": ` : ""}${note.text} (comment id: ${note.id}, ${when(note.created_at)} UTC${note.resolved_at === null ? "" : ", resolved"})`,
        ...replies.map((reply) => `    - ${reply.text} (${when(reply.created_at)} UTC)`),
      ]);
      return { text: lines.join("\n") || "No comments on this page." };
    },
  }),

  tool<{ page_id: string; text: string; block_id?: string; reply_to?: string }>({
    name: "add_comment",
    group: "create",
    description: "Add a margin note to a page, to one block, or as a reply to another comment.",
    input: { type: "object", properties: { page_id: PAGE_ID, text: { type: "string", maxLength: 10_000 }, block_id: { type: "string", description: "Block id from read_blocks." }, reply_to: { type: "string", description: "Comment id from read_comments." } }, required: ["page_id", "text"] },
    about: ({ page_id, text }, tools) => ({ title: tools.t("did.comment", { page: nameOf(tools, livePage(tools, page_id)) }), detail: text }),
    run: async ({ page_id, text, block_id, reply_to }, tools) => {
      const { notes } = tools;
      const page = livePage(tools, page_id);
      if (!text.trim()) throw new ToolError("text is empty.");
      await notes.open(page.id);
      if (reply_to !== undefined && !notes.threads(page.id).some(({ note }) => note.id === reply_to)) throw new ToolError("reply_to is not a comment on this page. Use read_comments.");
      if (block_id !== undefined && !findTodo((await contentOf(tools, page.id)).blocks ?? [], block_id)) throw new ToolError("block_id is not in this page. Use read_blocks.");
      const id = notes.add(page.id, text.trim(), { parent: reply_to ?? null, anchor: block_id && !reply_to ? { block: block_id } : null });
      return { text: `Comment added (comment id: ${id}).`, page: page.id, undo: () => void notes.remove(page.id, id) };
    },
  }),

  tool<{ page_id: string }>({
    name: "page_history",
    group: "read",
    description: "List the saved older versions of a page, newest first, with how long each one is and how it starts.",
    input: { type: "object", properties: { page_id: PAGE_ID }, required: ["page_id"] },
    run: async ({ page_id }, tools) => {
      const page = livePage(tools, page_id);
      await tools.space.saver.flush();
      const versions = (await tools.backend.versions(page.id)).sort((a, b) => b.created_at - a.created_at);
      return { text: versions.map(({ id, created_at, title, content }) => `- ${new Date(created_at).toISOString().slice(0, 19).replace("T", " ")} UTC · ${title}${glance(content)} (version id: ${id})`).join("\n") || "No older versions yet." };
    },
  }),

  tool<{ page_id: string; version_id: string }>({
    name: "restore_version",
    group: "edit",
    description: "Put an older version of a page back. The current content is kept in the history.",
    input: { type: "object", properties: { page_id: PAGE_ID, version_id: { type: "string", description: "Version id from page_history." } }, required: ["page_id", "version_id"] },
    about: async ({ page_id, version_id }, tools) => {
      const page = openPage(tools, page_id);
      return { title: tools.t("did.version", { page: nameOf(tools, page) }), ...(page.kind === "page" && { change: await versionChange(tools, page, version_id) }) };
    },
    run: async ({ page_id, version_id }, tools, shown) => {
      const { space, boards, books } = tools;
      const page = openPage(tools, page_id);
      if (page.kind === "page") return write(tools, shown ?? (await versionChange(tools, page, version_id)));
      const version = await versionOf(tools, page, version_id);
      if (page.kind === DATABASE) return { text: `Restored "${page.title}".`, page: page.id, undo: await putText(tools, page.id, version.content as never) };
      const opened = page.kind === BOARD ? boards : page.kind === SHEET ? books : undefined;
      if (!opened) throw new ToolError(`The history of a ${page.kind} page can only be restored in Mindfern.`);
      const before = await space.content(page.id);
      await space.keepVersion(page.id);
      await opened.replace(page.id, version.content);
      return { text: `Restored "${page.title}".`, page: page.id, undo: () => opened.replace(page.id, before) };
    },
  }),

  tool<Record<string, never>>({
    name: "list_templates",
    group: "read",
    description: "List the built-in templates and the ones the user saved.",
    input: { type: "object", properties: {} },
    run: (_, tools) => {
      const at = tools.language === "tr" ? 0 : 1;
      const own = tools.space.templates().map((page) => `- ${nameOf(tools, page)} (template id: ${page.id}, saved by the user)`);
      return { text: [...own, ...LIBRARY.map(({ id, name, about }) => `- ${name[at]}: ${about[at]} (template id: ${id})`)].join("\n") };
    },
  }),

  tool<{ template_id: string; title?: string; parent_id?: string }>({
    name: "use_template",
    group: "create",
    description: "Create a page from a template.",
    input: { type: "object", properties: { template_id: { type: "string", description: "From list_templates." }, title: { type: "string", maxLength: 500 }, parent_id: { type: "string", description: "Page to put it in. Without it: the top level." } }, required: ["template_id"] },
    about: ({ template_id, title, parent_id }, tools) => {
      parentFor(tools, parent_id);
      return { title: tools.t("did.template", { page: templateName(tools, template_id) }), detail: title };
    },
    run: async ({ template_id, title, parent_id }, tools) => {
      const { space, commands, language } = tools;
      templateName(tools, template_id);
      const built = LIBRARY.find(({ id }) => id === template_id);
      const seed = built ? buildTemplate(built, language === "tr") : await seedOf(space, template_id);
      const id = commands.plant(seed, { parent: parentFor(tools, parent_id), ...(title !== undefined && { title }) });
      const inside = space.below(id).slice(0, 20).map((page) => `- ${lineOf(tools, page)}`);
      return { text: [`Created "${nameOf(tools, space.page(id))}" (id: ${id}).`, ...inside].join("\n"), page: id, undo: () => space.isLive(id) && commands.trashPage(id) && true };
    },
  }),

  tool<{ page_id?: string; action?: "start" | "next" | "previous" | "go" | "auto" | "stop"; slide?: number; seconds?: number }>({
    name: "present",
    group: "read",
    description: "Start a full-screen presentation of a text page on the user's screen, or control the one that is open. Only when the user asks for it.",
    input: {
      type: "object",
      properties: {
        page_id: { ...PAGE_ID, description: "For start: the page to present." },
        action: { type: "string", enum: ["start", "next", "previous", "go", "auto", "stop"], description: "Default: start." },
        slide: { type: "integer", minimum: 0, description: "For go: slide number; 0 is the cover." },
        seconds: { type: "integer", minimum: 0, maximum: 60, description: "For auto: seconds per slide; 0 turns it off." },
      },
    },
    run: ({ page_id, action = "start", slide, seconds }, tools) => {
      if (action !== "start") {
        if (action === "go" && slide === undefined) throw new ToolError("go needs slide.");
        if (action === "auto" && seconds === undefined) throw new ToolError("auto needs seconds.");
        const asked = { next: { by: 1 }, previous: { by: -1 }, go: { to: slide }, auto: { seconds }, stop: { stop: true as const } }[action];
        if (!tools.shell.control(asked)) throw new ToolError("No presentation is open.");
        return { text: "Done." };
      }
      if (page_id === undefined) throw new ToolError("start needs page_id.");
      const page = livePage(tools, page_id);
      if (page.kind !== "page") throw new ToolError("Only text pages can be presented.");
      tools.shell.present(page.id);
      return { text: `Presenting "${page.title}".` };
    },
  }),

  tool<{ mode?: ModeChoice; design?: Style; paper?: PaperId; accent?: InkId; text_size?: (typeof CHOICES)["size"][number] }>({
    name: "change_look",
    group: "edit",
    description: "Change how Mindfern looks: light or dark, design (herbarium: book-like and quiet; canopy: bold green; airy: light, roomy sheet on a soft ground), color set, accent color and text size. Design, color set and accent change only the open workspace. Only when the user asks for it.",
    input: { type: "object", properties: { mode: { type: "string", enum: ["light", "dark", "system"] }, design: { type: "string", enum: [...STYLES] }, paper: { type: "string", enum: [...PAPERS] }, accent: { type: "string", enum: INKS }, text_size: { type: "string", enum: CHOICES.size } } },
    about: ({ mode, design, paper, accent, text_size }, tools) => ({ title: tools.t("did.look"), detail: [mode, design, paper, accent, text_size].filter(Boolean).join(", ") || undefined }),
    run: ({ mode, design, paper, accent, text_size }, { space }) => {
      if (!mode && !design && !paper && !accent && !text_size) throw new ToolError("Nothing to change. Give mode, design, paper, accent or text_size.");
      const before = { mode: readMode(space.setting("mode")), look: lookOf(space) };
      const now = document.documentElement.dataset.mode === "dark" ? "dark" : "light";
      const next = mode ?? before.mode;
      if (mode) space.putSetting("mode", mode);
      const undo = changeLook(space, { ...(design && { style: design }), ...(paper && choosePaper(before.look, next === "system" ? now : next, paper)), ...(accent && { ink: accent }), ...(text_size && { size: text_size }) });
      const said = ({ mode: one, look }: typeof before) => `mode ${one}, design ${look.style}, paper ${currentPaper(look, one === "system" ? now : one)}, accent ${look.ink ?? "default"}, text size ${look.size}`;
      return {
        text: `Changed. Now: ${said({ mode: readMode(space.setting("mode")), look: lookOf(space) })}. Before: ${said(before)}.`,
        undo: () => {
          if (mode) space.putSetting("mode", before.mode);
          undo();
        },
      };
    },
  }),
];

function templateName({ space, language, t }: Tools, id: string): string {
  const built = LIBRARY.find((each) => each.id === id);
  if (built) return built.name[language === "tr" ? 0 : 1];
  const own = space.templates().find((page) => page.id === id);
  if (!own) throw new ToolError("No such template. Use list_templates.");
  return nameOf({ t }, own);
}

/** Sayfanın içindeki yapılacakta istenen değişiklik. */
async function todoChange(tools: Tools, id: string, block: string, { done, title, date }: { done?: boolean; title?: string; date?: string }): Promise<Change> {
  // Eşzamanlı bloğun içindeki yapılacak, kendi içeriğinde durur.
  const page = tools.space.page(id);
  if (!page || page.trashed_at !== null || page.locked) openPage(tools, id);
  if (done === undefined && title === undefined && date === undefined) throw new ToolError("Nothing to change. Give done, title or date.");
  if (date !== undefined) throw new ToolError("A to-do inside a page has no date field. Write the date into its title.");
  const before = await contentOf(tools, id);
  const after = structuredClone(before);
  const found = findTodo(after.blocks, block);
  if (found?.type !== "todo") throw new ToolError("This to-do no longer exists. Use list_tasks again.");
  if (title !== undefined) found.content = [{ text: title }];
  if (done !== undefined) {
    const { done: _, ...rest } = found.props ?? {};
    found.props = done ? { ...rest, done } : rest;
  }
  return { page: id, before, after, said: "Task updated." };
}

async function versionOf({ space, backend }: Tools, page: Page, id: string) {
  await space.saver.flush();
  const version = (await backend.versions(page.id)).find((each) => each.id === id);
  if (!version) throw new ToolError("No such version. Use page_history.");
  return version;
}

const versionChange = async (tools: Tools, page: Page, id: string): Promise<Change> => {
  const { content } = await versionOf(tools, page, id);
  return { page: page.id, before: await contentOf(tools, page.id), after: (content as unknown as StoredContent | null) ?? { v: 1, blocks: [] }, said: `Restored "${page.title}".` };
};
