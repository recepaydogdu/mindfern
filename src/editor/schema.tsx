import { BlockNoteSchema, createHeadingBlockSpec, defaultBlockSpecs, defaultInlineContentSpecs, defaultStyleSpecs } from "@blocknote/core";
import { createReactBlockSpec, createReactInlineContentSpec } from "@blocknote/react";
import { Question } from "@phosphor-icons/react";
import { use, useSyncExternalStore } from "react";
import { DatabaseBlock } from "../database/DatabaseBlock";
import { useTranslate } from "../i18n";
import { InkBlock } from "../ink/InkBlock";
import { noteMark } from "../notes/mark";
import { PageIcon } from "../ui/PageIcon";
import { dayLabel } from "./dates";
import { UNKNOWN } from "./format";
import { HostContext } from "./host";
import { buttonBlock } from "./button";
import { audioBlock, bookmarkBlock, embedBlock, fileBlock, imageBlock, videoBlock } from "./media";
import { calloutBlock, codeBlock, columnBlock, columnsBlock, contentsBlock, mathBlock } from "./rich";
import { SyncedBlock } from "./synced";

const NEVER = () => () => {};

/** Sayfanın adı ve simgesi; sayfa değişince burada da değişir. */
function PageName({ id, block }: { id: string; block?: boolean }) {
  const host = use(HostContext);
  const t = useTranslate();
  const page = useSyncExternalStore(host?.subscribe ?? NEVER, () => host?.page(id));
  const live = page?.trashed_at === null;
  const name = page ? page.title || t("page.untitled") : t("editor.pageGone");
  return (
    <a
      className={block ? "page-line" : "page-mention"}
      role="link"
      tabIndex={-1}
      draggable={false}
      data-gone={live ? undefined : ""}
      data-page-link={live ? id : undefined}
      title={page && !live ? t("editor.pageTrashed") : undefined}
      onClick={(event) => {
        event.preventDefault();
        if (page) host?.openPage(id);
      }}
    >
      <PageIcon value={page?.icon ?? null} />
      <span>{name}</span>
    </a>
  );
}

const pageBlock = createReactBlockSpec(
  { type: "page", propSchema: { page: { default: "" } }, content: "none" },
  {
    render: ({ block }) => <PageName id={block.props.page} block />,
    toExternalHTML: ({ block }) => <PageName id={block.props.page} />,
  },
);

function UnknownBlock() {
  const t = useTranslate();
  return (
    <p className="unknown-block">
      <Question aria-hidden />
      {t("editor.unknownBlock")}
    </p>
  );
}
const unknownBlock = createReactBlockSpec(
  { type: UNKNOWN, propSchema: { raw: { default: "{}" } }, content: "none" },
  { render: UnknownBlock },
);

const syncedBlock = createReactBlockSpec(
  { type: "synced", propSchema: { page: { default: "" } }, content: "none" },
  {
    render: ({ block, editor }) => (
      <SyncedBlock id={block.id} page={block.props.page} editor={editor as unknown as Editor} />
    ),
    toExternalHTML: () => <span />,
  },
);

const databaseBlock = createReactBlockSpec(
  { type: "database", propSchema: { page: { default: "" } }, content: "none" },
  {
    render: ({ block }) => <DatabaseBlock id={block.props.page} block={block.id} />,
    toExternalHTML: ({ block }) => <PageName id={block.props.page} />,
  },
);

const inkBlock = createReactBlockSpec(
  { type: "ink", propSchema: { page: { default: "" } }, content: "none" },
  {
    render: ({ block }) => <InkBlock id={block.props.page} />,
    toExternalHTML: ({ block }) => <PageName id={block.props.page} />,
  },
);

const pageLinkInline = createReactInlineContentSpec(
  { type: "pageLink", propSchema: { page: { default: "" } }, content: "none" },
  { render: ({ inlineContent }) => <PageName id={inlineContent.props.page} /> },
);

function DateChip({ date }: { date: string }) {
  const host = use(HostContext);
  return (
    <time className="date-chip" dateTime={date}>
      {dayLabel(date, host?.language ?? "en")}
    </time>
  );
}
const dateInline = createReactInlineContentSpec(
  { type: "date", propSchema: { date: { default: "" } }, content: "none" },
  { render: ({ inlineContent }) => <DateChip date={inlineContent.props.date} /> },
);

let boxes = 0;
/** Kitaplık yapılacak kutusuna ad vermez; ekran okuyucu yanındaki yazıyı okusun. */
function namedCheckBox() {
  const spec = defaultBlockSpecs.checkListItem;
  const render = spec.implementation.render!;
  const named: typeof render = function (block, editor) {
    const made = render.call(this, block, editor);
    const box = (made.dom as HTMLElement).querySelector?.("input");
    if (box && made.contentDOM) {
      const id = `yapilacak-${++boxes}`;
      box.id = `${id}-kutu`;
      made.contentDOM.id = id;
      box.setAttribute("aria-label", editor.dictionary.placeholders.checkListItem ?? "");
      box.setAttribute("aria-labelledby", `${box.id} ${id}`);
    }
    return made;
  };
  return { ...spec, implementation: { ...spec.implementation, render: named } };
}

export const schema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph,
    heading: createHeadingBlockSpec({ levels: [1, 2, 3], allowToggleHeadings: false }),
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    checkListItem: namedCheckBox(),
    toggleListItem: defaultBlockSpecs.toggleListItem,
    quote: defaultBlockSpecs.quote,
    divider: defaultBlockSpecs.divider,
    callout: calloutBlock(),
    codeBlock: codeBlock(),
    table: defaultBlockSpecs.table,
    math: mathBlock(),
    contents: contentsBlock(),
    columnList: columnsBlock(),
    column: columnBlock(),
    page: pageBlock(),
    synced: syncedBlock(),
    database: databaseBlock(),
    ink: inkBlock(),
    image: imageBlock(),
    video: videoBlock(),
    audio: audioBlock(),
    file: fileBlock(),
    embed: embedBlock(),
    bookmark: bookmarkBlock(),
    button: buttonBlock(),
    unknown: unknownBlock(),
  },
  styleSpecs: { ...defaultStyleSpecs, note: noteMark() },
  inlineContentSpecs: { ...defaultInlineContentSpecs, pageLink: pageLinkInline, date: dateInline },
});

export type Editor = typeof schema.BlockNoteEditor;
export type EditorBlockOf = Editor["document"][number];
