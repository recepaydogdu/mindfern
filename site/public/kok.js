// Kök çizimi: düzensiz kıvrılan, kalınlığı değişen, uca doğru incelen ve yan kökçükler veren kök. Sayfa ve bitki resmi aynı çizimi kullanır.
const f = (n) => (Math.round(n * 10) / 10).toString(), mix = (a, b, u) => a + (b - a) * u;
const spot = (i, s) => { let h = Math.imul(i * 374761393 + Math.round(s * 1000) * 668265263, 1274126177); h ^= h >>> 15; return ((Math.imul(h, 2246822519) >>> 0) / 4294967296) * 2 - 1; };
/** Yumuşak düzensizlik, -1 ile 1 arası. */
export const noise = (x, s) => { const i = Math.floor(x), t = x - i; return mix(spot(i, s), spot(i + 1, s), t * t * (3 - 2 * t)); };
/** Noktalardan yumuşak geçen eğri; her parça `n` örneğe bölünür. */
export function smooth(pts, n = 9) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) { const [a, b, c, d] = [pts[i - 1] ?? pts[i], pts[i], pts[i + 1], pts[i + 2] ?? pts[i + 1]]; for (let k = 0; k < n; k++) { const t = k / n, q = t * t, z = q * t; out.push([0, 1].map((x) => .5 * (2 * b[x] + (c[x] - a[x]) * t + (2 * a[x] - 5 * b[x] + 4 * c[x] - d[x]) * q + (3 * b[x] - a[x] - 3 * c[x] + d[x]) * z))); } }
  return [...out, pts.at(-1)];
}
const lengths = (line) => { const o = [0]; for (let i = 1; i < line.length; i++) o.push(o[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1])); return o; };
/** Eğriyi eşit aralıkla böler ve düzensizce kıvırır; iki ucu yerinde kalır. */
export function wander(line, amp, seed, step = 6, wave = 62) {
  const far = lengths(line), all = far.at(-1), n = Math.max(2, Math.round(all / step)), pts = []; let j = 0;
  for (let i = 0; i <= n; i++) { const s = all * i / n; while (j < far.length - 2 && far[j + 1] < s) j++; const k = (s - far[j]) / (far[j + 1] - far[j] || 1); pts.push([mix(line[j][0], line[j + 1][0], k), mix(line[j][1], line[j + 1][1], k), s]); }
  return pts.map(([x, y, s], i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, o = amp * Math.min(1, s / 40, (all - s) / 40) * (noise(s / wave, seed) + .38 * noise(s / wave * 2.7, seed + 5) + .1 * noise(s / wave * 6.5, seed + 9)); return [x - (b[1] - a[1]) / l * o, y + (b[0] - a[0]) / l * o]; });
}
/** Dolgulu kök yolu. from/to: kalınlık, tip: ucun kaç kalınlık boyunca inceldiği (0: ucu kesik), u: ne kadarının uzadığı. */
export function tube(line, from, to, { u = 1, tip = 8, seed = 0, rough = .16 } = {}) {
  const far = lengths(line), all = far.at(-1), end = all * u, p = []; if (end < 1) return "";
  for (let i = 0; i < line.length && far[i] < end; i++) p.push([...line[i], far[i]]);
  { const i = p.length, a = line[i - 1], b = line[i] ?? a, k = i < line.length ? (end - far[i - 1]) / (far[i] - far[i - 1] || 1) : 1; p.push([mix(a[0], b[0], k), mix(a[1], b[1], k), end]); }
  const L = [], R = [];
  p.forEach(([x, y, s], i) => { const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l, w = typeof from === "function" ? from(s / all) : mix(from, to, s / all), e = Math.min(1, s / 30, (all - s) / 30), side = (q) => Math.max(.3, w * (1 + rough * e * (noise(s / 19, q) + .6 * noise(s / 7, q + 3))) * (tip ? Math.min(1, (end - s) / (w * tip)) ** .7 : 1)) / 2, m = side(seed + 1), n = side(seed + 2); L.push(`${f(x + nx * m)} ${f(y + ny * m)}`); R.push(`${f(x - nx * n)} ${f(y - ny * n)}`); });
  return `M${L.join("L")}L${R.reverse().join("L")}Z`;
}
/** Kökten çıkan kökçükler: [noktalar, kalınlık, ana kökte nerede]. way: -1 sol, 1 sağ, 0 iki yan. */
export function rootlets(line, seed, { every = 46, len = 60, w = 2.4, way = 0, deep = 1 } = {}) {
  const far = lengths(line), all = far.at(-1), out = []; let k = 0;
  for (let s = every * .6; s < all - 6; s += every * (.55 + .5 * (1 + noise(k * 1.7, seed)) * .9)) {
    k++; const i = far.findIndex((q) => q >= s), a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], turn = way || (spot(k, seed) > 0 ? 1 : -1), L = len * (.35 + .65 * Math.abs(spot(k, seed + 1))); let h = Math.atan2(b[1] - a[1], b[0] - a[0]) + (way && b[1] > a[1] ? -turn : turn) * (.45 + .4 * Math.abs(spot(k, seed + 2))), [x, y] = line[i]; const pts = [[x, y]];
    for (let q = 1; q <= Math.max(3, L / 5); q++) { h += .3 * noise(q / 2.4, seed + k) + (Math.PI / 2 - h) * .05; x += Math.cos(h) * 5; y += Math.sin(h) * 5; pts.push([x, y]); }
    out.push([pts, w * (.55 + .45 * L / len), s / all]); if (deep && L > len * .5) for (const [p, z] of rootlets(pts, seed + k * 3, { every: 17, len: L * .5, w: w * .6, deep: 0 })) out.push([p, z, s / all]);
  }
  return out;
}
/** Defterin çerçevesindeki noktalar (defter 5 derece yatık, 1,08 kat büyük) resmin yerine çevrilir. */
export const onBook = ([x, y]) => { const a = -5 * Math.PI / 180, dx = (x - 312) * 1.08, dy = (y - 690) * 1.08; return [312 + dx * Math.cos(a) - dy * Math.sin(a), 690 + dx * Math.sin(a) + dy * Math.cos(a)]; };
