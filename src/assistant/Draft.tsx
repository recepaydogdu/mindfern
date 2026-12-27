import "./assistant.css";
import { ArrowBendDownLeft, ArrowClockwise, ArrowsInLineHorizontal, ArrowsOutLineHorizontal, ChatTeardropText, Check, ListChecks, MagicWand, PencilSimple, Plus, PlusMinus, Table, TextAlignLeft, TextAa, Translate as TranslateIcon, X } from "@phosphor-icons/react";
import { use, useEffect, useMemo, useRef, useState } from "react";
import { Popover } from "../editor/Popover";
import type { StoredBlock } from "../editor/format";
import type { Editor } from "../editor/schema";
import { fromStored, toStored } from "../editor/format";
import { HostContext } from "../editor/host";
import { LanguageContext, type MessageKey, useTranslate } from "../i18n";
import { NoteField } from "../notes/NoteThread";
import type { Json } from "../store/types";
import { type Anchor, Menu, type MenuItem } from "../ui/Menu";
import { asProblem, AssistantError, type Problem, Stopper } from "./chat";
import { align } from "../mcp/align";
import { Comparison } from "../mcp/Comparison";
import { rowsOf } from "../mcp/difference";
import { same } from "../store/merge";
import { Formatted } from "./Formatted";
import type { AssistantHost } from "./host";
import { clean, composePrompt, continuePrompt, isPlain, LANGUAGE_CODES, LANGUAGES, RECORDING_TASK, replaced, type Rewrite, REWRITE_SYSTEM, rewriteAsk, rewriteLabel, rewritePrompt, REWRITES, sliceInline, SUMMARY_TASK, translateAsk, WRITE_SYSTEM } from "./rewrite";

/** Asistanın değiştireceği yer: seçili bloklar ya da bir satırın seçili bölümü. */
export interface Selected {
  blocks: StoredBlock[];
  part?: { from: number; to: number };
}
type WriteKind = "continue" | "compose" | "summary" | "recording";
export type DraftJob = { anchor: Anchor } & ({ name: "rewrite"; selected: Selected } | { name: Exclude<WriteKind, "recording">; after: string } | { name: "recording"; after: string; blocks: StoredBlock[] });

type Stage = { name: "menu" } | { name: "languages" } | { name: "ask" } | { name: "save"; title?: string } | { name: "write"; label: string; system: string; prompt: string };

const ICONS: Record<Rewrite, typeof MagicWand> = { improve: MagicWand, fix: TextAa, shorten: ArrowsInLineHorizontal, lengthen: ArrowsOutLineHorizontal, simplify: ChatTeardropText, translate: TranslateIcon, summarize: TextAlignLeft, todos: ListChecks, table: Table };
/** Sayfanın sonundan modele verilen en çok harf. */
const BEFORE = 5000;

/** Editörde seçili olan. Satırın bir bölümü seçiliyse yeri de döner. */
export function selectedIn(editor: Editor, ids?: readonly string[]): Selected {
  const store = (blocks: unknown) => toStored(blocks as Parameters<typeof toStored>[0]).blocks;
  if (ids) return { blocks: store(ids.flatMap((id) => editor.getBlock(id) ?? [])) };
  const blocks = store(editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block]);
  const { $from, $to } = editor.prosemirrorState.selection;
  if (blocks.length !== 1 || !$from.sameParent($to) || !$from.parent.isTextblock || (!$from.parentOffset && $to.parentOffset === $to.parent.content.size)) return { blocks };
  const at = (to: number) => $from.parent.textBetween(0, to, "", "\ufffc").length;
  return { blocks, part: { from: at($from.parentOffset), to: at($to.parentOffset) } };
}

