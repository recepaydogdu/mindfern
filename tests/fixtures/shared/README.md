# Ortak sınamalar

`cases.json` içindeki örnek işlemler iki yerde de çalışır: Mac uygulamasının deposunda
(`src-tauri/tests/shared.rs`) ve web sunucusununkinde (`tests/shared.test.ts`). İkisi de
sonucunu `answers.json` ile karşılaştırır; biri değişip öbürü değişmezse sınama kalır.

`answers.json` elle yazılmaz, Mac uygulamasının verdiği yanıtlardır. Yeni örnek ekleyince:

    MINDFERN_ANSWERS=write cargo test --manifest-path src-tauri/Cargo.toml --test shared

Zamanı kendisi veren örnekte küçük sayılar kullanılır; işlem sırasında yazılan zaman `"şimdi"`,
kendiliğinden verilen kimlik `"yeni"` olarak karşılaştırılır.

`merge.json` aynı kaydın iki yerde değişince nasıl birleştiğinin örnekleridir; elle yazılır ve
`src-tauri/src/cloud/merge.rs` ile `tests/server-sync.test.ts` içinde çalışır.

Mac ile web'in uçtan uca eşitlenmesi ayrıca denenir: `npm run test:sync`.
