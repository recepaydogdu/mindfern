import { useMemo, useRef } from "react";
import type { StoredContent } from "../editor/format";
import type { Gate } from "../mcp/gate";
import { blocksFrom, blocksText } from "../mcp/text";
import { contentOf, putText, type Tools } from "../mcp/tool";
import type { backend } from "../store/backend";
import type { ToastMessage } from "../ui/Toast";
import { Assistant } from "./chat";
import type { AssistantHost } from "./host";
import { LocalModels } from "./models";
import { writeSettings } from "./settings";

interface Needs extends Tools {
  machine: (typeof backend)["assistant"];
  gate: Gate;
  say: (toast: ToastMessage) => void;
  /** Paneli gösterir. */
  show: () => void;
  settings: () => void;
}

/** Asistanı uygulamanın geri kalanına bağlar. */
export function useAssistant(needs: Needs) {
  const latest = useRef(needs);
  latest.current = needs;
  return useMemo(() => {
    const { machine, gate } = latest.current;
    const assistant = new Assistant(machine, gate, () => latest.current);
    const models = new LocalModels(machine);
    const blocks = (markdown: string) => blocksFrom(latest.current, markdown);
    const change = (commands: ReturnType<AssistantHost["commands"]>) => writeSettings(latest.current.space, { commands: [...commands] });
    const host: AssistantHost = {
      ask: (quote) => {
        assistant.setQuote(quote || undefined);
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
      host,
      blocks,
      /** Sorunun hangi sayfa için sorulduğunu bilmek için. */
      setPage: (page: () => string | undefined) => (pageNow = page),
      /** Yanıtı sayfanın sonuna ekler; geri alınabilir. */
      add: async (page: string, markdown: string) => {
        const { space, say, t } = latest.current;
        try {
          const content = await contentOf(latest.current, page);
          const undo = await putText(latest.current, page, { v: 1, blocks: [...content.blocks, ...blocks(markdown)] });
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
}
