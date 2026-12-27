import "./mcp.css";
import { PlugsConnected } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslate } from "../i18n";
import { same } from "../store/merge";
import { Comparison } from "./Comparison";
import { canSplit, rowsOf, withInside } from "./difference";
import type { Gate } from "./gate";

/** En üstte açık duran katman; açık katmanın dışındaki düğmelere basılamaz. */
function useTopLayer(): Element {
  const find = () => [...document.querySelectorAll("dialog[open]")].at(-1) ?? document.body;
  const [top, setTop] = useState(find);
  useEffect(() => {
    const look = () => setTop(find());
    look();
    const watch = new MutationObserver(look);
    watch.observe(document.body, { childList: true });
    return () => watch.disconnect();
  }, []);
  return top;
}

/** Bağlı uygulamanın istediği değişikliği gösterir ve sorar. Yazarken araya girmesin diye odağı almaz. */
export function ApprovalCard({ gate }: { gate: Gate }) {
  const [asked] = gate.asked;
  return asked ? <Card key={asked.id} gate={gate} /> : null;
}

function Card({ gate }: { gate: Gate }) {
  const t = useTranslate();
  const top = useTopLayer();
  const { id, client, group, about, once, again } = gate.asked[0]!;
  const more = gate.asked.length - 1;
  const { change } = about;
  const { titleOf } = gate;
  const rows = useMemo(() => change && rowsOf(change, titleOf), [change, titleOf]);
  const split = useMemo(() => !!change && !!rows && canSplit(rows, change), [change, rows]);
  /** Kullanıcının istemediği satırlar. */
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const all = rows?.filter(({ kind }) => kind !== "same").length ?? 0;
  const taken = all - (rows && left.size ? withInside(rows, left).size : 0);
  return createPortal(
    <div role="group" ref={(box) => box?.showPopover?.()} popover="manual" className="approval" data-wide={rows ? "" : undefined} aria-label={t("mcp.asks", { app: client })}>
      <header role="alert">
        <PlugsConnected aria-hidden />
        <span>
          <small>{t("mcp.asks", { app: client })}</small>
          <strong>{about.title}</strong>
        </span>
      </header>
      {again && (
        <p className="approval-again" role="alert">
          {t("diff.again")}
        </p>
      )}
      {rows && (
        <div className="approval-diff" tabIndex={0} role="group" aria-label={t("mcp.detail")}>
          <Comparison rows={rows} title={titleOf} untouched={same(change!.before, change!.after)} {...(split && { left, onLeft: setLeft })} />
        </div>
      )}
      {!rows && about.detail && (
        <pre tabIndex={0} aria-label={t("mcp.detail")}>
          {about.detail}
        </pre>
      )}
      {more > 0 && <small>{t("mcp.more", { count: String(more) })}</small>}
      <div className="actions">
        {/* Kalıcı silmeye sürekli izin yalnız ayarlardan verilir. */}
        {group !== "erase" && !once && !left.size && (
          <button type="button" className="button approval-always" title={t("mcp.alwaysHelp", { app: client, group: t(`mcp.group.${group}`) })} onClick={() => gate.decide(id, true, true)}>
            {t("mcp.always")}
          </button>
        )}
        <button type="button" className="button" onClick={() => gate.decide(id, false)}>
          {t("mcp.decline")}
        </button>
        <button type="button" className={group === "erase" ? "button danger" : "button-main"} disabled={!!left.size && !taken} onClick={() => gate.decide(id, true, false, [...left])}>
          {left.size ? t("diff.some", { count: String(taken) }) : t("mcp.approve")}
        </button>
      </div>
    </div>,
    top,
  );
}
