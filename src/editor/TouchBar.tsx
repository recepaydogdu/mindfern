import { SuggestionMenu } from "@blocknote/core/extensions";
import { useActiveStyles, useEditorState, useExtension } from "@blocknote/react";
import {
  ArrowClockwise, ArrowCounterClockwise, ArrowDown, ArrowUp, CaretDown, ChatCircleText, CheckSquare, DotsSixVertical, Keyboard, LinkSimple, ListBullets, PaintBucket, Plus, TextIndent, TextOutdent,
} from "@phosphor-icons/react";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type MessageKey, useTranslate } from "../i18n";
import { revealCaret } from "../shell/device";
import type { Anchor } from "../ui/Menu";
import { convertBlocks, kindOf, TEXT_KINDS } from "./blocks";
import { ColorChoices } from "./ColorChoices";
import type { Editor, EditorBlockOf } from "./schema";
import { LinkForm, STYLES } from "./toolbar";

interface Props {
  editor: Editor;
  onNote?: () => void;
  onBlock: (block: string, anchor: Anchor) => void;
}
type Panel = "kind" | "color" | "link";

const field = (target: EventTarget) => target instanceof HTMLInputElement;

/**
 * Parmakla yazarken ekranın altında, klavyenin hemen üstünde duran araçlar. Yazının yanındaki tutamaçların
 * ve seçince çıkan çubuğun yerini tutar; işletim sisteminin seçim menüsü yazının yanında kalır.
 */
export function TouchBar(props: Props) {
  const { editor } = props;
  const bar = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    let timer = 0;
    // Odak bir yerden öbürüne geçerken bir an boşta kalır; durulunca bakılır.
    const read = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const now = document.activeElement;
        setOn(!!now && (now === editor.domElement || !!bar.current?.contains(now)));
      });
    };
    read();
    document.addEventListener("focusin", read);
    document.addEventListener("focusout", read);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("focusin", read);
      document.removeEventListener("focusout", read);
    };
  }, [editor]);
  useEffect(() => {
    if (!on) return;
    // Yazarken ve satır değişince imleç çubuğun üstünde kalır.
    const follow = () => requestAnimationFrame(revealCaret);
    follow();
    return editor.onSelectionChange(follow);
  }, [on, editor]);
  const place = editor.domElement?.closest(".shell");
  if (!on || !place) return null;
  return createPortal(
    <div
      ref={bar}
      className="touch-bar toolbar"
      // Düğmeye basınca seçim kaybolmasın, klavye kapanmasın.
      onPointerDown={(event) => !field(event.target) && event.preventDefault()}
      onMouseDown={(event) => !field(event.target) && event.preventDefault()}
    >
      <Tools {...props} />
    </div>,
    place,
  );
}

