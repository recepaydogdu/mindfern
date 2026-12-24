export type Mode = "light" | "dark";
export type ModeChoice = Mode | "system";

export const readMode = (value: unknown): ModeChoice => (value === "light" || value === "dark" ? value : "system");

/** Seçilen görünümü sayfaya uygular; seçim "sistem" ise değiştikçe izler. */
export function applyMode(root: HTMLElement, query: MediaQueryList, choice: ModeChoice): () => void {
  const apply = () => {
    root.dataset.mode = choice === "system" ? (query.matches ? "dark" : "light") : choice;
  };
  apply();
  if (choice !== "system") return () => {};
  query.addEventListener("change", apply);
  return () => query.removeEventListener("change", apply);
}
