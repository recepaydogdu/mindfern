import { createExtension, createStore } from "@blocknote/core";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { fold } from "../ui/Menu";

export type Match = { from: number; to: number };
interface FindState {
  query: string;
  matches: Match[];
  at: number;
  /** Yalnız bul çubuğu açıkken işaretlenir. */
  marks: DecorationSet;
}

const EMPTY: FindState = { query: "", matches: [], at: 0, marks: DecorationSet.empty };
const key = new PluginKey<FindState>("find");

/**
 * Sadeleştirilmiş metinde arar ama özgün yerleri döndürür. `ş` iki işaretten oluşsa da
 * eşleşme harfin ortasından başlamaz.
 */
export function findInText(text: string, query: string): Match[] {
  const wanted = fold(query);
  if (!wanted) return [];
  let plain = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let at = 0;
  for (const char of text) {
    const folded = fold(char);
    for (let i = 0; i < folded.length; i++) {
      starts.push(at);
      ends.push(at + char.length);
    }
    // Harfin üstüne ayrı yazılmış işaret, önündeki harfe aittir.
    if (!folded && ends.length) ends[ends.length - 1] = at + char.length;
    plain += folded;
    at += char.length;
  }
  const found: Match[] = [];
  for (let i = plain.indexOf(wanted); i >= 0; i = plain.indexOf(wanted, i + wanted.length)) {
    found.push({ from: starts[i]!, to: ends[i + wanted.length - 1]! });
  }
  return found;
}

function findInDocument(doc: Node, query: string): Match[] {
  const matches: Match[] = [];
  if (query) {
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      const text = node.textBetween(0, node.content.size, undefined, "\ufffc");
      for (const { from, to } of findInText(text, query)) matches.push({ from: pos + 1 + from, to: pos + 1 + to });
      return false;
    });
  }
  return matches;
}

function build(doc: Node, query: string, near: number): FindState {
  if (!query) return EMPTY;
  const matches = findInDocument(doc, query);
  const at = Math.max(0, matches.findIndex((match) => match.from >= near));
  return withMarks(doc, { query, matches, at, marks: DecorationSet.empty });
}

const withMarks = (doc: Node, state: FindState): FindState => ({
  ...state,
  marks: DecorationSet.create(
    doc,
    state.matches.map(({ from, to }, i) => Decoration.inline(from, to, { class: i === state.at ? "found now" : "found" })),
  ),
});

type Action = { query: string } | { step: 1 | -1 };

/** Sayfada bul ve değiştir. */
export const FindExtension = createExtension(({ editor }) => {
  const store = createStore({ query: "", count: 0, at: 0 });
  const read = () => key.getState(editor.prosemirrorState) ?? EMPTY;
  const send = (action: Action) => editor.transact((tr) => void tr.setMeta(key, action).setMeta("addToHistory", false));
  const show = () => {
    const { matches, at } = read();
    const match = matches[at];
    if (!match) return;
    const { node } = editor.prosemirrorView.domAtPos(match.from);
    (node instanceof Element ? node : node.parentElement)?.scrollIntoView({ block: "center" });
  };
  const swap = (targets: Match[], text: string) =>
    editor.transact((tr) => {
      for (const { from, to } of [...targets].reverse()) {
        if (text) tr.insertText(text, from, to);
        else tr.delete(from, to);
      }
    });
  return {
    key: "find",
    store,
    search(query: string) {
      send({ query });
      show();
    },
    step(by: 1 | -1) {
      send({ step: by });
      show();
    },
    replace(text: string) {
      const { matches, at } = read();
      const match = matches[at];
      if (!match) return;
      swap([match], text);
      show();
    },
    /** Kaç yerde değiştiğini döndürür; hepsi tek adımda geri alınır. */
    replaceAll(text: string) {
      const { matches } = read();
      swap(matches, text);
      return matches.length;
    },
    prosemirrorPlugins: [
      new Plugin<FindState>({
        key,
        state: {
          init: () => EMPTY,
          apply(tr, old, _, { doc }) {
            const action = tr.getMeta(key) as Action | undefined;
            if (action && "query" in action) return build(doc, action.query, tr.selection.from);
            if (tr.docChanged && old.query) {
              const now = old.matches[old.at];
              return build(doc, old.query, now ? tr.mapping.map(now.from) : 0);
            }
            if (!action || !old.matches.length) return old;
            return withMarks(doc, { ...old, at: (old.at + action.step + old.matches.length) % old.matches.length });
          },
        },
        props: { decorations: (state) => key.getState(state)?.marks },
        view: () => ({
          update(view) {
            const { query, matches, at } = key.getState(view.state)!;
            const old = store.state;
            if (old.query !== query || old.count !== matches.length || old.at !== at) {
              store.setState({ query, count: matches.length, at });
            }
          },
        }),
      }),
    ],
  };
});