/** Yeniden yazma menüsü ve taslak kartı. Yazı, kullanıcı onaylamadan değişmez. */
export function Draft({ editor, job, onClose }: { editor: Editor; job: DraftJob; onClose: () => void }) {
  const t = useTranslate();
  const language = use(LanguageContext);
  const assistant = use(HostContext)?.assistant;
  const [stage, setStage] = useState<Stage | undefined>(() => (job.name === "rewrite" ? { name: "menu" } : job.name === "compose" ? { name: "ask" } : undefined));
  const [text, setText] = useState("");
  const [state, setState] = useState<"writing" | "done" | Problem>("writing");
  const [again, setAgain] = useState(0);
  const [differing, setDiffering] = useState(false);
  const names = useMemo(() => new Intl.DisplayNames(language, { type: "language" }), [language]);
  /** Menü önce kapanır, sonra seçileni yapar; sonraki adım varsa kart kapanmaz. */
  const next = useRef(false);
  const leave = () => queueMicrotask(() => (next.current ? (next.current = false) : onClose()));
  const go = (run: () => void) => () => {
    next.current = true;
    run();
  };
  const rewrite = (label: string, task: string) => setStage({ name: "write", label, system: REWRITE_SYSTEM, prompt: task });

  // Devam etme ve özet, sorulacak bir şey olmadığı için hemen başlar.
  useEffect(() => {
    if (job.name === "continue") setStage({ name: "write", label: t("write.continue"), system: WRITE_SYSTEM, prompt: "" });
    if (job.name === "recording") setStage({ name: "write", label: t("speech.summary"), system: REWRITE_SYSTEM, prompt: RECORDING_TASK });
    if (job.name === "summary") setStage({ name: "write", label: t("write.summary"), system: REWRITE_SYSTEM, prompt: SUMMARY_TASK });
  }, [job.name, t]);

  useEffect(() => {
    if (stage?.name !== "write" || !assistant) return;
    const stopper = new Stopper();
    setText("");
    setState("writing");
    const run = async () => {
      const page = async () => assistant.text(toStored(editor.document as never).blocks);
      let prompt: string;
      if (job.name === "rewrite") prompt = rewritePrompt(stage.prompt, await assistant.text(partOf(job.selected)));
      else if (job.name === "recording") prompt = rewritePrompt(stage.prompt, await assistant.text(job.blocks));
      else if (job.name === "summary") prompt = rewritePrompt(stage.prompt, await page());
      else if (job.name === "compose") prompt = composePrompt(stage.prompt, (await page()).slice(-BEFORE));
      else {
        const all = toStored(editor.document as never).blocks;
        const at = all.findIndex((block) => holds(block, job.after));
        prompt = continuePrompt((await assistant.text(all.slice(0, at + 1))).slice(-BEFORE));
      }
      return assistant.write(stage.system, prompt, stopper, (now) => stopper.stopped || setText(now));
    };
    run().then(
      (done) => {
        if (stopper.stopped) return;
        setText(clean(done));
        setState("done");
      },
      (error) => {
        if (stopper.stopped) return;
        if (!(error instanceof AssistantError)) console.error("Taslak yazılamadı", error);
        setState(asProblem(error).problem);
      },
    );
    return () => stopper.stop();
  }, [stage, again, assistant, editor, job]);

  if (!assistant || !stage) return null;
  if (stage.name === "menu") {
    const own = assistant.commands();
    const items: MenuItem[] = [
      { id: "free", icon: <PencilSimple />, label: t("rewrite.free"), run: go(() => setStage({ name: "ask" })) },
      "-",
      ...REWRITES.map((id): MenuItem => {
        const Icon = ICONS[id];
        const label = t(rewriteLabel(id));
        return { id, icon: <Icon />, label, run: go(() => (id === "translate" ? setStage({ name: "languages" }) : rewrite(label, rewriteAsk(id)))) };
      }),
      "-",
      ...own.map(({ id, name, prompt }): MenuItem => ({ id, icon: <MagicWand weight="fill" />, label: name, run: go(() => rewrite(name, prompt)) })),
      { id: "save", icon: <Plus />, label: t("rewrite.save"), run: go(() => setStage({ name: "save" })) },
    ];
    return <Menu key="menu" label={t("rewrite.title")} anchor={job.anchor} items={items} onClose={leave} />;
  }
  if (stage.name === "languages") {
    const items = LANGUAGES.map((name): MenuItem => ({ id: name, label: names.of(LANGUAGE_CODES[name]) ?? name, run: go(() => rewrite(t("rewrite.translate"), translateAsk(name))) }));
    return <Menu key="languages" label={t("rewrite.translate")} anchor={job.anchor} items={items} onClose={leave} />;
  }
  if (stage.name === "ask" || stage.name === "save") {
    const label: MessageKey = stage.name === "ask" ? (job.name === "compose" ? "write.what" : "rewrite.what") : stage.title === undefined ? "rewrite.name" : "rewrite.does";
    return (
      <Popover key="ask" label={t(label)} anchor={job.anchor} onClose={onClose}>
        <div className="note-new draft-ask">
          <h2>{t(label)}</h2>
          <NoteField
            key={label}
            autoFocus
            label={t(stage.name === "save" ? (stage.title === undefined ? "rewrite.nameExample" : "rewrite.doesExample") : job.name === "compose" ? "write.example" : "rewrite.example")}
            onSend={(written) => {
              if (stage.name === "ask") setStage({ name: "write", label: written, system: job.name === "compose" ? WRITE_SYSTEM : REWRITE_SYSTEM, prompt: written });
              else if (stage.title === undefined) setStage({ name: "save", title: written });
              else {
                assistant.saveCommand(stage.title, written);
                rewrite(stage.title, written);
              }
            }}
          />
        </div>
      </Popover>
    );
  }
  const done = state === "done";
  const place = (how: "replace" | "below") => {
    const result = assistant.blocks(text);
    if (!result.length) return;
    put(editor, job, result, how);
    onClose();
  };
  const canReplace = job.name === "rewrite" && isPlain(job.selected.blocks);
  return (
    <Popover key="write" label={stage.label} anchor={job.anchor} onClose={onClose}>
      <DraftText assistant={assistant} label={stage.label} text={text} writing={state === "writing"} {...(done && canReplace && differing && { selected: job.selected })} />
      {state !== "writing" && !done && (
        <p className="problem" role="alert">
          {t(`assistant.problem.${state}`)}
        </p>
      )}
      <div className="draft-actions">
        {done && canReplace && (
          <button type="button" className="button-main" autoFocus onClick={() => place("replace")}>
            <Check weight="bold" aria-hidden />
            {t("draft.replace")}
          </button>
        )}
        {done && (
          <button type="button" className={canReplace ? "button" : "button-main"} onClick={() => place("below")}>
            <ArrowBendDownLeft aria-hidden />
            {t(job.name === "rewrite" ? "draft.below" : "draft.insert")}
          </button>
        )}
        {done && canReplace && (
          <button type="button" className="button" onClick={() => setDiffering(!differing)}>
            <PlusMinus aria-hidden />
            {t(differing ? "draft.text" : "draft.diff")}
          </button>
        )}
        {state !== "writing" && (
          <button type="button" className="button" onClick={() => setAgain(again + 1)}>
            <ArrowClockwise aria-hidden />
            {t("assistant.retry")}
          </button>
        )}
        {state === "setup" && (
          <button type="button" className="button" onClick={() => (onClose(), assistant.settings())}>
            {t("assistant.settings")}
          </button>
        )}
        <button type="button" className="button" onClick={onClose}>
          <X aria-hidden />
          {t(state === "writing" ? "assistant.stop" : "dialog.cancel")}
        </button>
      </div>
    </Popover>
  );
}

