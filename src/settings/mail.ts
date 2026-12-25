import type { Json } from "../store/types";

/** E-posta bağlantılarını açan yer ve yeni iletinin sonuna konan imza. */
export const MAIL = "mail";
export const MAIL_APPS = ["system", "gmail", "outlook"] as const;
export type MailApp = (typeof MAIL_APPS)[number];
export interface Mail {
  app: MailApp;
  signature: string;
}

export function readMail(value: Json | undefined): Mail {
  const { app, signature } = (typeof value === "object" && value ? value : {}) as Record<string, unknown>;
  return { app: MAIL_APPS.find((name) => name === app) ?? "system", signature: typeof signature === "string" ? signature : "" };
}

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** `mailto:` adresini seçilen uygulamanın yeni ileti adresine çevirir; başka adrese dokunmaz. */
export function mailAddress(href: string, { app, signature }: Mail): string {
  const found = /^mailto:([^?]*)\??(.*)$/i.exec(href);
  if (!found) return href;
  const parts = new Map([...new URLSearchParams(found[2]!.replaceAll("+", "%2B"))].map(([name, value]) => [name.toLowerCase(), value]));
  const body = [parts.get("body") ?? "", signature.trim()].filter(Boolean).join("\n\n");
  const fields: [string, string | undefined][] = [["cc", parts.get("cc")], ["bcc", parts.get("bcc")], ["subject", parts.get("subject")], ["body", (parts.get("body") || !signature.trim() ? "" : "\n\n") + body]];
  const query = (rename: Record<string, string> = {}) => fields.flatMap(([name, value]) => (value ? [`${rename[name] ?? name}=${encodeURIComponent(value)}`] : [])).join("&");
  const to = encodeURIComponent(decode(found[1]!));
  if (app === "gmail") return `https://mail.google.com/mail/?view=cm&fs=1&to=${to}&${query({ subject: "su" })}`.replace(/&$/, "");
  if (app === "outlook") return `https://outlook.office.com/mail/deeplink/compose?to=${to}&${query()}`.replace(/&$/, "");
  const rest = query();
  return `mailto:${found[1]}${rest && `?${rest}`}`;
}
