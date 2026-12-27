import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Account } from "../src/store/backend";
import type { Limit, Sync } from "../src/store/sync";

const store = vi.hoisted(() => ({ sync: { subscribe: () => () => {}, retry: () => {}, state: "ok", limit: undefined } as unknown as { -readonly [K in keyof Sync]: Sync[K] } }));
vi.mock("../src/store/backend", () => ({ account: undefined, backend: {}, sync: store.sync }));
const { LeaveAccount } = await import("../src/settings/LeaveAccount");
const { SaveNotice } = await import("../src/shell/SaveNotice");
const { Recovery } = await import("../src/shell/Recovery");
const { LanguageContext } = await import("../src/i18n");
const { untilText } = await import("../src/shell/until");

let box: HTMLElement;
let root: Root;
beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  root = createRoot(document.body.appendChild((box = document.createElement("div"))));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});
const press = (name: string) => act(async () => [...document.querySelectorAll("button")].filter(({ textContent }) => textContent === name).at(-1)!.click());
const text = () => document.body.textContent!;

it("hesap ancak iki onaydan sonra silinir; önce indirme önerilir", async () => {
  const remove = vi.fn(async () => {});
  const download = vi.fn(async () => ({ waiting: [] as string[], missing: ["plan.pdf"], deleted: ["Eski iş"] }));
  const account = { email: "ayse@ornek.test", remove } as unknown as Account;
  await act(async () => root.render(<LanguageContext value="tr"><LeaveAccount account={account} onDownload={download} onWaiting={async () => ["İş"]} /></LanguageContext>));
  await press("Hesabımı sil…");
  expect(text()).toContain("Bütün çalışma alanların, sayfaların ve geçmişleri");
  expect(text()).toContain("kurduğun Mindfern'deki notlara dokunulmaz");
  expect(text()).toContain("Son 30 günde silip geri getirebileceğin alanlar da");
  // Gönderilememiş yazı varsa silmeden önce söylenir.
  expect(text()).toMatch(/hesabına gönderilememiş yazılar.*: İş\./);
  await press("Her şeyi indir");
  expect(download).toHaveBeenCalledTimes(1);
  expect(text()).toContain("1 dosya sunucuda bulunamadı, indirilene girmedi: plan.pdf");
  expect(text()).toContain("Silinmiş alanlar dosyada yok: Eski iş");
  await press("Vazgeç");
  await press("Hesabımı sil…");
  await press("Devam et");
  expect(remove).not.toHaveBeenCalled();
  expect(text()).toContain("ayse@ornek.test hesabındaki her şey silinecek");
  expect(text()).toMatch(/hesabına gönderilememiş yazılar/);
  remove.mockRejectedValueOnce(new Error("yok"));
  await press("Kalıcı olarak sil");
  expect(text()).toContain("Hesap silinemedi");
  await press("Kalıcı olarak sil");
  expect(remove).toHaveBeenCalledTimes(2);
});

it("sınır yazısı nedeni ve yerel saati söyler", async () => {
  const until = new Date(2027, 0, 6, 3).getTime();
  expect(untilText(until, "tr", new Date(2027, 0, 5, 14).getTime())).toBe("yarın 03:00");
  expect(untilText(until, "tr", new Date(2027, 0, 6, 1).getTime())).toBe("bugün 03:00");
  const show = async (limit: Limit) => {
    Object.assign(store.sync, { state: "limited", limit });
    await act(async () => root.render(<SaveNotice key={JSON.stringify(limit)} language="tr" saver={{ status: { state: "saved" } } as never} onElsewhere={() => {}} />));
    return box.textContent!;
  };
  expect(await show({ kind: "dayLimit", until })).toMatch(/Bugünkü kullanım hakkın doldu.*03:00/);
  expect(await show({ kind: "dayFull", until })).toMatch(/ortak kullandığı günlük hak doldu.*03:00/);
  expect(await show({ kind: "dayLimit", until, files: true })).toMatch(/dosya yükleme hakkı doldu.*03:00/);
  await act(async () => root.render(<Recovery language="en" kind="dayLimit" until={until} onRetry={() => {}} onStartFresh={() => {}} />));
  expect(box.textContent).toMatch(/reached today's usage limit.*03:00/);
});
