// 404 sayfası: yolunu kaybetmiş Potto bir kez etrafa bakınır, sonra durur.
import { mascot, at } from "./maskot.js";
const m = mascot("potto"), svg = document.querySelector(".lost"), T = 4.2; svg.append(m.el);
const draw = (t) => m.pose({ turn: at([[0, 0], [.5, -.9], [1.5, -.9], [2.1, .9], [3.1, .9], [3.7, 0]], t), gaze: at([[0, [0, 0]], [.5, [-1, .1]], [1.5, [-1, .1]], [2.1, [1, .1]], [3.1, [1, .1]], [3.7, [.5, .6]]], t), bend: 14 + 9 * Math.sin(t * 3) * (1 - t / T), tilt: -1, mouth: [5, -3, 0], blush: 2, r: [7, -30], l: [-13, 24] });
draw(T);
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) { const s = performance.now(), go = (n) => { const t = Math.min(T, Math.max(0, (n - s) / 1000)); draw(t); if (t < T) requestAnimationFrame(go); }; requestAnimationFrame(go); }
