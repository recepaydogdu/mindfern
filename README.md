<p align="center"><img src="logo/mindfern-ikon.png" width="112" alt="Mindfern simgesi"></p>

# Mindfern

Notların kendi bilgisayarında durduğu bir not uygulaması. Hesap ve internet gerekmez.

**Durum:** yapım aşamasında. Şu an yalnız boş pencere var, henüz not alınamaz.

## Hedeflenenler

- Bloklarla yazılan, iç içe sayfalar
- Veritabanı, beyaz tahta, hesap tablosu ve el yazısı
- Türkçe harfleri tanıyan arama
- Bilgisayarda çalışan sesli not ve yazıya çevirme
- Claude ve ChatGPT/Codex ile izinli, yerel bağlantı (MCP)

## Çalıştırma

macOS 14 veya üstü, Apple Silicon. Node 24 ve [Rust](https://rustup.rs) gerekir.

```sh
npm install
npm run app        # geliştirme penceresi
npm test           # bütün testler
npm run app:build  # Mindfern.app
```

## Yapı

| Klasör | İçinde |
|---|---|
| `src/` | Arayüz (React, TypeScript) |
| `src/theme/theme.css` | Bütün renk, ölçü ve süre değerleri |
| `src/i18n/` | Türkçe ve İngilizce metinler |
| `src-tauri/` | Uygulama çekirdeği (Rust, Tauri 2) |
| `tests/` | Testler |
| `licenses/` | Kullanılan parçaların lisansları |

Mindfern'in kendi lisansı henüz seçilmedi.
