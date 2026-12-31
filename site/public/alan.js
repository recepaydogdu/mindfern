// İlk ekran: alan seçimi, üç kitap ve sahneleri. Bir alanın sahnesi ancak o alana bakılınca iner. Hiçbir şey saklanmaz.
const $ = (q, from = document) => from.querySelector(q), all = (q, from = document) => [...from.querySelectorAll(q)];
const pick = $(".pick"), lang = document.documentElement.lang, WORD = { play: pick.dataset.playWord, pause: pick.dataset.pauseWord };
const still = matchMedia("(prefers-reduced-motion: reduce)"), wide = matchMedia("(min-width: 1000px)");
const loaded = {}, scenes = (area) => (loaded[area] ??= import(`/alan/${lang}-${area}.js`).then((m) => { const t = document.createElement("template"); t.innerHTML = m.default; return [...t.content.children]; }).catch(() => { delete loaded[area]; }));
let paused = false; // Durdurma bütün alanlarda geçerlidir.

/** Bir alanın sahnelerini sırayla oynatır. Süreyi seçili adın çizgisi tutar; ekranda değilken ve sekme gizliyken durur. */
function player(area, { view, names, caption, label }, wait = 0) {
  let list, at = 0, gone = false, seen = true, held = wait > 0, timer = 0;
  const hosts = [view, names], sync = () => hosts.forEach((e) => e.toggleAttribute("data-paused", paused || held || !seen || document.hidden));
  const look = new IntersectionObserver((e) => { seen = e.at(-1).isIntersecting; sync(); }, { threshold: .1 });
  const toggle = document.createElement("button"), bars = [], word = document.createElement("span");
  const face = () => { word.textContent = paused ? WORD.play : WORD.pause; toggle.firstChild.innerHTML = `<path d="${paused ? "M4 2l10 6-10 6z" : "M3 2h4v12H3zM9 2h4v12H9z"}"/>`; };
  const show = (i) => {
    at = i; const s = list[i].cloneNode(true); s.hidden = false; caption.textContent = s.dataset.caption; label?.setAttribute("aria-label", `${s.dataset.name}. ${s.dataset.caption}`);
    // Durdurulmuşken seçilen sahne son karesiyle gelir.
    hosts.forEach((e) => e.toggleAttribute("data-play", !paused)); view.replaceChildren(s);
    bars.forEach((b, k) => { b.toggleAttribute("aria-current", k === i); $(".s-progress", b)?.remove(); if (k === i) { const p = document.createElement("i"); p.className = `s-progress s-d${Math.round(s.dataset.seconds * 10)}`; b.append(p); } }); sync();
  };
  const next = (e) => { if (e.animationName === "s-progress") show((at + 1) % list.length); };
  names.addEventListener("animationend", next); document.addEventListener("visibilitychange", sync); look.observe(view);
  scenes(area).then((got) => {
    if (gone || !got) return; list = got; toggle.type = "button"; toggle.className = "s-toggle"; toggle.append(document.createElementNS("http://www.w3.org/2000/svg", "svg"), word); toggle.firstChild.setAttribute("viewBox", "0 0 16 16"); toggle.firstChild.setAttribute("aria-hidden", "true"); face();
    toggle.addEventListener("click", () => { paused = !paused; face(); if (!paused && !view.hasAttribute("data-play")) show(at); else sync(); });
    names.replaceChildren(toggle, ...list.map((s, i) => { const b = document.createElement("button"), t = document.createElement("b"); b.type = "button"; b.className = "s-scene-name"; t.textContent = s.dataset.name; b.append(t); b.addEventListener("click", () => show(i)); bars.push(b); return b; }));
    show(0); if (held) timer = setTimeout(() => { held = false; sync(); }, wait);
  });
  return () => { gone = true; clearTimeout(timer); look.disconnect(); names.removeEventListener("animationend", next); document.removeEventListener("visibilitychange", sync); hosts.forEach((e) => { e.removeAttribute("data-play"); e.removeAttribute("data-paused"); }); };
}

