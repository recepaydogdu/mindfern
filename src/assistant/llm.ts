import type { Kind } from "./settings";

/** Modele verilen araç. */
export interface ToolSpec {
  name: string;
  description: string;
  input: object;
}
export interface ToolCall {
  id: string;
  name: string;
  /** Modelin yazdığı ham JSON; bozuk olabilir. */
  args: string;
}
export interface Picture {
  data: string;
  mimeType: string;
}
export type Message =
  | { role: "user"; text: string }
  /** `raw`: hizmetin kendi blokları. Düşünme blokları imzalıdır, olduğu gibi geri verilir. */
  | { role: "assistant"; text: string; calls: ToolCall[]; raw?: unknown[] }
  | { role: "tool"; id: string; name: string; text: string; failed: boolean; images: Picture[] };

export interface Request {
  kind: Kind;
  model: string;
  system: string;
  messages: Message[];
  tools: ToolSpec[];
}

const MOST_REPLY = 16_000;
const MOST_LOCAL_REPLY = 3000;

/** İsteğin gövdesi. Anthropic'in biçimi ayrıdır, öbürleri aynı biçimi kullanır. */
export function bodyOf(request: Request): string {
  return JSON.stringify(request.kind === "anthropic" ? anthropicBody(request) : openAiBody(request));
}

function anthropicBody({ model, system, messages, tools }: Request) {
  const out: { role: "user" | "assistant"; content: unknown[] }[] = [];
  const add = (role: "user" | "assistant", ...content: unknown[]) => {
    const last = out.at(-1);
    // Aynı turdaki araç sonuçlarının hepsi tek iletide olmalıdır.
    if (last?.role === role) last.content.push(...content);
    else out.push({ role, content });
  };
  for (const message of messages) {
    if (message.role === "user") add("user", { type: "text", text: message.text });
    else if (message.role === "assistant") {
      const plain = [...(message.text ? [{ type: "text", text: message.text }] : []), ...message.calls.map(({ id, name, args }) => ({ type: "tool_use", id, name, input: parseArgs(args) ?? {} }))];
      const content = message.raw ?? plain;
      if (content.length) add("assistant", ...content);
    } else {
      const images = message.images.map(({ data, mimeType }) => ({ type: "image", source: { type: "base64", media_type: mimeType, data } }));
      add("user", { type: "tool_result", tool_use_id: message.id, content: [{ type: "text", text: message.text || "(empty)" }, ...images], ...(message.failed && { is_error: true }) });
    }
  }
  return {
    model,
    max_tokens: MOST_REPLY,
    stream: true,
    cache_control: { type: "ephemeral" },
    system,
    messages: out,
    ...(tools.length > 0 && { tools: tools.map(({ name, description, input }) => ({ name, description, input_schema: input })) }),
  };
}

function openAiBody({ kind, model, system, messages, tools }: Request) {
  return {
    model,
    stream: true,
    messages: [
      { role: "system", content: system },
      ...messages.flatMap((message): unknown[] => {
        if (message.role === "user") return [{ role: "user", content: message.text }];
        if (message.role === "assistant")
          return [
            {
              role: "assistant",
              content: message.text || (message.calls.length ? null : "…"),
              ...(message.calls.length > 0 && {
                tool_calls: message.calls.map(({ id, name, args }, i) => ({ ...(message.raw?.[i] as object | undefined), id, type: "function", function: { name, arguments: parseArgs(args) ? args : "{}" } })),
              }),
            },
          ];
        const seen = message.images.length ? `${message.text}\n(${message.images.length} pictures cannot be shown to this model.)` : message.text;
        return [{ role: "tool", tool_call_id: message.id, content: seen || "(empty)" }];
      }),
    ],
    ...(tools.length > 0 && { tools: tools.map(({ name, description, input }) => ({ type: "function", function: { name, description, parameters: input } })) }),
    // Düşünmeden yanıtlayan küçük model çok daha hızlıdır.
    ...(kind === "local" && { max_tokens: MOST_LOCAL_REPLY, temperature: 0.3, chat_template_kwargs: { enable_thinking: false } }),
    ...quickly(kind, model),
  };
}

/** Uzun düşünme hem bekletir hem kısıtlı hakkı bitirir. */
function quickly(kind: Kind, model: string): object {
  if (kind === "groq") {
    if (model.startsWith("openai/gpt-oss")) return { reasoning_effort: "low", include_reasoning: false };
    return model.startsWith("qwen/") ? { reasoning_effort: "none" } : {};
  }
  // Açık kalırsa düşünce metnini her adımda geri ister.
  return kind === "deepseek" ? { thinking: { type: "disabled" } } : {};
}

