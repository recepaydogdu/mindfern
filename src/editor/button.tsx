import { createReactBlockSpec } from "@blocknote/react";
import { ArrowSquareOut, CalendarBlank, FileText, HandTap, PencilSimple, Plus, SquaresFour } from "@phosphor-icons/react";
import { use, useId, useState } from "react";
import { DATABASE } from "../database/model";
import { type MessageKey, useTranslate } from "../i18n";
import { TAG_COLORS } from "../store/look";
import type { Anchor } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import { HostContext } from "./host";
import { Popover } from "./Popover";
import { readAddress } from "./toolbar";

const ACTIONS = ["row", "template", "page", "today", "web"] as const;
const ICONS = { row: Plus, template: SquaresFour, page: FileText, today: CalendarBlank, web: ArrowSquareOut } as const;
const keepCaret = (event: { preventDefault: () => void }) => event.preventDefault();

export const buttonBlock = createReactBlockSpec(
  {
    type: "button",
    propSchema: {
      label: { default: "" },
      action: { default: "" },
      page: { default: "" },
      template: { default: "" },
      url: { default: "" },
      backgroundColor: { default: "default" },
    },
    content: "none",
  },
  {
    render: function ActionButton({ block, editor }) {
      const t = useTranslate();
      const host = use(HostContext);
      const { label, action, backgroundColor } = block.props;
      const Icon = ICONS[action as "row"] ?? HandTap;
      const edit = (element: Element) => {
        const box = element.getBoundingClientRect();
        host?.edit({ name: "button", block: block.id, anchor: { x: box.left, y: box.bottom + 6 } });
      };
      return (
        <div className="button-block" contentEditable={false}>
          <button
            type="button"
            className="button-main"
            data-fill={backgroundColor}
            onMouseDown={keepCaret}
            onClick={(event) => {
              if (host?.runButton(block.props)) return;
              // İşi olmayan ya da hedefi silinmiş düğme sessizce durmaz.
              host?.notify(t(action ? "button.gone" : "button.noAction"));
              if (editor.isEditable) edit(event.currentTarget);
            }}
          >
            <Icon aria-hidden />
            {label || t(action ? (`button.${action}` as MessageKey) : "block.button")}
          </button>
          {editor.isEditable && (
            <button type="button" className="icon-button" aria-label={t("button.edit")} title={t("button.edit")} onMouseDown={keepCaret} onClick={(event) => edit(event.currentTarget)}>
              <PencilSimple />
            </button>
          )}
        </div>
      );
    },
    toExternalHTML: ({ block }) => {
      const { label, action, url } = block.props;
      return action === "web" && url ? <a href={url}>{label || url}</a> : <p>{label}</p>;
    },
  },
);

interface Props {
  props: Record<string, string>;
  anchor: Anchor;
  set: (change: Record<string, string>) => void;
  onClose: () => void;
}

/** Düğmenin metni, işi, hedefi ve rengi. */
export function ButtonEditor({ props, anchor, set, onClose }: Props) {
  const t = useTranslate();
  const host = use(HostContext)!;
  const id = useId();
  const [now, setNow] = useState(props);
  const [url, setUrl] = useState(props.url ?? "");
  const [wrong, setWrong] = useState(false);
  const change = (next: Record<string, string>) => {
    setNow({ ...now, ...next });
    set(next);
  };
  const saveUrl = () => {
    const address = url.trim() ? readAddress(url) : "";
    const good = address === "" || (!!address && /^https?:/i.test(address));
    setWrong(!good);
    if (good && address !== now.url) change({ url: address });
    return good;
  };
  const { action, page = "", template = "" } = now;
  const pages = action === "template" ? host.ownTemplates() : host.linkable().filter(({ kind }) => action === "page" || kind === DATABASE);
  const templates = action === "row" && page ? host.templatesOf(page) : [];
  return (
    <Popover label={t("button.edit")} anchor={anchor} onClose={() => { if (action === "web") saveUrl(); onClose(); }}>
      <form
        className="button-editor"
        onSubmit={(event) => {
          event.preventDefault();
          if (action !== "web" || saveUrl()) onClose();
        }}
      >
        <label htmlFor={`${id}-label`}>{t("button.label")}</label>
        <input id={`${id}-label`} data-autofocus className="field" {...PLAIN_TYPING} value={now.label ?? ""} onChange={(event) => change({ label: event.target.value })} />
        <label htmlFor={`${id}-action`}>{t("button.action")}</label>
        <select id={`${id}-action`} className="select" value={action} onChange={(event) => change({ action: event.target.value, page: "", template: "" })}>
          <option value="">{t("button.none")}</option>
          {ACTIONS.map((value) => (
            <option key={value} value={value}>
              {t(`button.${value}`)}
            </option>
          ))}
        </select>
        {(action === "row" || action === "page" || action === "template") && (
          <>
            <label htmlFor={`${id}-page`}>{t(action === "row" ? "button.database" : action === "template" ? "button.fromTemplate" : "button.target")}</label>
            <select id={`${id}-page`} className="select" value={page} onChange={(event) => change({ page: event.target.value, template: "" })}>
              <option value="">{t("button.choose")}</option>
              {pages.map(({ id: value, title }) => (
                <option key={value} value={value}>
                  {title || t("page.untitled")}
                </option>
              ))}
            </select>
            {action === "template" && !pages.length && <p className="quiet">{t("templates.none")}</p>}
          </>
        )}
        {templates.length > 0 && (
          <>
            <label htmlFor={`${id}-template`}>{t("button.fromTemplate")}</label>
            <select id={`${id}-template`} className="select" value={template} onChange={(event) => change({ template: event.target.value })}>
              <option value="">{t("button.blank")}</option>
              {templates.map(({ id: value, title }) => (
                <option key={value} value={value}>
                  {title || t("page.untitled")}
                </option>
              ))}
            </select>
          </>
        )}
        {action === "web" && (
          <>
            <label htmlFor={`${id}-url`}>{t("button.url")}</label>
            <input
              id={`${id}-url`}
              className="field"
              placeholder="https://"
              aria-invalid={wrong}
              {...PLAIN_TYPING}
              value={url}
              onChange={(event) => { setUrl(event.target.value); setWrong(false); }}
              onBlur={saveUrl}
            />
            {wrong && <p role="alert" className="problem">{t("address.wrong")}</p>}
          </>
        )}
        <div className="color-row" role="group" aria-label={t("button.color")}>
          <p>{t("button.color")}</p>
          {["default", ...TAG_COLORS].map((color) => {
            const name = t(color === "default" ? "color.none" : (`color.${color}` as MessageKey));
            return (
              <button key={color} type="button" className="button-color" data-fill={color} aria-label={name} title={name} aria-pressed={(now.backgroundColor ?? "default") === color} onClick={() => change({ backgroundColor: color })} />
            );
          })}
        </div>
        <button type="submit" className="button-main">{t("math.done")}</button>
      </form>
    </Popover>
  );
}
