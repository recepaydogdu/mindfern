import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fileExists = vi.hoisted(() => vi.fn<(id: string) => Promise<boolean>>());
vi.mock("../src/store/backend", () => ({ backend: { fileExists }, fileUrl: (id: string) => `/dosya/${id}` }));
const { Picture } = await import("../src/ui/Picture");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let box: HTMLElement;
let root: Root;
const image = () => box.querySelector("img");
const fail = () => act(async () => void image()!.dispatchEvent(new Event("error")));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
beforeEach(() => {
  vi.useFakeTimers();
  // Önceki sınamanın hız sınırı sürmesin.
  vi.setSystemTime((time += 3_600_000));
  fileExists.mockReset();
  root = createRoot(document.body.appendChild((box = document.createElement("div"))));
});
let time = Date.UTC(2027, 0, 5);
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.useRealTimers();
});
const busy = { kind: "other", message: "", busy: 10_500 };

it("hız sınırına takılan resimler biraz sonra yeniden istenir; sınır sürerken sunucuya sorulmaz", async () => {
  fileExists.mockRejectedValue(busy);
  act(() => root.render(<><Picture file="a" alt="" lost="yok" /><Picture file="b" alt="" lost="yok" /></>));
  const before = [...box.querySelectorAll("img")];
  await act(async () => before.forEach((each) => each.dispatchEvent(new Event("error"))));
  expect(fileExists).toHaveBeenCalledTimes(1);
  await pass(10_000);
  expect([...box.querySelectorAll("img")]).toEqual(before);
  await pass(4000);
  const after = [...box.querySelectorAll("img")];
  expect(after).toHaveLength(2);
  expect(after.some((each) => before.includes(each))).toBe(false);
  expect(box.textContent).toBe("");
});

it("olmayan dosya hemen söylenir, bozuk olan iki kez daha denenir, sınır sürüp giderse bırakılır", async () => {
  fileExists.mockResolvedValue(false);
  act(() => root.render(<Picture file="a" alt="" lost="yok" />));
  await fail();
  expect(box.textContent).toBe("yok");

  fileExists.mockResolvedValue(true);
  act(() => root.render(<Picture file="b" alt="" lost="yok" />));
  for (let i = 0; i < 2; i++) {
    await fail();
    await pass(3000);
    expect(box.textContent).toBe("");
  }
  await fail();
  expect(box.textContent).toBe("yok");

  fileExists.mockRejectedValue(busy);
  act(() => root.render(<Picture file="c" alt="" lost="yok" />));
  for (let i = 0; i < 4; i++) {
    await fail();
    expect(image()).not.toBeNull();
    await pass(15_000);
  }
  await fail();
  expect(box.textContent).toBe("yok");
});

it("bağlantı yokken dosya silinmiş sayılmaz; bağlantı gelince bütün resimler tek yoklamayla geri gelir", async () => {
  fileExists.mockRejectedValue(new TypeError("Failed to fetch"));
  act(() => root.render(<><Picture file="a" alt="" lost="yok" away="bağlantı yok" /><Picture file="b" alt="" lost="yok" away="bağlantı yok" /></>));
  await act(async () => box.querySelectorAll("img").forEach((each) => each.dispatchEvent(new Event("error"))));
  await pass(0);
  expect(box.textContent).toBe("bağlantı yokbağlantı yok");
  fileExists.mockClear();
  // Haber geldi ama sunucuya daha ulaşılamıyor.
  await act(async () => void dispatchEvent(new Event("online")));
  await pass(3000);
  expect(fileExists).toHaveBeenCalledTimes(1);
  expect(box.textContent).toBe("bağlantı yokbağlantı yok");
  fileExists.mockResolvedValue(true);
  // Haber hiç gelmese de kendisi bakar.
  await pass(15_000);
  expect(fileExists).toHaveBeenCalledTimes(2);
  await pass(3000);
  expect(box.querySelectorAll("img")).toHaveLength(2);
  expect(box.textContent).toBe("");
  // Artık bekleyen yok; yoklama durur.
  await pass(60_000);
  expect(fileExists).toHaveBeenCalledTimes(2);
});

it("bağlantı gelince silindiği anlaşılan dosya için bu söylenir", async () => {
  fileExists.mockRejectedValue(new TypeError("Load failed"));
  act(() => root.render(<Picture file="a" alt="" lost="yok" away="bağlantı yok" />));
  await fail();
  expect(box.textContent).toBe("bağlantı yok");
  fileExists.mockResolvedValue(false);
  await act(async () => void dispatchEvent(new Event("online")));
  await pass(3000);
  await fail();
  expect(box.textContent).toBe("yok");
});
