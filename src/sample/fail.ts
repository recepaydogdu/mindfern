/** Örnek defter açılamadıysa sayfada hazır duran açıklamayı gösterir (`scripts/samplePage.ts`). */
export function fail(error: unknown) {
  console.error("Örnek defter açılamadı", error);
  document.getElementById("root")!.hidden = true;
  document.getElementById("failed")!.hidden = false;
}
