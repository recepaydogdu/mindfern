import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageContext } from "../src/i18n";
import { AppAccount, Devices } from "../src/settings/Connect";
import { abilities } from "../src/shell/abilities";
import type { Account, Cloud, CloudState, Device } from "../src/store/backend";

const OFF: CloudState = { state: "off", email: null, code: null, problem: null };
let tell: (state: CloudState) => void;
const left = vi.fn();
const cloud = {
  watch: vi.fn((run: typeof tell) => ((tell = run), run(OFF), left)),
  connect: vi.fn(async () => {}),
  stop: vi.fn(async () => {}),
  leave: vi.fn(async () => {}),
  check: vi.fn(async () => {}),
} satisfies Cloud;

let box: HTMLElement;
let root: Root;
const show = (what: React.ReactNode) => act(async () => root.render(<LanguageContext value="tr">{what}</LanguageContext>));
const buttons = () => [...box.querySelectorAll("button")].map(({ textContent }) => textContent);
const press = (name: string) => act(async () => [...box.querySelectorAll("button")].find(({ textContent }) => textContent === name)!.click());
beforeEach(() => {
  vi.clearAllMocks();
  root = createRoot(document.body.appendChild((box = document.createElement("div"))));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.restoreAllMocks();
});

it("bağlanır, sayıyı gösterir, vazgeçer ve çıkar; not gönderilmediğini söyler", async () => {
  expect([abilities.connect, abilities.account]).toEqual([true, false]);
  await show(<AppAccount cloud={cloud} />);
  expect(cloud.check).toHaveBeenCalledOnce();
  expect(box.textContent).toContain("Bağlanmak hiçbir notunu göndermez");
  await press("Google ile bağlan");
  expect(cloud.connect).toHaveBeenCalledOnce();
  await act(async () => tell({ ...OFF, state: "waiting", code: "3030" }));
  expect(box.textContent).toContain("3030");
  expect(buttons()).toEqual(["Vazgeç"]);
  await press("Vazgeç");
  expect(cloud.stop).toHaveBeenCalledOnce();
  await act(async () => tell({ ...OFF, state: "on", email: "ayse@ornek.test" }));
  expect(box.textContent).toContain("ayse@ornek.test");
  expect(box.textContent).toContain("Yalnız Ayarlar > Çalışma alanları'nda açtığın alanlar");
  expect(buttons()).toEqual(["Çıkış yap"]);
  await press("Çıkış yap");
  expect(cloud.leave).toHaveBeenCalledOnce();
  await act(async () => tell({ ...OFF, state: "out", email: "ayse@ornek.test" }));
  expect(buttons()).toEqual(["Yeniden bağlan", "Çıkış yap"]);
  await act(async () => root.render(null));
  expect(left).toHaveBeenCalledOnce();
});

it("her sorunun yazısı vardır; internet yokken tarayıcı açılmaz", async () => {
  await show(<AppAccount cloud={cloud} />);
  for (const problem of ["declined", "denied", "slow", "offline", "chain", "oldApp", "left", "other"] as const) {
    await act(async () => tell({ ...OFF, problem }));
    expect(box.querySelector("[role=alert]")!.textContent).not.toMatch(/^$|cloud\./);
  }
  await act(async () => tell(OFF));
  expect(box.querySelector("[role=alert]")).toBeNull();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await press("Google ile bağlan");
  expect(cloud.connect).not.toHaveBeenCalled();
  expect(box.querySelector("[role=alert]")!.textContent).toContain("Sunucuya ulaşılamadı");
});

it("web'de bağlı bilgisayarlar tek tek çıkarılır", async () => {
  const one: Device = { id: "1", name: "Mac", made: Date.UTC(2026, 11, 27, 12) };
  const account = { devices: vi.fn(async () => [one, { ...one, id: "2" }]), leaveDevice: vi.fn(async () => [one]) } as unknown as Account;
  await show(<Devices account={account} />);
  expect(box.textContent).toContain("Mac · 27 Aralık 2026 tarihinde bağlandı");
  expect(buttons()).toEqual(["Çıkar", "Çıkar"]);
  await act(async () => box.querySelectorAll("button")[1]!.click());
  expect(account.leaveDevice).toHaveBeenCalledWith("2");
  expect(buttons()).toEqual(["Çıkar"]);
  vi.mocked(account.leaveDevice).mockRejectedValueOnce({ kind: "other" });
  await press("Çıkar");
  expect(box.querySelector("[role=alert]")!.textContent).toContain("ulaşılamadı");
  expect(buttons()).toEqual(["Çıkar"]);
});
