import { answerOf, sqlOf } from "./durable";
import type { Env } from "./index";
import { Sessions } from "./sessions";
import { Spaces } from "./spaces";
import { StoreError } from "./sql";

/** Bir kişinin hesabı: açık oturumları ve çalışma alanlarının listesi. Notlar burada değil, her alanın kendi defterindedir. */
export class Account {
  private spaces: Spaces | undefined;
  private readonly sessions: Sessions;

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
  ) {
    this.sessions = new Sessions(sqlOf(state));
  }

  fetch(request: Request): Promise<Response> {
    return answerOf(async () => {
      const owner = request.headers.get("x-owner")!;
      const body = ((await request.json()) ?? {}) as Record<string, unknown>;
      const [, side, work] = new URL(request.url).pathname.split("/");
      if (side === "session") return this.session(work!, body, owner);
      this.spaces ??= new Spaces(sqlOf(this.state));
      return this.answer(work ?? side!, body, owner);
    });
  }

  /** Kapının sorduğu işler; dışarıdan çağrılamaz. */
  private async session(work: string, { hash, email }: Record<string, unknown>, owner: string): Promise<unknown> {
    if (work === "check") return this.sessions.check(hash as string);
    if (work === "enter") return this.sessions.enter(hash as string, email as string);
    if (work !== "leave") throw new StoreError("missing", "böyle bir iş yok");
    this.sessions.leave(hash as string | null);
    // Çıkan sekmelerin açık haber bağlantıları da kapanır.
    this.spaces ??= new Spaces(sqlOf(this.state));
    const { list, deleted } = this.spaces.list();
    // Silinmiş alanın sekmesi de açık kalmış olabilir.
    await Promise.allSettled([...list, ...deleted].map(({ id }) => this.tell(owner, id, "signOut", { session: hash })));
  }

  private async answer(work: string, body: Record<string, unknown>, owner: string): Promise<unknown> {
    const spaces = this.spaces!;
    const { id } = body;
    if (work === "list") return spaces.list();
    if (work === "where") return { space: spaces.where(body.space), shared: spaces.shared() };
    if (work === "share") return spaces.share(body.values);
    if (work === "add") {
      const list = spaces.add(id, body.name, body.icon);
      await this.tell(owner, id as string, "create");
      return list;
    }
    if (work === "change") return spaces.change(id, body);
    if (work === "enter") return spaces.open(id);
    if (work === "delete") {
      // Son açılan alan, silen sekmenin açık alanı olmayabilir.
      if (spaces.list().open === id && body.from !== id) spaces.open(body.from);
      const list = spaces.delete(id);
      await this.tell(owner, id as string, "leave");
      return list;
    }
    if (work === "restoreSpace") return spaces.restore(id);
    if (work === "erase") {
      for (const each of id == null ? spaces.expired() : [id as string]) {
        // Önce listeye bakılır: yalnız silinmişlerin arasındaki alanın notları silinir.
        if (!spaces.list().deleted.some((space) => space.id === each)) throw new StoreError("invalid", "böyle bir silinmiş alan yok");
        await this.tell(owner, each, "wipe");
        spaces.erase(each);
      }
      return spaces.list();
    }
    throw new StoreError("missing", "böyle bir iş yok");
  }

  private async tell(owner: string, space: string, work: string, body: object = {}) {
    const answer = await notebookOf(this.env, owner, space).fetch(new Request(`https://defter/inside/${work}`, { method: "POST", headers: { "x-owner": owner, "x-space": space }, body: JSON.stringify(body) }));
    if (!answer.ok) throw new StoreError("other", "alan hazırlanamadı");
  }
}

/** İlk alanın defteri, alanlar gelmeden önce yazılanların durduğu yerdir. */
export const notebookOf = ({ NOTEBOOK }: Env, owner: string, space: string) => NOTEBOOK.getByName(space === "ilk" ? owner : `${owner}/${space}`);
export const accountOf = ({ ACCOUNT }: Env, owner: string) => ACCOUNT.getByName(owner);