function DraftText({ assistant, label, text, writing, selected }: { assistant: AssistantHost; label: string; text: string; writing: boolean; /** Verilirse taslak yerine, seçilen yere konunca neyin değişeceği görünür. */ selected?: Selected }) {
  const t = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const blocks = useMemo(() => assistant.blocks(clean(text)), [assistant, text]);
  const difference = useMemo(() => {
    if (!selected) return undefined;
    const after = align(selected.blocks, replaced(selected.blocks, blocks, selected.part));
    return { rows: rowsOf({ before: { v: 1, blocks: selected.blocks }, after: { v: 1, blocks: after } }, () => t("editor.insideLink")), untouched: same(selected.blocks, after) };
  }, [selected, blocks, t]);
  useEffect(() => {
    if (writing && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [writing, text]);
  return (
    <div className="draft">
      <h2>
        <MagicWand weight="fill" aria-hidden />
        {label}
      </h2>
      <div ref={box} className={difference ? "draft-text" : "draft-text formatted"} tabIndex={0} role="group" aria-label={t("draft.text")}>
        {difference ? <Comparison {...difference} title={() => t("editor.insideLink")} /> : <Formatted blocks={blocks} titleOf={() => t("editor.insideLink")} onPage={() => {}} onUrl={() => {}} />}
        {writing && <span className="chat-wave" role="img" aria-label={t("assistant.working")} />}
      </div>
    </div>
  );
}

const holds = ({ id, children }: StoredBlock, wanted: string): boolean => id === wanted || !!children?.some((child) => holds(child, wanted));

const partOf = ({ blocks, part }: Selected): StoredBlock[] => (part && blocks[0] ? [{ id: blocks[0].id, type: "text", content: sliceInline(blocks[0].content ?? [], part.from, part.to) }] : blocks);

/** Taslağı tek adımda geri alınabilecek biçimde sayfaya koyar. */
function put(editor: Editor, job: DraftJob, result: StoredBlock[], how: "replace" | "below") {
  const made = (blocks: StoredBlock[]) => fromStored({ v: 1, blocks } as unknown as Json) as unknown as Parameters<Editor["insertBlocks"]>[0];
  editor.transact(() => {
    if (job.name === "rewrite") {
      const ids = job.selected.blocks.map(({ id }) => id).filter((id) => editor.getBlock(id));
      if (!ids.length) return;
      if (how === "replace") editor.replaceBlocks(ids, made(replaced(job.selected.blocks, result, job.selected.part)));
      else editor.insertBlocks(made(result), ids.at(-1)!, "after");
      return;
    }
    const at = editor.getBlock(job.after);
    if (!at) return;
    if (Array.isArray(at.content) && !at.content.length && !at.children.length) editor.replaceBlocks([at], made(result));
    else editor.insertBlocks(made(result), at, "after");
  });
}
