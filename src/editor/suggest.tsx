import { SuggestionMenu } from "@blocknote/core/extensions";
import { SuggestionMenuController, type SuggestionMenuProps, useBlockNoteEditor, useExtension, useSuggestionMenuKeyboardHandler } from "@blocknote/react";
import { ArrowsClockwise, BookmarkSimple, Browser, CalendarBlank, DotsThree, GridNine, MagicWand, Microphone, PencilLine, PenNib, Plant, Plus, Presentation, TextAlignLeft } from "@phosphor-icons/react";
import { type ReactNode, useContext, useEffect, useRef, type ReactElement, useState } from "react";
import { LanguageContext, type MessageKey, type Translate, useTranslate } from "../i18n";
import { Layer } from "../ui/Layer";
import { type Anchor, fold, usePlace } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";
import { PLAIN_TYPING } from "../ui/plain";
import { type BlockKind, newBlock, OTHER_KINDS, PAGE_KINDS, putBlock, RICH_KINDS, TEXT_KINDS } from "./blocks";
import { addDays, dayId, dayLabel } from "./dates";
import type { EditorHost } from "./host";
import { chooseFiles } from "../ui/files";
import { FILE_KINDS } from "./media";
import { VIEW_ICONS } from "../database/parts";
import type { Editor } from "./schema";
import { abilities } from "../shell/abilities";

export interface Suggestion {
  id: string;
  label: string;
  group?: string;
  icon: ReactNode;
  hint?: string;
  words?: string;
  run: () => void;
}

/** 0: adı böyle başlıyor, 1: bir sözcüğü böyle başlıyor, 2: içinde geçiyor, 3: harfleri sırayla var. */
export function rank(query: string, label: string, words = ""): number {
  const wanted = fold(query.trim());
  const name = fold(label);
  const all = `${name} ${fold(words)}`;
  if (name.startsWith(wanted)) return 0;
  if (all.split(/\s+/).some((word) => word.startsWith(wanted))) return 1;
  if (all.includes(wanted)) return 2;
  let at = -1;
  for (const char of wanted) if ((at = name.indexOf(char, at + 1)) < 0) return Number.POSITIVE_INFINITY;
  return 3;
}

export function filterSuggestions<T extends { label: string; words?: string }>(items: T[], query: string): T[] {
  if (!query.trim()) return items;
  return items
    .map((item) => ({ item, score: rank(query, item.label, item.words) }))
    .filter(({ score }) => Number.isFinite(score))
    .sort((a, b) => a.score - b.score)
    .map(({ item }) => item);
}

/** Seçileni Tab da ekler. IME yazımı, kısayollar ve boş liste tuşu kendi işine bırakır. */
export const picksWithTab = ({ key, shiftKey, ctrlKey, altKey, metaKey, isComposing, keyCode }: KeyboardEvent) =>
  key === "Tab" && !shiftKey && !ctrlKey && !altKey && !metaKey && !isComposing && keyCode !== 229;

/** İmleçten önceki son "@" bir sözcüğün içinde mi? E-posta adresi öyledir. */
const inAddress = (before: string) => /\S@[^@]*$/.test(before);

/** Yazının yanında açılan liste. Enter'ı kitaplık dinler, Tab'ı biz. */
function Suggested({ mention = false, ...props }: SuggestionMenuProps<Suggestion> & { mention?: boolean }) {
  const editor = useBlockNoteEditor();
  const field = editor.domElement;
  const { items, selectedIndex, onItemClick, loadingState } = props;
  const chosen = loadingState === "loading-initial" || selectedIndex === undefined ? undefined : items[selectedIndex];
  useEffect(() => {
    if (!field || !chosen) return;
    const pick = (event: KeyboardEvent) => {
      if (!picksWithTab(event)) return;
      const { parent, parentOffset } = editor.prosemirrorState.selection.$from;
      if (mention && inAddress(parent.textBetween(0, parentOffset, undefined, "\ufffc"))) return;
      // Editörün kendi Tab'ı satırı içeri alır, tabloda öbür hücreye geçer.
      event.preventDefault();
      event.stopPropagation();
      onItemClick?.(chosen);
    };
    field.addEventListener("keydown", pick, true);
    return () => field.removeEventListener("keydown", pick, true);
  }, [editor, field, chosen, onItemClick, mention]);
  return <SuggestList {...props} />;
}

