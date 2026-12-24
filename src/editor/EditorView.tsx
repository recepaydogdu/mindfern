import "@blocknote/core/style.css";
import "@blocknote/react/style.css";
import "./editor.css";
import { SideMenuExtension, SuggestionMenu } from "@blocknote/core/extensions";
import { BlockNoteViewRaw, SideMenuController, useExtension, useExtensionState } from "@blocknote/react";
import { ArrowsClockwise, Copy, DotsSixVertical, LinkSimple, PaintBucket, Plus, Trash } from "@phosphor-icons/react";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { LanguageContext, useTranslate } from "../i18n";
import type { Page } from "../store/types";
import { Layer } from "../ui/Layer";
import { type Anchor, Menu, type MenuItem, usePlace } from "../ui/Menu";
import { colorBlocks, convertBlocks, duplicateBlocks, kindOf, targetBlocks, TEXT_KINDS } from "./blocks";
import { ColorChoices } from "./ColorChoices";
import type { Documents } from "./documents";
import { FindBar } from "./FindBar";
import { pageLink, UnreadableContent } from "./format";
import { type Editor, type EditorBlockOf, type EditorHost, HostContext } from "./schema";
import { Suggestions } from "./suggest";
import { Toolbars } from "./toolbar";

type Overlay = { name: "block" | "kind" | "color"; blocks: EditorBlockOf[]; anchor: Anchor };

export interface EditorViewProps {
  documents: Documents;
  page: Page;
  editable: boolean;
  spellcheck: boolean;
  /** Bağlanabilecek sayfalar, en son açılan önce. */
  linkable: () => Page[];
  host: Omit<EditorHost, "language">;
  /** Gidilecek blok; sayaç her istekte artar. */
  target?: { block: string; count: number };
  /** Sıfırdan farklı her yeni değerde sayfada bul açılır. */
  find: number;
  onFindClose: () => void;
  onCreatePage: (title: string) => string;
  /** Az önce açılan alt sayfaya, adı yazılsın diye başlığından girer. */
  onOpenNew: (id: string) => void;
  onCopy: (text: string, done: string) => void;
  /** Hazır olan editörü kabuğa verir; başlıktan geçiş ve geri alma bunu kullanır. */
  onReady: (editor: Editor | null) => void;
}

/** Sayfanın yazılan kısmı. İçerik okunana kadar yer tutar; okunamayan içeriğe dokunmaz. */
export function EditorView(props: EditorViewProps) {
  const t = useTranslate();
  const { documents, page, onReady } = props;
  const [state, setState] = useState<Editor | "slow" | "unreadable" | "failed">();
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let current = true;
    const slow = setTimeout(() => setState((now) => now ?? "slow"), 150);
    documents.open(page.id).then(
      (editor) => {
        if (!current) return;
        setState(editor);
        onReady(editor);
      },
      (error) => {
        console.error("İçerik açılamadı", error);
        if (current) setState(error instanceof UnreadableContent ? "unreadable" : "failed");
      },
    );
    return () => {
      current = false;
      clearTimeout(slow);
      onReady(null);
    };
  }, [documents, page.id, tries, onReady]);

  if (!state) return null;
  if (state === "slow") {
    return (
      <div className="skeleton editor-skeleton" aria-busy>
        {[96, 88, 93, 62].map((width) => (
          <span key={width} style={{ width: `${width}%` }} />
        ))}
      </div>
    );
  }
  if (state === "unreadable" || state === "failed") {
    return (
      <div className="editor-problem" role="alert">
        <p>{t(state === "unreadable" ? "editor.unreadable" : "editor.failed")}</p>
        <button
          type="button"
          className="button"
          onClick={() => {
            setState(undefined);
            setTries(tries + 1);
          }}
        >
          {t("error.retry")}
        </button>
      </div>
    );
  }
  return <OpenEditor {...props} editor={state} />;
}

