import { WINDOWS } from "../shell/abilities";
import type { PlugTarget } from "../store/backend";
import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";

/** Aracı çalıştırmadan önce sorma: hep, sunucunun "yalnız okur" dedikleri dışında, hiç. */
export const ASKS = ["always", "reading", "never"] as const;
export type Ask = (typeof ASKS)[number];

/** Kullanıcının eklediği sunucu. Anahtarlar burada durmaz. */
export interface PlugServer extends PlugTarget {
  name: string;
  /** Komuta verilen gizli değerlerin yalnız adları. */
  env: string[];
  on: boolean;
  ask: Ask;
}

const KEY = "plugs";
const text = (value: unknown) => (typeof value === "string" ? value : "");
const texts = (value: unknown) => (Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : []);
const record = (value: unknown) => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** Bozuk kayıt atlanır; bilinmeyen izin "hep sor" sayılır. */
export function readPlugs(space: Workspace): PlugServer[] {
  const list = record(space.setting(KEY)).servers;
  const seen = new Set<string>();
  return (Array.isArray(list) ? list : []).map(record).flatMap(({ id, name, kind, command, args, url, env, on, ask }): PlugServer[] => {
    if (!text(id) || seen.has(text(id)) || (kind !== "command" && kind !== "address")) return [];
    seen.add(text(id));
    return [{ id: text(id), name: text(name) || text(id), kind, command: text(command), args: texts(args), url: text(url), env: texts(env), on: on === true, ask: ASKS.find((each) => each === ask) ?? "always" }];
  });
}

export const writePlugs = (space: Workspace, servers: readonly PlugServer[]) => space.putSetting(KEY, { servers } as unknown as NonNullable<Json>);

export const targetOf = ({ id, kind, command, args, url }: PlugServer): PlugTarget => ({ id, kind, command, args, url });

/**
 * Yazılan komutu sözcüklere ayırır. Tırnak kapanmadıysa `undefined`. Kabuk kuralları (`$`, `|`, `*`) işlemez.
 * Windows'ta `\` yolun parçasıdır; yalnız çift tırnağın önünde, Windows'un kendi kuralıyla kaçış sayılır.
 */
export function splitWords(line: string, windows = WINDOWS): string[] | undefined {
  const words: string[] = [];
  let word: string | undefined;
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;
    if (char === "\\" && quote !== "'" && windows) {
      let end = i;
      while (line[end] === "\\") end++;
      const count = end - i;
      const quoted = line[end] === '"';
      word = (word ?? "") + "\\".repeat(quoted ? count >> 1 : count);
      if (quoted && count % 2) word += '"';
      else end--;
      i = end;
    } else if (char === "\\" && quote !== "'" && i + 1 < line.length) word = (word ?? "") + line[++i];
    else if (quote) {
      if (char === quote) quote = "";
      else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      word ??= "";
    } else if (/\s/.test(char)) {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else word = (word ?? "") + char;
  }
  if (quote) return undefined;
  return word === undefined ? words : [...words, word];
}

const quoted = (word: string, windows: boolean) => (windows ? `"${word.replace(/(\\*)("|$)/g, (_, slashes: string, end: string) => slashes + slashes + (end && '\\"'))}"` : `'${word.replace(/'/g, "'\\''")}'`);

/** Komutun okunur hâli; boşluklu sözcükler tırnaklıdır. `splitWords` aynı sözcükleri geri verir. */
export const lineOf = ({ command, args }: Pick<PlugTarget, "command" | "args">, windows = WINDOWS) => [command, ...args].map((word) => ((windows ? /^[\w@%+=:,./~\\-]+$/ : /^[\w@%+=:,./~-]+$/).test(word) ? word : quoted(word, windows))).join(" ");

/** Sunucunun nerede olduğu. */
export const whereOf = (server: PlugTarget) => (server.kind === "address" ? server.url : lineOf(server));

/** `AD=değer` satırları. Yanlış satır varsa `undefined`. */
export function readEnv(lines: string): Record<string, string> | undefined {
  const pairs = lines.split("\n").filter((line) => line.trim()).map((line) => /^\s*([A-Za-z_]\w*)=(.*)$/.exec(line));
  return pairs.every((pair) => pair) ? Object.fromEntries(pairs.map((pair) => [pair![1]!, pair![2]!.trim()])) : undefined;
}

/** Adreste anahtar varsa kayda girerdi; ayrı yazılmalıdır. */
export function hasKeyInside(url: string): boolean {
  try {
    const { searchParams, username, password } = new URL(url);
    return !!username || !!password || [...searchParams.keys()].some((name) => /key|token|secret|password|auth/i.test(name));
  } catch {
    return false;
  }
}

/** Hazır liste. Adresler hizmetlerin kendi belgelerinden doğrulandı (Aralık 2026). */
export const READY = [
  { id: "notion", name: "Notion", url: "https://mcp.notion.com/mcp", needs: "signIn" },
  { id: "todoist", name: "Todoist", url: "https://ai.todoist.net/mcp", needs: "signIn" },
  { id: "linear", name: "Linear", url: "https://mcp.linear.app/mcp", needs: "signIn" },
  { id: "sentry", name: "Sentry", url: "https://mcp.sentry.dev/mcp", needs: "signIn" },
  { id: "github", name: "GitHub", url: "https://api.githubcopilot.com/mcp/", needs: "key" },
  { id: "huggingface", name: "Hugging Face", url: "https://huggingface.co/mcp?login", needs: "signIn" },
  { id: "deepwiki", name: "DeepWiki", url: "https://mcp.deepwiki.com/mcp", needs: "nothing" },
  { id: "learn", name: "Microsoft Learn", url: "https://learn.microsoft.com/api/mcp", needs: "nothing" },
] as const;
export type Ready = (typeof READY)[number];
