import { TableBehaviorExtension } from "@blocknote/core/extensions";
import { useExtension } from "@blocknote/react";
import { useState } from "react";
import { useTranslate } from "../i18n";
import { IconPicker } from "../ui/IconPicker";
import { Menu } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import { writeAfter } from "./blocks";
import { ColorChoices } from "./ColorChoices";
import type { BlockEdit, TableLine } from "./host";
import { languageId, LANGUAGES } from "./languages";
import { Popover } from "./Popover";
import { Formula, readBlockIcon } from "./rich";
import type { Editor } from "./schema";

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
