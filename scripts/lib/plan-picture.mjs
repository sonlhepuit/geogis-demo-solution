// Draws a known floor plan as a grey picture (scan or phone photo), so that picture recognition can be
// measured against the right answer. Pure Node, no image library. Synthetic data only.
import { deflateSync } from 'node:zlib';

const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = (a) => Math.hypot(a[0], a[1]);

// repeatable noise
export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Canvas {
  // world box in metres, y up; px = metres per pixel
  constructor([x0, y0, x1, y1], px) {
    this.x0 = x0;
    this.y1 = y1;
    this.px = px;
    this.w = Math.round((x1 - x0) / px);
    this.h = Math.round((y1 - y0) / px);
    this.d = new Float32Array(this.w * this.h).fill(1);
  }
  // darken by coverage, anti-aliased through a signed distance to the shape
  shade(box, dist, ink) {
    const X0 = Math.max(0, Math.floor((box[0] - this.x0) / this.px) - 2);
    const X1 = Math.min(this.w - 1, Math.ceil((box[2] - this.x0) / this.px) + 2);
    const Y0 = Math.max(0, Math.floor((this.y1 - box[3]) / this.px) - 2);
    const Y1 = Math.min(this.h - 1, Math.ceil((this.y1 - box[1]) / this.px) + 2);
    for (let j = Y0; j <= Y1; j++)
      for (let i = X0; i <= X1; i++) {
        const p = [this.x0 + (i + 0.5) * this.px, this.y1 - (j + 0.5) * this.px];
        const c = Math.max(0, Math.min(1, 0.5 - dist(p) / this.px));
        if (!c) continue;
        const k = j * this.w + i;
        this.d[k] = Math.min(this.d[k], 1 - c * (1 - ink));
      }
  }
  line(a, b, width = 0.03, ink = 0.1) {
    const d = sub(b, a);
    const L2 = d[0] * d[0] + d[1] * d[1] || 1e-9;
    const r = width / 2;
    this.shade([Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r], (p) => {
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / L2));
      return Math.hypot(p[0] - a[0] - d[0] * t, p[1] - a[1] - d[1] * t) - r;
    }, ink);
  }
  // convex polygon
  fill(poly, ink = 0.1) {
    const xs = poly.map((p) => p[0]);
    const ys = poly.map((p) => p[1]);
    const c = [xs.reduce((s, v) => s + v, 0) / poly.length, ys.reduce((s, v) => s + v, 0) / poly.length];
    const edges = poly.map((p, i) => {
      const q = poly[(i + 1) % poly.length];
      const u = mul(sub(q, p), 1 / (len(sub(q, p)) || 1));
      let n = [-u[1], u[0]];
      if ((c[0] - p[0]) * n[0] + (c[1] - p[1]) * n[1] > 0) n = mul(n, -1);
      return [p, n];
    });
    this.shade([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], (p) => Math.max(...edges.map(([q, n]) => (p[0] - q[0]) * n[0] + (p[1] - q[1]) * n[1])), ink);
  }
  arc(c, r, a0, a1, width = 0.025, ink = 0.1) {
    const n = Math.max(6, Math.ceil((r * Math.abs(a1 - a0)) / 0.12));
    const at = (i) => add(c, [r * Math.cos(a0 + ((a1 - a0) * i) / n), r * Math.sin(a0 + ((a1 - a0) * i) / n)]);
    for (let i = 0; i < n; i++) this.line(at(i), at(i + 1), width, ink);
  }
  // letters stand-in: short strokes of the size of real lettering
  word(p, h, count, rand, ink = 0.1) {
    for (let i = 0; i < count; i++) {
      const o = add(p, [i * h * 0.75, 0]);
      const g = Array.from({ length: 4 }, () => [Math.round(rand() * 2) * h * 0.27, Math.round(rand() * 2) * h * 0.5]);
      for (let k = 0; k < 3; k++) this.line(add(o, g[k]), add(o, g[k + 1]), h * 0.09, ink);
    }
  }
}

const box = (a, b, t) => {
  const u = mul(sub(b, a), 1 / (len(sub(b, a)) || 1));
  const n = [(-u[1] * t) / 2, (u[0] * t) / 2];
  return [add(a, n), add(b, n), sub(b, n), sub(a, n)];
};

