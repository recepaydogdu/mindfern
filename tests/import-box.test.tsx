// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Commands } from "../src/commands";
import { LanguageContext } from "../src/i18n";
import { bring } from "../src/import/bring";
import { type Brought, saveHaul } from "../src/import/save";
import { backend } from "../src/store/backend";
import { Workspace } from "../src/store/workspace";
import { ImportBox } from "../src/transfer/ImportBox";
import * as files from "../src/ui/files";
import { takeout } from "./samples-import";
import { source, zip } from "./zips";

/* Aktarma penceresi: ne geldiği, neyin neden gelmediği kişiye adıyla söylenir. */

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

let root: Root;
let place: HTMLElement;
beforeEach(() => {
  place = document.body.appendChild(document.createElement("div"));
  root = createRoot(place);
  vi.spyOn(files, "chooseFiles").mockResolvedValue([new File(["x"], "takeout.zip")]);
  vi.spyOn(backend, "addFile").mockImplementation(async (file) => ({ id: "f".repeat(64), name: file.name, mime: "", size: file.size }));
});
afterEach(() => {
  act(() => root.unmount());
  place.remove();
  vi.restoreAllMocks();
});
const words = { tags: "Etiketler", from: "Kaynak", untitled: "Adsız", archive: "Arşiv", more: "{count}" };
const show = async (write: () => Promise<void>) => {
  const { notes, media } = takeout("Keep");
  const space = new Workspace({ pages: [], settings: {} }, { apply: write, content: async () => null });
  const commands = new Commands(space);
  const onAddress = vi.fn();
  let brought: Brought | undefined;
  await act(async () =>
    root.render(
      <LanguageContext value="tr"><ImportBox language="tr" onAddress={onAddress} onOpen={() => {}} onClose={() => {}} onBring={async () => (brought = await saveHaul(await bring([source("t.zip", zip({ ...notes, ...media }))], { language: "tr", words }), space, commands))} /></LanguageContext>,
    ),
  );
  return { space, onAddress, start: async () => {
    await act(async () => {
      [...document.querySelectorAll("button")].find((button) => button.textContent === "Dosya seç")!.click();
      while (!brought) await new Promise((done) => setTimeout(done, 10));
    });
    return brought!;
  } };
};
const said = () => document.body.textContent!;

it("özet: sayılar, adlar, nedenler; adres doğru yere gider; geri alınca hiçbiri kalmaz", async () => {
  const { space, onAddress, start } = await show(async () => {});
  [...document.querySelectorAll("a")].find((link) => link.textContent === "takeout.google.com")!.click();
  expect(onAddress).toHaveBeenCalledWith("https://takeout.google.com/");
  const brought = await start();
  expect(document.querySelector(".transfer-result")!.textContent).toBe("318 not ve 13 ek geldi. 1 not gelmedi. Çöpteki 1 not alınmadı.");
  expect(document.querySelector("details[open]")!.textContent).toBe("Gelmeyen notlar (1)t/Takeout/Keep/Bozuk.jsonDosya bozuk ya da okunamıyor");
  for (const part of ["Eksik ek: yok.png", "Atılan", "Hatırlatması gelmeyen notlar (1)", "hatırlatmaların günü ve saati bulunmaz", "bitmemiş işlere sayılmaz"]) expect(said()).toContain(part);
  expect(said()).not.toContain("daha saklanamadı");
  expect(space.livePages()).toHaveLength(320);
  act(() => brought.undo());
  expect(space.livePages()).toHaveLength(0);
});
it("yazılamadıysa geldi deyip geçmez", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { start } = await show(async () => {
    throw { kind: "full", message: "" };
  });
  expect((await start()).saved).toBe(false);
  expect(document.querySelector("[role=alert]")!.textContent).toContain("daha saklanamadı");
});
