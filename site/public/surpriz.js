// Deftere dokununca içinden çıkan sürprizler. Çizimler 0,0 çevresinde, yaklaşık 110 birim boyunda.
import { el, frond, mascot } from "./maskot.js";
const { sin, cos, PI } = Math, p = (cls, d, more = {}) => el("path", { class: cls, d, ...more });
const wing = "M0 0C-8-26-38-34-40-14C-41 0-22 8 0 2C-20 8-28 26-14 28C-4 29 0 14 0 4Z";
const butterfly = (cls) => { const l = el("g", {}, p(cls, wing)), r = el("g", {}, p(cls, wing)); return { g: el("g", {}, l, r, p("m-line", "M0-10V14M0-10Q-4-20-9-21M0-10Q4-20 9-21")), flap: (t) => { const w = .35 + .65 * Math.abs(sin(t * 11)); l.setAttribute("transform", `scale(${w.toFixed(2)} 1)`); r.setAttribute("transform", `scale(${(-w).toFixed(2)} 1)`); } }; };

/** Her sürpriz: söz, çizim, isteğe bağlı kare (t saniye) ve uçup giden mi. */
export function surprises(tr) {
  const [leaves, stem] = frond(0, 52, -84, 104, 40, 0, 1.15), potto = mascot("potto"), flies = ["s-coral", "s-gold", "s-blue"].map(butterfly);
  flies.forEach((b, i) => b.g.setAttribute("transform", `translate(${[-46, 8, 50][i]} ${[6, -28, 14][i]}) rotate(${[-16, 6, 20][i]}) scale(${[.95, 1.15, .8][i]})`));
  const pal = el("g", { transform: "translate(0 58) scale(1.05)" }, potto.el);
  return [
    { say: tr ? "Ce-ee!" : "Peekaboo!", g: el("g", {}, pal), at: (t) => potto.pose({ x: 0, y: 0, happy: t > .5 ? 1 : 0, bend: sin(t * 9) * 14 * Math.exp(-t), l: [-22, -30 + sin(t * 12) * 7], r: [22, -30 - sin(t * 12) * 7], mouth: [8, 7, 7] }) },
    { say: tr ? "2019’dan kalma yaprak" : "A leaf from 2019", g: el("g", {}, p("d-press", leaves), p("d-press", stem)), at: null },
    { say: tr ? "Kayıp çorabın teki!" : "That missing sock!", g: el("g", {}, p("s-coral", "M-20-54H20V4Q20 12 28 18L46 32Q56 42 46 52Q36 60 24 52L-12 26Q-20 20-20 10Z"), p("s-gold", "M-23-56H23V-40H-23ZM-20-26H20V-16H-20ZM-20-4H20Q20 4 23 8L-19 8Q-20 2-20-4Z"), p("s-gold", "M46 32Q56 42 46 52Q40 57 33 56Q32 40 46 32Z")), at: null },
    { say: tr ? "Biri kelebek saklamış" : "Someone kept butterflies", g: el("g", {}, ...flies.map((b) => b.g)), at: (t) => flies.forEach((b, i) => b.flap(t + i * .13)), away: [120, -330] },
    { say: tr ? "Not: çayı unutma" : "Note: drink your tea", g: el("g", {}, p("s-gold", "M-34-26H26V8Q26 34 0 34H-8Q-34 34-34 8Z"), p("s-ring", "M26-16H34Q48-16 48-2Q48 14 26 12"), p("s-cream", "M-42 40H34Q30 50 18 50H-26Q-38 50-42 40Z"), p("s-ring", "M-20-38Q-28-48-20-56T-20-72M-2-38Q-10-48-2-56T-2-72M16-38Q8-48 16-56T16-72")), at: null },
    { say: tr ? "Fikrin uçtu!" : "There goes your idea!", g: el("g", {}, p("s-white", "M-56 6L58-40L14 44L-6 18Z"), p("s-fold", "M58-40L-6 18L-10 46L8 28Z"), p("s-ring", "M-66 26Q-84 34-98 26M-40 38Q-56 52-74 50")), at: null, away: [330, -330] },
  ];
}
/** Sayfanın sağ altına kalemle çizilen küçük resimler; yol uzunluğu 1 sayılır. */
export const DOODLES = [
  "M-20-8H20M-17-8L-12 18H12L17-8M0-8Q-2-22 6-30Q14-38 18-30Q20-22 12-23M-6 4V5M6 4V5M-4 10Q0 14 4 10",
  "M0-10A12 12 0 1 0 .1-10M0-20V-28M16-14L22-20M22 2H30M16 18L22 24M0 24V32M-16 18L-22 24M-22 2H-30M-16-14L-22-20",
  "M-20-8H14V8Q14 20 2 20H-8Q-20 20-20 8ZM14-4Q26-6 26 4Q26 12 14 12M-10-16Q-14-22-10-26M2-16Q-2-22 2-26",
  "M-30 8L28-20L8 22L-4 8ZM28-20L-4 8L-6 22L3 15",
  "M0 14C-30-6-16-26 0-12C16-26 30-6 0 14ZM-30 22Q-14 28 0 24T30 22",
];
