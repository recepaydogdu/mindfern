export type Mode = "light" | "dark";
export type ModeChoice = Mode | "system";

export const readMode = (value: unknown): ModeChoice => (value === "light" || value === "dark" ? value : "system");

/** Seçilen görünümü bildirir; seçim "sistem" ise değiştikçe yeniden bildirir. */
export function watchMode(query: MediaQueryList, choice: ModeChoice, apply: (mode: Mode) => void): () => void {
  if (choice !== "system") {
    apply(choice);
    return () => {};
  }
  const read = () => apply(query.matches ? "dark" : "light");
  read();
  query.addEventListener("change", read);
  return () => query.removeEventListener("change", read);
}
