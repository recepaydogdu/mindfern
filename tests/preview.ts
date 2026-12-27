import { mockConvertFileSrc, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { US_KEYMAP } from "../src/actions/keys";
import type { Narrow } from "../src/store/types";
import { fold } from "../src/ui/Menu";

/*
 * Arayüzü örnek notlarla tarayıcıda gösterir. Adrese yazılabilenler:
 * mode=light|dark, look={"style":"canopy"}, open=<sayfanın adı>, set={"ayar":değer}, empty (hiç not yok), welcome,
 * paper={"paper":"night"} (Likya yürüyüşü sayfasının kendi kâğıdı),
 * ask=[{"name":"rewrite_page","args":{…}}] (bağlı uygulamadan gelmiş istekler; yanıtlar `window.web.answers` içinde)
 */
const query = new URLSearchParams(location.search);
const DAY = 86_400_000;
const now = Date.now();
const dayOf = (away: number) => {
  const date = new Date(now + away * DAY);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

let made = 0;
const page = (id: string, title: string, parent: string | null, more: object = {}) => {
  made++;
  return {
    id, title, parent, position: `a${String.fromCharCode(47 + made)}`, icon: null as unknown, kind: "page", cover: null, props: null, fields: null, views: null, style: null,
    pinned: false, locked: false, template: false, created_at: now - made * DAY, edited_at: now - made * 0.9 * DAY, trashed_at: null, ...more,
  };
};
const icon = (name: string, color: string) => ({ name, color });

const status = [
  { id: "s0", name: "Başlamadı", color: "gray" },
  { id: "s1", name: "Sürüyor", color: "amber" },
  { id: "s2", name: "Bitti", color: "green", done: true },
];
const rooms = ["Salon", "Mutfak", "Yatak odası", "Çalışma odası", "Balkon"].map((name, i) => ({ id: `r${i}`, name, color: ["teal", "orange", "purple", "blue", "green"][i] }));
const view = (id: string, type: string, more: object = {}) => ({ id, type, name: "", filters: [], match: "all", sorts: [], hidden: [], widths: {}, sums: {}, ...more });
const row = (id: string, title: string, state: number, room: number, day: number, cost: number) =>
  page(id, title, "move", { props: { status: `s${state}`, room: `r${room}`, date: { start: dayOf(day) }, cost } });

const pages = query.has("empty") || query.has("welcome") ? [] : [
  page("walk", "Likya yürüyüşü", null, { icon: icon("mountains", "green"), style: query.has("paper") ? JSON.parse(query.get("paper")!) : null }),
  page("gear", "Malzeme", "walk"),
  page("people", "Yol arkadaşları", "walk"),
  page("move", "Taşınma", null, {
    kind: "database",
    icon: icon("package", "orange"),
    fields: [
      { id: "status", name: "Durum", type: "status", options: status },
      { id: "room", name: "Oda", type: "select", options: rooms },
      { id: "date", name: "Gün", type: "date" },
      { id: "cost", name: "Tutar", type: "number", format: "try" },
    ],
    views: [view("v1", "table", { sums: { cost: "sum" } }), view("v2", "board", { by: "status" }), view("v3", "calendar", { by: "date" }), view("v4", "list"), view("v5", "gallery"), view("v6", "timeline", { by: "date" }), view("v7", "chart", { by: "status", chart: "bar" })],
  }),
  row("m1", "Nakliye firması", 1, 0, 3, 14500),
  row("m2", "Mutfak kolileri", 2, 1, -3, 640),
  row("m3", "Perde ölçüsü", 0, 2, 8, 3200),
  row("m4", "İnternet nakli", 1, 0, 4, 350),
  row("m5", "Kitaplık montajı", 0, 3, 10, 1100),
  row("m6", "Balkon boyası", 0, 4, 15, 900),
  page("books", "Okuma listesi", null, { icon: { emoji: "📚" } }),
  page("food", "Tarifler", null),
  page("garden", "Balkon bahçesi", null, { icon: icon("plant", "teal"), pinned: true }),
  page("talk", "Toplantı notları", null),
  page("long", "Adı uzun olduğu için kenar çubuğuna sığmayan örnek sayfa", null),
  page("plan", "Hafta planı", null, { kind: "sheet" }),
  page("draw", "Ev krokisi", null, { kind: "board" }),
];

const text = (words: string, more: object = {}) => ({ text: words, ...more });
const WALK = {
  v: 1,
  blocks: [
    { id: "b1", type: "heading", props: { level: 2 }, content: [text("Birinci gün")] },
    { id: "b2", type: "text", content: [text("İlk gün kısa tutulacak. Sabah minibüsle Kaş’a iniyor, öğleden sonra sahil yolundan Limanağzı’na yürüyoruz. "), text("Su yalnız iki yerde var", { background: "green" }), text(", ikisi de haritada işaretli.")] },
    { id: "b3", type: "quote", content: [text("Yavaş gidelim, yol zaten güzel.")] },
    { id: "b4", type: "callout", props: {}, children: [{ id: "b5", type: "text", content: [text("Pansiyon akşam yediden sonra kapıyı kilitliyor.")] }] },
    { id: "b6", type: "heading", props: { level: 3 }, content: [text("Çantaya")] },
    { id: "b7", type: "todo", props: { done: true }, content: [text("Uyku tulumu")] },
    { id: "b8", type: "todo", content: [text("Kafa lambası ve pil")] },
    { id: "b9", type: "bullet", content: [text("Kâğıt harita")] },
    { id: "b10", type: "number", content: [text("Kaş")] },
    { id: "b11", type: "number", content: [text("Limanağzı")] },
    { id: "b12", type: "divider" },
    { id: "b13", type: "text", content: [text("Asıl tırmanış ikinci gün. Erken çıkarsak öğle sıcağına kalmadan sırtı geçeriz.")] },
  ],
};
const cell = (words: string) => ({ content: [text(words)] });
const GARDEN = {
  v: 1,
  blocks: [
    { id: "g1", type: "text", content: [text("Nane budandı, fesleğen içeri alındı")] },
    { id: "g2", type: "table", table: { columns: [null, null], headerRows: 1, rows: [["Bitki", "Saksı"], ["Nane", "2"], ["Fesleğen", "1"], ["Kekik", "3"]].map((line) => line.map(cell)) } },
    { id: "g3", type: "code", props: { language: "javascript" }, content: [text("const gun = 3;\nsula(nane);\nsula(kekik);")] },
    { id: "g4", type: "image", props: { file: "a".repeat(64), name: "balkon.png" } },
    { id: "g5", type: "text", content: [text("Saksıların altına tabak koy")] },
  ],
};
const STARTS: Record<string, string[]> = {
  walk: ["Kaş’tan başlayıp dört günde Kekova’ya iniyoruz"],
  books: ["Yarım kalanlar önce bitecek"],
  food: ["Mercimek köftesi, fırında pırasa"],
  garden: ["Nane budandı, fesleğen içeri alındı"],
  talk: ["Ocak planı ve açık kalan üç konu"],
  gear: ["Uyku tulumu, ocak, iki matara"],
};
/** Asıl arama Rust'ta ve sunucudadır; burada yalnız görünümü denemeye yetecek kadarı var. */
const find = (words: string, narrow?: Narrow) => {
  const within = (time: number) => time >= (narrow?.since ?? 0) && time < (narrow?.until ?? Number.POSITIVE_INFINITY);
  const kinds: Partial<Record<string, string[]>> = { table: ["database"], cards: ["database"] };
  return pages
    .filter(({ id, title }) => fold(`${title} ${STARTS[id]?.join(" ") ?? ""}`).includes(fold(words)))
    .filter(({ kind, created_at, edited_at }) => (within(created_at) || within(edited_at)) && (!narrow?.what || (kinds[narrow.what] ?? [narrow.what]).includes(kind)))
    .filter(() => words || narrow)
    .map(({ id }) => ({ id, lines: STARTS[id] ?? [], cut: false, inside: !!words && !!STARTS[id] }));
};
const task = (host: string, block: string, words: string) => ({ host, page: host, block, text: words });
const activity = Object.fromEntries(Array.from({ length: 350 }, (_, i) => [dayOf(-i), { done: (i * 7) % 4, pages: { walk: (i * 13 + (i >> 3) * 5) % 23 } }]));

mockWindows(query.get("window") ?? "main");
mockConvertFileSrc("macos");
/*
 * Asistanın sahte hizmeti. "dogru" ile başlayan anahtarı kabul eder. İkinci soru dakikalık sınıra,
 * dördüncüsü günlük sınıra takılır.
 */
const keys = new Set<string>();
let left = 97;
let asked = 0;
const calls = (JSON.parse(query.get("ask") ?? "[]") as object[]).map((call, id) => ({ id, app: "claude", client: "Claude", ...call }));
const later = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function assistant(command: string, { target, key, on }: { target?: { kind: string }; key?: string; on?: { onmessage: (line: string) => void } }) {
  const kind = target?.kind ?? "";
  if (command === "assistant_sizes")
    return ([["small", 1.28, 2], ["medium", 2.74, 4], ["large", 5.68, 7.5]] as const).map(([id, size, needs], i) => ({ id, size: size * 1e9, needs: needs * 1e9, memory: 8 * 1024 ** 3, ready: i < 2, loading: false, part: 0, fits: needs * 2 <= 8.6 }));
  if (command === "assistant_has_key") return keys.has(kind);
  if (command === "assistant_set_key") return void (key ? keys.add(key.startsWith("dogru") ? kind : `!${kind}`) : keys.delete(`!${kind}`) || keys.delete(kind));
  if (command === "assistant_models") {
    await later(900);
    if (!keys.has(kind)) throw { kind: "key", message: "" };
    return ["whisper-large-v3", "openai/gpt-oss-20b", "openai/gpt-oss-120b"];
  }
  if (command !== "assistant_ask") return null;
  await later(500);
  if (kind === "groq") {
    asked++;
    on!.onmessage(JSON.stringify({ allowance: { limit: 100, left: asked === 4 ? (left = 0) : asked === 2 ? left : --left, reset: 2592 } }));
    if (asked === 2) throw { kind: "busy", message: "", wait: 6 };
    if (asked === 4) throw { kind: "used", message: "Rate limit reached on requests per day" };
  }
  for (const word of "Merhaba! Bu, önizlemenin sahte yanıtı.".split(" ")) {
    on!.onmessage(JSON.stringify({ choices: [{ delta: { content: `${word} ` } }] }));
    await later(40);
  }
  on!.onmessage(JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] }));
  return null;
}

