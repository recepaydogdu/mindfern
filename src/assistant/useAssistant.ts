import { useEffect, useMemo, useRef } from "react";
import type { StoredBlock, StoredContent } from "../editor/format";
import type { Gate } from "../mcp/gate";
import { ToolError } from "../mcp/schema";
import { blocksFrom, blocksText } from "../mcp/text";
import { contentOf, putText, tool, type Tools } from "../mcp/tool";
import { Plugs } from "../plugs/plugs";
import type { backend } from "../store/backend";
import type { ToastMessage } from "../ui/Toast";
import { Assistant } from "./chat";
import type { AssistantHost } from "./host";
import { LocalModels } from "./models";
import { Routines } from "./routines";
import { writeSettings } from "./settings";

interface Needs extends Tools {
  machine: (typeof backend)["assistant"];
  plugMachine: (typeof backend)["plugs"];
  gate: Gate;
  say: (toast: ToastMessage) => void;
  /** Paneli gösterir. */
  show: () => void;
  settings: () => void;
  openUrl: (url: string) => Promise<void>;
  openPage: (id: string) => void;
  /** Günün sayfası; yoksa oluşturulur. */
  today: () => Promise<string>;
}

const MINUTE = 60_000;

/** Asistanı uygulamanın geri kalanına bağlar. */
export function useAssistant(needs: Needs) {
  const latest = useRef(needs);
  latest.current = needs;
  const made = useMemo(() => {
    const { machine, gate } = latest.current;
    const assistant = new Assistant(machine, gate, () => latest.current);
    const models = new LocalModels(machine);
    const openLink = tool<{ url: string }>({
      name: "open_link",
      group: "read",
      // Adres bir nottan ya da modelden gelebilir; gidilecek yeri kullanıcı görür ve onaylar.
      asks: true,
      description: "Open a web address in the user's browser. Only when the user asks for it.",
      input: { type: "object", properties: { url: { type: "string", maxLength: 2000 } }, required: ["url"] },
      about: ({ url }, { t }) => ({ title: t("did.link"), detail: url }),
      run: async ({ url }) => {
        if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new ToolError("Only http and https addresses can be opened.");
        await latest.current.openUrl(url);
        return { text: "Opened." };
      },
    });
    const plugs = new Plugs(latest.current.plugMachine, () => latest.current);
    assistant.more = () => [openLink, ...plugs.tools()];
    assistant.prepare = () => plugs.wake();
    assistant.onStop = plugs.stop;
    const routines = new Routines(() => ({
      ...latest.current,
      assistant,
      done: (name, page) => latest.current.say({ text: latest.current.t("routine.done", { name }), action: { label: latest.current.t("capture.open"), run: () => latest.current.openPage(page) } }),
      failed: (name, problem) => latest.current.say({ text: `${name}: ${latest.current.t(`assistant.problem.${problem}`)}`, action: { label: latest.current.t("assistant.settings"), run: () => latest.current.settings() } }),
    }));
    const blocks = (markdown: string) => blocksFrom(latest.current, markdown);
    const change = (commands: ReturnType<AssistantHost["commands"]>) => writeSettings(latest.current.space, { commands: [...commands] });
    const host: AssistantHost = {
      ask: (quote, opening) => {
        assistant.setQuote(quote || undefined);
        if (opening) assistant.setOpening(opening);
        latest.current.show();
      },
      send: (text) => {
        latest.current.show();
        if (assistant.isBusy()) return;
        assistant.open(undefined);
        void assistant.send(text, { page: pageNow() });
      },
      write: (system, text, stopper, onText) => assistant.write(system, text, stopper, onText),
      text: (list) => blocksText(latest.current, list),
      blocks,
      commands: () => assistant.settings.commands,
      saveCommand: (name, prompt) => change([...assistant.settings.commands, { id: crypto.randomUUID(), name, prompt }]),
      removeCommand: (id) => change(assistant.settings.commands.filter((each) => each.id !== id)),
      settings: () => latest.current.settings(),
    };
    let pageNow: () => string | undefined = () => undefined;
    return {
      assistant,
      models,
      routines,
      plugs,
      host,
      blocks,
      /** Sorunun hangi sayfa için sorulduğunu bilmek için. */
      setPage: (page: () => string | undefined) => (pageNow = page),
      /** Yanıtı sayfanın sonuna ekler; geri alınabilir. */
      add: async (page: string, text: string | StoredBlock[]) => {
        const { space, say, t } = latest.current;
        try {
          const content = await contentOf(latest.current, page);
          const undo = await putText(latest.current, page, { v: 1, blocks: [...content.blocks, ...(typeof text === "string" ? blocks(text) : text)] });
          say({ text: t("assistant.added", { title: space.page(page)?.title || t("page.untitled") }), action: { label: t("action.undo"), run: () => void undo().then((done) => done || latest.current.say({ text: t("mcp.stuck") })) } });
        } catch (error) {
          console.error("Yanıt sayfaya eklenemedi", error);
          say({ text: t("assistant.addFailed") });
        }
      },
      /** Yanıttan yeni sayfa yapar; ilk satırı başlıksa sayfanın adı olur. */
      newPage: (title: string, markdown: string): string => {
        const { commands, space, newLook } = latest.current;
        const all = blocks(markdown);
        const [first] = all;
        const heading = first?.type === "heading" ? (first.content ?? []).map((item) => ("text" in item ? item.text : "")).join("").trim() : "";
        const id = commands.createPage({ title: heading || title, ...newLook() });
        space.putContent(id, { v: 1, blocks: heading ? all.slice(1) : all } satisfies StoredContent as never);
        return id;
      },
    };
  }, []);
  useEffect(() => {
    // Açılışta notlar ve model hazır olmadan başlamasın diye ilk bakış bir dakika sonradır.
    const timer = setInterval(() => made.routines.tick(), MINUTE);
    return () => clearInterval(timer);
  }, [made]);
  return made;
}
