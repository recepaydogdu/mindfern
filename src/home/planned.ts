import { useEffect, useRef } from "react";
import type { Commands } from "../commands";
import type { Documents } from "../editor/documents";
import type { StoredBlock, StoredContent } from "../editor/format";
import type { OpenTask } from "../store/types";
import type { Workspace } from "../store/workspace";
import { readItems, todoKey, todoOf } from "./agenda";

const findBlock = (blocks: readonly StoredBlock[], id: string): StoredBlock | undefined => {
  for (const block of blocks) {
    const found = block.id === id ? block : findBlock(block.children ?? [], id);
    if (found) return found;
  }
  return undefined;
};

/** Takvime eklenen yapılacağın sayfadaki kutusu ile satırı birlikte biter: hangisi işaretlenirse öbürü de işaretlenir. */
export class PlannedTodos {
  private rows = new Map<string, boolean>();
  private open = new Set<string>();

  constructor(
    private readonly space: Workspace,
    private readonly commands: Commands,
    private readonly documents: Documents,
  ) {}

  async sync(todos: readonly OpenTask[]): Promise<void> {
    const { rows: before, open: wasOpen } = this;
    const linked = readItems(this.space).flatMap(({ row, done }) => {
      const key = todoOf(row);
      return key && done !== undefined ? [{ id: row.id, key, done }] : [];
    });
    this.rows = new Map(linked.map(({ id, done }) => [id, done]));
    this.open = new Set(todos.map(todoKey));
    const { open } = this;
    for (const { id, key, done } of linked) {
      const [page = "", block = ""] = key.split(" ");
      if (!this.space.page(page) || this.space.page(page)!.trashed_at !== null) continue;
      if (before.has(id) && before.get(id) !== done) await this.documents.setTodo(page, block, done);
      else if (!done && wasOpen.has(key) && !open.has(key)) {
        // Kutu silinmiş de olabilir; yalnız işaretlenmişse iş biter.
        const content = (await this.space.content(page)) as unknown as StoredContent | null;
        if (findBlock(content?.blocks ?? [], block)?.props?.done === true && this.space.isLive(id)) this.commands.setDone(id, true);
      }
    }
  }
}

export function usePlannedTodos(space: Workspace, commands: Commands, documents: Documents, todos: readonly OpenTask[]) {
  const links = useRef<PlannedTodos>(undefined);
  links.current ??= new PlannedTodos(space, commands, documents);
  useEffect(() => void links.current!.sync(todos).catch((error) => console.error("Yapılacak ile işi eşlenemedi", error)), [space.version, todos]);
}
