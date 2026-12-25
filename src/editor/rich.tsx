import { createCodeBlockConfig, createCodeBlockSpec } from "@blocknote/core/blocks";
import { createReactBlockSpec, useEditorState } from "@blocknote/react";
import { CaretDown, Copy, Lightbulb } from "@phosphor-icons/react";
import { type MouseEvent, use, useEffect, useState } from "react";
import { useTranslate } from "../i18n";
import type { Json } from "../store/types";
import { PageIcon } from "../ui/PageIcon";
import type { Anchor } from "../ui/Menu";
import { HostContext } from "./host";
import { languageId, languageName } from "./languages";

const under = (event: MouseEvent<HTMLElement>): Anchor => {
  const box = event.currentTarget.getBoundingClientRect();
  return { x: box.left, y: box.bottom + 6 };
};
/** Düğmeye basmak editördeki imleci oynatmasın. */
const keepCaret = (event: { preventDefault: () => void }) => event.preventDefault();

/** Kutu simgesi blokta metin olarak durur; bozuksa öntanımlı simge çıkar. */
export function readBlockIcon(text: string): Json {
  try {
    return text ? (JSON.parse(text) as Json) : null;
  } catch {
    return null;
  }
}

export const calloutBlock = createReactBlockSpec(
  {
    type: "callout",
    propSchema: { icon: { default: "" }, textColor: { default: "default" }, backgroundColor: { default: "default" } },
    content: "inline",
  },
  {
    experimental_keyboard: { enter: "into-children" },
    render: ({ contentRef }) => <p ref={contentRef} />,
    renderFrame: function Callout({ block, editor, slotRef }) {
      const t = useTranslate();
      const host = use(HostContext);
      const icon = readBlockIcon(block.props.icon);
      return (
        <div className="callout" data-fill={block.props.backgroundColor}>
          <button
            type="button"
            contentEditable={false}
            disabled={!editor.isEditable}
            aria-label={t("callout.icon")}
            title={t("callout.icon")}
            onMouseDown={keepCaret}
            onClick={(event) => host?.edit({ name: "icon", block: block.id, anchor: under(event) })}
          >
            {icon ? <PageIcon value={icon} /> : <Lightbulb weight="fill" />}
          </button>
          <div ref={slotRef} className="callout-body" />
        </div>
      );
    },
    toExternalHTML: ({ contentRef, childrenRef }) => (
      <blockquote>
        <p ref={contentRef} />
        <div ref={childrenRef} />
      </blockquote>
    ),
  },
);

export const columnsBlock = createReactBlockSpec(
  {
    type: "columnList",
    propSchema: {},
    content: "none",
    layoutOnly: true,
    children: { allow: ["column"], min: 2 },
  },
  { renderFrame: ({ slotRef }) => <div ref={slotRef} className="columns" /> },
);
export const columnBlock = createReactBlockSpec(
  {
    type: "column",
    propSchema: {},
    content: "none",
    layoutOnly: true,
    placeable: "namedOnly",
    children: { allow: "blocks", exclude: ["columnList"] },
  },
  { renderFrame: ({ slotRef }) => <div ref={slotRef} className="column" /> },
);

type Katex = typeof import("katex").default;
let loadedKatex: Katex | undefined;

/** Formül çizici ilk formülde yüklenir. */
export function useKatex(): Katex | undefined {
  const [katex, setKatex] = useState(() => loadedKatex);
  useEffect(() => {
    if (katex) return;
    let wanted = true;
    void Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([module]) => {
      loadedKatex = module.default;
      if (wanted) setKatex(() => loadedKatex);
    });
    return () => void (wanted = false);
  }, [katex]);
  return katex;
}