// style: 'solid' black walls, 'grey' filled walls with an outline, 'lines' two thin lines per wall (CAD print)
export function drawPlan(plan, { style = 'solid', px = 0.025, pen = 0.03, margin = 4, clutter = true, seed = 3, swings = true } = {}) {
  const b = plan.bbox;
  const c = new Canvas([b.minX - margin, b.minY - margin, b.maxX + margin, b.maxY + margin], px);
  const rand = rng(seed);
  for (const w of plan.walls) {
    const P = box(w.a, w.b, w.t);
    if (style === 'lines') {
      c.line(P[0], P[1], pen);
      c.line(P[3], P[2], pen);
    } else c.fill(P, style === 'grey' ? 0.55 : 0.08);
    if (style === 'grey') P.forEach((p, i) => c.line(p, P[(i + 1) % 4], pen));
  }
  for (const o of plan.openings) {
    const e0 = sub(o.c, mul(o.u, o.w / 2));
    const e1 = add(o.c, mul(o.u, o.w / 2));
    const n = [-o.u[1], o.u[0]];
    if (o.kind === 'window') {
      for (const k of [-0.5, -0.1, 0.1, 0.5]) c.line(add(e0, mul(n, k * o.t)), add(e1, mul(n, k * o.t)), pen * 0.8);
      for (const e of [e0, e1]) c.line(add(e, mul(n, -o.t / 2)), add(e, mul(n, o.t / 2)), pen * 0.8);
      continue;
    }
    for (const e of [e0, e1]) c.line(add(e, mul(n, -o.t / 2)), add(e, mul(n, o.t / 2)), pen);
    if (!swings || !o.swing) continue;
    const dbl = o.w > 1;
    const r = dbl ? o.w / 2 : o.w;
    const base = Math.atan2(o.u[1], o.u[0]);
    const up = Math.atan2(o.swing[1], o.swing[0]);
    let d = up - base;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    c.line(e0, add(e0, mul(o.swing, r)), pen);
    c.arc(e0, r, base, base + d, pen * 0.8);
    if (dbl) {
      c.line(e1, add(e1, mul(o.swing, r)), pen);
      c.arc(e1, r, base + Math.PI, base + Math.PI - d, pen * 0.8);
    }
  }
  for (const col of plan.columns) c.fill(col, 0.1);
  for (const core of plan.cores) core.forEach((p, i) => c.line(p, core[(i + 1) % core.length], pen));
  if (clutter) {
    // dimension strings on two sides, a title and room names
    for (const off of [1.2, 2.2]) {
      c.line([b.minX, b.maxY + off], [b.maxX, b.maxY + off], pen * 0.7);
      c.line([b.minX - off, b.minY], [b.minX - off, b.maxY], pen * 0.7);
      for (let x = b.minX; x <= b.maxX + 0.01; x += (b.maxX - b.minX) / 5) {
        c.line([x, b.maxY + 0.6], [x, b.maxY + off + 0.3], pen * 0.7);
        c.word([x + 1, b.maxY + off + 0.12], 0.35, 4, rand);
      }
    }
    c.word([b.minX, b.minY - 2.4], 0.7, 18, rand);
    for (const a of plan.areas) {
      const m = a.poly.reduce((s, p) => add(s, mul(p, 1 / a.poly.length)), [0, 0]);
      c.word(add(m, [1.5, 1]), 0.45, 6, rand);
      // some desks
      for (let k = 0; k < 6; k++) {
        const q = add(m, [(k % 3) * 1.9 - 3, k < 3 ? -1.2 : -3]);
        const R = [q, add(q, [1.4, 0]), add(q, [1.4, 0.7]), add(q, [0, 0.7])];
        R.forEach((p, i) => c.line(p, R[(i + 1) % 4], pen * 0.7));
      }
    }
  }
  return c;
}

// Every line of a drawing, as a plotter would print it.
export function drawLines(plan, { px = 0.025, pen = 0.03, margin = 2, seed = 5 } = {}) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const l of plan.lines2d) for (const p of l) [x0, y0, x1, y1] = [Math.min(x0, p[0]), Math.min(y0, p[1]), Math.max(x1, p[0]), Math.max(y1, p[1])];
  const c = new Canvas([x0 - margin, y0 - margin, x1 + margin, y1 + margin], px);
  const rand = rng(seed);
  for (const [a, b] of plan.lines2d) c.line(a, b, pen);
  for (const t of plan.texts) c.word(t.p, 0.4, Math.min(16, t.text.length), rand);
  return c;
}

