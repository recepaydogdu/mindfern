import { bytes, zip } from "./zips";

/* Uydurma dışa aktarmalar: hem sınamalarda hem tarayıcıda denemede kullanılır. Gerçek kimseye ait değildir. */

/** 1×1 PNG; her biri ayrı olsun diye sonuna sayı eklenir. */
export const png = (n = 0) => new Uint8Array([...Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"), ...bytes(String(n))]);
const usec = (day: number) => (Date.UTC(2023, 0, 1, 9) + day * 86_400_000) * 1000;

export interface Keep {
  title?: unknown;
  [name: string]: unknown;
}
export const keepNote = (note: Keep, day = 0) => JSON.stringify({ color: "DEFAULT", isTrashed: false, isPinned: false, isArchived: false, title: "", userEditedTimestampUsec: usec(day) + 3_600_000_000, createdTimestampUsec: usec(day), ...note });

/** En az 300 notluk Takeout. `parts`: ekler ayrı zip'te. */
export function takeout(folder: string, count = 320): { notes: Record<string, string | Uint8Array>; media: Record<string, Uint8Array> } {
  const at = `Takeout/${folder}/`;
  const notes: Record<string, string | Uint8Array> = { "Takeout/archive_browser.html": "<html></html>", [`${at}Labels.txt`]: "Ev\nİş" };
  const media: Record<string, Uint8Array> = {};
  const add = (name: string, note: Keep, day: number) => {
    notes[`${at}${name}.json`] = keepNote(note, day);
    notes[`${at}${name}.html`] = `<html><body><div class="note">${note.title ?? ""}</div></body></html>`;
  };
  for (let i = 0; i < count - 10; i++) {
    if (i % 3 === 0) add(`Liste ${i}`, { title: `Alışveriş ${i}`, listContent: [{ text: "süt", isChecked: true }, { text: "ekmek", isChecked: false }], labels: [{ name: "Ev" }] }, i);
    else if (i % 3 === 1) {
      add(`Not ${i}`, { title: `Fikir ${i}`, textContent: `Uydurma not ${i}\nikinci satır`, ...(i % 30 === 1 && { attachments: [{ filePath: `resim${i}.jpeg`, mimetype: "image/jpeg" }] }) }, i);
      if (i % 30 === 1) media[`${at}resim${i}.jpg`] = png(i);
    } else add(`2023-01-01T09_00_00.${i}+03_00`, { textContent: `Başlıksız not ${i}: çay demlendi mi?` }, i);
  }
  add("Toplantı", { title: "Toplantı", textContent: "birinci", isPinned: true, color: "RED" }, 400);
  add("Toplantı(1)", { title: "Toplantı", textContent: "ikinci", sharees: [{ isOwner: true, email: "a@example.com" }, { isOwner: false, email: "b@example.com" }] }, 401);
  add("Biçim", { title: "Biçim", textContent: "kalın söz ve bağlantı", textContentHtml: '<p dir="ltr"><span style="font-weight:bold">kalın</span> söz ve <a href="https://example.com/x">bağlantı</a></p><script>alert(1)</script>' }, 402);
  add("Ses", { title: "Ses", attachments: [{ filePath: "ses.3gp", mimetype: "audio/3gpp" }, { filePath: "çizim.png", mimetype: "image/png" }] }, 403);
  media[`${at}ses.3gp`] = bytes("ses");
  media[`${at}çizim.png`] = png(9001);
  add("Kart", { title: "Kart", textContent: "okunacak", annotations: [{ source: "WEBLINK", title: "Örnek", description: "Örnek site", url: "https://example.com/yazi" }, { source: "WEBLINK", title: "Kötü", url: "javascript:alert(1)" }] }, 404);
  add("Eksik ek", { title: "Eksik ek", textContent: "resmi yok", attachments: [{ filePath: "yok.png", mimetype: "image/png" }] }, 405);
  add("Eski", { title: "Eski iş", textContent: "arşivdeki", isArchived: true }, 406);
  add("Atılan", { title: "Atılan", textContent: "çöp", isTrashed: true }, 407);
  add("Hatırlat", { title: "Hatırlat", textContent: "yarın", tasks: [{ id: "x" }] }, 408);
  notes[`${at}Bozuk.json`] = '{"title": "Bozuk", "textCont';
  return { notes, media };
}

const info = (id: string, more: object = {}) => JSON.stringify({ version: 2, type: "net.daringfireball.markdown", creatorIdentifier: "net.shinyfrog.bear", "net.shinyfrog.bear": { uniqueIdentifier: id, creationDate: "2024-03-01T10:00:00Z", modificationDate: "2024-03-02T10:00:00Z", pinned: 0, archived: 0, trashed: 0, ...more } });
export const BEAR: Record<string, string | Uint8Array> = Object.fromEntries(
  (
    [
      ["Gezi planı", "# Gezi planı\n#yolculuk #ev/yaz tatili#\n\n==önemli== ve ~altı çizili~, %50 #indirim günü\nBak: [[Bavul]], [[Bavul/Giysi|giysiler]], [[Yok böyle]], [[İkiz]]\n[bavul](bear://x-callback-url/open-note?id=B-2)\n- [ ] bilet\n- [x] otel\n\n![](assets/harita%20(1).png)<!-- {\"width\":320} -->\n[plan.pdf](assets/plan.pdf)<!-- {\"embed\":\"true\"} -->\n\n```\n#kod [[kod]] ~x~\n```\n`#satır içi`", { pinned: 1 }, { "assets/harita (1).png": png(1), "assets/plan.pdf": "pdf", "assets/unutulan.png": png(2) }],
      ["Bavul", "# Bavul\n## Giysi\n- mont\n\n[[Gezi planı]]"],
      ["İkiz", "# İkiz\nbir"],
      ["İkiz 1", "# İkiz\niki"],
      ["Eski", "# Eski\narşiv", { archived: 1, archivedDate: "2024-04-01T10:00:00Z" }],
      ["Çöp", "# Çöp\nsilinmiş", { trashed: 1, trashedDate: "2024-04-01T10:00:00Z" }],
      ["Kilitli", "xxxx", { encrypted: 1 }],
      ["Başlıksız", "Yalnız bir satır\n#1234 dosyası"],
    ] as [string, string, object?, Record<string, string | Uint8Array>?][]
  ).flatMap(([name, text, more, files = {}], i) => {
    const at = `Bear Notes 2026/${name}.textbundle/`;
    return [[`${at}info.json`, info(`B-${i + 1}`, more)], [`${at}text.md`, text], ...Object.entries(files).map(([path, data]) => [at + path, data])] as [string, string | Uint8Array][];
  }),
);
export const bearBackup = () => zip({ ...BEAR, "Bear Notes 2026/tags.json": "{}" });

const guid = (n: number) => `${String(n).padStart(8, "0")}-1111-2222-3333-444444444444`;
export const noteLink = (n: number, text: string) => `<a href="evernote:///view/123/s1/${guid(n)}/${guid(n)}/" rel="noopener">${text}</a>`;
export const enex = (notes: [title: string, content: string, more?: string][]) =>
  `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export4.dtd"><en-export>${notes.map(([title, content, more = ""]) => `<note><title>${title}</title><created>20240301T100000Z</created>${more}<content><![CDATA[<?xml version="1.0"?><!DOCTYPE en-note SYSTEM "x"><en-note>${content}</en-note>]]></content></note>`).join("")}</en-export>`;
export const LINKED = enex([
  ["İçindekiler", `<div>${noteLink(1, "Tarif")}</div><div>${noteLink(1, "şu tarife bak")}</div><div>${noteLink(2, "Aynı ad")}</div><div>${noteLink(3, "Silinmiş not")}</div><div><a href="https://example.com/a">dış</a> <a href="https://www.evernote.com/shard/s1/sh/${guid(4)}/abc">Tarif</a></div>`],
  ["Tarif", "<div>un, su</div>"],
  ["Aynı ad", "<div>bir</div>"],
  ["Aynı ad", "<div>iki</div>"],
  ["Hatırlatmalı", "<div>ara</div>", "<note-attributes><reminder-time>20270101T100000Z</reminder-time></note-attributes>"],
]);
