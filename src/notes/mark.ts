import { createStyleSpec } from "@blocknote/core";
import type { Fragment, Mark, Node } from "@tiptap/pm/model";
import type { Editor } from "../editor/schema";

/**
 * Metne bağlı notun kimliği yazının içinde, kalın ya da eğik gibi bir işaret olarak durur. Yazı değişince,
 * taşınınca ya da geri alınınca not da onunla gider. Üst üste gelen notların kimlikleri boşlukla ayrılır.
 */
export const noteMark = () => {
  const spec = createStyleSpec(
    { type: "note", propSchema: "string" },
    {
      render: (ids) => {
        const dom = document.createElement("span");
        dom.className = "noted";
        dom.dataset.note = ids;
        return { dom, contentDOM: dom };
      },
      toExternalHTML: () => {
        const dom = document.createElement("span");
        return { dom, contentDOM: dom };
      },
    },
  );
  // Notlu yazının sonuna yazılan yeni yazı nota katılmaz.
  const { implementation } = spec as unknown as { implementation: { mark: { extend: (config: object) => unknown } } };
  implementation.mark = implementation.mark.extend({ inclusive: false }) as never;
  return spec;
};

const idsOf = (mark: Mark | undefined) => ((mark?.attrs.stringValue as string | undefined) ?? "").split(" ").filter(Boolean);

/** Aralıktaki yazıya notu bağlar. Yazı yoksa (kod, formül, resim) `false`. */
export function markNote(editor: Editor, from: number, to: number, id: string): boolean {
  return editor.transact((tr) => {
    const { doc } = tr;
    const type = doc.type.schema.marks.note!;
    let marked = false;
    doc.nodesBetween(from, to, (node, at, parent) => {
      if (!node.isText || !parent?.type.allowsMarkType(type)) return;
      const ids = [...idsOf(type.isInSet(node.marks) || undefined), id].join(" ");
      tr.addMark(Math.max(from, at), Math.min(to, at + node.nodeSize), type.create({ stringValue: ids }));
      marked = true;
    });
    // ⌘Z notun kendisini geri alamaz; yalnız işareti alsaydı not yersiz kalırdı.
    if (marked) tr.setMeta("addToHistory", false);
    return marked;
  });
}

/** Yazıda geçen notların kimlikleri. */
export function notesIn(content: Node | Fragment): Set<string> {
  const found = new Set<string>();
  content.descendants((node) => {
    for (const mark of node.marks) if (mark.type.name === "note") for (const id of idsOf(mark)) found.add(id);
  });
  return found;
}