// What a scanner or a phone does to the sheet. `quad`: where the four corners of the sheet land in the
// picture (fractions of its size, clockwise from the top left); `shadow` 0..1; `noise` in grey levels.
export function shoot(c, { w = 1800, h = null, turn = 0, quad = null, shadow = 0, noise = 3, blur = 0, table = 0.45, seed = 9 } = {}) {
  const H = h || Math.round((w * c.h) / c.w);
  const rand = rng(seed);
  const out = new Uint8Array(w * H);
  let map; // picture pixel -> canvas pixel
  if (quad) {
    const m = homography(quad.map(([x, y]) => [x * w, y * H]), [[0, 0], [c.w, 0], [c.w, c.h], [0, c.h]]);
    map = (x, y) => {
      const k = m[6] * x + m[7] * y + 1;
      return [(m[0] * x + m[1] * y + m[2]) / k, (m[3] * x + m[4] * y + m[5]) / k];
    };
  } else {
    const s = c.w / w;
    const [co, si] = [Math.cos((turn * Math.PI) / 180) * s, Math.sin((turn * Math.PI) / 180) * s];
    map = (x, y) => [(x - w / 2) * co + (y - H / 2) * si + c.w / 2, -(x - w / 2) * si + (y - H / 2) * co + c.h / 2];
  }
  const at = (x, y) => {
    if (x < 0 || y < 0 || x >= c.w || y >= c.h) return quad ? table : 1;
    const i = Math.min(c.w - 1, Math.max(0, Math.floor(x)));
    const j = Math.min(c.h - 1, Math.max(0, Math.floor(y)));
    return c.d[j * c.w + i];
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let b = 0; b < 3; b++) for (let a = 0; a < 3; a++) v += at(...map(x + (a + 0.5) / 3, y + (b + 0.5) / 3));
      out[y * w + x] = Math.max(0, Math.min(255, (v / 9) * 235 * (1 - shadow * (0.25 + 0.75 * smooth((x / w) * 0.7 + (y / H) * 0.5))) + (rand() + rand() - 1) * noise * 2));
    }
  let g = out;
  for (let k = 0; k < blur; k++) g = soften(g, w, H);
  return { w, h: H, d: g };
}
const smooth = (t) => {
  const k = Math.max(0, Math.min(1, (t - 0.35) / 0.5));
  return k * k * (3 - 2 * k);
};
function soften(d, w, h) {
  const o = new Uint8Array(d);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const k = y * w + x;
      o[k] = (4 * d[k] + 2 * (d[k - 1] + d[k + 1] + d[k - w] + d[k + w]) + d[k - w - 1] + d[k - w + 1] + d[k + w - 1] + d[k + w + 1]) / 16;
    }
  return o;
}

// Corners of the sheet in the picture for a real camera: the sheet lies flat, the phone looks at its middle.
// tilt: degrees away from looking straight down; around: from which side; roll: phone turned in the hand;
// lens: focal length in long sides of the picture (0.72 is a common phone); fill: share of the picture taken.
export function cameraQuad(c, { w, h, tilt = 25, around = 20, roll = 3, lens = 0.72, fill = 0.82 } = {}) {
  const rad = Math.PI / 180;
  const f = lens * Math.max(w, h);
  const half = [[-c.w / 2, -c.h / 2], [c.w / 2, -c.h / 2], [c.w / 2, c.h / 2], [-c.w / 2, c.h / 2]];
  const [ca, sa, ct, st, cr, sr] = [Math.cos(around * rad), Math.sin(around * rad), Math.cos(tilt * rad), Math.sin(tilt * rad), Math.cos((roll - around) * rad), Math.sin((roll - around) * rad)];
  const at = (dist) =>
    half.map(([x, y]) => {
      const u = x * ca - y * sa;
      const v = x * sa + y * ca;
      const [Y, Z] = [v * ct, dist - v * st]; // nearer at the bottom
      const [px, py] = [(f * u) / Z, (f * Y) / Z];
      return [px * cr - py * sr, px * sr + py * cr];
    });
  let [lo, hi] = [Math.max(c.w, c.h) * 0.3, Math.max(c.w, c.h) * 20];
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    const q = at(mid);
    const big = Math.max(...q.map((p) => Math.max(Math.abs(p[0]) / (w / 2), Math.abs(p[1]) / (h / 2))));
    if (big > fill || !q.every((p) => Number.isFinite(p[0]))) lo = mid;
    else hi = mid;
  }
  return at(hi).map(([x, y]) => [x / w + 0.5, y / h + 0.5]);
}

// 3x3 homography (last term 1) that takes four points onto four others
export function homography(from, to) {
  const A = [];
  from.forEach(([x, y], i) => {
    const [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  for (let i = 0; i < 8; i++) {
    let p = i;
    for (let r = i + 1; r < 8; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]];
    for (let r = 0; r < 8; r++) {
      if (r === i) continue;
      const k = A[r][i] / A[i][i];
      for (let c = i; c < 9; c++) A[r][c] -= k * A[i][c];
    }
  }
  return A.map((r, i) => r[8] / r[i]);
}

// grey or RGB bytes -> PNG, for looking at results
export function png(w, h, d) {
  const ch = d.length / (w * h);
  const raw = Buffer.alloc(h * (w * ch + 1));
  for (let y = 0; y < h; y++) Buffer.from(d.buffer, d.byteOffset + y * w * ch, w * ch).copy(raw, y * (w * ch + 1) + 1);
  const crcT = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  const chunk = (t, b) => {
    const body = Buffer.concat([Buffer.from(t), b]);
    let c = 0xffffffff;
    for (const x of body) c = crcT[(c ^ x) & 255] ^ (c >>> 8);
    const L = Buffer.alloc(4);
    L.writeUInt32BE(b.length);
    const C = Buffer.alloc(4);
    C.writeUInt32BE((c ^ 0xffffffff) >>> 0);
    return Buffer.concat([L, body, C]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, ch === 3 ? 2 : 0, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 4 })), chunk('IEND', Buffer.alloc(0))]);
}
