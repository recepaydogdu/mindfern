import { DAILY_TEMPLATE, ownTemplate, seedOf } from "../templates/seed";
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
import { toRow } from "../share/text";
import { type Planned, TODO, todoKey } from "./agenda";
import { type Kind, understand, type Understood } from "./understand";

export const TARGETS = ["auto", "tasks", "today", "page"] as const;
export type CaptureTarget = (typeof TARGETS)[number];
export const readTarget = (value: unknown): CaptureTarget => TARGETS.find((target) => target === value) ?? "auto";

/** Hızlı notların gittiği sayfaların ve günlüğün kimlikleri. */
export const HOMES = "homes";
/** Günlük sayfaların yeri; yoksa kendi "Günlük" sayfası açılır. */
export const DAILY_PARENT = "dailyParent";
type Home = Kind | "daily" | "inbox";

const HOME_ICONS: Record<Home, { name: string; color: TagColor }> = {
  event: { name: "calendar", color: "red" },
  task: { name: "check", color: "green" },
  budget: { name: "wallet", color: "teal" },
  idea: { name: "idea", color: "amber" },
  note: { name: "notebook", color: "blue" },
  daily: { name: "sun", color: "orange" },
  inbox: { name: "mail", color: "purple" },
};

/**
 * İlk Gelenler'in ve parçalarının kimlikleri hep aynıdır: iki sekme ya da iki cihaz onu aynı anda açarsa tek yer olur.
 * Bir kez açılmış, sonra çöpe atılmışsa yenisi kendi kimliğini alır.
 */
