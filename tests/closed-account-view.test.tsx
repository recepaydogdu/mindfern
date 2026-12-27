import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const account = vi.hoisted(() => ({ email: "ayse@ornek.test", leftovers: async () => false, signOut: vi.fn(async () => true), download: vi.fn(async () => ({ waiting: [] as string[], missing: [] as string[], deleted: [] as string[] })), waiting: vi.fn(async () => [] as string[]), remove: vi.fn(async () => {}) }));
const open = vi.hoisted(() => vi.fn(async () => Promise.reject({ kind: "accountClosed", message: "" })));
vi.mock("../src/store/backend", () => ({ account, backend: { open }, sync: undefined }));
vi.mock("../src/shell/system", () => ({ system: { onMenu: async () => () => {} } }));
vi.mock("../src/shell/Shell", () => ({ Shell: () => "defter" }));
const { App } = await import("../src/App");

let box: HTMLElement;
let root: Root;
const press = (name: string) => act(async () => [...document.querySelectorAll("button")].filter(({ textContent }) => textContent === name).at(-1)!.click());
const text = () => document.body.textContent!;
beforeEach(async () => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  root = createRoot(document.body.appendChild((box = document.createElement("div"))));
  await act(async () => root.render(<App language="tr" />));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

it("defter yerine yalnız indirme, silme ve çıkış vardır", async () => {
  expect(text()).toContain("Hesabın kapatıldı");
  expect(text()).toContain("info@mindfern.app");
  expect([...box.querySelectorAll("button")].map(({ textContent }) => textContent)).toEqual(["Her şeyi indir", "Hesabımı sil…", "Çıkış yap"]);
  await press("Her şeyi indir");
  expect(account.download).toHaveBeenCalledTimes(1);
  expect(text()).toContain("İndirme başladı");
  await press("Hesabımı sil…");
  await press("Devam et");
  expect(account.remove).not.toHaveBeenCalled();
  await press("Kalıcı olarak sil");
  expect(account.remove).toHaveBeenCalledTimes(1);
});

it("oturumun süresi dolduysa yeniden giriş ister", async () => {
  account.download.mockRejectedValueOnce({ kind: "signedOut", message: "" } as never);
  await press("Her şeyi indir");
  expect(text()).toContain("Google ile giriş yap");
});
