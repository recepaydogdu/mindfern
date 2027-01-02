/** Çift tıklamanın iki basışı arasında en çok bu kadar geçer. */
const TWICE_MS = 500;
/** İki basış aynı yerde sayılsın diye parmağın kayabileceği en çok uzaklık. */
const NEAR = 24;
const PRESSES = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick"] as const;

/**
 * Basınca ekranı değiştiren düğme için: çift tıklamanın kalan basışları yeni ekranda o noktaya geleni açmasın.
 * Ayrı bir basış gelince kendiliğinden biter. Klavyeyle basılmışsa hiçbir şey yapmaz.
 */
export function dropSecondPress(first: Pick<MouseEvent, "detail" | "timeStamp" | "clientX" | "clientY">) {
  if (!first.detail) return;
  let last = first.timeStamp;
  const stop = () => PRESSES.forEach((type) => removeEventListener(type, drop, true));
  const drop = (event: MouseEvent) => {
    // Klavyeyle basılan düğmenin olayında `detail` sıfırdır.
    if (event.type === "click" && !event.detail) return;
    // Parmakla basışta bazı tarayıcılar basışları saymaz; orada süreye ve yere bakılır.
    const near = Math.hypot(event.clientX - first.clientX, event.clientY - first.clientY) <= NEAR;
    if (event.detail < 2 && !(near && event.timeStamp - last <= TWICE_MS)) return void (event.type === "click" && stop());
    if (event.type === "click") last = event.timeStamp;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  for (const type of PRESSES) addEventListener(type, drop, true);
}