/** Nesne olmayan ya da okunamayan girdi `undefined` döner. */
export function parseArgs(args: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(args.trim() || "{}");
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Yanıt neden bitti? */
export type Ending = "done" | "tools" | "cut" | "refused" | "broken";
export interface Reply {
  text: string;
  calls: ToolCall[];
  raw?: unknown[];
  ending: Ending;
}

/** Akan satırları birleştirir. `take` o ana kadarki yazıyı döndürür. */
export interface Reader {
  take: (line: string) => string;
  end: () => Reply;
}

/** Hizmetin akışın ortasında bildirdiği hata. */
export class StreamError extends Error {}

type Bag = Record<string, unknown>;
const bag = (value: unknown): Bag => (typeof value === "object" && value !== null ? (value as Bag) : {});
const str = (value: unknown) => (typeof value === "string" ? value : "");

function lineOf(line: string): Bag {
  let value: Bag;
  try {
    value = bag(JSON.parse(line));
  } catch {
    return {};
  }
  if (value.error) throw new StreamError(str(bag(value.error).message) || str(value.error) || "error");
  return value;
}

export const readerFor = (kind: Kind): Reader => (kind === "anthropic" ? anthropicReader() : openAiReader());

function anthropicReader(): Reader {
  const blocks: Bag[] = [];
  const inputs = new Map<number, string>();
  let stop = "";
  const text = () => blocks.map((block) => (block.type === "text" ? str(block.text) : "")).join("");
  return {
    take: (line) => {
      const event = lineOf(line);
      const at = Number(event.index);
      if (event.type === "content_block_start") blocks[at] = { ...bag(event.content_block) };
      else if (event.type === "content_block_delta" && blocks[at]) {
        const delta = bag(event.delta);
        const block = blocks[at];
        if (delta.type === "text_delta") block.text = str(block.text) + str(delta.text);
        else if (delta.type === "input_json_delta") inputs.set(at, (inputs.get(at) ?? "") + str(delta.partial_json));
        else if (delta.type === "thinking_delta") block.thinking = str(block.thinking) + str(delta.thinking);
        else if (delta.type === "signature_delta") block.signature = str(block.signature) + str(delta.signature);
      } else if (event.type === "message_delta") stop = str(bag(event.delta).stop_reason) || stop;
      return text();
    },
    end: () => {
      const calls: ToolCall[] = [];
      blocks.forEach((block, i) => {
        if (block.type !== "tool_use") return;
        const args = inputs.get(i) || JSON.stringify(block.input ?? {});
        block.input = parseArgs(args) ?? {};
        calls.push({ id: str(block.id), name: str(block.name), args });
      });
      const ending: Ending = stop === "tool_use" && calls.length ? "tools" : stop === "max_tokens" || stop === "model_context_window_exceeded" ? "cut" : stop === "refusal" ? "refused" : stop ? "done" : "broken";
      // Boş yazı bloğu geri gönderilirse istek reddedilir.
      return { text: text(), calls: ending === "tools" ? calls : [], raw: blocks.filter((block) => block && (block.type !== "text" || block.text)), ending };
    },
  };
}

function openAiReader(): Reader {
  let text = "";
  let stop = "";
  let any = false;
  const calls: (ToolCall & { extra: Bag })[] = [];
  return {
    take: (line) => {
      const choice = bag((lineOf(line).choices as unknown[] | undefined)?.[0]);
      const delta = bag(choice.delta);
      any ||= !!choice.delta;
      // Mistral'in düşünen modelleri içeriği parçalar hâlinde verir.
      text += Array.isArray(delta.content) ? delta.content.map((part) => str(bag(part).text)).join("") : str(delta.content);
      for (const each of Array.isArray(delta.tool_calls) ? delta.tool_calls.map(bag) : []) {
        const { index, id, function: call, type: _, ...extra } = each;
        const fn = bag(call);
        const at = typeof index === "number" ? index : id ? calls.length : Math.max(0, calls.length - 1);
        const known = (calls[at] ??= { id: "", name: "", args: "", extra: {} });
        known.id ||= str(id);
        known.name ||= str(fn.name);
        known.args += str(fn.arguments);
        // Google imzayı çağrının yanında verir ve geri ister.
        Object.assign(known.extra, extra);
      }
      stop = str(choice.finish_reason) || stop;
      return visible(text);
    },
    end: () => {
      const found = calls.filter((call) => call?.name).map((call, i) => ({ ...call, id: call.id || `call_${i}` }));
      const ending: Ending = stop === "length" ? "cut" : stop === "content_filter" ? "refused" : found.length && any ? "tools" : any || stop ? "done" : "broken";
      const wanted = ending === "tools" ? found : [];
      return { text: visible(text), calls: wanted.map(({ id, name, args }) => ({ id, name, args })), raw: wanted.map(({ extra }) => extra), ending };
    },
  };
}

/** Bazı yerel modeller düşüncesini yanıtın başına yazar; kullanıcı onu görmez. */
const visible = (text: string) => text.replace(/^\s*<think>[\s\S]*?(?:<\/think>\s*|$)/, "");
