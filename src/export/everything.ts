import { type Language, translate } from "../i18n";
import { spaceName } from "../spaces/spaces";
import type { Everything } from "../store/backend";
import type { Json, Snapshot } from "../store/types";
import { Workspace } from "../store/workspace";
import { longDate } from "./gather";
import { fileName, toMarkdown } from "./markdown";

/** Bir yedeğin sayfaları Markdown olarak. Alanın ekranda açık olması gerekmez. */
export function readable(names: Parameters<typeof toMarkdown>[2]) {
  return async (backup: Json) => {
    const { pages, settings, contents } = backup as unknown as Snapshot & { contents: { page: string; content: Json }[] };
    const found = new Map(contents.map(({ page, content }) => [page, content]));
    const space = new Workspace({ pages, settings }, { apply: async () => {}, content: async (id) => found.get(id) ?? null });
    return toMarkdown(space, space.livePages(), names);
  };
}

/** Dışa aktarılan yazılarda geçen adlar. */
export const namesIn = (language: Language) => ({
  untitled: translate(language, "page.untitled"),
  files: translate(language, "export.files"),
  name: translate(language, "field.title"),
  language,
  date: (value: string) => longDate(value, language),
});

/** "Her şeyi indir"in dosya adları ve açıklaması. */
export function everything(language: Language): Everything {
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string>) => translate(language, key, values);
  return {
    name: `Mindfern ${new Date().toLocaleDateString("sv")}`,
    nameOf: (each) => fileName(spaceName(each, t), t("spaces.first")),
    readable: readable(namesIn(language)),
    note: { path: `${t("account.download.noteName")}.txt`, text: t("account.download.note") },
  };
}
