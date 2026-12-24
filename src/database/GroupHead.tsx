import { CaretDown, CaretRight, Plus } from "@phosphor-icons/react";
import { useTranslate } from "../i18n";
import type { Field } from "./model";
import { Chip } from "./parts";
import type { Group } from "./query";

export function useGroupName() {
  const t = useTranslate();
  return ({ key, name }: Group, field: Field) => {
    if (key === "") return t("group.none", { name: field.name });
    if (field.type === "check") return `${field.name}: ${t(key === "true" ? "filter.checked" : "filter.unchecked")}`;
    return name || t("page.untitled");
  };
}

interface Props {
  group: Group;
  field: Field;
  open?: boolean;
  depth?: number;
  onToggle?: () => void;
  onAdd?: () => void;
}

/** Bölümün adı, satır sayısı ve kapatma düğmesi. */
export function GroupHead({ group, field, open, depth = 0, onToggle, onAdd }: Props) {
  const t = useTranslate();
  const name = useGroupName()(group, field);
  return (
    <div className="group-head" style={{ paddingInlineStart: depth * 22 }}>
      {onToggle && (
        <button type="button" className="icon-button" aria-expanded={open} aria-label={t(open ? "group.fold" : "group.unfold", { name })} onClick={onToggle}>
          {open ? <CaretDown weight="bold" /> : <CaretRight weight="bold" />}
        </button>
      )}
      {group.option ? <Chip option={group.option} dot={field.type === "status"} person={field.type === "person"} /> : <b className={group.key ? undefined : "quiet"}>{name}</b>}
      <span className="quiet">{group.rows.length}</span>
      {onAdd && (
        <button type="button" className="icon-button" aria-label={t("group.add", { name })} title={t("row.new")} onClick={onAdd}>
          <Plus />
        </button>
      )}
    </div>
  );
}
