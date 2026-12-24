export type Mode = "light" | "dark";

/** Sistemin açık veya koyu seçimini sayfaya uygular ve değiştikçe izler. */
export function followSystemMode(root: HTMLElement, query: MediaQueryList): () => void {
  const apply = () => {
    root.dataset.mode = query.matches ? "dark" : "light";
  };
  apply();
  query.addEventListener("change", apply);
  return () => query.removeEventListener("change", apply);
}