/* Hepsi: üstüne gelmek, dokunmak, Tab ve oklar aynı işi görür. */
const shelf = $(".shelf"), books = all(".book", shelf), spread = $(".spread"), partsOf = (e, live) => ({ view: $(live, e), names: $(".s-names", e), caption: $(".pick-caption", e) });
let on = -1, stop, timer = 0, moved = 0;
function open(i) {
  if (i === on) return; on = i; stop?.(); stop = undefined; const small = !wide.matches;
  books.forEach((b, k) => { b.classList.toggle("on", k === i); $(".book-hit", b).setAttribute("aria-expanded", k === i); }); shelf.toggleAttribute("data-on", i >= 0); if (i < 0) return;
  const b = books[i], area = b.dataset.area;
  if (!small) { stop = player(area, partsOf(b, ".book-live"), still.matches ? 0 : 620); return; }
  if (spread.dataset.paper !== b.dataset.paper) { spread.dataset.paper = b.dataset.paper; spread.classList.remove("turn"); void spread.offsetWidth; spread.classList.add("turn"); $(".book-open", spread).href = $(".book-open", b).href; }
  stop = player(area, partsOf(spread, ".spread-live"), still.matches ? 0 : 420);
}
/** Farenin hangi kitapta olduğu, kitapların varacağı yere göre bulunur; açılırken yerleri değişir, seçim titremez. */
function under(x) {
  const W = shelf.clientWidth, w = books[0].offsetWidth, p = x - shelf.getBoundingClientRect().left;
  if (on < 0) { const g = (W - 2.82 * w) / 4; return [0, 1, 2].find((j) => { const l = g + j * (.94 * w + g); return p >= l && p < l + .94 * w; }) ?? -1; }
  let l = (W - 3 * w - 52) / 2; for (let j = 0; j < 3; j++) { const long = j === on ? 2 * w : w / 2; if (p >= l && p < l + long) return j; l += long + 26; } return -1;
}
shelf.addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse" || !wide.matches || performance.now() - moved < 90) return; clearTimeout(timer); const i = under(e.clientX); if (i >= 0 && i !== on) timer = setTimeout(() => { moved = performance.now(); open(i); }, on < 0 ? 30 : 80); });
shelf.addEventListener("pointerleave", (e) => { if (e.pointerType !== "mouse" || !wide.matches) return; clearTimeout(timer); timer = setTimeout(() => { if (!shelf.contains(document.activeElement)) open(-1); }, 260); });
shelf.addEventListener("click", (e) => { const b = e.target.closest(".book-hit"); if (b) { clearTimeout(timer); open(books.indexOf(b.parentElement)); } });
shelf.addEventListener("focusin", (e) => { if (e.target.matches(".book-hit:focus-visible")) open(books.indexOf(e.target.parentElement)); });
shelf.addEventListener("focusout", (e) => { if (wide.matches && !shelf.contains(e.relatedTarget) && !shelf.matches(":hover")) open(-1); });
shelf.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && wide.matches && on >= 0) { const hit = $(".book-hit", books[on]); if (shelf.contains(document.activeElement)) hit.focus(); open(-1); return; }
  const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); $(".book-hit", books[((on < 0 ? (d > 0 ? -1 : 0) : on) + d + 3) % 3]).focus();
});
// Dokunmatik ekranda açık kitabın dışına dokununca kapanır.
document.addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse" && wide.matches && on >= 0 && !shelf.contains(e.target)) open(-1); });
{ let from; spread.addEventListener("touchstart", (e) => { from = e.touches[0]; }, { passive: true }); spread.addEventListener("touchend", (e) => { const to = e.changedTouches[0], x = to.clientX - from.clientX; if (Math.abs(x) > 46 && Math.abs(x) > 1.6 * Math.abs(to.clientY - from.clientY)) open(Math.max(0, Math.min(2, on + (x < 0 ? 1 : -1)))); }, { passive: true }); }

/* Bir alan */
const one = $(".pick-one"), roles = $(".pick-roles"), tabs = all('input[name="area"]'), kinds = all('input[name="role"]'), checked = (list) => list.find((r) => r.checked);
let area = "all";
function choose(user) {
  const tab = checked(tabs), kind = checked(kinds); area = tab.value === "learn" ? kind.value : tab.value; stop?.(); stop = undefined; on = -1; clearTimeout(timer);
  for (const s of all("[data-teach]")) s.textContent = kind.value === "teach" ? s.dataset.teach : s.dataset.learn;
  pick.dataset.area = area; const none = area === "all"; $(".pick-all").hidden = !none; one.hidden = none; dress(user);
  if (none) { open(wide.matches ? -1 : 1); if (wide.matches) { books.forEach((b) => b.classList.remove("on")); shelf.removeAttribute("data-on"); } return; }
  one.dataset.paper = tab.parentElement.dataset.paper; roles.hidden = tab.value !== "learn"; $(".pick-open", one).href = (tab.value === "learn" ? kind : tab).dataset.href;
  if (user) { one.classList.remove("sweep"); void one.offsetWidth; one.classList.add("sweep"); }
  const view = $(".pick-window", one); stop = player(area, { ...partsOf(one, ".pick-window"), label: view });
}
for (const r of [...tabs, ...kinds]) r.addEventListener("change", () => choose(true));
wide.addEventListener("change", () => { if (area === "all") choose(); else { hush(); settle(); } });

