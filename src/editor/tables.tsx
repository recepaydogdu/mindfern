import { TableBehaviorExtension, TableHandlesExtension, TableReorderExtension } from "@blocknote/core/extensions";
import { TableHandlesController, useExtension } from "@blocknote/react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  DotsSix,
  DotsSixVertical,
  PaintBucket,
  Plus,
  TextT,
  Trash,
} from "@phosphor-icons/react";
import { use, useState } from "react";
import { useTranslate } from "../i18n";
import { type Anchor, Menu, type MenuItem } from "../ui/Menu";
import { HostContext, type TableLine } from "./host";
import { KeepCaret } from "./Popover";
import type { Editor } from "./schema";

function LineHandle({ editor, orientation }: { editor: Editor; orientation: "row" | "column" }) {
  const t = useTranslate();
  const host = use(HostContext);
  const handles = useExtension(TableHandlesExtension, { editor });
  const behavior = useExtension(TableBehaviorExtension, { editor });
  const reorder = useExtension(TableReorderExtension, { editor });
  const [open, setOpen] = useState<{ session: symbol; line: TableLine; anchor: Anchor }>();
  const row = orientation === "row";

  const items = ({ line, anchor }: { line: TableLine; anchor: Anchor }): MenuItem[] => {
    const header = behavior.getHeaderAtHandle(line);
    return [
      {
        id: "before",
        icon: row ? <ArrowUp /> : <ArrowLeft />,
        label: t(row ? "table.above" : "table.left"),
        run: () => behavior.insertAtHandle({ ...line, side: "before" }),
      },
      {
        id: "after",
        icon: row ? <ArrowDown /> : <ArrowRight />,
        label: t(row ? "table.below" : "table.right"),
        run: () => behavior.insertAtHandle({ ...line, side: "after" }),
      },
      ...(header === undefined
        ? []
        : [
            {
              id: "header",
              icon: <TextT />,
              label: t(row ? "table.headerRow" : "table.headerColumn"),
              checked: header,
              run: () => void behavior.setHeaderAtHandle({ ...line, enabled: !header }),
            },
          ]),
      {
        id: "color",
        icon: <PaintBucket />,
        label: t("editor.colorMore"),
        run: () => host?.edit({ name: "cells", block: line.id, anchor, line }),
      },
      "-",
      {
        id: "delete",
        icon: <Trash />,
        label: t(row ? "table.deleteRow" : "table.deleteColumn"),
        danger: true,
        run: () => void behavior.deleteAtHandle(line),
      },
    ];
  };

  return (
    <>
      <button
        type="button"
        tabIndex={-1}
        className="table-handle"
        data-axis={orientation}
        draggable
        aria-label={t(row ? "table.row" : "table.column")}
        title={t(row ? "table.row" : "table.column")}
        onDragStart={(event) => {
          const now = handles.store.state;
          const source = now?.kind === "hover" && now.cell && { id: now.blockId, axis: orientation, source: now.cell };
          if (!source || !behavior.canReorderHandle(source) || !reorder.startDrag(source, event)) event.preventDefault();
        }}
        // Geri al, taşınan satıra gitsin diye odak yazıya döner.
        onDragEnd={() => editor.focus()}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const session = handles.openMenu(orientation);
          const target = session && handles.getMenuTarget(session);
          if (target) {
            setOpen({ session, line: { ...target, axis: orientation }, anchor: { x: box.left, y: box.bottom + 4 } });
          }
        }}
      >
        {row ? <DotsSixVertical weight="bold" /> : <DotsSix weight="bold" />}
      </button>
      {open && <KeepCaret editor={editor} />}
      {open && (
        <Menu
          label={t(row ? "table.row" : "table.column")}
          items={items(open)}
          anchor={open.anchor}
          onClose={() => {
            handles.closeMenu(open.session);
            setOpen(undefined);
          }}
        />
      )}
    </>
  );
}

function AddLine({ editor, rows }: { editor: Editor; rows: boolean }) {
  const t = useTranslate();
  const handles = useExtension(TableHandlesExtension, { editor });
  const label = t(rows ? "table.addRow" : "table.addColumn");
  return (
    <button
      type="button"
      tabIndex={-1}
      className="table-add"
      data-axis={rows ? "row" : "column"}
      aria-label={label}
      title={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        handles.getEdgeResize(rows ? "row" : "column")?.(1);
        editor.focus();
      }}
    >
      <Plus weight="bold" />
    </button>
  );
}

export function TableTools({ editor }: { editor: Editor }) {
  // Bileşen kimlikleri sabit kalmalı; değişirse açık menü kapanır.
  const [parts] = useState(() => ({
    tableHandle: ({ orientation }: { orientation: "row" | "column" }) => (
      <LineHandle editor={editor} orientation={orientation} />
    ),
    tableCellHandle: () => null,
    extendButton: ({ orientation }: { orientation: "addOrRemoveRows" | "addOrRemoveColumns" }) => (
      <AddLine editor={editor} rows={orientation === "addOrRemoveRows"} />
    ),
  }));
  return <TableHandlesController {...parts} />;
}