function Tools({ editor, onNote, onBlock }: Props) {
  const t = useTranslate();
  const suggest = useExtension(SuggestionMenu, { editor });
  const styles = useActiveStyles(editor) as Record<string, unknown>;
  const [panel, setPanel] = useState<Panel>();
  const blocks = useEditorState({
    editor,
    selector: ({ editor: e }) => (e.getSelection()?.blocks ?? [e.getTextCursorPosition().block]) as EditorBlockOf[],
  });
  const link = useEditorState({ editor, selector: ({ editor: e }) => e.getSelectedLinkUrl() });
  const chosen = useEditorState({ editor, selector: ({ editor: e }) => !e.prosemirrorState.selection.empty });
  const kind = blocks[0] && kindOf(blocks[0]);
  const written = blocks.some((block) => block.content) && !blocks.every(({ type }) => type === "codeBlock");
  const toggle = (name: Panel) => setPanel((now) => (now === name ? undefined : name));
  const button = (label: MessageKey, icon: ReactElement, run: (element: HTMLElement) => void, more: { pressed?: boolean; expanded?: boolean } = {}) => (
    <button key={label} type="button" className="icon-button" aria-label={t(label)} title={t(label)} aria-pressed={more.pressed} aria-expanded={more.expanded} onClick={(event) => run(event.currentTarget)}>
      {icon}
    </button>
  );
  /** Basılınca o türe, yeniden basılınca düz yazıya çevirir. */
  const turn = (id: string) => convertBlocks(editor, blocks, TEXT_KINDS.find((each) => each.id === (kind?.id === id ? "text" : id))!);
  const add = () => {
    setPanel(undefined);
    const { block } = editor.getTextCursorPosition();
    const empty = Array.isArray(block.content) && block.content.length === 0;
    editor.setTextCursorPosition(empty ? block : editor.insertBlocks([{ type: "paragraph" }], block, "after")[0]!);
    editor.focus();
    suggest.openSuggestionMenu("/");
  };
  const move = (by: "up" | "down") => {
    if (by === "up") editor.moveBlocksUp();
    else editor.moveBlocksDown();
    requestAnimationFrame(revealCaret);
  };

  return (
    <>
      {panel === "kind" && (
        <div className="toolbar-panel" role="menu" aria-label={t("editor.turnInto")}>
          {TEXT_KINDS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitemradio"
              aria-checked={item === kind}
              className="menu-row"
              onClick={() => {
                convertBlocks(editor, blocks, item);
                setPanel(undefined);
              }}
            >
              <item.Icon />
              <span className="menu-label">{t(item.label)}</span>
            </button>
          ))}
        </div>
      )}
      {panel === "color" && (
        <ColorChoices
          text={styles.textColor as string | undefined}
          background={styles.backgroundColor as string | undefined}
          onText={(color) => (color ? editor.addStyles({ textColor: color }) : editor.removeStyles({ textColor: styles.textColor as string }))}
          onBackground={(color) => (color ? editor.addStyles({ backgroundColor: color }) : editor.removeStyles({ backgroundColor: styles.backgroundColor as string }))}
        />
      )}
      {panel === "link" && (
        <LinkForm
          url={link ?? ""}
          onSave={(url) => {
            // Seçili yazı yoksa adresin kendisi yazılır.
            editor.createLink(url, chosen || link ? undefined : url);
            setPanel(undefined);
            editor.focus();
          }}
        />
      )}
      <div className="touch-row" role="toolbar" aria-label={t("editor.touchBar")}>
        {button("editor.addBlock", <Plus weight="bold" />, add)}
        <div className="touch-scroll">
          {kind && (
            <button type="button" className="toolbar-kind" aria-expanded={panel === "kind"} onClick={() => toggle("kind")}>
              {t(kind.label)}
              <CaretDown weight="bold" aria-hidden />
            </button>
          )}
          {button("action.undo", <ArrowCounterClockwise />, () => editor.undo())}
          {kind && button("block.todo", <CheckSquare />, () => turn("todo"), { pressed: kind.id === "todo" })}
          {kind && button("block.bullet", <ListBullets />, () => turn("bullet"), { pressed: kind.id === "bullet" })}
          {written && STYLES.map(({ style, label, Icon }) => button(label, <Icon weight={styles[style] ? "bold" : "regular"} />, () => editor.toggleStyles({ [style]: true }), { pressed: !!styles[style] }))}
          {written && button("style.link", <LinkSimple />, () => toggle("link"), { pressed: !!link, expanded: panel === "link" })}
          {written && button("style.color", <PaintBucket />, () => toggle("color"), { pressed: !!(styles.textColor || styles.backgroundColor), expanded: panel === "color" })}
          {written && onNote && chosen && button("note.add", <ChatCircleText />, onNote)}
          {button("editor.outdent", <TextOutdent />, () => editor.unnestBlock())}
          {button("editor.indent", <TextIndent />, () => editor.nestBlock())}
          {button("editor.moveUp", <ArrowUp />, () => move("up"))}
          {button("editor.moveDown", <ArrowDown />, () => move("down"))}
          {button("editor.blockMenu", <DotsSixVertical weight="bold" />, (element) => {
            const { left, top } = element.getBoundingClientRect();
            onBlock(blocks[0]!.id, { x: left, y: top });
          })}
          {button("action.redo", <ArrowClockwise />, () => editor.redo())}
        </div>
        {button("editor.hideKeyboard", <Keyboard />, () => (document.activeElement as HTMLElement | null)?.blur())}
      </div>
    </>
  );
}
