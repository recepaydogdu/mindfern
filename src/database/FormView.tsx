import { CheckCircle } from "@phosphor-icons/react";
import { useId, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import type { Json, Page } from "../store/types";
import { type Anchor } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import { Popover } from "../editor/Popover";
import { isFixed, isTyped, ValueEditor, ValueView } from "./cells";
import { useDatabase } from "./host";
import { anchorOf } from "./menus";
import type { Field, Value } from "./model";
import { FieldIcon, originOf } from "./parts";
import type { ViewProps } from "./Table";
import { parseNumber } from "./values";

const INPUT = { number: "text", url: "url", email: "email", phone: "tel", text: "text" } as Record<string, string>;

/** Doldurulup gönderilince satır eklenir. Yarım kalan form kaydedilmez. */
export function FormView({ database, view, fields, shown, editable }: ViewProps) {
  const t = useTranslate();
  const { commands, language, notify, peek } = useDatabase();
  const ids = useId();
  const [title, setTitle] = useState("");
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [values, setValues] = useState<Record<string, Value>>({});
  const [editing, setEditing] = useState<{ field: string; anchor: Anchor }>();
  const [sent, setSent] = useState<string>();
  const first = useRef<HTMLInputElement>(null);
  const asked = shown.filter((field) => !isFixed(field));
  // Değerlerin gösterimi satırdan okur; henüz satır yok.
  const draft = { id: `${ids}-draft`, title, props: values as Json, locked: false } as Page;
  const put = (field: Field, value: Value | undefined) =>
    setValues((old) => {
      const { [field.id]: _, ...others } = old;
      return value === undefined || value === false ? others : { ...others, [field.id]: value };
    });
  const send = () => {
    if (!title.trim()) {
      notify(t("form.needsTitle"));
      first.current?.focus();
      return;
    }
    const all = { ...values };
    const mirrored: [string, Value][] = [];
    for (const field of asked) {
      const text = typed[field.id]?.trim();
      if (text) {
        const value = field.type === "number" ? parseNumber(text, language) : text;
        if (value === undefined) {
          notify(t("value.notNumber", { text }));
          document.getElementById(`${ids}-${field.id}`)?.focus();
          return;
        }
        all[field.id] = value;
      }
      // Bağı öbür veritabanında saklanan ilişki, satır oluştuktan sonra yazılır.
      if (field.mirror && all[field.id] !== undefined) {
        mirrored.push([field.id, all[field.id]!]);
        delete all[field.id];
      }
    }
    const row = commands.addRow(database.id, { title: title.trim(), values: all });
    for (const [field, value] of mirrored) commands.setValue(row, field, value);
    setSent(row);
  };
  if (sent) {
    return (
      <div className="form-card form-sent" role="status">
        <CheckCircle weight="fill" aria-hidden />
        <p>{view.thanks || t("form.sent")}</p>
        <button
          type="button"
          autoFocus
          className="button-main"
          onClick={() => {
            setSent(undefined);
            setTitle("");
            setTyped({});
            setValues({});
          }}
        >
          {t("form.again")}
        </button>
        <button type="button" className="button" onClick={() => peek(sent)}>
          {t("form.show")}
        </button>
      </div>
    );
  }
  const edited = asked.find(({ id }) => id === editing?.field);
  return (
    <form
      className="form-card"
      onSubmit={(event) => {
        event.preventDefault();
        if (editable) send();
      }}
    >
      {editable ? (
        <textarea
          className="form-note"
          rows={1}
          aria-label={t("form.note")}
          placeholder={t("form.note")}
          {...PLAIN_TYPING}
          value={view.note ?? ""}
          onChange={(event) => commands.setView(database.id, view.id, { note: event.target.value }, "note")}
        />
      ) : (
        view.note && <p>{view.note}</p>
      )}
      <label htmlFor={`${ids}-title`}>{t("field.title")}</label>
      <input ref={first} id={`${ids}-title`} className="field" {...PLAIN_TYPING} disabled={!editable} value={title} onChange={(event) => setTitle(event.target.value)} />
      {asked.map((field) => (
        <div key={field.id} className="form-field">
          <label id={`${ids}-${field.id}-name`} htmlFor={isTyped(field) ? `${ids}-${field.id}` : undefined}>
            <FieldIcon type={originOf(field)} />
            {field.name || t("page.untitled")}
          </label>
          {isTyped(field) && field.format !== "stars" ? (
            <input
              id={`${ids}-${field.id}`}
              className="field"
              type={INPUT[field.type]}
              inputMode={field.type === "number" ? "decimal" : undefined}
              {...PLAIN_TYPING}
              disabled={!editable}
              value={typed[field.id] ?? ""}
              onChange={(event) => setTyped({ ...typed, [field.id]: event.target.value })}
            />
          ) : field.type === "check" || field.format === "stars" ? (
            <ValueView row={draft} field={field} fields={fields} onChange={editable ? (value) => put(field, value) : undefined} />
          ) : (
            <div
              role="button"
              tabIndex={editable ? 0 : -1}
              className="field form-pick"
              aria-labelledby={`${ids}-${field.id}-name`}
              onClick={(event) => editable && setEditing({ field: field.id, anchor: anchorOf(event.currentTarget) })}
              onKeyDown={(event) => {
                if (!editable || event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                event.preventDefault();
                setEditing({ field: field.id, anchor: anchorOf(event.currentTarget) });
              }}
            >
              <DraftValue row={draft} field={field} fields={fields} value={values[field.id]} />
            </div>
          )}
        </div>
      ))}
      <button type="submit" className="button-main" disabled={!editable}>
        {t("form.send")}
      </button>
      {editable && (
        <label className="form-thanks">
          {t("form.thanks")}
          <input
            className="field"
            placeholder={t("form.sent")}
            {...PLAIN_TYPING}
            value={view.thanks ?? ""}
            onChange={(event) => commands.setView(database.id, view.id, { thanks: event.target.value }, "thanks")}
            // Buradaki Enter formu göndermesin.
            onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
          />
        </label>
      )}
      {edited && (
        <Popover label={edited.name} anchor={editing!.anchor} onClose={() => setEditing(undefined)}>
          <div className="menu-body">
            <ValueEditor database={database.id} field={edited} value={values[edited.id]} onChange={(value) => put(edited, value)} onClose={() => setEditing(undefined)} />
          </div>
        </Popover>
      )}
    </form>
  );
}

/** İlişki değerini kendi hesaplar; taslakta seçilen satırlar doğrudan verilir. */
function DraftValue({ row, field, fields, value }: { row: Page; field: Field; fields: Field[]; value: Value | undefined }) {
  const t = useTranslate();
  if (value === undefined) return <span className="quiet">{t("value.empty")}</span>;
  return <ValueView row={row} field={originOf(field) === "relation" ? { ...field, compute: () => value } : field} fields={fields} />;
}