function OpenEditor({
  editor,
  page,
  editable,
  spellcheck,
  linkable,
  host,
  target,
  find,
  onFindClose,
  onCreatePage,
  onOpenNew,
  onCopy,
}: EditorViewProps & { editor: Editor }) {
  const t = useTranslate();
  const language = useContext(LanguageContext);
  const [overlay, setOverlay] = useState<Overlay>();
  const context = useMemo(() => ({ ...host, language }), [host, language]);

  useEffect(() => {
    const field = editor.domElement;
    if (!field) return;
    field.spellcheck = spellcheck;
    field.setAttribute("aria-label", t("editor.label"));
  }, [editor, spellcheck, t]);
  // Çizgili kâğıtta ilk satır bir çizgiye oturur; başlık büyüyünce yeniden hesaplanır.
  useEffect(() => {
    const body = editor.domElement?.closest<HTMLElement>(".editor");
    const paper = body?.closest(".paper-scroll");
    const head = body?.parentElement?.querySelector(".page-head");
    if (!body || !paper || !head) return;
    const settle = () => {
      const top = head.getBoundingClientRect().bottom - paper.getBoundingClientRect().top + paper.scrollTop;
      body.style.setProperty("--head-end", `${top}px`);
    };
    const observer = new ResizeObserver(settle);
    observer.observe(head);
    observer.observe(paper);
    return () => observer.disconnect();
  }, [editor]);
  useEffect(() => {
    if (!target) return;
    const block = editor.domElement?.querySelector(`[data-node-type=blockOuter][data-id="${CSS.escape(target.block)}"]`);
    if (!block) return;
    block.scrollIntoView({ block: "center" });
    block.classList.add("flash");
    const timer = setTimeout(() => block.classList.remove("flash"), 1600);
    return () => clearTimeout(timer);
  }, [editor, target]);

  const sideMenu = useSideMenu(editor, (block, anchor) =>
    setOverlay({ name: "block", blocks: targetBlocks(editor, block), anchor }),
  );
  const close = () => setOverlay(undefined);
  const items = ({ blocks, anchor }: Overlay): MenuItem[] => {
    const texts = blocks.filter(kindOf);
    const styled = blocks.filter((block) => "textColor" in block.props);
    return [
      ...(texts.length
        ? [
            {
              id: "kind",
              icon: <ArrowsClockwise />,
              label: t("editor.turnIntoMore"),
              run: () => setOverlay({ name: "kind", blocks: texts, anchor }),
            },
          ]
        : []),
      ...(styled.length
        ? [
            {
              id: "color",
              icon: <PaintBucket />,
              label: t("editor.colorMore"),
              run: () => setOverlay({ name: "color", blocks: styled, anchor }),
            },
          ]
        : []),
      { id: "copy", icon: <Copy />, label: t("editor.duplicate"), run: () => duplicateBlocks(editor, blocks) },
      {
        id: "link",
        icon: <LinkSimple />,
        label: t("editor.blockLink"),
        run: () => onCopy(pageLink(page.id, blocks[0]!.id), t("editor.blockLinkCopied")),
      },
      "-",
      { id: "delete", icon: <Trash />, label: t("editor.delete"), danger: true, run: () => void editor.removeBlocks(blocks) },
    ];
  };

  return (
    <HostContext value={context}>
      {find > 0 && (
        <FindBar
          editor={editor}
          request={find}
          canReplace={editable}
          onClose={() => {
            onFindClose();
            editor.focus();
          }}
        />
      )}
      <BlockNoteViewRaw editor={editor} editable={editable} className="editor">
        {editable && (
          <>
            <Suggestions editor={editor} pages={linkable} onCreatePage={onCreatePage} onOpenNew={onOpenNew} />
            <Toolbars editor={editor} onCopied={() => onCopy("", t("page.linkCopied"))} />
            <SideMenuController
              sideMenu={sideMenu}
            />
          </>
        )}
      </BlockNoteViewRaw>
      {overlay && <Frozen editor={editor} />}
      {overlay?.name === "block" && (
        <Menu label={t("editor.blockMenu")} items={items(overlay)} anchor={overlay.anchor} onClose={close} />
      )}
      {overlay?.name === "kind" && (
        <Menu
          label={t("editor.turnInto")}
          anchor={overlay.anchor}
          items={TEXT_KINDS.map((kind) => ({
            id: kind.id,
            icon: <kind.Icon />,
            label: t(kind.label),
            checked: overlay.blocks.every((block) => kindOf(block) === kind),
            run: () => convertBlocks(editor, overlay.blocks, kind),
          }))}
          onClose={close}
        />
      )}
      {overlay?.name === "color" && <BlockColors editor={editor} overlay={overlay} onClose={close} />}
    </HostContext>
  );
}

