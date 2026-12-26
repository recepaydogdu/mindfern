/** Geri alma ve yineleme geçmişi; hâller değişmez nesnelerdir. */
export class Steps<T> {
  private before: T[] = [];
  private after: T[] = [];
  constructor(private readonly most = 100) {}

  get canUndo() {
    return this.before.length > 0;
  }
  get canRedo() {
    return this.after.length > 0;
  }

  /** Değişiklikten önceki hâli ekler. */
  add(state: T) {
    this.before = [...this.before, state].slice(-this.most);
    this.after = [];
  }
  clear() {
    this.before = [];
    this.after = [];
  }
  /** Şu anki hâli verip dönülecek hâli alır. */
  travel(side: "undo" | "redo", now: T): T | undefined {
    const [from, to] = side === "undo" ? [this.before, this.after] : [this.after, this.before];
    const next = from.pop();
    if (next !== undefined) to.push(now);
    return next;
  }
}
