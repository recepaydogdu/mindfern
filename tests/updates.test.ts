import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import packageInfo from "../package.json";
import { changesOf, readChanges } from "../src/updates/news";
import list from "../src/updates/news.json";
import { type UpdateControl, useUpdates } from "../src/updates/useUpdates";

it("her sürümün iki dilde yenilikleri yazılıdır", () => {
  expect(changesOf(packageInfo.version, "tr").length).toBeGreaterThan(0);
  for (const each of list) expect(each.tr.length).toBe(each.en.length);
  expect(changesOf("0.0.0", "tr")).toEqual([]);
});

it("internetten gelen yeniliklerden yalnız düz yazı alınır", () => {
  expect(readChanges({ tr: [" Bir ", 3, "", { a: 1 }, "İki"], en: "x" }, "tr")).toEqual(["Bir", "İki"]);
  for (const bad of [null, "x", [], { en: "x" }]) expect(readChanges(bad, "en")).toEqual([]);
});

async function mount(auto: boolean, save = async () => true) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const updates = {
    check: vi.fn(async (): Promise<{ version: string; changes: unknown } | null> => ({ version: "9.9.0", changes: null })),
    load: vi.fn(async (progress: (percent: number) => void) => progress(40)),
    install: vi.fn(async () => {}),
  };
  let control!: UpdateControl;
  const View = () => ((control = useUpdates({ updates }, auto, save)), null);
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(View)));
  const run = (step: "check" | "load" | "install") => act(async () => control[step]());
  return { updates, run, state: () => control.state, close: () => act(async () => root.unmount()) };
}

it("indirme ve kurma ayrı ayrı istenir; yazılar kaydedilemezse kurulmaz", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let saved = false;
  const { updates, run, state, close } = await mount(false, async () => saved);
  await run("check");
  expect(state()).toMatchObject({ step: "rest", found: { version: "9.9.0" } });
  expect(updates.load).not.toHaveBeenCalled();
  updates.load.mockRejectedValueOnce("unsafe");
  await run("load");
  expect(state()).toMatchObject({ step: "rest", problem: "unsafe" });
  await run("load");
  expect(state()).toMatchObject({ step: "ready", problem: undefined });
  await run("install");
  expect(updates.install).not.toHaveBeenCalled();
  expect(state()).toMatchObject({ step: "ready", problem: "unsaved" });
  saved = true;
  await run("install");
  expect(updates.install).toHaveBeenCalledOnce();
  expect(state().step).toBe("installing");
  await close();
});

it("kendiliğinden denetleme kapalıyken hiç sorulmaz, açıkken hata sessiz kalır", async () => {
  vi.useFakeTimers();
  const off = await mount(false);
  await act(async () => vi.advanceTimersByTimeAsync(3 * 86_400_000));
  expect(off.updates.check).not.toHaveBeenCalled();
  await off.close();
  const on = await mount(true);
  on.updates.check.mockRejectedValueOnce("offline");
  await act(async () => vi.advanceTimersByTimeAsync(20_000));
  expect(on.updates.check).toHaveBeenCalledOnce();
  expect(on.state().problem).toBeUndefined();
  await act(async () => vi.advanceTimersByTimeAsync(86_400_000));
  expect(on.updates.check).toHaveBeenCalledTimes(2);
  await on.close();
  vi.useRealTimers();
});