/** Menü açıkken tutamaç başka bloğa kaymasın. */
function Frozen({ editor }: { editor: Editor }) {
  const side = useExtension(SideMenuExtension, { editor });
  useEffect(() => {
    side.freezeMenu();
    return () => side.unfreezeMenu({ restoreFocus: false });
  }, [side]);
  return null;
}

function BlockColors({ editor, overlay, onClose }: { editor: Editor; overlay: Overlay; onClose: () => void }) {
  const t = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const place = usePlace(box, overlay.anchor);
  const props = editor.getBlock(overlay.blocks[0]!.id)?.props as Record<string, string> | undefined;
  const [now, setNow] = useState({ textColor: props?.textColor, backgroundColor: props?.backgroundColor });
  const pick = (change: Partial<typeof now>) => {
    setNow({ ...now, ...change });
    colorBlocks(editor, overlay.blocks, change);
  };
  return (
    <Layer label={t("style.color")} className="menu" style={{ left: place.x, top: place.y }} onClose={onClose}>
      <div ref={box}>
        <ColorChoices
          text={now.textColor}
          background={now.backgroundColor}
          onText={(color) => pick({ textColor: color ?? "default" })}
          onBackground={(color) => pick({ backgroundColor: color ?? "default" })}
        />
      </div>
    </Layer>
  );
}

function useSideMenu(editor: Editor, onMenu: (block: string, anchor: Anchor) => void) {
  const [latest] = useState({ onMenu });
  latest.onMenu = onMenu;
  // Bileşen kimliği sabit kalmalı; değişirse sürükleme yarıda kesilir.
  return useState(() => () => <SideButtons editor={editor} onMenu={(...args) => latest.onMenu(...args)} />)[0];
}

function SideButtons({ editor, onMenu }: { editor: Editor; onMenu: (block: string, anchor: Anchor) => void }) {
  const t = useTranslate();
  const side = useExtension(SideMenuExtension, { editor });
  const suggest = useExtension(SuggestionMenu, { editor });
  const id = useExtensionState(SideMenuExtension, { editor, selector: (state) => state?.blockId });
  if (id === undefined) return null;
  const add = () => {
    const block = editor.getBlock(id);
    if (!block) return;
    const empty = Array.isArray(block.content) && block.content.length === 0;
    editor.setTextCursorPosition(empty ? block : editor.insertBlocks([{ type: "paragraph" }], block, "after")[0]!);
    suggest.openSuggestionMenu("/");
  };
  return (
    <div className="side-buttons">
      <button type="button" tabIndex={-1} aria-label={t("editor.addBlock")} title={t("editor.addBlock")} onClick={add}>
        <Plus weight="bold" />
      </button>
      <button
        type="button"
        tabIndex={-1}
        draggable
        className="grip"
        aria-label={t("editor.blockMenu")}
        title={t("editor.grip")}
        onDragStart={(event) => side.blockDragStart(event, id)}
        onDragEnd={side.blockDragEnd}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          onMenu(id, { x: box.left, y: box.bottom + 4 });
        }}
      >
        <DotsSixVertical weight="bold" />
      </button>
    </div>
  );
}
