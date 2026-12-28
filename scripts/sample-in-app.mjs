/** Örnek defterin derlenmiş hâlini uygulamanın dosyaları arasına koyar; uygulama onu ayrı bir pencerede açar (`src-tauri/src/sample.rs`). */
import { cpSync } from "node:fs";

for (const name of ["ornek", "try"]) cpSync(`site/public/${name}`, `dist/${name}`, { recursive: true });
