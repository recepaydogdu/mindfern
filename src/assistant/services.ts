import type { Kind } from "./settings";

/** İnternetteki bir hizmetin tanıtımı. Ücret bilgisi yazıldığı gün hizmetin kendi belgesinden alındı; sayı yazılmaz, çünkü sık değişir. */
export interface Service {
  kind: Kind;
  name: string;
  /** Kart istemeden ücretsiz başlanabiliyor mu? */
  free: boolean;
  /** Ücretsiz kullanımda gönderilenler hizmeti geliştirmek için kullanılabilir. */
  learns?: true;
  /** Anahtarın alındığı sayfa. */
  keys: string;
  /** Anahtar alınca seçilecek model: ilk uyan desenin en yeni sürümü. */
  best: readonly RegExp[];
}

export const SERVICES: readonly Service[] = [
  { kind: "groq", name: "Groq", free: true, keys: "https://console.groq.com/keys", best: [/^openai\/gpt-oss-120b$/, /^openai\/gpt-oss-20b$/, /^llama-([\d.]+)-70b-versatile$/] },
  { kind: "openrouter", name: "OpenRouter", free: true, learns: true, keys: "https://openrouter.ai/settings/keys", best: [/^openrouter\/free$/, /:free$/] },
  { kind: "google", name: "Google Gemini", free: true, learns: true, keys: "https://aistudio.google.com/apikey", best: [/^gemini-([\d.]+)-flash$/, /^gemini-([\d.]+)-flash-lite$/] },
  { kind: "mistral", name: "Mistral", free: true, learns: true, keys: "https://console.mistral.ai/api-keys", best: [/^mistral-medium-latest$/, /^mistral-small-latest$/] },
  { kind: "openai", name: "OpenAI", free: false, keys: "https://platform.openai.com/api-keys", best: [/^gpt-([\d.]+)-mini$/, /^gpt-([\d.]+)$/] },
  { kind: "anthropic", name: "Anthropic", free: false, keys: "https://platform.claude.com/settings/keys", best: [/^claude-sonnet-([\d-]+)$/, /^claude-haiku-([\d-]+)$/] },
  { kind: "deepseek", name: "DeepSeek", free: false, keys: "https://platform.deepseek.com/api_keys", best: [/^deepseek-flash$/, /^deepseek-/] },
  { kind: "xai", name: "xAI (Grok)", free: false, keys: "https://console.x.ai", best: [/^grok-([\d.]+)$/] },
  { kind: "together", name: "Together AI", free: false, keys: "https://api.together.ai/settings/api-keys", best: [/^zai-org\/GLM-([\d.]+)-Flash$/, /^deepseek-ai\/DeepSeek-V([\d.]+)-Flash$/] },
];

export const serviceOf = (kind: Kind | undefined) => SERVICES.find((each) => each.kind === kind);

/** Kullanıcı hiç model adı bilmeden başlayabilsin diye uygun modeli seçer. */
export function bestModel({ best }: Service, names: readonly string[]): string | undefined {
  for (const pattern of best) {
    const found = names.flatMap((name) => {
      const match = pattern.exec(name);
      return match ? [{ name, version: Number.parseFloat((match[1] ?? "0").replace("-", ".")) }] : [];
    });
    if (found.length) return found.reduce((a, b) => (b.version > a.version ? b : a)).name;
  }
  return undefined;
}