const Mentioned = (props: SuggestionMenuProps<Suggestion>) => <Suggested {...props} mention />;

function SuggestList({ items, selectedIndex, onItemClick, loadingState }: SuggestionMenuProps<Suggestion>) {
  const t = useTranslate();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);
  if (loadingState === "loading-initial") return null;
  return (
    <div ref={list} id={LIST} role="listbox" className="suggest" aria-label={t("editor.suggestions")}>
      {items.map((item, i) => (
        <div key={item.id} role="presentation">
          {item.group && item.group !== items[i - 1]?.group && <p>{item.group}</p>}
          <button
            type="button"
            id={optionId(i)}
            role="option"
            tabIndex={-1}
            aria-selected={i === selectedIndex}
            className="menu-row"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onItemClick?.(item)}
          >
            {item.icon}
            <span className="menu-label">{item.label}</span>
            {item.hint && <kbd>{item.hint}</kbd>}
          </button>
        </div>
      ))}
      {items.length === 0 && <p role="status">{t("menu.noResults")}</p>}
    </div>
  );
}

// Kitaplık, yazı alanını listeye bu adlarla bağlar.
const LIST = "bn-suggestion-menu";
const optionId = (i: number) => `${LIST}-item-${i}`;

interface AddMenuProps {
  lists: ReturnType<typeof useLists>;
  anchor: Anchor;
  /** Yalnız bir şey seçilince çağrılır; `inline` ise seçilen, satırın içine yazılır. */
  onPick: (item: Suggestion, inline: boolean) => void;
  onClose: () => void;
}

/** "Ekle" düğmesinin listesi: "/" ile aynı satırlar, üstte arama kutusu. Seçilene kadar sayfaya dokunmaz. */
export function AddMenu({ lists, anchor, onPick, onClose }: AddMenuProps) {
  const t = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const place = usePlace(box, anchor);
  const [query, setQuery] = useState("");
  const [links, setLinks] = useState(false);
  const [all, setAll] = useState(false);
  const items = links ? lists.linkItems(query) : lists.addItems(query, all);
  const search = (text: string) => {
    setQuery(text);
    setSelectedIndex(0);
  };
  const pick = (item: Suggestion) => {
    // "[[" listesi yazının içinde açılır ve vazgeçilince iz bırakabilir; sayfa da bu kutuda seçilir.
    if (!links && item.id === "link") {
      setLinks(true);
      search("");
    } else if (item.id === ALL) {
      setAll(true);
      search("");
    } else {
      onClose();
      onPick(item, links);
    }
  };
  const { selectedIndex, setSelectedIndex, handler } = useSuggestionMenuKeyboardHandler(items, pick);
  const label = t(links ? "block.link" : "editor.add");
  return (
    <Layer label={label} className="menu" style={{ left: place.x, top: place.y }} onClose={onClose}>
      <div ref={box} className="add-menu">
        <input
          data-autofocus
          className="field"
          role="combobox"
          aria-expanded
          aria-controls={LIST}
          aria-activedescendant={items.length ? optionId(selectedIndex) : undefined}
          aria-label={t("menu.search")}
          {...PLAIN_TYPING}
          placeholder={t(links ? "block.link" : "menu.search")}
          value={query}
          onChange={(event) => search(event.target.value)}
          onKeyDown={(event) => {
            if (picksWithTab(event.nativeEvent) && items.length) {
              event.preventDefault();
              pick(items[selectedIndex]!);
            } else handler(event);
          }}
        />
        <SuggestList items={items} selectedIndex={selectedIndex} onItemClick={pick} loadingState="loaded" />
      </div>
    </Layer>
  );
}

