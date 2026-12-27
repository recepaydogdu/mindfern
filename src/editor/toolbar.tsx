import { FormattingToolbarExtension } from "@blocknote/core/extensions";
import {
  DesktopFormattingToolbarController,
  type LinkToolbarProps,
  LinkToolbarController,
  useActiveStyles,
  useEditorState,
  useExtension,
} from "@blocknote/react";
import { CaretDown, ChatCircleText, Code, Copy, LinkBreak, LinkSimple, MagicWand, PaintBucket, PencilSimple, Plant, TextB, TextItalic, TextStrikethrough, TextUnderline, type Icon } from "@phosphor-icons/react";
import type { AssistantHost } from "../assistant/host";
import { type FormEvent, useState } from "react";
import { type MessageKey, useTranslate } from "../i18n";
import { PLAIN_TYPING } from "../ui/plain";
import { convertBlocks, kindOf, TEXT_KINDS } from "./blocks";
import { ColorChoices } from "./ColorChoices";
import type { Editor, EditorBlockOf } from "./schema";

export const STYLES = [
  { style: "bold", label: "style.bold", Icon: TextB },
  { style: "italic", label: "style.italic", Icon: TextItalic },
  { style: "underline", label: "style.underline", Icon: TextUnderline },
  { style: "strike", label: "style.strike", Icon: TextStrikethrough },
  { style: "code", label: "style.code", Icon: Code },
] as const satisfies { style: string; label: MessageKey; Icon: Icon }[];

/** Yazılan adresi tamamlar; güvenli olmayan veya boş adreste `undefined`. */
export function readAddress(text: string): string | undefined {
  const address = text.trim();
  if (!address || /\s/.test(address)) return undefined;
  if (/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(address)) return `mailto:${address}`;
  const full = /^[a-z][a-z\d+.-]*:/i.test(address) && !/^[\w.-]+:\d+/.test(address) ? address : `https://${address}`;
  try {
    return ["http:", "https:", "mailto:", "tel:", "mindfern:"].includes(new URL(full).protocol) ? full : undefined;
  } catch {
    return undefined;
  }
}

export function LinkForm({ url, onSave }: { url: string; onSave: (url: string) => void }) {
  const t = useTranslate();
  const [text, setText] = useState(url);
  const [wrong, setWrong] = useState(false);
  const save = (event: FormEvent) => {
    event.preventDefault();
    const address = readAddress(text);
    if (address) onSave(address);
    else setWrong(true);
  };
  return (
    <form className="link-form" onSubmit={save}>
      <input
        autoFocus
        className="field"
        aria-label={t("editor.linkAddress")}
        aria-invalid={wrong}
        placeholder={t("editor.linkAddress")}
        {...PLAIN_TYPING}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setWrong(false);
        }}
      />
      <button type="submit" className="button">
        {t("editor.linkSave")}
      </button>
      {wrong && (
        <p className="problem" role="alert">
          {t("editor.linkWrong")}
        </p>
      )}
    </form>
  );
}

type Panel = "kind" | "color" | "link";

interface ToolbarProps {
  editor: Editor;
  onNote?: () => void;
  assistant?: AssistantHost;
  onRewrite: () => void;
}

