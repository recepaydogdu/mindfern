import { useSyncExternalStore } from "react";
import { abilities } from "./abilities";

/*
 * Telefon düzeni. `phone.css`'teki kuralların hepsi buradaki işaretlere bağlıdır; kurulan uygulama
 * bu işaretleri hiç almaz, penceresi daralsa ya da yakınlaşsa da görünümü değişmez.
 */
/** Kenar çubuğu çekmece olur. Yan yatmış telefonun eni geniş, boyu kısadır. */
export const NARROW = "(max-width: 760px), (pointer: coarse) and (max-height: 500px)";
/** Parmakla kullanılıyor: büyük hedefler, yazarken alttaki çubuk. */
export const TOUCH = "(pointer: coarse)";
/** Bundan az örtülüyorsa klavye değil, tarayıcının kendi çubuğudur. */
const KEYBOARD = 120;

// Satır yükseklikleri gibi sayılar da buna bağlıdır; sayfa yenilenene kadar değişmez.
const touchNow = () => typeof matchMedia === "function" && matchMedia(TOUCH).matches;
let now = { narrow: false, touch: abilities.phone && touchNow() };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Dar ekran mı, parmakla mı kullanılıyor? */
export const useDevice = () => useSyncExternalStore(subscribe, () => now, () => now);
export const onTouch = () => now.touch;

/** Klavye açıkken görünen dilim; değilse bütün pencere. */
export function screenPart() {
  const seen = document.documentElement.hasAttribute("data-keyboard") ? window.visualViewport : null;
  return seen ? { top: seen.offsetTop, bottom: seen.offsetTop + seen.height } : { top: 0, bottom: innerHeight };
}

/** Yazılan yeri görünür tutar: klavye açılınca ya da alttaki çubuk çıkınca satır altta kalmasın. */
export function revealCaret() {
  const field = document.activeElement;
  if (!(field instanceof HTMLElement) || field === document.body) return;
  if (!field.isContentEditable) {
    // Tahta kendi görünümünü kaydırır.
    if (field.matches("input, textarea") && !field.closest(".whiteboard")) field.scrollIntoView({ block: "nearest" });
    return;
  }
  const range = getSelection()?.rangeCount ? getSelection()!.getRangeAt(0) : undefined;
  const scroller = field.closest(".paper-scroll, .panel-body");
  if (!range || !scroller || !field.contains(range.startContainer)) return;
  // Boş satırda imlecin kutusu yoktur; satırın kendisine bakılır.
  const line = range.startContainer instanceof HTMLElement ? range.startContainer : range.startContainer.parentElement!;
  const caret = range.getClientRects()[0] ?? line.getBoundingClientRect();
  const { top, bottom } = scroller.getBoundingClientRect();
  const below = caret.bottom + 16 - bottom;
  const above = top + 60 - caret.top;
  if (below > 0) scroller.scrollTop += below;
  else if (above > 0) scroller.scrollTop -= above;
}

/** Ekranı izler ve işaretleri köke yazar. */
export function followDevice(root: HTMLElement, on = abilities.phone) {
  if (!on) return () => {};
  const narrow = matchMedia(NARROW);
  const touch = touchNow();
  const read = () => {
    if (now.narrow !== narrow.matches || now.touch !== touch) now = { narrow: narrow.matches, touch };
    root.toggleAttribute("data-narrow", now.narrow);
    root.toggleAttribute("data-touch", now.touch);
    for (const listener of listeners) listener();
  };
  read();
  narrow.addEventListener("change", read);

  const head = document.head;
  const viewport = head.querySelector<HTMLMetaElement>("meta[name=viewport]");
  // iPhone küçük yazılı alana odaklanınca sayfayı büyütür. Bu sınır orada yalnız onu engeller, parmakla büyütme sürer;
  // Android'de parmakla büyütmeyi de kapatacağı için oraya konmaz.
  if (viewport && !viewport.content.includes("maximum-scale") && (/iPhone|iPad|iPod/.test(navigator.platform) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1))) viewport.content += ", maximum-scale=1";
  // Telefonun üst çubuğu seçilen görünümün zeminiyle aynı renkte olur.
  const bar = head.querySelector<HTMLMetaElement>("meta[name=theme-color]");
  const paint = () => {
    const color = getComputedStyle(document.body).backgroundColor;
    if (bar && bar.content !== color) bar.content = color;
  };
  const looks = new MutationObserver(paint);
  looks.observe(root, { attributes: true, attributeFilter: ["data-mode", "data-style", "data-paper"] });

  // Ekran klavyesi sayfayı küçültmez, üstünü örter; görünen yeri yalnız `visualViewport` bilir.
  const seen = window.visualViewport;
  const fit = () => {
    // Kullanıcı sayfayı parmaklarıyla büyüttüyse düzen yerinde kalır.
    const open = now.touch && seen!.scale < 1.05 && root.clientHeight - seen!.height > KEYBOARD;
    const was = root.hasAttribute("data-keyboard");
    root.toggleAttribute("data-keyboard", open);
    for (const [name, value] of [["--screen-top", seen!.offsetTop], ["--screen-height", seen!.height]] as const) {
      if (open) root.style.setProperty(name, `${value}px`);
      else root.style.removeProperty(name);
    }
    // Yeni boy bir sonraki karede yerleşir (azaltılmış harekette onun da çok kısa bir geçişi vardır).
    if (open && !was) requestAnimationFrame(() => requestAnimationFrame(revealCaret));
  };
  seen?.addEventListener("resize", fit);
  seen?.addEventListener("scroll", fit);
  return () => {
    looks.disconnect();
    narrow.removeEventListener("change", read);
    seen?.removeEventListener("resize", fit);
    seen?.removeEventListener("scroll", fit);
    now = { narrow: false, touch: false };
  };
}
