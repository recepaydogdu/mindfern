// Potto ve Ferni: tek iskelet, iki karakter. Her kare yalnız verilen duruştan çizilir; aynı duruş hep aynı resmi verir.
const NS = "http://www.w3.org/2000/svg", RAD = Math.PI / 180, { sin, cos, min, max, abs, hypot, PI } = Math;
export const el = (name, attrs = {}, ...kids) => { const e = document.createElementNS(NS, name); for (const k in attrs) e.setAttribute(k, attrs[k]); e.append(...kids); return e; };
const f = (n) => n.toFixed(1), clamp = (v, a, b) => min(b, max(a, v));
export const mix = (a, b, u) => a + (b - a) * u;

const EASE = {
  io: (u) => (u < .5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2), in: (u) => u * u * u, out: (u) => 1 - (1 - u) ** 3, lin: (u) => u,
  back: (u) => 1 + 2.7 * (u - 1) ** 3 + 1.7 * (u - 1) ** 2, step: () => 0,
};
/** Anahtar kareler: [an, değer, buraya gelirken yumuşatma]. Değer sayı ya da sayı dizisi olur. */
export function at(keys, t) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) if (t < keys[i][0]) {
    const [a, v] = keys[i - 1], [b, w, e = "io"] = keys[i], u = EASE[e]((t - a) / (b - a));
    return Array.isArray(v) ? v.map((n, j) => mix(n, w[j], u)) : mix(v, w, u);
  }
  return keys.at(-1)[1];
}
/** Vuruştan sonra sönen yay. */
export const spring = (t, from, size, speed = 17, fade = 3.2) => (t < from ? 0 : size * Math.exp(-fade * (t - from)) * sin(speed * (t - from)));

/** Ucuna doğru esneyen sap: noktalar ve yönleri. */
export function stalk(x, y, heading, length, n, turn, bend) {
  const out = [[x, y, heading]], d = length / n; let h = heading;
  for (let i = 1; i <= n; i++) { const u = i / n; h += turn(u) / n + bend * 2 * u / n; x += cos(h * RAD) * d; y += sin(h * RAD) * d; out.push([x, y, h]); }
  return out;
}
export function ribbon(p, a, b) {
  const side = (s) => p.map(([x, y, h], i) => { const w = mix(a, b, i / (p.length - 1)) / 2 * s; return `${f(x - sin(h * RAD) * w)} ${f(y + cos(h * RAD) * w)}`; });
  return `M${side(1).join("L")}A${f(b / 2)} ${f(b / 2)} 0 0 0 ${side(-1).reverse().join("L")}Z`;
}
export function leaf(x, y, angle, long, wide) {
  const c = cos(angle * RAD), s = sin(angle * RAD), q = (a, b) => `${f(x + a * long * c - b * wide * s)} ${f(y + a * long * s + b * wide * c)}`;
  return `M${q(0, 0)}C${q(.18, -.62)} ${q(.68, -.62)} ${q(1, 0)}C${q(.68, .5)} ${q(.18, .5)} ${q(0, 0)}Z`;
}
/** Eğrelti dalı: dipte uzun, uçta küçük karşılıklı yaprakçıklar. */
function frond(x, y, heading, length, droop, bend, size = 1) {
  const n = 12, p = stalk(x, y, heading, length, n, () => droop, bend); let d = "";
  for (let i = 1; i <= n; i++) { const [a, b, h] = p[i], z = size * (i < 3 ? 9 + i * 3 : 17.5 - (i - 3) * 1.35); d += leaf(a, b, h - 58, z, z * .62) + leaf(a, b, h + 58, z, z * .62); }
  const [a, b, h] = p[n]; return [d + leaf(a, b, h, 8 * size, 5 * size), ribbon(p, 3.4, 1.4)];
}