export function Formula({ tex }: { tex: string }) {
  const t = useTranslate();
  const katex = useKatex();
  if (!katex) return <span className="math-source">{tex}</span>;
  let html: string;
  try {
    html = katex.renderToString(tex, { displayMode: true, throwOnError: true, trust: false, strict: false });
  } catch (error) {
    const reason = (error as Error).message.replace(/^KaTeX parse error: /, "");
    return <span className="problem">{t("math.wrong", { error: reason })}</span>;
  }
  // Metin KaTeX'ten geçer; `trust: false` iken içinden bağlantı veya HTML çıkmaz.
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

export const mathBlock = createReactBlockSpec(
  { type: "math", propSchema: { tex: { default: "" } }, content: "none" },
  {
    render: function MathBlock({ block, editor }) {
      const t = useTranslate();
      const host = use(HostContext);
      const { tex } = block.props;
      return (
        <button
          type="button"
          className="math"
          disabled={!editor.isEditable}
          onClick={(event) => host?.edit({ name: "math", block: block.id, anchor: under(event) })}
        >
          {tex.trim() ? <Formula tex={tex} /> : <span className="block-hint">{t("math.empty")}</span>}
        </button>
      );
    },
    toExternalHTML: ({ block }) => <p>{`$$${block.props.tex}$$`}</p>,
  },
);

interface Heading {
  id: string;
  level: number;
  text: string;
}
const sameHeadings = (a: Heading[] | null, b: Heading[] | null) => JSON.stringify(a) === JSON.stringify(b);

export const contentsBlock = createReactBlockSpec(
  { type: "contents", propSchema: {}, content: "none" },
  {
    render: function Contents({ editor }) {
      const t = useTranslate();
      const headings = useEditorState({
        editor,
        equalityFn: sameHeadings,
        selector: ({ editor: e }) => {
          const found: Heading[] = [];
          e.prosemirrorState.doc.descendants((node, _, parent) => {
            if (node.type.name === "heading") {
              found.push({ id: parent!.attrs.id as string, level: node.attrs.level as number, text: node.textContent });
            }
            return !node.isTextblock;
          });
          return found.filter(({ text }) => text.trim());
        },
      });
      const top = Math.min(...headings.map(({ level }) => level));
      return (
        <nav className="contents" aria-label={t("block.toc")}>
          {headings.length === 0 && <p className="block-hint">{t("toc.empty")}</p>}
          {headings.map(({ id, level, text }) => (
            <button
              key={id}
              type="button"
              style={{ paddingInlineStart: `${10 + (level - top) * 18}px` }}
              onClick={() => {
                const block = editor.domElement?.querySelector(`[data-node-type=blockOuter][data-id="${CSS.escape(id)}"]`);
                block?.scrollIntoView({ block: "start", behavior: "smooth" });
              }}
            >
              {text}
            </button>
          ))}
        </nav>
      );
    },
    toExternalHTML: () => <span />,
  },
);

const code = createCodeBlockSpec({ defaultLanguage: "text" });

export const codeBlock = createReactBlockSpec(
  createCodeBlockConfig({ defaultLanguage: "text" }),
  {
    meta: { ...code.implementation.meta, highlight: ({ props }) => languageId(props.language) },
    parse: code.implementation.parse,
    parseContent: code.implementation.parseContent,
    render: function CodeBlock({ block, editor, contentRef }) {
      const t = useTranslate();
      const host = use(HostContext);
      const { language } = block.props;
      return (
        <div className="code">
          <div className="code-bar" contentEditable={false}>
            <button
              type="button"
              disabled={!editor.isEditable}
              aria-label={t("code.language")}
              title={t("code.language")}
              onMouseDown={keepCaret}
              onClick={(event) => host?.edit({ name: "language", block: block.id, anchor: under(event) })}
            >
              {language === "text" ? t("code.plain") : (languageName(language) ?? language)}
              <CaretDown weight="bold" aria-hidden />
            </button>
            <button
              type="button"
              aria-label={t("code.copy")}
              title={t("code.copy")}
              onMouseDown={keepCaret}
              onClick={() => {
                const now = editor.getBlock(block.id)?.content as string | { text: string }[] | undefined;
                const text = typeof now === "string" ? now : (now ?? []).map((piece) => piece.text).join("");
                host?.copy(text, t("code.copied"));
              }}
            >
              <Copy />
            </button>
          </div>
          <pre>
            <code ref={contentRef} spellCheck={false} />
          </pre>
        </div>
      );
    },
    toExternalHTML: ({ block, contentRef }) => (
      <pre>
        <code ref={contentRef} className={`language-${block.props.language}`} data-language={block.props.language} />
      </pre>
    ),
  },
  code.extensions,
);