/* Potto ile Ferni alanın kıyafetini giyer, seçilince bir kez, dürtülünce her zaman konuşur. Yalnız süstür, ekran okuyucuya söylenmez. */
const perch = $(".pick-perch"), home = perch.parentElement, greeted = new Set(), used = {}; let duo, stage, talk = 0, says, near = false;
const hush = () => { clearTimeout(talk); says?.remove(); says = undefined; stage?.talk(); };
function speak(turns) {
  hush(); if (!turns?.length || !perch.offsetWidth) return; let i = 0; says = document.createElement("div"); says.className = "pick-says"; says.addEventListener("click", hush); perch.append(says);
  const step = () => {
    if (i >= turns.length) { stage.talk(); talk = setTimeout(hush, 900); return; }
    says.replaceChildren(...turns.slice(Math.max(0, i - 1), i + 1).map((line, k, l) => { const p = document.createElement("p"); p.className = `${line[0] === "P" ? "potto" : "ferni"}${k < l.length - 1 ? " old" : ""}`; p.textContent = line.slice(3); return p; }));
    const text = turns[i].slice(3), long = duo.readingTime(text); stage.talk(turns[i][0] === "P" ? "potto" : "ferni", Math.min(long - 300, 500 + 45 * text.length)); i++; talk = setTimeout(step, long);
  }; step();
}
const line = (kind) => { const list = duo.lines[area === "all" ? "personal" : area][kind], k = `${area} ${kind}`; used[k] = (used[k] ?? Math.floor(Math.random() * list.length) - 1) + 1; return list[used[k] % list.length]; };
const awake = () => { if (near && !document.hidden) stage?.start(); else { stage?.stop(); hush(); } };
/** Geniş ekranda ayraçların yanında, telefonda açık pencerenin üst kenarında dururlar. */
const settle = () => { const at = wide.matches ? null : area === "all" ? $(".spread-live") : $(".pick-window", one); if (at ? perch.nextElementSibling !== at : perch.parentElement !== home) { if (at) at.before(perch); else home.append(perch); } };
async function dress(user) {
  settle();
  // Masaüstünde Hepsi açıkken kapaklarda dururlar; canlısı bir alan seçilince iner.
  if (wide.matches && area === "all") { hush(); stage?.stop(); return; }
  try { duo ??= await Promise.all([import("/alan/ikili.js"), import(`/alan/${lang}-soz.js`)]).then(([m, s]) => ({ ...m, lines: s.default })); } catch { return; }
  const look = duo.LOOKS[area] ? area : "none"; if (wide.matches && area === "all") return;
  hush(); stage?.stop(); $(".duo-cast", perch).outerHTML = duo.LOOKS[look];
  stage = new duo.Stage(["potto", "ferni"].map((kind) => ({ kind, svg: $(`svg.${kind}`, perch) })), { still: still.matches, lively: false }, () => false); awake();
  for (const kind of ["potto", "ferni"]) $(`.${kind} .m-poke`, perch).addEventListener("click", () => { stage.act(kind, "flinch"); const t = line("click"); speak(t.length > 1 && kind === "ferni" ? t.filter((x) => x[0] === "F") : t); });
  if (!user) return; perch.classList.remove("dressed"); void perch.offsetWidth; perch.classList.add("dressed"); stage.act("potto", "glad"); stage.act("ferni", "glad");
  if (duo.lines[area]?.dress.length && !greeted.has(area)) { greeted.add(area); const mine = stage; talk = setTimeout(() => { if (stage === mine) speak(line("dress")); }, still.matches ? 0 : 520); }
}
new IntersectionObserver((e) => { near = e.at(-1).isIntersecting; awake(); }).observe(perch); document.addEventListener("visibilitychange", awake);
still.addEventListener("change", () => stage?.set({ still: still.matches, lively: false }));
{ let last = 0; addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" && near && stage && performance.now() - last > 60) { last = performance.now(); stage.look(e.clientX, e.clientY); } }, { passive: true }); }

// Telefonda ilk kitap açık gelir; sahnesi ve maskotlar sayfa çizildikten sonra iner.
if (!wide.matches) { const go = () => choose(); if (document.readyState === "complete") go(); else addEventListener("load", go, { once: true }); }