const KIND = {
  potto: { leg: 20, hip: 13, face: -47, eye: 13, top: -82, shoulder: [31, -57], bone: 23,
    pot: ["m-clay", "M-35-74H35L28.500-27A9 9 0 0 1 19.500-19H-19.500A9 9 0 0 1-28.500-27Z"], shade: ["m-clay-2", "M-34-71H34L33-63Q0-55-33-63Z"], rim: ["m-rim", "M-37-84H37A5 5 0 0 1 42-79V-74A5 5 0 0 1 37-69H-37A5 5 0 0 1-42-74V-79A5 5 0 0 1-37-84Z"] },
  ferni: { leg: 17, hip: 15, face: -54, eye: 16.5, top: -98, shoulder: [47, -62], bone: 25,
    pot: ["m-jade", "M-41-92H41C62-62 50-16 19-16H-19C-50-16-62-62-41-92Z"], shade: ["m-jade-2", "M-41-92H41C46-84 49-77 50.500-69Q0-52-50.500-69C-49-77-46-84-41-92Z"], rim: ["m-leaf", "M-41-101H41A7 7 0 0 1 48-94V-93A7 7 0 0 1 41-86H-41A7 7 0 0 1-48-93V-94A7 7 0 0 1-41-101Z"] },
};
export const REST = { x: 0, y: 0, rot: 0, squash: 0, turn: 0, bend: 0, curl: 1, l: [-13, 24], r: [13, 24], lw: null, rw: null, step: 0, walk: 0, open: 1, happy: 0, dizzy: 0, gaze: [0, 0], brow: 0, tilt: 0, mouth: [6, 5, 0], wobble: 0, blush: 1, slip: 0, glint: 0 };

