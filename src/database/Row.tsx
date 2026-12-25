import { ArrowBendLeftUp, Plus } from "@phosphor-icons/react";
import { useState } from "react";
import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import type { Anchor } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import { resolveFields, rowsOf } from "./compute";
import { useDatabase } from "./host";
import { AddFieldMenu, anchorOf, FieldMenu } from "./menus";
import { DATABASE, type Field, isDone, underOf, valueOf } from "./model";
import { FieldIcon, originOf } from "./parts";
import { isFixed, isTyped, TypedCell, ValuePopover, ValueView } from "./cells";

/** Sayfa bir veritabanının satırıysa o veritabanı. */
export function databaseOf(row: Page, page: (id: string) => Page | undefined): Page | undefined {
  const parent = row.parent === null ? undefined : page(row.parent);
  return parent?.kind === DATABASE && parent.trashed_at === null ? parent : undefined;
}

/** Satır sayfasının başında, başlığın altında duran alanlar. */
export function RowFields({ row, editable }: { row: Page; editable: boolean }) {
  const t = useTranslate();
  const { space, commands, language } = useDatabase();
  const [editing, setEditing] = useState<{ field: string; anchor?: Anchor }>();
  const [menu, setMenu] = useState<{ anchor: Anchor; field?: string }>();
  const database = databaseOf(row, (id) => space.page(id));
  if (!database) return null;
  const fields = resolveFields(space, database, language);
  const shapeable = !database.locked;
  const edited = fields.find(({ id }) => id === editing?.field);
  const shaped = fields.find(({ id }) => id === menu?.field);
  const begin = (field: Field, element: Element) => {
    if (field.type === "check") commands.setValue(row.id, field.id, valueOf(row, field) !== true);
    else setEditing({ field: field.id, ...(!isTyped(field) && { anchor: anchorOf(element, 2) }) });
  };
  return (
    <section className="row-fields" aria-label={t("row.fields")}>
      {fields.map((field) => {
        const name = field.name || t("page.untitled");
        const empty = field.type !== "check" && !field.error && valueOf(row, field) === undefined;
        const open = editable && !isFixed(field);
        return (
          <div key={field.id} className="row-field">
            <button
              type="button"
              className="row-field-name"
              title={name}
              disabled={!shapeable}
              onClick={(event) => setMenu({ anchor: anchorOf(event.currentTarget), field: field.id })}
            >
              <FieldIcon type={originOf(field)} />
              <span>{name}</span>
            </button>
            {editing?.field === field.id && !editing.anchor ? (
              <div className="row-field-value">
                <TypedCell row={row} field={field} onDone={() => setEditing(undefined)} />
              </div>
            ) : (
              <div
                className="row-field-value"
                role={open ? "button" : undefined}
                aria-label={open ? name : undefined}
                tabIndex={open ? 0 : undefined}
                onClick={(event) => open && !(event.target as Element).closest("button, input") && begin(field, event.currentTarget)}
                onKeyDown={(event) => {
                  if (!open || event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                  event.preventDefault();
                  begin(field, event.currentTarget);
                }}
              >
                <ValueView
                  row={row}
                  field={field}
                  fields={fields}
                  onChange={open ? (value) => commands.setValue(row.id, field.id, value) : undefined}
                />
                {empty && !(field.format === "stars" && open) && <span className="quiet">{t("value.empty")}</span>}
              </div>
            )}
          </div>
        );
      })}
      {shapeable && editable && (
        <button type="button" className="row-field-name" onClick={(event) => setMenu({ anchor: anchorOf(event.currentTarget) })}>
          <Plus aria-hidden />
          <span>{t("field.add")}</span>
        </button>
      )}
      <Subtasks row={row} database={database.id} fields={fields} editable={editable} />
      {edited && editing?.anchor && <ValuePopover row={row} field={edited} anchor={editing.anchor} onClose={() => setEditing(undefined)} />}
      {shaped && <FieldMenu database={database} field={shaped} anchor={menu!.anchor} onClose={() => setMenu(undefined)} />}
      {menu && !menu.field && <AddFieldMenu database={database.id} anchor={menu.anchor} onClose={() => setMenu(undefined)} />}
    </section>
  );
}

/** Satırın üst görevi ve alt görevleri; yenisi yazılıp Enter'a basılınca eklenir. */
function Subtasks({ row, database, fields, editable }: { row: Page; database: string; fields: Field[]; editable: boolean }) {
  const t = useTranslate();
  const { space, commands, peek } = useDatabase();
  const [title, setTitle] = useState("");
  const above = space.page(underOf(row) ?? "");
  const tasks = rowsOf(space, database).filter((each) => underOf(each) === row.id);
  const done = tasks.filter((each) => isDone(each, fields)).length;
  if (!above && !tasks.length && !editable) return null;
  const add = () => {
    if (!title.trim()) return;
    const status = fields.find(({ type }) => type === "status");
    const first = status?.options?.find((option) => !option.done);
    commands.addRow(database, { title: title.trim(), under: row.id, ...(first && { values: { [status!.id]: first.id } }) });
    setTitle("");
  };
  return (
    <div className="subtasks">
      {above && above.trashed_at === null && (
        <button type="button" className="subtask-above" onClick={() => peek(above.id)}>
          <ArrowBendLeftUp aria-hidden />
          <span className="quiet">{t("row.above")}</span>
          {above.title || t("page.untitled")}
        </button>
      )}
      <h3>
        {t("row.subtasks")}
        {tasks.length > 0 && (
          <small className="chip" title={t("row.progress", { all: String(tasks.length), done: String(done) })}>
            {done}/{tasks.length}
          </small>
        )}
      </h3>
      {tasks.length > 0 && (
        <ul>
          {tasks.map((task) => {
            const ticked = isDone(task, fields);
            const name = task.title || t("page.untitled");
            return (
              <li key={task.id}>
                {ticked !== undefined && (
                  <input type="checkbox" className="tick" aria-label={t("row.done", { name })} checked={ticked} disabled={!editable || task.locked} onChange={(event) => commands.setDone(task.id, event.target.checked)} />
                )}
                <button type="button" data-done={ticked ? "" : undefined} onClick={() => peek(task.id)}>
                  {name}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {editable && (
        <label>
          <Plus aria-hidden />
          <input
            {...PLAIN_TYPING}
            aria-label={t("row.addUnder")}
            placeholder={t("row.addUnder")}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              add();
            }}
          />
        </label>
      )}
    </div>
  );
}
