import { TableBehaviorExtension } from "@blocknote/core/extensions";
import { useExtension } from "@blocknote/react";
import { type FormEvent, use, useState } from "react";
import { type MessageKey, useTranslate } from "../i18n";
import { backend } from "../store/backend";
import { limitOf } from "../store/sync";
import { IconPicker } from "../ui/IconPicker";
import { Menu } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import { putBlock, writeAfter } from "./blocks";
import { ButtonEditor } from "./button";
import { ColorChoices } from "./ColorChoices";
import { decodeSite, readEmbed, readSiteCard } from "./embeds";
import { type BlockEdit, HostContext, type TableLine } from "./host";
import { languageId, LANGUAGES } from "./languages";
import { Popover } from "./Popover";
import { Formula, readBlockIcon } from "./rich";
import type { Editor, EditorBlockOf } from "./schema";
import { readAddress } from "./toolbar";
import { Viewer } from "./Viewer";

interface Props {
  editor: Editor;
  edit: BlockEdit;
  onClose: () => void;
}

/** Bir bloğun ayarını değiştiren küçük pencere: simge, formül, kod dili veya hücre rengi. */
export function BlockEditor({ editor, edit, onClose }: Props) {
  const t = useTranslate();
  const props = editor.getBlock(edit.block)?.props as Record<string, string> | undefined;
  if (!props) return null;
  const set = (change: Record<string, string>) => {
    if (editor.getBlock(edit.block)) editor.updateBlock(edit.block, { props: change } as never);
  };
  if (edit.name === "icon") {
    return (
      <IconPicker
        value={readBlockIcon(props.icon ?? "")}
        onPick={(icon) => set({ icon: icon ? JSON.stringify(icon) : "" })}
        onClose={onClose}
      />
    );
  }
  if (edit.name === "language") {
    const now = languageId(props.language ?? "text");
    return (
      <Menu
        searchable
        label={t("code.language")}
        anchor={edit.anchor}
        items={[["text", t("code.plain")], ...Object.entries(LANGUAGES)].map(([id, label]) => ({
          id: id!,
          label: label!,
          checked: id === now,
          run: () => set({ language: id! }),
        }))}
        onClose={onClose}
      />
    );
  }
  if (edit.name === "viewer") return <Viewer editor={editor} start={edit.block} onClose={onClose} />;
  if (edit.name === "address") {
    return <AddressEditor editor={editor} kind={edit.kind} block={edit.block} anchor={edit.anchor} onClose={onClose} />;
  }
  if (edit.name === "button") return <ButtonEditor props={props} anchor={edit.anchor} set={set} onClose={onClose} />;
  if (edit.name === "cells") return <CellColors editor={editor} line={edit.line} anchor={edit.anchor} onClose={onClose} />;
  return (
    <MathEditor
      tex={props.tex ?? ""}
      anchor={edit.anchor}
      onChange={(tex) => set({ tex })}
      onClose={() => {
        if (editor.getBlock(edit.block)) writeAfter(editor, edit.block);
        onClose();
      }}
    />
  );
}

interface AddressProps {
  editor: Editor;
  kind: "embed" | "bookmark";
  block: string;
  anchor: BlockEdit["anchor"];
  onClose: () => void;
}

/** Yer imi hemen eklenir; sitenin başlığı ve resmi gelince yerine oturur. */
async function fillBookmark(editor: Editor, id: string, url: string) {
  const { address, kind, body } = await backend.readSite(url);
  const { image, ...card } = readSiteCard(decodeSite(body, kind), address);
  const file = image ? await backend.fetchImage(image).then(({ id: saved }) => saved, () => "") : "";
  if (editor.getBlock(id)) editor.updateBlock(id, { type: "bookmark", props: { ...card, file } });
}

function AddressEditor({ editor, kind, block, anchor, onClose }: AddressProps) {
  const t = useTranslate();
  const host = use(HostContext);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<MessageKey>();
  const add = (event: FormEvent) => {
    event.preventDefault();
    const url = readAddress(text);
    if (!url || !/^https?:/i.test(url)) return setProblem("address.wrong");
    if (kind === "embed" && !readEmbed(url)) return setProblem("address.unsupported");
    const { id } = putBlock(editor, { type: kind, props: { url } }, editor.getBlock(block) as EditorBlockOf);
    if (kind === "bookmark") fillBookmark(editor, id, url).catch((error) => host?.notify(t(limitOf(error) ? "bookmark.limit" : "bookmark.unreachable")));
    onClose();
  };
  const label = t(kind === "embed" ? "address.embed" : "address.bookmark");
  return (
    <Popover label={label} anchor={anchor} onClose={onClose}>
      <form className="address-editor" onSubmit={add}>
        <input
          data-autofocus
          className="field"
          aria-label={label}
          aria-invalid={!!problem}
          placeholder="https://"
          {...PLAIN_TYPING}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setProblem(undefined);
          }}
        />
        <button type="submit" className="button-main">
          {t("address.add")}
        </button>
        <p role={problem && "alert"} className={problem ? "problem" : undefined}>
          {t(problem ?? (kind === "embed" ? "address.embedHelp" : "address.bookmarkHelp"))}
        </p>
      </form>
    </Popover>
  );
}

interface MathProps {
  tex: string;
  anchor: BlockEdit["anchor"];
  onChange: (tex: string) => void;
  onClose: () => void;
}

function MathEditor({ tex, anchor, onChange, onClose }: MathProps) {
  const t = useTranslate();
  const [text, setText] = useState(tex);
  const close = () => {
    if (text !== tex) onChange(text);
    onClose();
  };
  return (
    <Popover label={t("math.title")} anchor={anchor} onClose={close}>
      <div className="math-editor">
        <textarea
          data-autofocus
          className="field"
          rows={3}
          aria-label={t("math.source")}
          placeholder="\frac{a}{b} + \sqrt{x}"
          {...PLAIN_TYPING}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey) return;
            event.preventDefault();
            close();
          }}
        />
        <div className="math-preview" aria-live="polite">
          {text.trim() && <Formula tex={text} />}
        </div>
        <button type="button" className="button-main" onClick={close}>
          {t("math.done")}
        </button>
      </div>
    </Popover>
  );
}

function CellColors(props: { editor: Editor; line: TableLine; anchor: BlockEdit["anchor"]; onClose: () => void }) {
  const t = useTranslate();
  const { editor, line } = props;
  const behavior = useExtension(TableBehaviorExtension, { editor });
  const [colors, setColors] = useState(() => behavior.getHandleColors(line));
  const paint = (attribute: "textColor" | "backgroundColor", color: string | null) => {
    behavior.setHandleColor({ ...line, attribute, color: color ?? "default" });
    setColors(behavior.getHandleColors(line));
  };
  return (
    <Popover label={t("style.color")} anchor={props.anchor} onClose={props.onClose}>
      <ColorChoices
        text={colors?.textColor}
        background={colors?.backgroundColor}
        onText={(color) => paint("textColor", color)}
        onBackground={(color) => paint("backgroundColor", color)}
      />
    </Popover>
  );
}