/** shades: siyah gözlük ve kulaklık teli takar (gizlilik ve koşullar sayfaları). */
export function mascot(kind, { small = false, shades = false } = {}) {
  const K = KIND[kind], part = (cls, parent, name = "path") => { const e = el(name, { class: cls }); parent.append(e); return e; };
  const root = el("g", { class: `m m-${kind}` }), legs = part("m-limb", root), body = el("g"); root.append(body);
  const backLeaf = part("m-leaf", body), backStem = part("m-stem", body), frontLeaf = part(kind === "potto" ? "m-leaf" : "m-leaf-2", body), stem = part("m-stem", body);
  for (const [cls, d] of small ? [K.pot, K.rim] : [K.pot, K.shade, K.rim]) body.append(el("path", { class: cls, d }));
  const cheeks = [0, 1].map(() => part("m-cheek", body, "ellipse")), eyes = [0, 1].map(() => part("m-ink", body, "ellipse")), shine = [0, 1].map(() => part("m-shine", body, "circle"));
  const lines = part("m-line", body), mouth = part("m-mouth", body), arms = [0, 1].map(() => part("m-limb", root)), hands = [0, 1].map(() => part("m-hand", root, "circle"));
  const [frame, lens, shimmer, cord] = shades ? ["m-frame", "m-dark", "m-glint", "m-cord"].map((cls) => part(cls, body)) : [];
  if (small) { [...cheeks, ...shine, ...hands].forEach((e) => e.remove()); }

  function pose(given) {
    const p = { ...REST, ...given }, a = p.rot * RAD, sy = 1 + p.squash, sx = 1 - p.squash * .7;
    // Gövdedeki bir noktanın sahnedeki yeri; kol ve bacak buradan tutunur.
    const B = (x, y) => { const u = x * sx, v = (y + K.leg) * sy - K.leg; return [p.x + u * cos(a) - v * sin(a), p.y + u * sin(a) + v * cos(a)]; };
    const [ox, oy] = B(0, 0); body.setAttribute("transform", `matrix(${[cos(a) * sx, sin(a) * sx, -sin(a) * sy, cos(a) * sy, ox, oy].map((n) => n.toFixed(4)).join(" ")})`);

    // Saç
    if (kind === "potto") {
      const s = stalk(0, K.top + 4, -84, small ? 118 : 150, 34, (u) => (u < .3 ? 60 : -(150 + 1080 * (u - .3)) * p.curl), p.bend);
      stem.setAttribute("d", ribbon(s, small ? 11 : 7.6, small ? 9 : 5));
      frontLeaf.setAttribute("d", [[5, -62, 33], [9, 58, 33]].map(([i, t, z]) => leaf(s[i][0], s[i][1], s[i][2] + t + p.bend * .25, z, z * .66 * Math.sign(t))).join(""));
    } else {
      const put = (list, L, S) => { let l = "", s = ""; for (const [x, h, len, droop, z] of list) { const [q, w] = frond(x, K.top + 2, h, len, droop, p.bend * (.8 + abs(droop) / 200), z); l += q; s += w; } L.setAttribute("d", l); S.setAttribute("d", s); };
      if (small) { frontLeaf.setAttribute("d", [[-24, -158, 58], [24, -22, 58]].map(([x, h, z]) => leaf(x, K.top + 3, h, z, z * .5)).join("")); backLeaf.setAttribute("d", [[-14, -122, 68], [14, -58, 68], [0, -90, 74]].map(([x, h, z]) => leaf(x, K.top + 3, h, z, z * .5)).join("")); }
      else put([[-9, -112, 82, -30, .92], [9, -68, 82, 30, .92], [0, -90, 70, 0, .8]], backLeaf, backStem);
      if (!small) { let l = "", s = ""; for (const [x, h, len, droop, z] of [[-20, -146, 70, -62, 1], [20, -34, 70, 62, 1], [-13, -128, 62, -40, .86], [13, -52, 62, 40, .86]]) { const [q, w] = frond(x, K.top + 2, h, len, droop, p.bend, z); l += q; s += w; }
        const c = stalk(1, K.top + 4, -88, 92, 28, (u) => (u < .34 ? 40 : -(190 + 1250 * (u - .34)) * p.curl), p.bend); frontLeaf.setAttribute("d", l); stem.setAttribute("d", s + ribbon(c, 6.6, 4.4)); }
    }

    // Yüz: başın dönüşü, yüzü yana kaydırıp uzaktaki gözü daraltarak anlatılır.
    const fx = p.turn * (kind === "potto" ? 8 : 12), fy = K.face, X = [-1, 1].map((s) => fx + s * K.eye * (1 - abs(p.turn) * .14)); let d = "";
    X.forEach((x, i) => {
      const far = 1 - max(0, p.turn * (i ? 1 : -1)) * .2, r = small ? 1.35 : 1, plain = p.happy < .5 && p.dizzy < .5 && p.open > .12;
      eyes[i].setAttribute("visibility", plain ? "inherit" : "hidden"); shine[i].setAttribute("visibility", plain ? "inherit" : "hidden");
      const ex = x + p.gaze[0] * 2.6, ey = fy + p.gaze[1] * 2.4, o = p.open;
      eyes[i].setAttribute("cx", f(ex)); eyes[i].setAttribute("cy", f(ey)); eyes[i].setAttribute("rx", f(5.2 * far * r * (o > 1 ? mix(1, o, .5) : 1))); eyes[i].setAttribute("ry", f(6.4 * o * r));
      shine[i].setAttribute("cx", f(ex + 1.6 + p.gaze[0])); shine[i].setAttribute("cy", f(ey - 2.3 * o + p.gaze[1])); shine[i].setAttribute("r", f(1.9 * min(1, o)));
      if (p.dizzy >= .5) { let s = ""; for (let j = 0; j <= 22; j++) { const q = j / 22 * 3.1 * PI + p.dizzy * 9 * (i ? 1 : -1), w = .6 + j / 22 * 6.6; s += `${j ? "L" : "M"}${f(x + cos(q) * w)} ${f(fy + sin(q) * w)}`; } d += s; }
      else if (p.happy >= .5) d += `M${f(x - 5.5)} ${f(fy + 2)}Q${f(x)} ${f(fy - 7)} ${f(x + 5.5)} ${f(fy + 2)}`;
      else if (p.open <= .12) d += `M${f(x - 5)} ${f(fy + 1)}Q${f(x)} ${f(fy + 3.5)} ${f(x + 5)} ${f(fy + 1)}`;
      if (abs(p.brow) + abs(p.tilt) > .05) { const b = fy - 13 - max(0, i ? p.brow : p.brow * .15) * 7, s = i ? 1 : -1; d += `M${f(x - 5.5)} ${f(b + s * p.tilt * 3)}Q${f(x)} ${f(b - 3)} ${f(x + 5.5)} ${f(b - s * p.tilt * 3)}`; }
      cheeks[i].setAttribute("cx", f(fx * .9 + (i ? 1 : -1) * K.eye * 1.66)); cheeks[i].setAttribute("cy", f(fy + 10)); cheeks[i].setAttribute("rx", f(5.4 * (.7 + p.blush * .3))); cheeks[i].setAttribute("ry", f(3.2 * (.7 + p.blush * .3)));
    });
    lines.setAttribute("d", d);
    const [w, smile, open] = p.mouth, mx = fx * 1.12 + p.gaze[0], my = fy + 8.5;
    mouth.setAttribute("d", p.wobble > .5 ? `M${f(mx - 9)} ${f(my + 3)}q3-5 6 0t6 0t6 0` : `M${f(mx - w)} ${f(my)}Q${f(mx)} ${f(my + smile)} ${f(mx + w)} ${f(my)}Q${f(mx)} ${f(my + smile + open * 2)} ${f(mx - w)} ${f(my)}Z`);

    // Gözlük yüzle birlikte döner, kayınca (slip) gözler üstünden görünür. Işıltı (glint 0-1) camı bir kez tarar.
    if (shades) {
      const y = fy - 1 + p.slip * 11, edge = kind === "potto" ? 32 : 49, near = p.turn > .15 ? -1 : 1; let glass = "", rims = `M${f(X[0])} ${f(y - 5)}H${f(X[1])}`, light = "";
      X.forEach((x, i) => {
        const s = i ? 1 : -1, w = K.eye * .84 * (1 - max(0, p.turn * s) * .2); glass += `M${f(x - w)} ${f(y - 7.5)}H${f(x + w)}V${f(y - 1)}Q${f(x + w)} ${f(y + 8)} ${f(x)} ${f(y + 8)}Q${f(x - w)} ${f(y + 8)} ${f(x - w)} ${f(y - 1)}Z`;
        rims += `M${f(x + s * w)} ${f(y - 5.5)}L${f(s * edge)} ${f(y - 8 - p.slip * 7)}`;
        const g = x + mix(-w + 3.5, w - 5, p.glint > 0 && p.glint < 1 ? p.glint : 0); light += `M${f(g + 2)} ${f(y - 4)}L${f(g - 1)} ${f(y + 2)}`;
      });
      lens.setAttribute("d", glass); frame.setAttribute("d", rims); shimmer.setAttribute("d", light);
      const ex = near * edge, ey = fy - 6; cord.setAttribute("d", `M${f(ex)} ${f(ey)}q${near * 5} 4 0 7t0 7t0 7t${f(-near * 3)} 7`);
    }

    // Bacaklar: yürürken ayaklar sırayla kalkar.
    let g = ""; const foot = p.turn < -.3 ? [-1, -1] : p.turn > .3 ? [1, 1] : [-1, 1];
    [-1, 1].forEach((s, i) => { const h = B(s * K.hip, -K.leg - 3), q = p.step + (i ? PI : 0), x = p.x + s * K.hip + cos(q) * 9 * p.walk, y = p.y - max(0, sin(q)) * 9 * p.walk - 3; g += `M${f(h[0])} ${f(h[1])}Q${f((h[0] + x) / 2 + foot[i] * 1.5)} ${f((h[1] + y) / 2)} ${f(x)} ${f(y)}h${foot[i] * 7}`; });
    legs.setAttribute("d", g);

    // Kollar: iki kemik; hedef uzaksa lastik gibi biraz uzar.
    [["l", "lw", -1], ["r", "rw", 1]].forEach(([k, wk, s], i) => {
      const S = B(s * K.shoulder[0], K.shoulder[1]); let H = [S[0] + p[k][0], S[1] + p[k][1]]; if (p[wk]) H = [mix(H[0], p[wk][0], p[wk][2]), mix(H[1], p[wk][1], p[wk][2])];
      const dx = H[0] - S[0], dy = H[1] - S[1], D = max(1, hypot(dx, dy)), L = max(K.bone, D / 1.96), u = Math.sqrt(max(0, L * L - D * D / 4)), side = (p[k + "e"] ?? s) * (dy >= 0 ? 1 : -1) * -1;
      const E = [(S[0] + H[0]) / 2 + side * dy / D * u * -1, (S[1] + H[1]) / 2 + side * dx / D * u];
      arms[i].setAttribute("d", `M${f(S[0])} ${f(S[1])}Q${f(mix((S[0] + H[0]) / 2, E[0], 1.25))} ${f(mix((S[1] + H[1]) / 2, E[1], 1.25))} ${f(H[0])} ${f(H[1])}`);
      hands[i].setAttribute("cx", f(H[0])); hands[i].setAttribute("cy", f(H[1])); hands[i].setAttribute("r", 5.6); pose.hand[k] = H;
    });
  }
  pose.hand = {}; pose({});
  return { el: root, pose };
}
export { frond };