const ALL = "all";
/** Yalnız not isteyenin, bir şey yazmadan gördükleri. */
const BRIEF = new Set(["text", "h1", "h2", "h3", "todo", "bullet", "number", "toggle", "quote", "callout", "divider", "page", "link", "ink", "image", "file", "table"]);

type Source = (query: string) => Promise<Suggestion[]>;

type Host = Pick<EditorHost, "brief" | "linkable" | "createPage" | "createDatabase" | "createBoard" | "createSheet" | "createInk" | "openPage" | "openNew" | "createSynced" | "documents" | "notify" | "edit" | "inside" | "assistant">;

const DATABASES = [
  { view: "table", label: "block.databaseTable", words: "veritabanı tablo liste database table" },
  { view: "board", label: "block.databaseBoard", words: "veritabanı pano kanban iş database board" },
  { view: "calendar", label: "block.databaseCalendar", words: "veritabanı takvim tarih database calendar" },
] as const;
const PAGES_IN_LINKS = 9;
const PAGES_IN_MENTIONS = 8;

/** Listelerin satırları; "/", "[[", "@" ve "Ekle" düğmesi buradan alır. */
export function useLists({ editor, host, onWrite }: { editor: Editor; host: Host; onWrite: (what: "continue" | "compose" | "summary") => void }) {
  const t = useTranslate();
  const language = useContext(LanguageContext);
  const menus = useExtension(SuggestionMenu, { editor });
  const insert = (type: "pageLink" | "date", props: Record<string, string>) =>
    editor.insertInlineContent([{ type, props }, " "] as never);

  const describeKind = (kind: BlockKind, group: MessageKey): Suggestion => ({
    id: kind.id,
    label: t(kind.label),
    group: t(group),
    icon: <kind.Icon />,
    hint: kind.hint,
    words: kind.words,
    run: () => {
      const { id } = putBlock(editor, newBlock(kind));
      // Boş formüle ya da düğmeye bakılmaz; ayar penceresi hemen açılır.
      const name = kind.id;
      if (name === "math" || name === "button") {
        requestAnimationFrame(() => {
          const box = editor.domElement?.querySelector(`[data-id="${CSS.escape(id)}"] .${name === "math" ? "math" : "button-block"}`)?.getBoundingClientRect();
          if (box) host.edit({ name, block: id, anchor: { x: box.left, y: box.bottom + 6 } });
        });
      }
    },
  });
  const describeFile = (kind: (typeof FILE_KINDS)[number]): Suggestion => ({
    id: kind.id,
    label: t(kind.label),
    group: t("editor.group.media"),
    icon: <kind.Icon />,
    words: kind.words,
    run: () => {
      const { id } = editor.getTextCursorPosition().block;
      void chooseFiles(kind.accept).then((files) => {
        if (files.length) host.documents.onFiles(editor, files, id);
        else editor.focus();
      });
    },
  });
  const describeDatabase = ({ view, label, words }: (typeof DATABASES)[number]): Suggestion => {
    const Drawn = VIEW_ICONS[view];
    return {
      id: `database-${view}`,
      label: t(label),
      group: t("editor.group.pages"),
      icon: <Drawn />,
      words,
      run: () => void putBlock(editor, { type: "database", props: { page: host.createDatabase(view) } }),
    };
  };
  const describeAddress = (kind: "embed" | "bookmark", icon: ReactElement, words: string): Suggestion => ({
    id: kind,
    label: t(`block.${kind}`),
    group: t("editor.group.media"),
    icon,
    words,
    run: () => {
      const { id } = editor.getTextCursorPosition().block;
      const box = editor.domElement?.querySelector(`[data-node-type=blockOuter][data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect();
      host.edit({ name: "address", kind, block: id, anchor: { x: box?.left ?? 0, y: (box?.top ?? 0) + 4 } });
    },
  });
  const blockItems = (): Suggestion[] => [
    ...[...TEXT_KINDS, ...OTHER_KINDS].map((kind) => describeKind(kind, "editor.group.text")),
    {
      ...describe(PAGE_KINDS.page, t),
      id: "page",
      run: () => {
        const id = host.createPage("");
        putBlock(editor, { type: "page", props: { page: id } });
        host.openNew(id);
      },
    },
    {
      ...describe(PAGE_KINDS.link, t),
      id: "link",
      run: () => menus.openSuggestionMenu("[["),
    },
    {
      id: "board",
      label: t("block.board"),
      group: t("editor.group.pages"),
      icon: <Presentation />,
      words: "beyaz tahta çizim pano şema akış whiteboard board canvas diagram",
      run: () => {
        const page = host.createBoard();
        putBlock(editor, { type: "page", props: { page } });
        host.openPage(page);
      },
    },
    {
      id: "sheet",
      label: t("block.sheet"),
      group: t("editor.group.pages"),
      icon: <GridNine />,
      words: "hesap tablosu excel hücre formül bütçe spreadsheet sheet calc",
      run: () => {
        const page = host.createSheet();
        putBlock(editor, { type: "page", props: { page } });
        host.openPage(page);
      },
    },
    {
      id: "ink",
      label: t("block.ink"),
      group: t("editor.group.pages"),
      icon: <PenNib />,
      words: "el yazısı çizim kalem mürekkep elle handwriting ink draw pen sketch",
      run: () => void putBlock(editor, { type: "ink", props: { page: host.createInk() } }),
    },
    ...(host.inside ? [] : DATABASES.map(describeDatabase)),
    ...(abilities.voice
      ? [
        {
          id: "voice",
          label: t("block.voice"),
          group: t("editor.group.media"),
          icon: <Microphone />,
          words: "ses kayıt kaydet mikrofon konuşma yazıya çevir voice record microphone dictate transcribe",
          run: () => void putBlock(editor, { type: "audio" }),
        },
        ]
      : []),
    ...FILE_KINDS.map(describeFile),
    ...(abilities.outside
      ? [
          describeAddress("embed", <Browser />, "gömme embed youtube vimeo spotify figma harita maps google docs"),
          describeAddress("bookmark", <BookmarkSimple />, "yer imi bağlantı kart site bookmark link card"),
        ]
      : []),
    ...RICH_KINDS.map((kind) => describeKind(kind, "editor.group.layout")),
    ...(host.inside
      ? []
      : [
          {
            id: "synced",
            label: t("block.synced"),
            group: t("editor.group.layout"),
            icon: <ArrowsClockwise />,
            words: "eşzamanlı aynı kopya tekrar synced reuse",
            run: () => {
              const page = host.createSynced({ v: 1, blocks: [{ id: crypto.randomUUID(), type: "text" }] });
              host.documents.fresh = page;
              putBlock(editor, { type: "synced", props: { page } });
            },
          },
        ]),
    ...(host.assistant
      ? [
          { id: "ai-continue", label: t("write.continue"), group: t("editor.group.assistant"), icon: <PencilLine />, words: "asistan yapay zeka sürdür tamamla assistant ai continue", run: () => onWrite("continue") },
          { id: "ai-compose", label: t("write.compose"), group: t("editor.group.assistant"), icon: <MagicWand />, words: "asistan yapay zeka metin üret assistant ai write generate", run: () => onWrite("compose") },
          ...(host.inside ? [] : [{ id: "ai-summary", label: t("write.summary"), group: t("editor.group.assistant"), icon: <TextAlignLeft />, words: "asistan yapay zeka özet assistant ai summarize", run: () => onWrite("summary") }]),
          { id: "ai-ask", label: t("write.ask"), group: t("editor.group.assistant"), icon: <Plant />, words: "asistan yapay zeka soru sohbet assistant ai ask chat", run: () => host.assistant!.ask() },
        ]
      : []),
  ];
  /** "Hepsini göster"e bir kez basılınca bu sayfada uzun kalır. */
  const [whole, setWhole] = useState(false);
  /** Kısa liste yalnız boş aramada görünür; yazılan her zaman hepsinde aranır. */
  const addItems = (query: string, all = whole): Suggestion[] => {
    const items = blockItems();
    if (!host.brief || all || query.trim()) return filterSuggestions(items, query);
    const few = items.filter(({ id }) => BRIEF.has(id));
    const showAll = () => {
      setWhole(true);
      menus.openSuggestionMenu("/");
    };
    return [...few, { id: ALL, label: t("editor.all", { count: String(items.length - few.length) }), icon: <DotsThree />, run: showAll }];
  };
  const pageItems = (query: string, most: number): Suggestion[] =>
    filterSuggestions(
      host.linkable().map((page) => ({ page, label: page.title || t("page.untitled") })),
      query,
    )
      .slice(0, most)
      .map(({ page, label }) => ({
        id: page.id,
        label,
        icon: <PageIcon value={page.icon} />,
        run: () => insert("pageLink", { page: page.id }),
      }));
  const linkItems = (query: string): Suggestion[] => {
    const title = query.replace(/\]+$/, "").trim();
    const found = pageItems(title, PAGES_IN_LINKS);
    if (!title || found.some(({ label }) => fold(label) === fold(title))) return found;
    return [
      ...found,
      {
        id: "new",
        label: t("editor.createPage", { title }),
        icon: <Plus />,
        run: () => insert("pageLink", { page: host.createPage(title, true) }),
      },
    ];
  };
  const dateItems = (query: string): Suggestion[] => {
    const now = new Date();
    const days = [
      { label: t("date.today"), days: 0 },
      { label: t("date.tomorrow"), days: 1 },
      { label: t("date.nextWeek"), days: 7 },
    ];
    return filterSuggestions(days, query).map(({ label, days: away }) => {
      const date = dayId(addDays(now, away));
      return {
        id: `day${away}`,
        label,
        group: t("editor.group.date"),
        icon: <CalendarBlank />,
        hint: away > 1 ? dayLabel(date, language) : undefined,
        run: () => insert("date", { date }),
      };
    });
  };
  const mentions = (query: string) => {
    // "@" e-posta yazarken de geçer; hiçbir şeye uymuyorsa menü görünmez.
    const found = pageItems(query, PAGES_IN_MENTIONS).map((item) => ({ ...item, group: t("editor.group.pages") }));
    return [...dateItems(query), ...found];
  };

  return { addItems, linkItems, mentions };
}

/** Yazarken açılan listeler. */
export function Suggestions({ addItems, linkItems, mentions }: ReturnType<typeof useLists>) {
  const menu = { suggestionMenuComponent: Suggested, onItemClick: (item: Suggestion) => item.run() };
  return (
    <>
      <SuggestionMenuController<Source>
        triggerCharacter="/"
        getItems={async (query) => addItems(query)}
        {...menu}
      />
      <SuggestionMenuController<Source> triggerCharacter="[[" getItems={async (query) => linkItems(query)} {...menu} />
      <SuggestionMenuController<Source> triggerCharacter="@" getItems={async (query) => mentions(query)} {...menu} suggestionMenuComponent={Mentioned} />
    </>
  );
}

const describe = (kind: (typeof PAGE_KINDS)[keyof typeof PAGE_KINDS], t: Translate) => ({
  label: t(kind.label),
  group: t("editor.group.pages"),
  icon: <kind.Icon />,
  words: kind.words,
  hint: "hint" in kind ? kind.hint : undefined,
});
