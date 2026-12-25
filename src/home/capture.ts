import type { Commands } from "../commands";
import { type DateValue, type Field, newView, readFields, type Value } from "../database/model";
import { newField } from "../database/menus";
import { dayDate, dayId } from "../editor/dates";
import type { Documents } from "../editor/documents";
import type { StoredBlock, StoredContent } from "../editor/format";
import type { Language, Translate } from "../i18n";
import type { TagColor } from "../store/look";
import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";
import { type Kind, understand, type Understood } from "./understand";

export const TARGETS = ["auto", "tasks", "today", "page"] as const;
export type CaptureTarget = (typeof TARGETS)[number];
export const readTarget = (value: unknown): CaptureTarget => TARGETS.find((target) => target === value) ?? "auto";

/** Hızlı notların gittiği sayfaların ve günlüğün kimlikleri. */
export const HOMES = "homes";
/** Günlük sayfaların yeri; yoksa kendi "Günlük" sayfası açılır. */
export const DAILY_PARENT = "dailyParent";
type Home = Kind | "daily";

const HOME_ICONS: Record<Home, { name: string; color: TagColor }> = {
  event: { name: "calendar", color: "red" },
  task: { name: "check", color: "green" },
  budget: { name: "wallet", color: "teal" },
  idea: { name: "idea", color: "amber" },
  note: { name: "notebook", color: "blue" },
  daily: { name: "sun", color: "orange" },
};

const SIGNS = { try: "₺", usd: "$", eur: "€", gbp: "£" };

const lines = (text: string): StoredBlock[] =>
  text.split("\n").map((line) => ({ id: crypto.randomUUID(), type: "text", ...(line && { content: [{ text: line }] }) }));
const toContent = (blocks: StoredBlock[]) => ({ v: 1, blocks }) satisfies StoredContent as unknown as Json;

export const homesOf = (space: Workspace) => {
  const saved = space.setting(HOMES);
  return (typeof saved === "object" && saved && !Array.isArray(saved) ? saved : {}) as Partial<Record<Home, string>>;
};

/** Günün adı: "25 Aralık 2026 Cuma". */
export const dayTitle = (day: string, language: Language) =>
  new Intl.DateTimeFormat(language, { day: "numeric", month: "long", year: "numeric", weekday: "long" }).format(dayDate(day));

export interface Captured {
  /** Eklenen sayfa ya da satır. */
  page: string;
  /** Eklendiği yer. */
  place: string;
}

/** Hızlı yazılanı doğru yere koyar. Gideceği sayfa yoksa o anda açılır. */
export class Capture {
  constructor(
    private readonly space: Workspace,
    private readonly commands: Commands,
    private readonly documents: Documents,
    private readonly t: Translate,
    private readonly language: Language,
  ) {}

  async save(text: string, target: CaptureTarget, { kind, now = new Date() }: { kind?: Kind; now?: Date } = {}): Promise<Captured> {
    if (target === "today") {
      const page = this.today(dayId(now));
      await this.documents.append(page, lines(text.trim()));
      return { page, place: this.t("home.today") };
    }
    const found = understand(text, now);
    if (target === "page") {
      const [title = "", ...rest] = text.trim().split("\n");
      return { page: this.page(null, title.trim(), rest.join("\n").trim()), place: this.t("quick.page") };
    }
    const type = target === "tasks" ? "task" : (kind ?? found.kind);
    const home = this.home(type);
    const place = this.space.page(home)!.title || this.t("page.untitled");
    if (type === "note" || type === "idea") {
      // Tür elle seçildiyse yazıdaki tarih ve tutar kaybolmasın.
      const whole = found.kind === type ? found.title : text.trim().split("\n")[0]!;
      return { page: this.page(home, whole, found.body), place };
    }
    const page = this.commands.addRow(home, { title: found.title, values: this.values(home, type, found, now) });
    if (found.body) this.space.putContent(page, toContent(lines(found.body)));
    return { page, place };
  }

  /** Günün sayfası; yoksa oluşturur. */
  today(day = dayId(new Date())): string {
    const made = this.space.livePages().find((page) => (page.props as { day?: unknown } | null)?.day === day && !page.template);
    if (made) return made.id;
    const chosen = this.space.setting(DAILY_PARENT);
    const parent = chosen === "" ? null : typeof chosen === "string" && this.space.isLive(chosen) ? chosen : this.home("daily");
    return this.commands.createPage({ parent, title: dayTitle(day, this.language), icon: HOME_ICONS.daily, props: { day }, index: 0 });
  }

  private page(parent: string | null, title: string, body: string): string {
    const id = this.commands.createPage({ parent, title });
    if (body) this.space.putContent(id, toContent(lines(body)));
    return id;
  }

  private values(home: string, kind: Kind, found: Understood, now: Date): Record<string, Value> {
    const values: Record<string, Value> = {};
    const fields = () => readFields(this.space.page(home)!.fields);
    const start = found.start ?? (kind === "budget" || kind === "event" ? dayId(now) : undefined);
    const need = (known: Field | undefined, make: () => Field) => {
      if (known) return known;
      const made = make();
      this.commands.addField(home, made);
      return made;
    };
    if (start) {
      const date = need(fields().find(({ type }) => type === "date"), () => newField("date", this.t));
      values[date.id] = { start, ...(found.end && { end: found.end }), ...(found.repeat && { repeat: found.repeat }) } satisfies DateValue;
    }
    if (found.amount !== undefined) {
      // Her para birimi kendi sütununda durur; toplamları birbirine karışmaz.
      const format = found.currency ?? "try";
      const amount = need(fields().find((field) => field.type === "number" && field.format === format), () =>
        newField("number", this.t, { name: `${this.t("quick.amount")} (${SIGNS[format]})`, format }),
      );
      values[amount.id] = found.amount;
    }
    return values;
  }

  /** Bu türün sayfası. Silinmişse ya da türü değişmişse yenisi açılır. */
  private home(home: Home): string {
    const known = homesOf(this.space)[home];
    const rows = home === "event" || home === "task" || home === "budget";
    if (known && this.space.isLive(known) && (this.space.page(known)!.kind === "database") === rows && !this.space.page(known)!.locked) return known;
    const look = { title: this.t(`capture.${home}`), icon: HOME_ICONS[home] };
    const id = rows ? this.commands.createDatabase({ ...look, ...this.shape(home) }) : this.commands.createPage(look);
    this.space.putSetting(HOMES, { ...homesOf(this.space), [home]: id });
    return id;
  }

  private shape(home: "event" | "task" | "budget") {
    const { t } = this;
    const date = newField("date", t);
    if (home === "event") return { fields: [date], views: [newView("calendar", date.id), newView("table")] };
    if (home === "task") {
      const status = newField("status", t);
      return { fields: [status, date], views: [newView("table"), newView("board", status.id), newView("calendar", date.id)] };
    }
    const amount = newField("number", t, { name: `${t("quick.amount")} (₺)`, format: "try" });
    return { fields: [amount, date], views: [{ ...newView("table"), sums: { [amount.id]: "sum" } }] };
  }
}
