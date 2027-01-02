import { addRoutine, changeRoutine, isClock, MOST_ROUTINES, readBrain, readRoutines, type Routine, TODAY, writeRoutines } from "../../assistant/schedule";
import { ToolError } from "../schema";
import { readText } from "../text";
import { livePage, nameOf, tool } from "../tool";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const lineOf = ({ id, name, prompt, days, time, on }: Routine) => `- "${name}" (id: ${id}) · ${days.length === 7 ? "every day" : days.map((day) => DAYS[day]).join(", ")} at ${time} · ${on ? "on" : "off"}\n  Task: ${prompt}`;

export const routineTools = [
  tool<Record<string, never>>({
    name: "read_brain",
    group: "read",
    description: "Read the user's \"second brain\": one page that sums up who they are, their projects, people and open questions. Useful before advising them.",
    input: { type: "object" },
    run: async (_, tools) => {
      const { page } = readBrain(tools.space);
      if (!page || !tools.space.isLive(page)) return { text: "It is not set up yet. The user can set it up in Settings > Assistant. Until then, look with search_notes." };
      const found = tools.space.page(page)!;
      return { text: `"${nameOf(tools, found)}" (id: ${page}):\n${(await readText(tools, found)) || "(empty)"}` };
    },
  }),

  tool<Record<string, never>>({
    name: "list_routines",
    group: "read",
    description: "List the tasks Mindfern's own assistant runs on a schedule.",
    input: { type: "object" },
    run: (_, { space }) => ({ text: readRoutines(space).map(lineOf).join("\n") || "There are no scheduled tasks." }),
  }),

  tool<{ routine_id?: string; name?: string; prompt?: string; days?: (typeof DAYS)[number][]; time?: string; on?: boolean; page_id?: string; append?: boolean; remove?: boolean }>({
    name: "set_routine",
    group: "edit",
    // Kendiliğinden tekrarlanacak iş her seferinde sorulur.
    asks: true,
    description: "Create a scheduled task for Mindfern's own assistant, or change or remove one with routine_id. At that time the assistant reads the notes and saves its answer as a new page. It can only read, and only runs while the app is open.",
    input: {
      type: "object",
      properties: {
        routine_id: { type: "string", description: "Id from list_routines, to change an existing one." },
        name: { type: "string", maxLength: 80 },
        prompt: { type: "string", maxLength: 4000, description: "What to do, in the user's language." },
        days: { type: "array", items: { type: "string", enum: DAYS }, minItems: 1, maxItems: 7, description: "Default: every day." },
        time: { type: "string", description: "Local time, 24-hour: 08:00." },
        on: { type: "boolean" },
        page_id: { type: "string", description: "Text page to save the results under. Default: a page of its own. \"today\" writes at the end of that day's daily page." },
        append: { type: "boolean", description: "Write at the end of page_id instead of a new page under it." },
        remove: { type: "boolean", description: "Delete the task given with routine_id. Pages it wrote stay." },
      },
    },
    about: ({ routine_id, name, prompt, days, time, on, remove }, { space, t, language }) => {
      const old = readRoutines(space).find(({ id }) => id === routine_id);
      if (remove) return { title: t("routine.removeAsk", { name: old?.name ?? "" }), detail: old?.prompt };
      const names = days?.map((day) => new Date(2026, 1, 1 + DAYS.indexOf(day)).toLocaleDateString(language, { weekday: "short" }));
      return {
        title: t("did.routine", { name: name ?? old?.name ?? "" }),
        detail: [names?.join(", "), time, prompt, on !== undefined && t(on ? "routine.turnOn" : "routine.turnOff")].filter(Boolean).join("\n"),
      };
    },
    run: ({ routine_id, name, prompt, days, time, on, page_id, append, remove }, tools) => {
      const { space } = tools;
      if (time !== undefined && !isClock(time)) throw new ToolError("time must look like 08:00.");
      if (page_id !== undefined && page_id !== TODAY && livePage(tools, page_id).kind !== "page") throw new ToolError("Results can only be saved under a text page.");
      const all = readRoutines(space);
      const chosen = days && [...new Set(days.map((day) => DAYS.indexOf(day)))].sort();
      const page = page_id === undefined ? undefined : page_id === TODAY ? TODAY : livePage(tools, page_id).id;
      const undo = () => writeRoutines(space, all);
      if (routine_id === undefined) {
        if (!name?.trim() || !prompt?.trim() || !time) throw new ToolError("A new task needs name, prompt and time.");
        if (all.length >= MOST_ROUTINES) throw new ToolError(`There can be at most ${MOST_ROUTINES} scheduled tasks.`);
        const made = addRoutine(space, { name: name.trim(), prompt: prompt.trim(), days: chosen ?? [0, 1, 2, 3, 4, 5, 6], time, page, ...(append && page && page !== TODAY && { end: true }) }, on ?? true);
        return { text: `Created.\n${lineOf(made)}`, undo };
      }
      if (!all.some(({ id }) => id === routine_id)) throw new ToolError("No such scheduled task. Use list_routines.");
      if (remove) {
        writeRoutines(space, all.filter(({ id }) => id !== routine_id));
        return { text: "Removed.", undo };
      }
      // Saati değişen ya da açılan iş, bugün geçmiş saati için hemen çalışmaz.
      const moved = time !== undefined || chosen !== undefined || on === true;
      changeRoutine(space, routine_id, { ...(name?.trim() && { name: name.trim() }), ...(prompt?.trim() && { prompt: prompt.trim() }), ...(chosen && { days: chosen }), ...(time && { time }), ...(on !== undefined && { on }), ...(page && { page, end: undefined }), ...(append !== undefined && { end: append || undefined }), ...(moved && { since: Date.now() }) });
      return { text: `Changed.\n${lineOf(readRoutines(space).find(({ id }) => id === routine_id)!)}`, undo };
    },
  }),
];