function Toolbar({ editor, onNote, assistant, onRewrite }: ToolbarProps) {
  const t = useTranslate();
  const styles = useActiveStyles(editor) as Record<string, unknown>;
  const bar = useExtension(FormattingToolbarExtension, { editor });
  const [panel, setPanel] = useState<Panel>();
  const blocks = useEditorState({
    editor,
    selector: ({ editor: e }) => (e.getSelection()?.blocks ?? [e.getTextCursorPosition().block]) as EditorBlockOf[],
  });
  const link = useEditorState({ editor, selector: ({ editor: e }) => e.getSelectedLinkUrl() });
  const kind = blocks[0] && kindOf(blocks[0]);
  const inCode = blocks.every((block) => block.type === "codeBlock");
  const toggle = (name: Panel) => setPanel((now) => (now === name ? undefined : name));
  const back = () => {
    setPanel(undefined);
    editor.focus();
  };

  // Ayraç gibi yazısı olmayan bloklar seçiliyken gösterecek bir şey yok.
  if (!blocks.some((block) => block.content)) return null;

  return (
    <div
      className="toolbar"
      role="toolbar"
      aria-label={t("editor.toolbar")}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        back();
      }}
      // Düğmeye basınca seçim kaybolmasın.
      onPointerDown={(event) => !(event.target instanceof HTMLInputElement) && event.preventDefault()}
      onMouseDown={(event) => !(event.target instanceof HTMLInputElement) && event.preventDefault()}
    >
      <div className="toolbar-row">
        {kind && (
          <button type="button" className="toolbar-kind" aria-expanded={panel === "kind"} onClick={() => toggle("kind")}>
            {t(kind.label)}
            <CaretDown weight="bold" aria-hidden />
          </button>
        )}
        {!inCode && (
          <>
            {STYLES.map(({ style, label, Icon }) => (
              <button
                key={style}
                type="button"
                className="icon-button"
                aria-label={t(label)}
                title={t(label)}
                aria-pressed={!!styles[style]}
                onClick={() => editor.toggleStyles({ [style]: true })}
              >
                <Icon weight={styles[style] ? "bold" : "regular"} />
              </button>
            ))}
            <button
              type="button"
              className="icon-button"
              aria-label={t("style.link")}
              title={t("style.link")}
              aria-pressed={!!link}
              aria-expanded={panel === "link"}
              onClick={() => toggle("link")}
            >
              <LinkSimple />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={t("style.color")}
              title={t("style.color")}
              aria-pressed={!!(styles.textColor || styles.backgroundColor)}
              aria-expanded={panel === "color"}
              onClick={() => toggle("color")}
            >
              <PaintBucket />
            </button>
            {onNote && (
              <button
                type="button"
                className="icon-button"
                aria-label={t("note.add")}
                title={t("note.add")}
                onClick={() => {
                  onNote();
                  bar.store.setState(false);
                }}
              >
                <ChatCircleText />
              </button>
            )}
            {assistant && (
              <>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t("rewrite.title")}
                  title={t("rewrite.title")}
                  onClick={() => {
                    onRewrite();
                    bar.store.setState(false);
                  }}
                >
                  <MagicWand />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t("write.ask")}
                  title={t("write.ask")}
                  onClick={() => {
                    const { from, to } = editor.prosemirrorState.selection;
                    assistant.ask(editor.prosemirrorState.doc.textBetween(from, to, "\n", " ").trim());
                    bar.store.setState(false);
                  }}
                >
                  <Plant />
                </button>
              </>
            )}
          </>
        )}
      </div>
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
                back();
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
          onText={(color) =>
            color ? editor.addStyles({ textColor: color }) : editor.removeStyles({ textColor: styles.textColor as string })
          }
          onBackground={(color) =>
            color
              ? editor.addStyles({ backgroundColor: color })
              : editor.removeStyles({ backgroundColor: styles.backgroundColor as string })
          }
        />
      )}
      {panel === "link" && (
        <LinkForm
          url={link ?? ""}
          onSave={(url) => {
            editor.createLink(url);
            bar.store.setState(false);
            back();
          }}
        />
      )}
    </div>
  );
}

function LinkBar({
  editor,
  url,
  text,
  range,
  setToolbarOpen,
  setToolbarPositionFrozen,
  onCopy,
}: LinkToolbarProps & { editor: Editor; onCopy: (text: string, done: string) => void }) {
  const t = useTranslate();
  const [editing, setEditing] = useState(false);
  const close = () => {
    setToolbarPositionFrozen?.(false);
    setToolbarOpen?.(false);
    editor.focus();
  };
  if (editing) {
    return (
      <div className="toolbar" onKeyDown={(event) => event.key === "Escape" && close()}>
        <LinkForm
          url={url}
          onSave={(next) => {
            editor.editLink(next, text, range.from);
            close();
          }}
        />
      </div>
    );
  }
  return (
    <div className="toolbar" role="toolbar" aria-label={t("style.link")}>
      <div className="toolbar-row">
        <span className="link-url">
          {url.startsWith("mindfern://time/")
            ? t("media.timeLink")
            : url.startsWith("mindfern:")
              ? t("editor.insideLink")
              : url}
        </span>
        <button
          type="button"
          className="icon-button"
          aria-label={t("editor.linkCopy")}
          title={t("editor.linkCopy")}
          onClick={() => onCopy(url, t("page.linkCopied"))}
        >
          <Copy />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t("editor.linkEdit")}
          title={t("editor.linkEdit")}
          onClick={() => {
            setToolbarPositionFrozen?.(true);
            setEditing(true);
          }}
        >
          <PencilSimple />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t("editor.linkRemove")}
          title={t("editor.linkRemove")}
          onClick={() => {
            editor.deleteLink(range.from);
            close();
          }}
        >
          <LinkBreak />
        </button>
      </div>
    </div>
  );
}

export function Toolbars({ editor, onCopy, selection = true, ...tools }: ToolbarProps & { onCopy: (text: string, done: string) => void; /** Parmakla kullanımda seçim çubuğu yerine alttaki çubuk vardır. */ selection?: boolean }) {
  // Bileşen kimliği değişmesin; yoksa her çizimde açık bölme kapanırdı.
  const [Selection] = useState(() => () => <Toolbar editor={editor} {...tools} />);
  const [Link] = useState(() => (props: LinkToolbarProps) => <LinkBar {...props} editor={editor} onCopy={onCopy} />);
  return (
    <>
      {selection && <DesktopFormattingToolbarController formattingToolbar={Selection} />}
      <LinkToolbarController linkToolbar={Link} />
    </>
  );
}
