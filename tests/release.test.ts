// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
// @ts-expect-error yayın betiğinin parçası, türü yok
import { checkedSum, sumOf } from "../scripts/sum.mjs";
// @ts-expect-error yayın betiğinin parçası, türü yok
import { publishCommand, STEADY } from "../scripts/files.mjs";

const NAME = "Mindfern_1.0.0_x64-setup.exe";
let folder = "";
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "mindfern-ozet-"));
  writeFileSync(join(folder, NAME), "kurulum");
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));
const list = (text: string) => writeFileSync(join(folder, "SHA256.txt"), text);

it("Windows dosyası özeti tutmadan imzaya girmez", () => {
  const file = join(folder, NAME);
  const sum = sumOf(file) as string;
  expect(() => checkedSum(file, NAME)).toThrow("SHA256.txt");
  list(`\uFEFF${sum}  ${NAME}\r\n`);
  expect(checkedSum(file, NAME)).toBe(sum);
  expect(() => checkedSum(file, "Mindfern_2.0.0_x64-setup.exe")).toThrow("olmalı");
  list(`${sum}  başka.exe\n`);
  expect(() => checkedSum(file, NAME)).toThrow("tek satır");
  list(`${sum}  ${NAME}\n`);
  writeFileSync(file, "değişmiş");
  expect(() => checkedSum(file, NAME)).toThrow("uyuşmuyor");
});

it("Sitenin indirdiği sürümsüz dosyalar yayına girer", () => {
  const names = { version: "1.0.0", archive: "a.tar.gz", image: "a.dmg" };
  expect(publishCommand({ ...names, setup: NAME })).toContain(` a.dmg Mindfern.dmg ${NAME} Mindfern-setup.exe latest.json `);
  expect(publishCommand(names)).not.toContain(".exe");
  const steady = Object.values(STEADY).sort();
  for (const page of ["index.html", "tr/index.html", "guide/index.html", "tr/rehber/index.html"]) {
    const links = readFileSync(`site/public/${page}`, "utf8").matchAll(/releases\/latest\/download\/([^"]+)"/g);
    expect([...new Set([...links].map(([, name]) => basename(name!)))].sort()).toEqual(steady);
  }
});