const INBOX = { page: "7b0d1f52-3c1e-4a86-9d47-5e2f8a6c9014", link: "inbox-link", created: "inbox-created", list: "inbox-list", table: "inbox-table" };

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
      const page = await this.today(dayId(now));
      await this.documents.append(page, lines(text.trim()));
      return { page, place: this.t("home.today") };
    }
    const found = understand(text, now);
    if (target === "page") {
      const [title = "", ...rest] = text.trim().split("\n");
      return { page: this.page(null, title.trim(), rest.join("\n").trim()), place: this.t("quick.page") };
    }
    const type = target === "tasks" ? "task" : (kind ?? found.kind);
    const home = this.home(type, found.currency);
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

  /** Telefondan gönderilenlerin durduğu yerin adı; kişi değiştirmiş olabilir. */
  inboxName(): string {
    const { inbox } = homesOf(this.space);
    return (inbox && this.space.isLive(inbox) && this.space.page(inbox)!.title) || this.t("capture.inbox");
  }
  /** Aynı yazı Gelenler'de zaten duruyorsa onun satırı. İçeriği okunamayan satır başka sayılır. */
  async received(text: string): Promise<string | undefined> {
    const { inbox } = homesOf(this.space);
    if (!inbox || !this.space.isLive(inbox)) return undefined;
    const bare = (blocks: StoredBlock[] = []) => JSON.stringify(blocks.map(({ content }) => content ?? []));
    const { title, blocks } = toRow("", text);
    const alike = this.space.children(inbox).filter((row) => row.title === title).sort((a, b) => b.created_at - a.created_at).slice(0, 10);
    for (const { id } of alike) {
      const content = await Promise.race([this.space.content(id).catch(() => undefined), new Promise<undefined>((done) => setTimeout(done, 1500))]);
      if (content !== undefined && bare((content as unknown as StoredContent | null)?.blocks) === bare(blocks)) return id;
    }
    return undefined;
  }
  /** Telefondan gönderilen yazıyı, geldiği gibi, Gelenler'e koyar. `id` satırın kimliği olur; ikinci kez çağrılırsa yenisi açılmaz. */
  receive(id: string, text: string): Captured {
    if (!this.space.page(id)) {
      const home = this.home("inbox");
      const { title, link, blocks } = toRow(id, text);
      const field = link && readFields(this.space.page(home)!.fields).find(({ type }) => type === "url");
      this.commands.addRow(home, { id, title, index: 0, values: field ? { [field.id]: link } : {} });
      if (blocks.length) this.space.putContent(id, toContent(blocks));
    }
    return { page: id, place: this.inboxName() };
  }

  /** Sayfadaki yapılacağı, saatiyle birlikte işlere ekler. Satırın içinde yazıldığı sayfaya bağlantı durur. */
  schedule({ title, start, end, todo }: Planned): string {
    const home = this.home("task");
    const values = this.values(home, "task", { kind: "task", title, body: "", start, end }, new Date());
    const row = this.commands.addRow(home, { title, values: { ...values, ...(todo && { [TODO]: todoKey(todo) }) } });
    if (todo) this.space.putContent(row, toContent([{ id: crypto.randomUUID(), type: "text", content: [{ page: todo.host }] }]));
    return row;
  }

  private dayPage = (day: string) => this.space.livePages().find((page) => (page.props as { day?: unknown } | null)?.day === day && !page.template)?.id;
  /** Günün sayfası; yoksa oluşturur. */
  async today(day = dayId(new Date())): Promise<string> {
    const made = this.dayPage(day);
    if (made) return made;
    const chosen = this.space.setting(DAILY_PARENT);
    const parent = chosen === "" ? null : typeof chosen === "string" && this.space.isLive(chosen) ? chosen : this.home("daily");
    const title = dayTitle(day, this.language);
    const template = ownTemplate(this.space, DAILY_TEMPLATE);
    const seed = template && (await seedOf(this.space, template).catch((error) => console.error("Günün şablonu okunamadı", error)));
    // Şablon okunurken aynı gün başka yerden açılmış olabilir.
    if (seed && !this.dayPage(day)) return this.commands.plant(seed, { parent, title, index: 0, set: { props: { day } } });
    return this.dayPage(day) ?? this.commands.createPage({ parent, title, icon: HOME_ICONS.daily, props: { day }, index: 0 });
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
      const amounts = fields().filter((field) => field.type === "number" && field.format && field.format in SIGNS);
      const amount = need(amounts.find((field) => field.format === format), () =>
        newField("number", this.t, { name: `${this.t("quick.amount")} (${SIGNS[format]})`, format }),
      );
      // Yeni açılan sütunun da toplamı görünür. Kişinin öbür tutarların toplamını kaldırdığı görünüme eklenmez.
      if (!amounts.includes(amount)) {
        this.commands.setViews(home, (views) =>
          views.map((view) =>
            view.type === "table" && (!amounts.length || amounts.some(({ id }) => view.sums[id] === "sum")) ? { ...view, sums: { ...view.sums, [amount.id]: "sum" } } : view,
          ),
        );
      }
      values[amount.id] = found.amount;
    }
    return values;
  }

  /** Bu türün sayfası. Silinmişse ya da türü değişmişse yenisi açılır. */
  private home(home: Home, currency?: Understood["currency"]): string {
    const known = homesOf(this.space)[home] ?? (home === "inbox" ? INBOX.page : undefined);
    const rows = home === "event" || home === "task" || home === "budget" || home === "inbox";
    if (known && this.space.isLive(known) && (this.space.page(known)!.kind === "database") === rows && !this.space.page(known)!.locked) return known;
    const look = { title: this.t(`capture.${home}`), icon: HOME_ICONS[home] };
    const id = rows ? this.commands.createDatabase({ ...look, ...this.shape(home, currency), ...(home === "inbox" && !this.space.page(INBOX.page) && { id: INBOX.page }) }) : this.commands.createPage(look);
    this.space.putSetting(HOMES, { ...homesOf(this.space), [home]: id });
    return id;
  }

  private shape(home: "event" | "task" | "budget" | "inbox", currency: keyof typeof SIGNS = "try") {
    const { t } = this;
    if (home === "inbox") {
      const [link, created] = [newField("url", t, { id: INBOX.link }), newField("created", t, { id: INBOX.created })];
      return { fields: [link, created], views: [{ ...newView("list"), id: INBOX.list, sorts: [{ field: INBOX.created, desc: true }] }, { ...newView("table"), id: INBOX.table }] };
    }
    const date = newField("date", t);
    if (home === "event") return { fields: [date], views: [newView("calendar", date.id), newView("table")] };
    if (home === "task") {
      const status = newField("status", t);
      return { fields: [status, date], views: [newView("table"), newView("board", status.id), newView("calendar", date.id)] };
    }
    const amount = newField("number", t, { name: `${t("quick.amount")} (${SIGNS[currency]})`, format: currency });
    return { fields: [amount, date], views: [{ ...newView("table"), sums: { [amount.id]: "sum" } }] };
  }
}
