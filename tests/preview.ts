import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { US_KEYMAP } from "../src/actions/keys";

const page = (id: string, title: string, parent: string | null, position: string, icon: unknown = null) => ({
  id, title, parent, position, icon, kind: "page", cover: null, props: null, fields: null, views: null, style: null,
  pinned: false, locked: false, template: false, created_at: 0, edited_at: 0, trashed_at: null,
});
const pages = [
  page("a", "Örnek projeler", null, "a0", { name: "rocket", color: "purple" }),
  page("a1", "Işıklı bahçe", "a", "a0", { name: "plant", color: "green" }),
  page("a2", "Çok uzun adı olduğu için kenar çubuğuna sığmayan örnek sayfa", "a", "a1"),
  page("b", "Örnek ders notları", null, "a1", { name: "school", color: "blue" }),
  page("c", "", null, "a2"),
];

mockWindows("main");
mockIPC(
  (command) => {
    if (command === "store_open") return { pages, settings: { expanded: ["a"] } };
    if (command === "keymap") return US_KEYMAP;
    return null;
  },
  { shouldMockEvents: true },
);
await import("../src/main");
