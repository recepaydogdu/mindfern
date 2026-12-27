import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

export const sumOf = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** Dosyanın adını ve yanındaki SHA256.txt'de yazan özetini denetler; tutarsa özeti verir, tutmazsa durur. */
export function checkedSum(file, name) {
  if (basename(file) !== name) throw new Error(`Windows kurulum dosyası ${name} olmalı`);
  const list = readFileSync(join(dirname(file), "SHA256.txt"), "utf8").replace(/^\uFEFF/, "");
  const lines = list.split(/\r?\n/).map((line) => /^([0-9a-f]{64}) [ *](.+)$/i.exec(line.trim())).filter((line) => line?.[2] === name);
  if (lines.length !== 1) throw new Error(`SHA256.txt içinde ${name} için tek satır olmalı`);
  const sum = sumOf(file);
  if (lines[0][1].toLowerCase() !== sum) throw new Error(`${name} SHA256.txt ile uyuşmuyor; imzalanmadı`);
  return sum;
}
