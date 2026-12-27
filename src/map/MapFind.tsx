import { MagnifyingGlass } from "@phosphor-icons/react";
import { useTranslate } from "../i18n";
import type { Json } from "../store/types";
import { PageIcon } from "../ui/PageIcon";
import { PLAIN_TYPING } from "../ui/plain";

interface Props {
  query: string;
  onQuery: (query: string) => void;
  results: readonly { id: string; icon: Json; title: string }[];
  onPick: (id: string) => void;
}

/** Haritanın üstündeki arama kutusu; iki görünümde de aynıdır. */
export function MapFind({ query, onQuery, results, onPick }: Props) {
  const t = useTranslate();
  return (
    <div className="map-find">
      <MagnifyingGlass aria-hidden />
      <input
        type="search"
        aria-label={t("map.find")}
        placeholder={t("map.find")}
        {...PLAIN_TYPING}
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && results[0]) onPick(results[0].id);
          else if (event.key === "Escape" && query) {
            event.preventDefault();
            onQuery("");
          }
        }}
      />
      {results.length > 0 && (
        <ul>
          {results.map(({ id, icon, title }) => (
            <li key={id}>
              <button type="button" className="row icon-row" onClick={() => onPick(id)}>
                <PageIcon value={icon} />
                <span className="row-title">{title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
