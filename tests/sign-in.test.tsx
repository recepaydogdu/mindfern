import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const account = vi.hoisted(() => ({ leftovers: vi.fn(async () => true), discard: vi.fn(async () => true) }));
vi.mock("../src/store/backend", () => ({ account, backend: {}, sync: undefined, shares: undefined }));
const { SignIn } = await import("../src/shell/SignIn");

let box: HTMLElement;
let root: Root;
const show = () => act(async () => root.render(<SignIn language="tr" />));
const press = (name: string) => act(async () => [...box.querySelectorAll("button")].find(({ textContent }) => textContent === name)!.click());

beforeEach(() => {
  vi.clearAllMocks();
  root = createRoot(document.body.appendChild((box = document.createElement("div"))));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

it("gönderilmemiş yazı varsa söyler; ancak ikinci onayla siler", async () => {
  await show();
  expect(box.textContent).toContain("gönderilememiş yazılar var");
  await press("Bu tarayıcıdan sil");
  expect(box.textContent).toContain("geri getirilemez");
  await press("Vazgeç");
  expect(account.discard).not.toHaveBeenCalled();
  await press("Bu tarayıcıdan sil");
  account.discard.mockResolvedValueOnce(false);
  await press("Kalıcı olarak sil");
  expect(box.textContent).toContain("Silinemedi");
  await press("Bu tarayıcıdan sil");
  await press("Kalıcı olarak sil");
  expect(account.discard).toHaveBeenCalledTimes(2);
  expect(box.textContent).toContain("bu tarayıcıdan silindi");
  expect(box.querySelector("button")).toBeNull();
});

it("kalan yazı yoksa bir şey söylemez; sonradan kalırsa sekmeye dönünce söyler", async () => {
  account.leftovers.mockResolvedValueOnce(false);
  await show();
  expect(box.querySelector("button")).toBeNull();
  await act(async () => window.dispatchEvent(new Event("focus")));
  expect(box.textContent).toContain("gönderilememiş yazılar var");
  expect(account.discard).not.toHaveBeenCalled();
});

it("koşulların kabul edildiğini söyler; gizlilik ayrı bir bağlantıdır", async () => {
  await show();
  expect(box.textContent).toContain("e-posta adresin ve hesap numaran istenir");
  const small = [...box.querySelectorAll("small")].map((each) => [each.textContent, each.querySelector("a")?.getAttribute("href")]);
  expect(small).toContainEqual(["Giriş yaparak Kullanım koşullarını kabul edersin.", "https://mindfern.app/tr/kosullar/"]);
  expect(small).toContainEqual(["Gizlilik", "https://mindfern.app/tr/gizlilik/"]);
});
