import { MagnifyingGlass, X } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useTranslate } from "../i18n";
import { Layer } from "../ui/Layer";
import { fold } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";

/** `scripts/licenses.mjs` üretir; aynı metin bir kez durur, parçalar sırasıyla gösterir. */
interface LicenseList {
  parts: { name: string; version: string; license: string; url: string; texts: number[] }[];
  texts: string[];
}

export function Licenses({ onClose }: { onClose: () => void }) {
  const t = useTranslate();
  const [list, setList] = useState<LicenseList>();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string>();
  useEffect(() => {
    // Büyük bir dosya; yalnız bu kutu açılınca okunur.
    void import("./licenses.json").then((file) => setList(file.default));
  }, []);
  const wanted = fold(query.trim());
  const shown = list?.parts.filter(({ name, license }) => fold(`${name} ${license}`).includes(wanted));
  return (
    <Layer label={t("licenses.title")} className="box licenses" onClose={onClose}>
      <button type="button" className="icon-button settings-close" aria-label={t("dialog.close")} onClick={onClose}>
        <X />
      </button>
      <h2>{t("licenses.title")}</h2>
      <p>{t("licenses.about")}</p>
      <label className="search">
        <MagnifyingGlass aria-hidden />
        <input data-autofocus {...PLAIN_TYPING} aria-label={t("licenses.search")} placeholder={t("licenses.search")} value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <ul>
        {shown?.map(({ name, version, license, url, texts }) => {
          const id = `${name} ${version}`;
          return (
            <li key={id}>
              <button type="button" aria-expanded={open === id} onClick={() => setOpen(open === id ? undefined : id)}>
                <b>{id}</b>
                <span>{license}</span>
              </button>
              {open === id && (
                <div>
                  <p>{url}</p>
                  {texts.map((at) => (
                    <pre key={at} tabIndex={0}>
                      {list!.texts[at]}
                    </pre>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {shown?.length === 0 && <p role="status">{t("menu.noResults")}</p>}
    </Layer>
  );
}