const web = { pages: [] as object[], settings: {}, contents: {} as Record<string, [unknown, number]>, applied: [] as object[], answers: [] as object[] };
Object.assign(window, { web });
mockIPC(
  (command, args) => {
    const { id } = (args ?? {}) as { id?: string };
    if (command === "store_open")
      return {
        pages,
        space: "ilk",
        settings: {
          ...(query.has("welcome") ? {} : { welcomed: true }),
          expanded: ["walk"],
          activity,
          mode: query.get("mode") ?? "light",
          look: { intro: false, ...JSON.parse(query.get("look") ?? "{}") },
          ...JSON.parse(query.get("set") ?? "{}"),
        },
      };
    if (/^space_(?!look|apply)/.test(command))
      return {
        open: "ilk",
        list: [
          { id: "ilk", name: "", icon: null, first: true },
          ...(query.has("spaces") ? [{ id: "is", name: "Atölye", icon: { name: "briefcase", color: "blue" }, first: false }, { id: "okul", name: "Okul", icon: { emoji: "🎒" }, first: false }] : []),
        ],
        deleted: query.has("spaces") ? [{ id: "eski", name: "Eski proje", icon: { name: "rocket", color: "red" }, first: false, deleted_at: Date.now() - 3 * 86_400_000 }] : [],
      };
    // Web'e bağlama: `web` alanların durumu, `account` hesabın durumu, `fail` işlerin vereceği hata.
    if (command === "cloud_state") return { state: query.get("account") ?? "on", email: "ayse@ornek.test", code: null, problem: null };
    if (command === "cloud_spaces") return JSON.parse(query.get("web") ?? "[]");
    if (command === "cloud_preview") return later(300).then(() => (query.has("fail") ? Promise.reject(query.get("fail")) : { pages: 128, files: 14, bytes: 61_000_000, left: 40 * 1024 * 1024, again: query.has("again") }));
    if (command.startsWith("cloud_") && command !== "cloud_fresh") return null;
    if (command === "space_look") return { pages: [], tasks: [], settings: id === "okul" ? { access: { on: true } } : {} };
    if (command.startsWith("assistant_")) return assistant(command, (args ?? {}) as never);
    if (command === "update_check") return later(500).then(() => (query.has("update") ? { version: "9.9.0", changes: { tr: ["Takvimde hafta görünümü.", "Hesap tablosu daha hızlı açılıyor."], en: ["Week view in the calendar.", "Spreadsheets open faster."] } } : null));
    if (command === "update_load") return (async () => { for (let i = 0; i <= 100; i += 10) { (args as { progress: { onmessage: (n: number) => void } }).progress.onmessage(i); await later(150); } })();
    if (command === "keymap") return US_KEYMAP;
    if (command === "page_seen") return web.contents[id!] ?? [id === "walk" ? WALK : id === "garden" ? GARDEN : null, 0, ""];
    // Web'den gelmiş gibi: önce `window.web` doldurulur, sonra `cloud-news` olayı gönderilir.
    if (command === "cloud_fresh") return { pages: web.pages, settings: web.settings, comments: [] };
    if (command === "store_apply") web.applied.push(...(args as { ops: object[] }).ops);
    if (command === "page_start") return STARTS[id!] ?? [];
    if (command === "open_tasks") return pages.length ? [task("walk", "b8", "Pansiyonu ara"), task("garden", "x", "Fesleğeni büyük saksıya al"), task("books", "y", "Kütüphane kitabını uzat")] : [];
    if (command === "mcp_calls") return calls.splice(0);
    if (command === "mcp_answer") web.answers.push((args as { answer: object }).answer);
    if (command === "page_held") return ["table", "ink", "voice"];
    if (command === "page_search") return find((args as { query: string }).query, (args as { narrow?: Narrow }).narrow);
    if (["page_links", "page_mentions", "page_graph", "recent_notes", "page_records", "backup_days", "chat_list"].includes(command)) return [];
    return null;
  },
  { shouldMockEvents: true },
);
await import("../src/main");

/** Sırayla basılacak yerler: ağaçtaki sayfa, düğme ya da sekme adları, aralarında `>`. */
for (const name of (query.get("open") ?? "").split(">").filter(Boolean)) {
  for (let tries = 0; tries < 40; tries++) {
    await new Promise((done) => setTimeout(done, 100));
    const found = [...document.querySelectorAll<HTMLElement>("[role=treeitem], [role=tab], [role=gridcell], button")].find((each) => (each.ariaLabel ?? each.textContent)?.trim().startsWith(name));
    if (!found) continue;
    found.click();
    break;
  }
}
