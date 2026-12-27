// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readable } from "../src/export/everything";
import { readZip } from "../src/import/zip";
import type { Everything } from "../src/store/backend";
import type { Op } from "../src/store/types";
import { Browser, cloud, type Cloud, SITE } from "./cloud";

/* "Her şeyi indir" ve "Hesabımı sil"in tarayıcı tarafı, gerçek sunucuya karşı. Notlar uydurmadır. */

let world: Cloud;
let one: Browser;
let saved: { name: string; file: Blob }[];
let went: string[];
beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, "error").mockImplementation(() => {});
  world = cloud();
  one = new Browser(world);
  saved = [];
  went = [];
  const memory = () => {
    const kept = new Map<string, string>();
    return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key), clear: () => kept.clear() };
  };
  vi.stubGlobal("location", { origin: SITE, pathname: "/", search: "", replace: (to: string) => void went.push(to) });
  vi.stubGlobal("sessionStorage", memory());
  vi.stubGlobal("localStorage", memory());
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("indexedDB", { open: () => { throw new Error("yok"); } });
  vi.stubGlobal("navigator", { onLine: true, locks: { request: async (_: string, ...rest: unknown[]) => (rest.at(-1) as () => unknown)(), query: async () => ({}) } });
  vi.stubGlobal("WebSocket", class {});
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, createElement: () => ({ href: "", download: "", click() { saved.push({ name: this.download, file: files.get(this.href)! }); } }) });
  const files = new Map<string, Blob>();
  vi.spyOn(URL, "createObjectURL").mockImplementation((file) => {
    files.set(`blob:${files.size}`, file as Blob);
    return `blob:${files.size - 1}`;
  });
  vi.stubGlobal("fetch", async (path: string, init: RequestInit = {}) => {
    const body = init.body instanceof Blob ? new Uint8Array(await init.body.arrayBuffer()) : (init.body as string | undefined);
    const size = body === undefined ? undefined : typeof body === "string" ? new TextEncoder().encode(body).length : body.length;
    return one.fetch(path, { ...init, body, headers: { ...(init.headers as object), ...(init.method === "POST" && { origin: SITE }), ...(size !== undefined && { "content-length": String(size) }) } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const page = (id: string, title: string): Op => ({ op: "put", table: "pages", id, set: { title, position: id, kind: "page", parent: null } });
const written = (id: string, text: string, file?: string): Op => ({ op: "content", id, content: { v: 1, blocks: [{ id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] }, ...(file ? [{ id: "b2", type: "file", props: { file, name: "ek.txt" }, children: [] }] : [])] }, text, links: [], tasks: [] });
const batch = (ops: Op[]) => ({ via: "s", since: null, batches: [{ id: crypto.randomUUID(), tab: "s", ops }] });
const about: Everything = { name: "Mindfern deneme", nameOf: ({ name }) => name || "Notlarım", readable: readable({ untitled: "Adsız", files: "Ekler", name: "Ad", language: "tr" }), note: { path: "Önce beni oku.txt", text: "oku" } };
async function filled(spaces: string[]) {
  await one.enter("a");
  await one.post("open");
  for (const [i, space] of spaces.entries()) {
    if (space !== "ilk") await one.post("add", { id: space, name: "İş", icon: null });
    const bytes = new TextEncoder().encode(`ek ${space}`);
    const { id } = (await (await one.upload(bytes, "ek.txt", { space })).json()) as { id: string };
    expect((await one.post("apply", batch([page(`s${i}`, `Sayfa ${space}`), written(`s${i}`, `yazı ${space}`, id)]), { space })).status).toBe(200);
  }
  const web = await import("../src/store/backend.web");
  await web.backend.open();
  return web;
}
const inside = async (file: Blob) => new Map((await readZip(file)).map((source) => [source.path, source]));

it("tek alan: bildiğimiz yedeğin kendisi iner; yeni hesaba dosyasıyla geri yüklenir", async () => {
  const { account } = await filled(["ilk"]);
  expect(await account.download(about)).toBe(true);
  expect(saved.map(({ name }) => name)).toEqual(["Mindfern deneme.zip"]);
  const found = await inside(saved[0]!.file);
  expect([...found.keys()].some((path) => path.endsWith(".md"))).toBe(true);
  expect(found.has("mindfern.json")).toBe(true);

  vi.resetModules();
  one = new Browser(world);
  await one.enter("b");
  const other = await import("../src/store/backend.web");
  await other.backend.open();
  expect(await other.backend.restoreFile(saved[0]!.file as File)).toMatchObject({ pages: 1, missing_files: 0 });
  const snapshot = await other.backend.open();
  expect(snapshot.pages.map(({ title }) => title)).toEqual(["Sayfa ilk"]);
  expect([...world.bucket.kept].filter(([key]) => key.startsWith(one.who!)).map(([, { bytes }]) => new TextDecoder().decode(bytes))).toEqual(["ek ilk"]);
});

it("çok alan: her birinin yedeği kendi zip'inde, aynı adlılar karışmaz, her biri geri yüklenir", async () => {
  const { account } = await filled(["ilk", "is-1", "is-2"]);
  await account.download(about);
  const found = await inside(saved[0]!.file);
  expect([...found.keys()]).toEqual(["Notlarım.zip", "İş.zip", "İş 2.zip", "Önce beni oku.txt"]);
  vi.resetModules();
  one = new Browser(world);
  await one.enter("b");
  const other = await import("../src/store/backend.web");
  await other.backend.open();
  for (const name of ["Notlarım.zip", "İş.zip", "İş 2.zip"]) expect(await other.backend.restoreFile(new File([await found.get(name)!.read()], name)), name).toMatchObject({ pages: 1, missing_files: 0 });
  expect((await other.backend.open()).pages.map(({ title }) => title).sort()).toEqual(["Sayfa ilk", "Sayfa is-1", "Sayfa is-2"]);
});

it("hesap silinince her şey gider, giriş ekranına dönülür; silinemezse kalınır", async () => {
  const { account } = await filled(["ilk"]);
  const old = one.who!;
  const { fetch } = globalThis;
  vi.stubGlobal("fetch", async () => { throw new TypeError("bağlantı yok"); });
  await expect(account.remove()).rejects.toBeDefined();
  expect([went, world.bucket.kept.size]).toEqual([[], 1]);
  vi.stubGlobal("fetch", fetch);
  await account.remove();
  expect([went, world.bucket.kept.size, one.cookies.size]).toEqual([["/?giris=silindi"], 0, 0]);
  expect(world.objects.get(`Notebook ${old}`)!.db.prepare("SELECT count(*) AS n FROM sqlite_schema").get()!.n).toBe(0);
});
