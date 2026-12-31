import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TextBox } from "../src/database/cells";
import { clearStarters } from "../src/samples/clear";
import { planted } from "./starter-space";

vi.stubGlobal("ClipboardEvent", class extends Event {});
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

/** Bir satırın adı veritabanında yazılıyor; kutu daha kapanmadı. */
async function typing(typed: string, onSave?: (text: string) => void) {
  const opened = await planted();
  const row = opened.id("talk");
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const save = vi.fn(onSave ?? ((title: string) => opened.commands.renamePage(row, title)));
  const done = vi.fn();
  await act(async () => root.render(<StrictMode><TextBox label="Ad" value="Sunum provası" onSave={save} onDone={done} /></StrictMode>));
  const field = document.querySelector<HTMLInputElement>(".cell-input")!;
  field.value = typed;
  return { ...opened, row, save, done, field, close: () => act(async () => root.unmount()) };
}

it("veritabanı hücresinde yazılmakta olan harf varken temizlenince satır kalır; kutu açık durur", async () => {
  const { tools, space, row, rows, done, close } = await typing("Sunum: ilk söz");
  await act(async () => void (await clearStarters(tools)));
  expect(rows.filter((each) => space.isLive(each))).toEqual([row]);
  expect(space.page(row)!.title).toBe("Sunum: ilk söz");
  expect(done).not.toHaveBeenCalled();
  await close();
});
it("değişmeyen ya da kabul edilmeyen yazı yinelenmez; kapanan kutu bir şey yazmaz", async () => {
  const same = await typing("Sunum provası");
  await act(async () => void (await clearStarters(same.tools)));
  expect(same.save).not.toHaveBeenCalled();
  expect(same.space.isLive(same.row)).toBe(false);
  await same.close();
  const wrong = await typing("sayı değil", () => {});
  await act(async () => void (await clearStarters(wrong.tools)));
  expect(wrong.save).toHaveBeenCalledOnce();
  await wrong.close();
  const other = await planted();
  await clearStarters(other.tools);
  expect(wrong.save).toHaveBeenCalledOnce();
});
