// Leasing Twin: picture of a floor plan (scan, phone photo, screenshot) -> the same plan model as a drawing.
// Pure logic, no DOM: runs in a worker, in the page and in Node (scripts/test-lease-image.mjs).
//
// straighten  the two directions of the walls give the rotation and, for a photo, the perspective
// inkOf       paper light is evened out, then ink is separated from paper
// readPlan    ink -> straight bands (filled walls, or two thin lines) -> gaps (doors, windows) -> rooms -> units
//
// Limits, on purpose: walls must run in two directions at right angles; slanted and curved walls, and
// partitions drawn as one thin line, are left to the 2D editor. Text is not read, so the scale is asked for.
import { finalizePlan, polygonArea, pointInPolygon } from './plan.js';

const median = (a) => {
  if (!a.length) return 0;
  const s = Float64Array.from(a).sort();
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------------------------------------------------------------- 3x3 maps
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const mulM = (a, b) => I3.map((_, i) => a[i - (i % 3)] * b[i % 3] + a[i - (i % 3) + 1] * b[(i % 3) + 3] + a[i - (i % 3) + 2] * b[(i % 3) + 6]);
export const applyM = (m, [x, y]) => {
  const k = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / k, (m[3] * x + m[4] * y + m[5]) / k];
};
export function invM(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const k = 1 / (a * A + b * B + c * C);
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v * k);
}
// the map that takes four points onto four others
export function mapOf(from, to) {
  const A = [];
  from.forEach(([x, y], i) => {
    const [u, v] = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  });
  for (let i = 0; i < 8; i++) {
    let p = i;
    for (let r = i + 1; r < 8; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]];
    if (Math.abs(A[i][i]) < 1e-12) return null;
    for (let r = 0; r < 8; r++) {
      if (r === i) continue;
      const k = A[r][i] / A[i][i];
      for (let c = i; c < 9; c++) A[r][c] -= k * A[i][c];
    }
  }
  return [...A.map((r, i) => r[8] / r[i]), 1];
}

// ---------------------------------------------------------------- pictures
export function toGrey(rgba, w, h) {
  const d = new Uint8Array(w * h);
  for (let i = 0, k = 0; i < d.length; i++, k += 4) {
    const a = rgba[k + 3] / 255;
    d[i] = (0.299 * rgba[k] + 0.587 * rgba[k + 1] + 0.114 * rgba[k + 2]) * a + 255 * (1 - a);
  }
  return { w, h, d };
}

// Picture seen through a map: pixel (i, j) of the result shows the source at M * (x0 + i*step, y0 + j*step).
// ch = 1 grey, 4 RGBA. Outside the source: white.
export function view(src, M, x0, y0, step, W, H, ch = 1) {
  const { w, h, d } = src;
  const out = new (ch === 4 ? Uint8ClampedArray : Uint8Array)(W * H * ch).fill(255);
  const p = applyM(M, [x0 + (W * step) / 2, y0 + (H * step) / 2]);
  const q = applyM(M, [x0 + (W * step) / 2 + step, y0 + (H * step) / 2 + step]);
  const n = clamp(Math.ceil((Math.hypot(q[0] - p[0], q[1] - p[1]) / Math.SQRT2) * 0.95), 1, 5);
  const off = Array.from({ length: n }, (_, k) => (k + 0.5) / n);
  const sum = [0, 0, 0, 0];
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      sum[0] = sum[1] = sum[2] = 0;
      let hit = 0;
      for (const b of off)
        for (const a of off) {
          const X = x0 + (i + a) * step;
          const Y = y0 + (j + b) * step;
          const k = M[6] * X + M[7] * Y + M[8];
          if (k <= 1e-6) continue;
          const x = (M[0] * X + M[1] * Y + M[2]) / k - 0.5;
          const y = (M[3] * X + M[4] * Y + M[5]) / k - 0.5;
          if (x < -0.5 || y < -0.5 || x > w - 0.5 || y > h - 0.5) continue;
          const xi = clamp(Math.floor(x), 0, w - 2);
          const yi = clamp(Math.floor(y), 0, h - 2);
          const fx = clamp(x - xi, 0, 1);
          const fy = clamp(y - yi, 0, 1);
          const o = (yi * w + xi) * ch;
          hit++;
          for (let c = 0; c < (ch === 4 ? 3 : 1); c++)
            sum[c] += (d[o + c] * (1 - fx) + d[o + ch + c] * fx) * (1 - fy) + (d[o + w * ch + c] * (1 - fx) + d[o + w * ch + ch + c] * fx) * fy;
        }
      if (!hit) continue;
      const o = (j * W + i) * ch;
      for (let c = 0; c < (ch === 4 ? 3 : 1); c++) out[o + c] = sum[c] / hit;
    }
  return { w: W, h: H, d: out };
}

// ---------------------------------------------------------------- straight lines (gradient regions, after LSD)
export function findLines(img, minLen) {
  const { w, h, d } = img;
  const N = w * h;
  const mag = new Float32Array(N);
  const ang = new Float32Array(N);
  const hist = new Uint32Array(400);
  for (let y = 0; y < h - 1; y++)
    for (let x = 0; x < w - 1; x++) {
      const k = y * w + x;
      const gx = (d[k + 1] + d[k + w + 1] - d[k] - d[k + w]) / 2;
      const gy = (d[k + w] + d[k + w + 1] - d[k] - d[k + 1]) / 2;
      mag[k] = Math.hypot(gx, gy);
      ang[k] = Math.atan2(gx, -gy);
      hist[Math.min(399, Math.round(mag[k]))]++;
    }
  let mid = 0;
  for (let acc = 0; mid < 399 && acc < N / 2; mid++) acc += hist[mid];
  const cut = Math.max(9, 4 * (mid - 1));
  const buckets = Array.from({ length: 32 }, () => []);
  for (let k = 0; k < N; k++) if (mag[k] > cut) buckets[Math.min(31, mag[k] >> 3)].push(k);
  const used = new Uint8Array(N);
  const lines = [];
  const TOL = Math.cos((18 * Math.PI) / 180);
  for (let bk = 31; bk >= 0; bk--)
    for (const s of buckets[bk]) {
      if (used[s]) continue;
      used[s] = 1;
      const reg = [s];
      let cx = Math.cos(ang[s]);
      let cy = Math.sin(ang[s]);
      for (let i = 0; i < reg.length; i++) {
        const k = reg[i];
        const l = Math.hypot(cx, cy);
        for (const o of [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]) {
          const q = k + o;
          if (q < 0 || q >= N || used[q] || mag[q] <= cut) continue;
          const a = Math.cos(ang[q]);
          const b = Math.sin(ang[q]);
          if ((a * cx + b * cy) / l < TOL) continue;
          used[q] = 1;
          reg.push(q);
          cx += a;
          cy += b;
        }
      }
      if (reg.length < minLen) continue;
      let m = 0;
      let mx = 0;
      let my = 0;
      for (const k of reg) {
        m += mag[k];
        mx += mag[k] * (k % w);
        my += mag[k] * Math.floor(k / w);
      }
      mx /= m;
      my /= m;
      let xx = 0;
      let yy = 0;
      let xy = 0;
      for (const k of reg) {
        const x = (k % w) - mx;
        const y = Math.floor(k / w) - my;
        xx += mag[k] * x * x;
        yy += mag[k] * y * y;
        xy += mag[k] * x * y;
      }
      const th = Math.atan2(2 * xy, xx - yy) / 2;
      const u = [Math.cos(th), Math.sin(th)];
      let [lo, hi, wide] = [0, 0, 0];
      for (const k of reg) {
        const x = (k % w) - mx;
        const y = Math.floor(k / w) - my;
        const t = x * u[0] + y * u[1];
        lo = Math.min(lo, t);
        hi = Math.max(hi, t);
        wide = Math.max(wide, Math.abs(y * u[0] - x * u[1]));
      }
      if (hi - lo < minLen || wide > 2.5 + (hi - lo) * 0.015) continue;
      lines.push({ a: [mx + u[0] * lo + 1, my + u[1] * lo + 1], b: [mx + u[0] * hi + 1, my + u[1] * hi + 1], L: hi - lo });
    }
  return lines;
}

// smallest eigenvector of a symmetric 3x3 matrix (Jacobi)
function leastVector(A) {
  const a = A.map((r) => [...r]);
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 24; it++) {
    let [p, q] = [0, 1];
    if (Math.abs(a[0][2]) > Math.abs(a[p][q])) [p, q] = [0, 2];
    if (Math.abs(a[1][2]) > Math.abs(a[p][q])) [p, q] = [1, 2];
    if (Math.abs(a[p][q]) < 1e-14) break;
    const t = Math.atan2(2 * a[p][q], a[q][q] - a[p][p]) / 2;
    const [c, s] = [Math.cos(t), Math.sin(t)];
    for (let k = 0; k < 3; k++) [a[k][p], a[k][q]] = [c * a[k][p] - s * a[k][q], s * a[k][p] + c * a[k][q]];
    for (let k = 0; k < 3; k++) [a[p][k], a[q][k]] = [c * a[p][k] - s * a[q][k], s * a[p][k] + c * a[q][k]];
    for (let k = 0; k < 3; k++) [V[k][p], V[k][q]] = [c * V[k][p] - s * V[k][q], s * V[k][p] + c * V[k][q]];
  }
  let m = 0;
  for (let i = 1; i < 3; i++) if (a[i][i] < a[m][m]) m = i;
  return [V[0][m], V[1][m], V[2][m]];
}

// The point where lines of one direction meet (far away for a flat picture). Coordinates centred, unit = half side.
function meeting(lines, deg) {
  const th = (deg * Math.PI) / 180;
  let v = [Math.cos(th), Math.sin(th), 0];
  let inl = 0;
  for (let it = 0; it < 18; it++) {
    const tol = Math.sin(((it < 4 ? 14 : it < 8 ? 6 : it < 12 ? 2.5 : 1.2) * Math.PI) / 180);
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    inl = 0;
    for (const s of lines) {
      const far = Math.hypot(v[0] - v[2] * s.m[0], v[1] - v[2] * s.m[1]) || 1e-9;
      const r = Math.abs(s.n[0] * v[0] + s.n[1] * v[1] + s.n[2] * v[2]) / far / tol;
      if (r >= 1) continue;
      const wt = (s.L * (1 - r * r) ** 2) / (far * far);
      inl += s.L;
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) A[i][j] += wt * s.n[i] * s.n[j];
    }
    if (!inl) return { v, inl };
    A[2][2] += (A[0][0] + A[1][1]) * 1e-6;
    v = leastVector(A);
  }
  return { v, inl };
}

// M takes sheet coordinates (pixels, origin in the middle, walls along x and y, y down) to the picture.
export function straighten(img) {
  const k = Math.max(1, Math.max(img.w, img.h) / 1200);
  const small = k > 1 ? view(img, [1, 0, 0, 0, 1, 0, 0, 0, 1], 0, 0, k, Math.floor(img.w / k), Math.floor(img.h / k)) : img;
  const side = Math.max(small.w, small.h);
  const half = side / 2;
  const c = [small.w / 2, small.h / 2];
  const lines = findLines(small, side * 0.025).map((s) => {
    const a = [(s.a[0] - c[0]) / half, (s.a[1] - c[1]) / half];
    const b = [(s.b[0] - c[0]) / half, (s.b[1] - c[1]) / half];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = [(a[1] - b[1]) / l, (b[0] - a[0]) / l];
    return { a, b, L: l, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], n: [...n, -(n[0] * a[0] + n[1] * a[1])], deg: ((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI + 180) % 180 };
  });
  const flat0 = { M: [1, 0, img.w / 2, 0, 1, img.h / 2, 0, 0, 1], flat: true, angle: 0, tilt: 0, lines: lines.length, ok: false };
  if (lines.length < 6) return flat0;
  // the two directions
  const hist = new Float64Array(180);
  for (const s of lines) for (let d = -5; d <= 5; d++) hist[(Math.round(s.deg) + d + 180) % 180] += s.L * (1 - Math.abs(d) / 7);
  let p1 = 0;
  hist.forEach((v, i) => v > hist[p1] && (p1 = i));
  let p2 = (p1 + 90) % 180;
  for (let d = 65; d <= 115; d++) if (hist[(p1 + d) % 180] > hist[p2]) p2 = (p1 + d) % 180;
  const near0 = (d) => Math.min(d, 180 - d);
  const [dh, dv] = near0(p1) <= near0(p2) ? [p1, p2] : [p2, p1];
  const A = meeting(lines, dh);
  const B = meeting(lines, dv);
  const total = lines.reduce((s, l) => s + l.L, 0);
  let v1 = A.v;
  let v2 = B.v;
  // point right and down
  if (v1[0] < 0) v1 = v1.map((x) => -x);
  if (v2[1] < 0) v2 = v2.map((x) => -x);
  const f0 = 1.5; // focal length of a phone camera, in half sides of the picture
  let f2 = -(v1[0] * v2[0] + v1[1] * v2[1]) / (v1[2] * v2[2] || 1e-12);
  if (!(f2 > 1.0 ** 2 && f2 < 3.2 ** 2) || Math.abs(v1[2] * v2[2]) < 0.004) f2 = f0 * f0;
  const size = (v) => Math.sqrt((v[0] * v[0] + v[1] * v[1]) / f2 + v[2] * v[2]);
  let k1 = 1 / size(v1);
  let k2 = 1 / size(v2);
  const g = Math.sqrt(k1 * Math.hypot(v1[0], v1[1]) * k2 * Math.hypot(v2[0], v2[1])); // natural size in the middle
  k1 /= g;
  k2 /= g;
  let M = [k1 * v1[0], k2 * v2[0], 0, k1 * v1[1], k2 * v2[1], 0, k1 * v1[2], k2 * v2[2], 1];
  // how far is that from a plain turn?
  let sa = 0;
  let sw = 0;
  for (const s of lines) {
    let e = (s.deg - dh + 360) % 90;
    if (e > 45) e -= 90;
    if (Math.abs(e) > 1.5) continue;
    sa += e * s.L;
    sw += s.L;
  }
  let angle = dh + (sw ? sa / sw : 0);
  if (angle > 90) angle -= 180;
  const R = turnM(angle);
  let tilt = 0;
  for (const p of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const q = [p[0] * c[0] * 0.8 / half, p[1] * c[1] * 0.8 / half];
    const a = applyM(M, q);
    const b = applyM(R, q);
    tilt = Math.max(tilt, Math.hypot(a[0] - b[0], a[1] - b[1]) / 2);
  }
  const flat = tilt < 0.008 || !Number.isFinite(tilt);
  if (flat) M = R;
  const S = half * k;
  const U = [S, 0, img.w / 2, 0, S, img.h / 2, 0, 0, 1];
  return { M: mulM(mulM(U, M), [1 / S, 0, 0, 0, 1 / S, 0, 0, 0, 1]), flat, angle, tilt, lines: lines.length, ok: (A.inl + B.inl) / total > 0.4 };
}
const turnM = (deg) => {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
};
// four corners of something rectangular in the picture, clockwise from the top left; img gives the picture size
export function fromCorners(q, img = null) {
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let W = (d(q[0], q[1]) + d(q[3], q[2])) / 4;
  let H = (d(q[0], q[3]) + d(q[1], q[2])) / 4;
  const h = img && mapOf([[-1, -1], [1, -1], [1, 1], [-1, 1]], q);
  if (h) {
    // the true proportions follow from how the sides run together, as in straighten()
    const half = Math.max(img.w, img.h) / 2;
    const col = (i) => [(h[i] - (img.w / 2) * h[6 + i]) / half, (h[3 + i] - (img.h / 2) * h[6 + i]) / half, h[6 + i]];
    const [a, b] = [col(0), col(1)];
    let f2 = -(a[0] * b[0] + a[1] * b[1]) / (a[2] * b[2] || 1e-12);
    if (!(f2 > 1 && f2 < 3.2 ** 2) || Math.abs(a[2] * b[2]) < 0.001) f2 = 1.5 ** 2;
    const size = (v) => Math.sqrt((v[0] * v[0] + v[1] * v[1]) / f2 + v[2] * v[2]);
    const k = Math.sqrt(size(a) / size(b));
    const g = Math.sqrt(W * H);
    if (Number.isFinite(k) && k > 0.1 && k < 10) [W, H] = [g * k, g / k];
  }
  return mapOf([[-W, -H], [W, -H], [W, H], [-W, H]], q);
}
// the sheet, in sheet coordinates [x0, y0, x1, y1]
export function sheetBox(img, M) {
  const inv = invM(M);
  const reach = Math.max(img.w, img.h) * 1.1;
  const P = [[0, 0], [img.w, 0], [img.w, img.h], [0, img.h]].map((p) => {
    const k = inv[6] * p[0] + inv[7] * p[1] + inv[8];
    const mid = inv[6] * (img.w / 2) + inv[7] * (img.h / 2) + inv[8];
    return k * mid > 0 ? applyM(inv, p) : [Math.sign(p[0] - 1) * reach, Math.sign(p[1] - 1) * reach];
  });
  const xs = P.map((p) => clamp(p[0], -reach, reach));
  const ys = P.map((p) => clamp(p[1], -reach, reach));
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

// ---------------------------------------------------------------- ink
// 1 where the picture is dark for its surroundings: shadows and yellowed paper do not count as ink
export function inkOf(img, bias = 0) {
  const { w, h, d } = img;
  const b = Math.max(12, Math.round(Math.max(w, h) / 90));
  const bw = Math.ceil(w / b);
  const bh = Math.ceil(h / b);
  let lit = new Float32Array(bw * bh);
  const all = new Uint32Array(256);
  for (let v = 0; v < bh; v++)
    for (let u = 0; u < bw; u++) {
      const hist = new Uint16Array(256);
      let n = 0;
      for (let y = v * b; y < Math.min(h, v * b + b); y += 2)
        for (let x = u * b; x < Math.min(w, u * b + b); x += 2) {
          hist[d[y * w + x]]++;
          all[d[y * w + x]]++;
          n++;
        }
      let acc = 0;
      let q = 255;
      for (; q > 0 && acc < n * 0.2; q--) acc += hist[q];
      lit[v * bw + u] = q;
    }
  let sheet = 255;
  for (let acc = 0, n = all.reduce((s, x) => s + x, 0); sheet > 0 && acc < n * 0.2; sheet--) acc += all[sheet];
  const spread = (src, r, pick) => {
    const out = new Float32Array(src.length);
    for (let v = 0; v < bh; v++)
      for (let u = 0; u < bw; u++) {
        let m = 0;
        let s = 0;
        let n = 0;
        for (let j = Math.max(0, v - r); j <= Math.min(bh - 1, v + r); j++)
          for (let i = Math.max(0, u - r); i <= Math.min(bw - 1, u + r); i++) {
            const x = src[j * bw + i];
            m = Math.max(m, x);
            s += x;
            n++;
          }
        out[v * bw + u] = pick ? m : s / n;
      }
    return out;
  };
  lit = spread(spread(lit, 2, true), 2, false).map((x) => Math.max(x, sheet * 0.4));
  // evened-out picture, 0..1
  const e = new Float32Array(w * h);
  const hist = new Float64Array(101);
  for (let y = 0; y < h; y++) {
    const fv = clamp((y + 0.5) / b - 0.5, 0, bh - 1);
    const v0 = Math.min(bh - 2, Math.floor(fv));
    for (let x = 0; x < w; x++) {
      const fu = clamp((x + 0.5) / b - 0.5, 0, bw - 1);
      const u0 = Math.min(bw - 2, Math.floor(fu));
      const [a, c] = [fu - u0, fv - v0];
      const o = v0 * bw + u0;
      const L = (lit[o] * (1 - a) + lit[o + 1] * a) * (1 - c) + (lit[o + bw] * (1 - a) + lit[o + bw + 1] * a) * c;
      const t = Math.min(1, d[y * w + x] / L);
      e[y * w + x] = t;
      hist[Math.round(t * 100)]++;
    }
  }
  // Otsu on the evened-out picture
  let [sum, tot] = [0, 0];
  hist.forEach((n, i) => {
    sum += n * i;
    tot += n;
  });
  let best = [0, 65];
  for (let t = 0, s0 = 0, n0 = 0; t < 100; t++) {
    n0 += hist[t];
    s0 += hist[t] * t;
    if (!n0 || n0 === tot) continue;
    const q = n0 * (tot - n0) * (s0 / n0 - (sum - s0) / (tot - n0)) ** 2;
    if (q > best[0]) best = [q, t];
  }
  const cut = clamp(best[1] / 100, 0.5, 0.78) + bias;
  // thin faint lines: darker than the ring of paper around them
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += e[y * w + x];
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
    }
  }
  const r = 7;
  let dev = 0;
  for (let k = 0; k + 1 < e.length; k += 37) dev += Math.min(0.1, Math.abs(e[k] - e[k + 1]));
  dev /= Math.floor(e.length / 37);
  const step = Math.max(0.085, 4.5 * dev) - bias * 0.4;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (e[k] < cut) {
        out[k] = 1;
        continue;
      }
      if (e[k] > 0.93 + bias * 0.3) continue;
      const [x0, x1, y0, y1] = [Math.max(0, x - r), Math.min(w, x + r + 1), Math.max(0, y - r), Math.min(h, y + r + 1)];
      const m = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
      if (e[k] < m - step) out[k] = 1;
    }
  return out;
}

// ---------------------------------------------------------------- straight horizontal bands of ink
// A track is a stretch of ink of steady thickness: { s0, s1 } along x, { c0, c1 } across (pixels, ends open).
function tracks(ink, w, h, minLen) {
  const cols = Array.from({ length: w }, () => []);
  for (let y = 0; y < h; y++) {
    const at = (x) => ink[y * w + x] || (y && ink[(y - 1) * w + x]) || (y + 1 < h && ink[(y + 1) * w + x]);
    let x = 0;
    while (x < w) {
      if (!at(x)) {
        x++;
        continue;
      }
      const s = x;
      let last = x;
      while (x < w && x - last <= 2) {
        if (at(x)) last = x;
        x++;
      }
      if (last - s + 1 >= minLen) for (let i = s; i <= last; i++) if (ink[y * w + i]) cols[i].push(y);
      x = last + 1;
    }
  }
  const out = [];
  let open = [];
  const close = (t) => {
    if (t.last - t.s0 + 1 >= minLen * 0.6) out.push({ s0: t.s0, s1: t.last + 1, c0: median(t.a), c1: median(t.b) + 1 });
  };
  for (let x = 0; x < w; x++) {
    const ys = cols[x];
    const runs = [];
    for (let i = 0; i < ys.length; ) {
      let j = i;
      while (j + 1 < ys.length && ys[j + 1] - ys[j] <= 1) j++;
      runs.push([ys[i], ys[j]]);
      i = j + 1;
    }
    for (const t of open) t.hit = null;
    for (const r of runs) {
      let best = null;
      for (const t of open) {
        if (t.hit) continue;
        const q = Math.abs(t.c0 - r[0]) + Math.abs(t.c1 - r[1]);
        if (Math.abs(t.c0 - r[0]) <= 1.8 && Math.abs(t.c1 - r[1]) <= 1.8 && (!best || q < best.q)) best = { t, q };
      }
      if (best) best.t.hit = r;
      else open.push({ s0: x, last: x, c0: r[0], c1: r[1], a: [], b: [], hit: r });
    }
    open = open.filter((t) => {
      if (t.hit) {
        t.last = x;
        t.c0 += (t.hit[0] - t.c0) * 0.15;
        t.c1 += (t.hit[1] - t.c1) * 0.15;
        t.a.push(t.hit[0]);
        t.b.push(t.hit[1]);
      } else if (x - t.last > 3) {
        close(t);
        return false;
      }
      return true;
    });
  }
  open.forEach(close);
  return out;
}

// Tracks -> wall bands. A filled band is a wall by itself; two thin lines a wall's width apart are one too.
// `glass`: thin lines between the two faces, as windows are drawn.
function bandsOf(T, m, isThin, thick) {
  const solid = T.filter((t) => !isThin(t));
  const thin = T.filter(isThin);
  const stops = [...new Set(T.flatMap((t) => [t.s0, t.s1]))].sort((a, b) => a - b);
  const byStart = [...T].sort((a, b) => a.s0 - b.s0);
  const cells = [];
  const near = []; // spacing between neighbouring lines, weighted by length
  const stairs = [];
  let act = [];
  let at = 0;
  for (let i = 0; i + 1 < stops.length; i++) {
    const [x0, x1] = [stops[i], stops[i + 1]];
    act = act.filter((t) => t.s1 > x0);
    while (at < byStart.length && byStart[at].s0 <= x0) act.push(byStart[at++]);
    if (x1 - x0 < 2) continue;
    let A = [...act].sort((a, b) => a.c0 - b.c0);
    // stairs: four or more lines at an even step of 22 to 36 cm
    const mid = (t) => (t.c0 + t.c1) / 2;
    for (let a = 0; a + 3 < A.length; a++) {
      const g = mid(A[a + 1]) - mid(A[a]);
      if (g < m(0.2) || g > m(0.37)) continue;
      let b = a + 1;
      while (b + 1 < A.length && Math.abs(mid(A[b + 1]) - mid(A[b]) - g) <= Math.max(1.6, m(0.03))) b++;
      if (b - a < 3) continue;
      stairs.push({ s0: x0, s1: x1, c0: A[a].c0, c1: A[b].c1 });
      A = A.filter((_, k) => k < a || k > b);
      a--;
    }
    for (let a = 0; a + 1 < A.length; a++) if (isThin(A[a]) && isThin(A[a + 1])) near.push([A[a + 1].c1 - A[a].c0, x1 - x0]);
    cells.push({ x0, x1, A });
  }
  // the wall thicknesses this drawing uses
  if (!thick) {
    const max = Math.ceil(m(0.47));
    const hist = new Float64Array(max + 3);
    for (const [g, L] of near) if (g >= m(0.07) && g <= max) for (let d = -1; d <= 1; d++) hist[Math.max(0, Math.round(g) + d)] += L * (d ? 0.5 : 1);
    const top = Math.max(...hist);
    thick = [];
    for (let i = 1; i <= max; i++) if (hist[i] >= m(3) && hist[i] > top * 0.08 && hist[i] >= hist[i - 1] && hist[i] >= hist[i + 1]) thick.push(i);
  }
  const bands = solid.map((t) => ({ ...t, solid: true, glass: false }));
  let live = [];
  for (const { x0, x1, A } of cells) {
    const now = [];
    for (let i = 0; i < A.length; i++) {
      if (!isThin(A[i])) continue;
      let hit = -1;
      for (let j = i + 1; j < A.length; j++) {
        const D = A[j].c1 - A[i].c0;
        if (D > m(0.47)) break;
        if (isThin(A[j]) && D >= m(0.07) && thick.some((t) => Math.abs(t - D) <= Math.max(1.6, m(0.035)))) hit = j;
      }
      if (hit < 0) continue;
      now.push({ s0: x0, s1: x1, c0: A[i].c0, c1: A[hit].c1, glass: hit > i + 1, solid: false });
      i = hit;
    }
    const next = [];
    for (const c of now) {
      const p = live.find((b) => b.s1 >= c.s0 - 2 && b.glass === c.glass && Math.abs(b.c0 - c.c0) <= 2 && Math.abs(b.c1 - c.c1) <= 2);
      if (p) {
        p.s1 = c.s1;
        next.push(p);
      } else {
        bands.push(c);
        next.push(c);
      }
    }
    live = [...next, ...live.filter((b) => !next.includes(b) && b.s1 >= x1 - 2)];
  }
  return { bands: bands.filter((b) => b.s1 - b.s0 >= m(0.12)), thin, thick, stairs };
}

// In a small or blurred picture the lines of a window run together. Next to the black of a filled wall they are a grey
// band; between the two lines of a hollow wall they are a shade that the empty wall does not have. Measure how dark
// each wall line is along its length and split it into wall, window and gap.
function shadeWindows(net, pic, m) {
  const { w: W, h: H, d } = pic;
  const profile = ({ g, axis }, inner) => {
    const size = axis ? H : W;
    const [s0, s1] = [Math.max(0, Math.round(g.from)), Math.min(size, Math.round(g.to))];
    const at = (s, c) => (c < 0 || c >= (axis ? W : H) ? 0 : d[axis ? s * W + c : c * W + s]);
    const light = new Float32Array(s1 - s0);
    const mean = new Float32Array(s1 - s0);
    const half = Math.max(1, g.t * inner);
    for (let s = s0; s < s1; s++) {
      let sum = 0;
      let n = 0;
      for (let c = Math.round(g.c - half); c <= Math.round(g.c + half - 0.5); c++, n++) sum += at(s, c);
      mean[s - s0] = sum / n;
      for (const k of [-1, 1]) for (let e = g.t / 2 + m(0.1); e < g.t / 2 + m(0.45); e += 1) light[s - s0] = Math.max(light[s - s0], at(s, Math.round(g.c + k * e)));
    }
    // paper brightness changes slowly; the brightest nearby value is the paper
    const r = Math.round(m(0.4));
    const D = mean.map((v, i) => {
      let p = 1;
      for (let k = Math.max(0, i - r); k <= Math.min(mean.length - 1, i + r); k += 2) p = Math.max(p, light[k]);
      return 1 - v / p;
    });
    return { g, D, s0 };
  };
  const runs = (D, kind) => {
    const run = [];
    D.forEach((v, i) => {
      const k = kind(v, i);
      if (run.at(-1)?.k === k) run.at(-1).n = i + 1;
      else run.push({ k, a: i, n: i + 1 });
    });
    return run;
  };
  const len = (g, f) => g.items.reduce((s, b) => s + (f(b) ? b.s1 - b.s0 : 0), 0);
  const wide = net.lines.flatMap((L, axis) => L.filter((g) => g.t >= m(0.16)).map((g) => ({ g, axis })));

  // ---- filled walls
  const filled = wide.filter(({ g }) => g.items.some((b) => b.solid)).map((x) => profile(x, 0.3));
  const dark = [];
  for (const { g, D, s0 } of filled) for (const b of g.items) if (b.solid) for (let s = Math.max(s0, Math.round(b.s0)); s < Math.min(s0 + D.length, b.s1); s += 4) dark.push(D[s - s0]);
  dark.sort((a, b) => a - b);
  const ref = dark[Math.floor(dark.length * 0.8)] || 0;
  // a grey or hatched fill is too close to the grey of a window
  if (ref >= 0.6)
    for (const { g, D, s0 } of filled) {
      // 2 wall, 1 window, 0 nothing
      const kept = runs(D, (v) => (v > ref * 0.74 ? 2 : v > ref * 0.2 ? 1 : 0)).filter((x) => x.n - x.a >= m(x.k === 1 ? 0.65 : 0.16));
      if (!kept.some((x) => x.k === 2)) continue;
      // what is too short to count goes to the wall beside it
      const out = [];
      for (const x of kept) {
        const p = out.at(-1);
        if (p?.k === x.k) p.n = x.n;
        else {
          if (p?.k === 2 && x.k) p.n = x.a;
          else if (p?.k && x.k === 2) x.a = p.n;
          out.push({ ...x });
        }
      }
      const items = out.filter((x) => x.k).map((x) => ({ s0: s0 + x.a, s1: s0 + x.n, c0: g.c - g.t / 2, c1: g.c + g.t / 2, solid: x.k === 2, glass: x.k === 1 }));
      // the ends stay where the ink says they are
      items[0].s0 = Math.min(items[0].s0, g.from);
      items.at(-1).s1 = Math.max(items.at(-1).s1, g.to);
      g.items = items;
      g.filled = true;
    }

  // ---- walls drawn as two lines; a window whose lines have run together was taken for a filled piece
  const hollow = wide.filter(({ g }) => !g.filled && g.t >= 6 && len(g, (b) => !b.solid) > len(g, (b) => b.solid) && len(g, () => true) > m(3)).map((x) => profile(x, 0.22));
  for (const { g, D, s0 } of hollow) {
    const cover = new Uint8Array(D.length);
    for (const b of g.items) for (let s = Math.max(s0, Math.round(b.s0)); s < Math.min(s0 + D.length, b.s1); s++) cover[s - s0] = 1;
    const v = D.filter((_, i) => cover[i]).sort(); // typed array: sorts as numbers
    const empty = v[Math.floor(v.length * 0.2)];
    if (!(empty < 0.3)) continue;
    // lines that merely cross the wall are short
    const panes = runs(D, (x) => (x > empty + 0.1 && x < empty + 0.62 ? 1 : 0)).filter((x) => x.k && x.n - x.a >= m(0.12));
    const joined = [];
    for (const x of panes) {
      const p = joined.at(-1);
      if (p && x.a - p.n < m(0.12)) p.n = x.n;
      else joined.push({ ...x });
    }
    const glass = joined.filter((x) => x.n - x.a >= m(0.65)).map((x) => ({ s0: s0 + x.a, s1: s0 + x.n, c0: g.c - g.t / 2, c1: g.c + g.t / 2, solid: false, glass: true }));
    if (!glass.length) continue;
    // the rest of the line is wall
    const rest = g.items.flatMap((b) => {
      let left = [[b.s0, b.s1]];
      for (const p of glass) left = left.flatMap(([a, n]) => (p.s1 <= a || p.s0 >= n ? [[a, n]] : [[a, p.s0], [p.s1, n]].filter(([x, y]) => y - x > 1)));
      return left.map(([a, n]) => ({ ...b, s0: a, s1: n, glass: false }));
    });
    g.items = [...rest, ...glass].sort((a, b) => a.s0 - b.s0);
  }
}

// Width of the pen: the usual thickness among narrow tracks. Anything clearly wider is a filled wall.
function penTest(T, m) {
  const hist = new Float64Array(Math.ceil(m(0.14)) + 2);
  for (const t of T) if (t.c1 - t.c0 <= m(0.13)) hist[Math.round(t.c1 - t.c0)] += t.s1 - t.s0;
  const all = hist.reduce((a, b) => a + b, 0);
  let pen = 0;
  for (let acc = 0; pen < hist.length - 1 && acc < all / 2; pen++) acc += hist[pen];
  pen = Math.max(1, pen - 1);
  const least = Math.max(m(0.085), Math.min(pen * 1.6, m(0.14)));
  return { pen, least, isThin: (t) => t.c1 - t.c0 < least };
}

// Ink that belongs to something filled (walls, columns): room for a k x k square, plus a margin of one pixel.
function filledMask(ink, w, h, k, grow = 0) {
  const sum = (src) => {
    const I = new Int32Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++)
      for (let x = 0, r = 0; x < w; x++) {
        r += src[y * w + x];
        I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + r;
      }
    return (x0, y0, x1, y1) => {
      const [a, b, c, d] = [Math.max(0, x0), Math.max(0, y0), Math.min(w, x1), Math.min(h, y1)];
      return I[d * (w + 1) + c] - I[b * (w + 1) + c] - I[d * (w + 1) + a] + I[b * (w + 1) + a];
    };
  };
  const A = sum(ink);
  const core = new Uint8Array(w * h);
  for (let y = 0; y + k <= h; y++) for (let x = 0; x + k <= w; x++) if (A(x, y, x + k, y + k) >= k * k) core[y * w + x] = 1;
  const B = sum(core);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (B(x - k - grow, y - k - grow, x + 2 + grow, y + 2 + grow)) out[y * w + x] = 1;
  return out;
}

const turn = (d, w, h) => {
  const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[x * h + y] = d[y * w + x];
  return o;
};

// ---------------------------------------------------------------- walls on one line, and the gaps between them
function linesOf(bands, m) {
  const groups = [];
  const B = bands.filter((b) => b.c1 - b.c0 <= m(0.62)).sort((a, b) => b.s1 - b.s0 - (a.s1 - a.s0));
  for (const b of B) {
    const c = (b.c0 + b.c1) / 2;
    const t = b.c1 - b.c0;
    const g = groups.find((x) => Math.abs(x.c - c) <= m(0.07) && Math.abs(x.t - t) <= m(0.09));
    if (g) g.items.push(b);
    else groups.push({ c, t, items: [b] });
  }
  for (const g of groups) {
    const wt = g.items.map((b) => b.s1 - b.s0);
    const W = wt.reduce((a, b) => a + b, 0);
    g.c = g.items.reduce((s, b, i) => s + ((b.c0 + b.c1) / 2) * wt[i], 0) / W;
    g.t = g.items.reduce((s, b, i) => s + (b.c1 - b.c0) * wt[i], 0) / W;
    g.items.sort((a, b) => a.s0 - b.s0);
    // drop what lies inside something longer on the same line
    g.items = g.items.filter((b, i) => !g.items.some((o, j) => j !== i && o.s0 <= b.s0 && o.s1 >= b.s1 && (o.s1 - o.s0 > b.s1 - b.s0 || j < i)));
  }
  return groups;
}

// How well does a door leaf with its quarter circle fit in this gap? Works in the frame of the wall line.
function doorIn(at, s0, s1, g, m) {
  let best = { score: 0 };
  const W = s1 - s0;
  const fit = (h, dir, r, side, o) => {
    // the arc, without its ends (they touch the wall and the leaf)
    let arc = 0;
    let n = 0;
    for (let a = 12; a <= 78; a += 3) {
      const t = (a * Math.PI) / 180;
      arc += at(h + dir * r * Math.cos(t), o + side * r * Math.sin(t));
      n++;
    }
    let leaf = 0;
    let k = 0;
    for (let q = 0.25; q <= 0.95; q += 0.05) {
      leaf += at(h, o + side * r * q);
      k++;
    }
    return [arc / n, leaf / k];
  };
  const try1 = (h, dir, r, side, o, dbl) => {
    let [a, l] = fit(h, dir, r, side, o);
    if (dbl && a > 0.5) {
      const [a2, l2] = fit(h + dir * 2 * r, -dir, r, side, o);
      a = Math.min(a, a2);
      l = (l + l2) / 2;
    }
    const score = a * 0.75 + l * 0.25;
    if (a >= 0.62 && score > best.score) best = { score, s0: dir > 0 ? h : h - (dbl ? 2 : 1) * r, s1: dir > 0 ? h + (dbl ? 2 : 1) * r : h, hinge: h, dir, side, dbl };
  };
  const widths = [];
  for (let v = W - m(0.3); v <= W + m(0.1); v += 1) if (v >= m(0.55)) widths.push(v);
  for (const o of [g.c, g.c - g.t / 2, g.c + g.t / 2])
    for (const side of [-1, 1])
      for (const v of widths)
        for (let d = -m(0.06); d <= m(0.06) + 0.01; d += 1)
          for (const slack of W - v > m(0.1) ? [0, W - v] : [0]) {
            if (v <= m(1.45)) {
              try1(s0 + d + slack, 1, v, side, o, false);
              try1(s1 + d - slack, -1, v, side, o, false);
            }
            if (v >= m(0.95)) try1(s0 + d + slack, 1, v / 2, side, o, true);
          }
  return best;
}

// ---------------------------------------------------------------- the whole reading
// rect: { M } from straighten() or fromCorners(). mpp: metres per sheet pixel (mppY when the photo is squashed).
export function readPlan(img, rect, { mpp, mppY = mpp, bias = 0, box = null, side = 0, only = null, keepInk = false } = {}) {
  const sheet = box || sheetBox(img, rect.M);
  // sheet pixels -> working pixels of q metres
  let q = clamp(Math.min(mpp, mppY) * 0.8, 0.02, 0.05);
  if (side) q = Math.max(q, (Math.max(sheet[2] - sheet[0], sheet[3] - sheet[1]) * mpp) / side);
  const K = [mpp / q, mppY / q]; // working pixels per sheet pixel
  const W = Math.round((sheet[2] - sheet[0]) * K[0]);
  const H = Math.round((sheet[3] - sheet[1]) * K[1]);
  if (W * H > 24e6 || W < 40 || H < 40) return { error: 'size', W, H };
  const M = mulM(rect.M, [1 / K[0], 0, sheet[0], 0, 1 / K[1], sheet[1], 0, 0, 1]);
  const pic = view(img, M, 0, 0, 1, W, H);
  const ink = inkOf(pic, bias);
  const m = (v) => v / q;
  // dark table around the sheet, filled shafts: too big to be walls
  const mass = filledMask(ink, W, H, Math.round(m(1.5)), Math.round(m(0.6)));
  for (let k = 0; k < ink.length; k++) if (mass[k]) ink[k] = 0;
  const inkT = turn(ink, W, H);
  const minLen = Math.round(m(0.45));
  const raw = [tracks(ink, W, H, minLen), tracks(inkT, H, W, minLen)];

  // first look: where is the building?
  const { pen, least, isThin } = penTest(raw.flat(), m);
  let net = connect(raw.map((T) => linesOf(bandsOf(T, m, isThin).bands, m)), m);
  if (!net) return { error: 'walls', W, H, q, ink };
  const frameOf = (n) => n.box.map((v, i) => v / K[i % 2] + sheet[i % 2]);
  // grid lines, dimension lines and frames run on beyond the building: take them out and look again
  const clean = raw.map((T, axis) => {
    const [lo, hi] = [net.box[axis], net.box[axis + 2]];
    const thin = T.filter(isThin).sort((a, b) => a.s0 - b.s0);
    const drop = new Set();
    const seen = new Set();
    for (const t of thin) {
      if (seen.has(t)) continue;
      const run = [t];
      seen.add(t);
      let end = t.s1;
      for (const o of thin) {
        if (seen.has(o) || o.s0 < t.s0 || o.s0 > end + m(0.35) || Math.abs(o.c0 + o.c1 - t.c0 - t.c1) > 3) continue;
        run.push(o);
        seen.add(o);
        end = Math.max(end, o.s1);
      }
      if (t.s0 < lo - m(0.6) || end > hi + m(0.6)) run.forEach((o) => drop.add(o));
    }
    return T.filter((t) => !drop.has(t));
  });
  const found = clean.map((T) => bandsOf(T, m, isThin));
  net = connect(found.map((f) => linesOf(f.bands, m)), m) || net;

  if (only === 'net') return { net, q, frame: frameOf(net) };

  shadeWindows(net, pic, m);

  // thin ink with one pixel of tolerance, for looking at door leaves and arcs
  const filled = filledMask(ink, W, H, Math.max(3, Math.round(least)));
  const fine = ink.map((v, k) => (v && !filled[k] ? 1 : 0));
  const has = (x, y) => {
    const i = Math.round(x);
    const j = Math.round(y);
    if (i < 1 || j < 1 || i >= W - 1 || j >= H - 1) return 0;
    const k = j * W + i;
    return fine[k] || fine[k - 1] || fine[k + 1] || fine[k - W] || fine[k + W] ? 1 : 0;
  };
  const full = (x0, y0, x1, y1) => {
    let n = 0;
    let s = 0;
    for (let y = Math.max(0, Math.round(y0)); y < Math.min(H, y1); y++)
      for (let x = Math.max(0, Math.round(x0)); x < Math.min(W, x1); x++) {
        n++;
        s += ink[y * W + x];
      }
    return n ? s / n : 0;
  };

  const walls = []; // { axis, s0, s1, c, t }
  const openings = [];
  let guessed = 0;
  net.lines.forEach((lines, axis) => {
    const at = axis ? (s, c) => has(c, s) : has;
    const part = axis ? (s0, c0, s1, c1) => full(c0, s0, c1, s1) : full;
    const across = net.lines[1 - axis];
    const thin = found[axis].thin;
    const linesIn = (s0, s1, g) => {
      // thin lines along the wall within its thickness: how much of the gap do they cover?
      const L = thin.filter((t) => t.c0 >= g.c - g.t / 2 - m(0.05) && t.c1 <= g.c + g.t / 2 + m(0.05) && Math.min(t.s1, s1) - Math.max(t.s0, s0) > (s1 - s0) * 0.6);
      return L.length;
    };
    // one face of the wall runs on through the gap: a joint or a column, not a doorway
    const faceOn = (s0, s1, g) =>
      [g.c - g.t / 2 + pen / 2, g.c + g.t / 2 - pen / 2].some((f) => thin.reduce((s, t) => s + (Math.abs((t.c0 + t.c1) / 2 - f) <= 2 ? Math.max(0, Math.min(t.s1, s1) - Math.max(t.s0, s0)) : 0), 0) > (s1 - s0) * 0.75);
    // a column standing in or against the wall
    const post = (s0, s1, g) => {
      let n = 0;
      const [a, b] = [Math.round(s0), Math.round(s1)];
      for (let s = a; s < b; s++) {
        let any = 0;
        for (let c = Math.round(g.c - g.t / 2 - 2); c <= g.c + g.t / 2 + 2; c++) any |= c >= 0 && (axis ? filled[s * W + c] : filled[c * W + s]);
        n += any ? 1 : 0;
      }
      return n > (b - a) * 0.6;
    };
    for (const g of lines) {
      const add = (s0, s1) => {
        const p = walls.at(-1);
        if (p && p.g === g && s0 - p.s1 < 1) p.s1 = Math.max(p.s1, s1);
        else walls.push({ g, axis, s0, s1, c: g.c, t: g.t });
      };
      const win = (s0, s1) => {
        const p = openings.at(-1);
        if (p && p.g === g && p.kind === 'window' && s0 - p.s1 < m(0.1)) p.s1 = Math.max(p.s1, s1);
        else openings.push({ g, axis, kind: 'window', s0, s1, c: g.c, t: g.t });
      };
      const door = (d) => openings.push({ g, axis, kind: 'door', s0: d.s0, s1: d.s1, c: g.c, t: g.t, side: d.side || 0, dir: d.dir || 1, sure: !!d.side });
      // three lines over less than 70 cm are a column standing in the wall, not a window
      const put = (b) => ((b.glass || (g.hasSolid && !b.solid)) && b.s1 - b.s0 >= m(0.7) ? win(b.s0, b.s1) : add(b.s0, b.s1));
      const wt = (f) => g.items.reduce((s, b) => s + (f(b) ? b.s1 - b.s0 : 0), 0);
      g.hasSolid = g.filled || wt((b) => b.solid) > wt((b) => !b.solid) * 0.7;
      g.items.forEach((b, i) => {
        const p = g.items[i - 1];
        if (p && b.s0 > p.s1) {
          const gap = b.s0 - p.s1;
          const [a0, a1] = [p.s1, b.s0];
          const crossing = across.some((x) => x.c > a0 - x.t && x.c < a1 + x.t && x.from - m(0.3) <= g.c && x.to + m(0.3) >= g.c);
          if (part(a0, g.c - g.t * 0.35, a1, g.c + g.t * 0.35) > 0.7 || (gap <= m(1.6) && post(a0, a1, g))) add(a0, a1);
          else if (gap <= m(0.5)) {
            // a joint with another wall, a window frame, or a break in the print
            if (gap <= m(0.12) || crossing || gap < g.t * 1.6) add(a0, a1);
          } else if (gap <= m(6.5)) {
            const d = gap <= m(2.6) ? doorIn(at, a0, a1, g, m) : { score: 0 };
            const through = across.filter((x) => x.c > a0 + m(0.1) && x.c < a1 - m(0.1) && x.from - m(0.2) <= g.c && x.to + m(0.2) >= g.c);
            if (d.score >= 0.6) {
              if (d.s0 - a0 > m(0.08)) add(a0, d.s0);
              door(d);
              if (a1 - d.s1 > m(0.08)) add(d.s1, a1);
            } else if (!g.hasSolid && faceOn(a0, a1, g)) add(a0, a1);
            else if (linesIn(a0, a1, g) >= 1) win(a0, a1);
            else if (!through.length && gap >= m(0.68) && gap <= m(1.9)) {
              door({ s0: a0, s1: a1 });
              guessed++;
            }
          }
        }
        put(b);
      });
      // filled walls run on under columns and into corners
      const under = axis ? (s, c) => filled[Math.round(s) * W + Math.round(c)] : (s, c) => filled[Math.round(c) * W + Math.round(s)];
      for (const w of walls.filter((x) => x.g === g))
        for (const [end, dir] of [['s0', -1], ['s1', 1]]) {
            if (openings.some((o) => o.g === g && Math.abs((dir < 0 ? o.s1 : o.s0) - w[end]) < m(0.12))) continue;
            let s = w[end];
            const size = axis ? H : W;
            // filled walls need the whole width in ink; for walls drawn as lines a column over the axis will do
            const on = (x) => x > 1 && x < size - 1 && (g.hasSolid ? part(dir > 0 ? x : x - 1, g.c - g.t * 0.35, dir > 0 ? x + 1 : x, g.c + g.t * 0.35) > 0.8 : under(dir > 0 ? x + 1 : x - 1, g.c));
            while (Math.abs(s - w[end]) < m(1.6) && on(s)) s += dir;
            w[end] = s;
          }
      // a door in the corner of a room: the wall ends, then comes the door, then a wall across
      for (const end of [0, 1]) {
        const s = end ? g.to : g.from;
        const dir = end ? 1 : -1;
        let stop = null;
        for (const x of across) {
          if (x.from - m(0.15) > g.c || x.to + m(0.15) < g.c) continue;
          const face = x.c - (dir * x.t) / 2;
          const d = (face - s) * dir;
          if (d > -x.t - m(0.1) && (stop == null || d < stop.d)) stop = { d, face };
        }
        if (!stop || stop.d < m(0.55) || stop.d > m(2.3)) continue;
        const [a0, a1] = dir > 0 ? [s, stop.face] : [stop.face, s];
        const d = doorIn(at, a0, a1, g, m);
        if (d.score < 0.66) continue;
        door(d);
        if (d.s0 - a0 > m(0.08)) walls.push({ g, axis, s0: a0, s1: d.s0, c: g.c, t: g.t });
        if (a1 - d.s1 > m(0.08)) walls.push({ g, axis, s0: d.s1, s1: a1, c: g.c, t: g.t });
      }
    }
  });

  tidy(walls, openings, m);
  // corners and joints: run each wall end into the wall it meets
  for (const w of walls)
    for (const end of ['s0', 's1']) {
      const dir = end === 's1' ? 1 : -1;
      const s = w[end];
      let best = null;
      for (const x of net.lines[1 - w.axis]) {
        if (x.from - m(0.45) > w.c || x.to + m(0.45) < w.c) continue;
        const d = (x.c - s) * dir;
        // at an outer corner a column may stand between the two walls
        const atEnd = Math.abs(w.c - x.from) < x.t + m(0.35) || Math.abs(x.to - w.c) < x.t + m(0.35);
        if (d < -x.t * 0.75 || d > x.t / 2 + m(atEnd && w.t >= m(0.16) && x.t >= m(0.16) ? 0.8 : 0.35)) continue;
        if (!best || Math.abs(d) < Math.abs(best.d)) best = { d, x };
      }
      if (!best) continue;
      const { x } = best;
      const corner = w.c - x.from < x.t + m(0.35) || x.to - w.c < x.t + m(0.35);
      const to = x.c + (corner ? (dir * x.t) / 2 : 0);
      if ((to - s) * dir > 0) w[end] = to;
    }

  // working pixels -> metres, y up, origin at the lower left corner of the building
  const ox = net.box[0];
  const oy = net.box[3];
  const X = (px) => (px - ox) * q;
  const Y = (py) => (oy - py) * q;
  const P = (axis, s, c) => (axis ? [X(c), Y(s)] : [X(s), Y(c)]);
  const round = (p) => p.map((v) => Math.round(v * 1000) / 1000);
  const steady = steadyWidths(walls.map((w) => w.t * q));
  const plan = {
    walls: walls.filter((w) => w.s1 - w.s0 > m(0.05)).map((w) => ({ a: round(P(w.axis, w.s0, w.c)), b: round(P(w.axis, w.s1, w.c)), t: steady(w.t * q), single: false })),
    openings: openings.map((o) => {
      const w = Math.round((o.s1 - o.s0) * q * 100) / 100;
      const c = round(P(o.axis, (o.s0 + o.s1) / 2, o.c));
      // hinge side first, the leaf turns towards `swing`
      const along = o.axis ? [0, -1] : [1, 0];
      const u = o.kind === 'door' && o.dir < 0 ? along.map((v) => -v) : along;
      const swing = o.kind === 'door' && o.side ? (o.axis ? [o.side, 0] : [0, -o.side]) : null;
      return { kind: o.kind, c, u, w, t: steady(o.t * q), swing, block: null, hosted: true, sure: o.sure !== false };
    }),
    columns: [...hollowPosts(clean, net, m, isThin), ...columnsOf([...clean[0].map((t) => [t.s0, t.c0, t.s1, t.c1]), ...clean[1].map((t) => [t.c0, t.s0, t.c1, t.s1])], net, m, full)].map(([x0, y0, x1, y1]) => [[X(x0), Y(y1)], [X(x1), Y(y1)], [X(x1), Y(y0)], [X(x0), Y(y0)]].map(round)),
    cores: [],
    areas: [],
    texts: [],
    north: 0,
  };
  dropLeaves(plan);
  plan.lines2d = clean.flatMap((T, axis) =>
    T.flatMap((t) => {
      const cs = isThin(t) ? [(t.c0 + t.c1) / 2] : [t.c0, t.c1];
      return cs.map((c) => [P(axis, t.s0, c), P(axis, t.s1, c)]);
    }),
  );
  const stairs = [...found[0].stairs.map((s) => [s.s0, s.c0, s.s1, s.c1]), ...found[1].stairs.map((s) => [s.c0, s.s0, s.c1, s.s1])].map(([x0, y0, x1, y1]) => [X((x0 + x1) / 2), Y((y0 + y1) / 2)]);
  // thin ink without the grid lines
  const drawn = new Uint8Array(W * H);
  for (let k = W; k < drawn.length - W; k++) drawn[k] = fine[k] | fine[k - 1] | fine[k + 1] | fine[k - W] | fine[k + W];
  const stroke = (t, axis, v) => {
    for (let s = Math.max(0, t.s0 - 2); s < Math.min(axis ? H : W, t.s1 + 2); s++)
      for (let c = Math.max(0, Math.floor(t.c0) - 2 + v); c <= Math.min((axis ? W : H) - 1, Math.ceil(t.c1) + 1 - v); c++) drawn[axis ? s * W + c : c * W + s] = v;
  };
  raw.forEach((T, axis) => T.forEach((t) => !clean[axis].includes(t) && stroke(t, axis, 0)));
  clean.forEach((T, axis) => T.forEach((t) => isThin(t) && stroke(t, axis, 1)));
  const thinGrid = (x, y) => drawn[clamp(Math.round(oy - y / q), 0, H - 1) * W + clamp(Math.round(x / q + ox), 0, W - 1)];
  const rooms = roomsOf(plan, stairs, thinGrid);
  // glass between two rooms, or a wall drawn with its centre line: a wall for our purposes
  if (rooms.closed)
    plan.openings = plan.openings.filter((o) => {
      if (o.kind !== 'window' || o.between) {
        // a gap in the outer wall without a door leaf: glass, in a building whose other gaps are windows
        if (o.kind === 'door' && !o.sure && o.outer && rooms.lit) Object.assign(o, { kind: 'window', sure: true });
        return true;
      }
      const d = o.u.map((v) => (v * o.w) / 2);
      plan.walls.push({ a: round([o.c[0] - d[0], o.c[1] - d[1]]), b: round([o.c[0] + d[0], o.c[1] + d[1]]), t: o.t, single: false });
      return false;
    });
  // upstairs no door leads outside: the room behind it has a hole in its outer wall and was lost
  const lost = rooms.closed ? plan.openings.filter((o) => o.kind === 'door' && o.sure && o.outer).length : 0;
  for (const o of plan.openings) {
    delete o.between;
    delete o.outer;
  }
  plan.areas = rooms.units;
  plan.cores = rooms.cores;
  const warnings = [];
  if (!rooms.closed) warnings.push('Tường bao đọc từ ảnh chưa khép kín nên chưa tách được từng phòng, tạm coi cả tầng là một ô.');
  if (lost) warnings.push(`${lost} cửa thông thẳng ra ngoài: có đoạn tường bao chưa đọc được nên có thể thiếu ô. Bấm "Sửa tay trước" để thêm tường và vẽ ô.`);
  const floor = ((net.box[2] - net.box[0]) * (net.box[3] - net.box[1])) * q * q;
  if (rooms.closed && floor > 300 && rooms.units.reduce((a, u) => a + u.area, 0) > floor * 0.93) warnings.push('Không thấy hành lang hay lõi thang máy, có thể ảnh tối hoặc mờ nên sót tường. So lại với ảnh trước khi dùng.');
  const blind = plan.openings.filter((o) => o.kind === 'door' && !o.sure).length;
  if (blind) warnings.push(`${blind} cửa đoán theo khoảng hở của tường (không thấy cánh cửa), nên kiểm tra lại.`);
  // below about 30 pixels per metre the two lines of a thin wall run together
  if (mpp > 0.033) warnings.push(`Ảnh hơi nhỏ: mỗi điểm ảnh bằng ${(mpp * 100).toFixed(1).replace('.', ',')} cm, dễ sót vách và cửa. Chụp gần hơn hoặc dùng ảnh lớn hơn.`);
  if (!rect.flat && rect.tilt > 0.12) warnings.push('Ảnh chụp khá nghiêng, kích thước chiều dọc có thể lệch vài phần trăm. Nhập thêm chiều dọc để sửa.');
  const out = finalizePlan({
    ...plan,
    scale: 1,
    scaleSource: 'đo trên ảnh theo kích thước bạn nhập',
    deskew: 0,
    northFound: false,
    northManual: false,
    stats: { faces: 0, texts: 0, unsupported: {} },
    warnings,
    // where the straightened picture lies under the plan
    sheet: { x0: X(0), y0: Y(H), x1: X(W), y1: Y(0) },
  });
  out.edited = false;
  return { plan: out, q, W, H, M, ink: keepInk ? ink : null, net, frame: frameOf(net), map: { ox: frameOf(net)[0], oy: frameOf(net)[3], kx: mpp, ky: mppY } };
}

// Where on the sheet is the drawing? The biggest cluster of straight lines, leaving out the table around the paper.
export function drawingBox(img, rect) {
  const sheet = sheetBox(img, rect.M);
  const step = Math.max(1, Math.max(sheet[2] - sheet[0], sheet[3] - sheet[1]) / 1500);
  const W = Math.floor((sheet[2] - sheet[0]) / step);
  const H = Math.floor((sheet[3] - sheet[1]) / step);
  const side = Math.max(W, H);
  const ink = inkOf(view(img, rect.M, sheet[0], sheet[1], step, W, H));
  const mass = filledMask(ink, W, H, Math.round(side * 0.035), Math.round(side * 0.006));
  for (let k = 0; k < ink.length; k++) if (mass[k]) ink[k] = 0;
  const len = Math.round(side * 0.02);
  const R = [...tracks(ink, W, H, len).map((t) => [t.s0, t.c0, t.s1, t.c1]), ...tracks(turn(ink, W, H), H, W, len).map((t) => [t.c0, t.s0, t.c1, t.s1])];
  const pad = side * 0.012;
  const up = R.map((_, i) => i);
  const root = (i) => (up[i] === i ? i : (up[i] = root(up[i])));
  for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) if (R[i][0] - pad < R[j][2] && R[j][0] - pad < R[i][2] && R[i][1] - pad < R[j][3] && R[j][1] - pad < R[i][3]) up[root(i)] = root(j);
  const sets = new Map();
  R.forEach((r, i) => {
    const k = root(i);
    const b = sets.get(k) || { len: 0, box: [Infinity, Infinity, -Infinity, -Infinity] };
    b.len += Math.max(r[2] - r[0], r[3] - r[1]);
    b.box = [Math.min(b.box[0], r[0]), Math.min(b.box[1], r[1]), Math.max(b.box[2], r[2]), Math.max(b.box[3], r[3])];
    sets.set(k, b);
  });
  // a building whose long walls came out in pieces makes several clusters, one over the other
  const list = [...sets.values()];
  const size = (b) => Math.max(1, b[2] - b[0]) * Math.max(1, b[3] - b[1]);
  for (let i = 0; i < list.length; i++)
    for (let j = 0; j < list.length; j++) {
      const [a, b] = [list[i], list[j]];
      if (i === j || Math.min(a.len, b.len) < side * 0.1) continue;
      const both = [Math.max(a.box[0], b.box[0]), Math.max(a.box[1], b.box[1]), Math.min(a.box[2], b.box[2]), Math.min(a.box[3], b.box[3])];
      if (both[0] >= both[2] || both[1] >= both[3] || size(both) < 0.12 * Math.min(size(a.box), size(b.box))) continue;
      list[i] = { len: a.len + b.len, box: [Math.min(a.box[0], b.box[0]), Math.min(a.box[1], b.box[1]), Math.max(a.box[2], b.box[2]), Math.max(a.box[3], b.box[3])] };
      list.splice(j, 1);
      i = -1;
      break;
    }
  const best = list.sort((a, b) => b.len - a.len)[0];
  if (!best) return sheet;
  // a little air around it, but not as far as the table
  const b = best.box.map((v, i) => clamp(Math.round(v), 0, (i % 2 ? H : W) - 1));
  for (const i of [0, 1, 2, 3]) {
    const far = i % 2 ? H - 1 : W - 1;
    const dir = i < 2 ? -1 : 1;
    for (let n = 0; n < side * 0.02 && b[i] + dir >= 0 && b[i] + dir <= far; n++) {
      let hit = 0;
      const [lo, hi] = i % 2 ? [b[0], b[2]] : [b[1], b[3]];
      for (let t = lo; t <= hi; t++) hit += i % 2 ? mass[(b[i] + dir) * W + t] : mass[t * W + b[i] + dir];
      if (hit) break;
      b[i] += dir;
    }
  }
  return b.map((v, i) => v * step + sheet[i % 2]);
}

// Picture -> plan in one go. width / depth: the building's outside size in metres as the user gives it (depth only
// when the photo is squashed). A picture carries no scale, so one real size is always needed.
export function readPicture(img, { width, depth = 0, rect = null, box = null, bias = 0 }) {
  rect = rect || straighten(img);
  const all = box || drawingBox(img, rect);
  const wide = all[2] - all[0];
  // How much of the drawing is the building? Try, measure, correct, until the two agree.
  let best = null;
  for (const start of [0.85, 0.55, 0.35]) {
    let share = start;
    for (let k = 0; k < 3; k++) {
      const r = readPlan(img, rect, { mpp: width / (share * wide), bias, box: all, side: 1700, only: 'net' });
      if (r.error) break;
      const got = (r.frame[2] - r.frame[0]) / wide;
      const off = Math.abs(Math.log(got / share));
      const score = r.net.metres / (1 + off * 12);
      if (!best || score > best.score) best = { score, off, frame: r.frame };
      if (off < 0.03) break;
      share = got;
    }
    if (best && best.off < 0.05) break;
  }
  if (!best) return { error: 'walls', rect, box: all };
  let f = best.frame;
  let out = null;
  for (let k = 0; k < 2; k++) {
    const mpp = width / (f[2] - f[0]);
    const mppY = depth ? depth / (f[3] - f[1]) : mpp;
    const pad = [2.2 / mpp, 2.2 / mppY];
    const near = [Math.max(all[0], f[0] - pad[0]), Math.max(all[1], f[1] - pad[1]), Math.min(all[2], f[2] + pad[0]), Math.min(all[3], f[3] + pad[1])];
    const r = readPlan(img, rect, { mpp, mppY, bias, box: near });
    if (r.error) return out || { error: r.error, rect, box: all };
    out = r;
    const moved = Math.max(...r.frame.map((v, i) => Math.abs(v - f[i]))) * mpp;
    f = r.frame;
    if (moved < 0.06) break;
  }
  out.rect = rect;
  out.box = all;
  out.size = [out.plan.bbox.maxX - out.plan.bbox.minX, out.plan.bbox.maxY - out.plan.bbox.minY];
  // doors are much the same everywhere: a cheap check on the size that was typed in
  const leaves = out.plan.openings.filter((o) => o.kind === 'door' && o.sure).map((o) => o.w);
  const w = median(leaves);
  if (leaves.length >= 2 && (w < 0.62 || w > 2.1)) out.plan.warnings.unshift(`Cửa đi đo được rộng khoảng ${w.toFixed(1).replace('.', ',')} m, không giống thực tế. Xem lại chiều ngang đã nhập.`);
  return out;
}

// A thick or blurred door leaf looks like a short wall: it starts at a door jamb, stands square to the door, is as long
// as the leaf and ends in the open room.
function dropLeaves(plan) {
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const doors = plan.openings.filter((o) => o.kind === 'door' && o.sure);
  plan.walls = plan.walls.filter((w) => {
    const L = d(w.a, w.b);
    if (L > 1.5) return true;
    return !doors.some((o) => {
      const leaf = o.w > 1 ? o.w / 2 : o.w;
      if (Math.abs((w.b[0] - w.a[0]) * o.u[0] + (w.b[1] - w.a[1]) * o.u[1]) > 0.05 || L < leaf * 0.6 || L > leaf * 1.35 + o.t) return false;
      return [-1, 1].some((k) => {
        const jamb = [o.c[0] + (k * o.u[0] * o.w) / 2, o.c[1] + (k * o.u[1] * o.w) / 2];
        const [near, far] = d(w.a, jamb) < d(w.b, jamb) ? [w.a, w.b] : [w.b, w.a];
        const free = !plan.walls.some((x) => x !== w && d(x.a, x.b) > 0.3 && far[0] > Math.min(x.a[0], x.b[0]) - 0.2 && far[0] < Math.max(x.a[0], x.b[0]) + 0.2 && far[1] > Math.min(x.a[1], x.b[1]) - 0.2 && far[1] < Math.max(x.a[1], x.b[1]) + 0.2);
        return d(near, jamb) < 0.3 && free;
      });
    });
  });
}

// Two readings of the same wall (say, only the inner pair of its lines): keep the better one. Short stubs that
// hang on one side only are lettering or furniture.
function tidy(walls, openings, m) {
  const len = (w) => w.s1 - w.s0;
  const total = new Map();
  for (const w of [...walls, ...openings]) total.set(w.g, (total.get(w.g) || 0) + len(w));
  const inside = (a, b) => a.axis === b.axis && a.g !== b.g && Math.abs(a.c - b.c) < Math.max(a.t, b.t) * 0.75 + m(0.03);
  const strong = (a, b) => total.get(a.g) > total.get(b.g) || (total.get(a.g) === total.get(b.g) && a.c < b.c);
  for (const list of [walls, openings])
    for (let i = list.length - 1; i >= 0; i--) {
      const w = list[i];
      let left = [[w.s0, w.s1]];
      for (const o of [...walls, ...openings]) {
        if (o === w || !inside(w, o) || !strong(o, w)) continue;
        left = left.flatMap(([a, b]) => (o.s1 <= a || o.s0 >= b ? [[a, b]] : [[a, o.s0], [o.s1, b]].filter(([x, y]) => y - x > m(0.2))));
      }
      if (left.length === 1 && left[0][0] === w.s0 && left[0][1] === w.s1) continue;
      list.splice(i, 1, ...(w.kind === 'door' ? [] : left.map(([s0, s1]) => ({ ...w, s0, s1 }))));
    }
  const all = () => [...walls, ...openings];
  const holds = (w, s) => all().some((o) => o !== w && (o.axis === w.axis ? Math.abs(o.c - w.c) < m(0.1) && Math.min(Math.abs(o.s0 - s), Math.abs(o.s1 - s)) < m(0.12) : Math.abs(o.c - s) < o.t / 2 + m(0.3) && o.s0 - m(0.3) < w.c && o.s1 + m(0.3) > w.c));
  for (let i = walls.length - 1; i >= 0; i--) if (len(walls[i]) < m(0.8) && !(holds(walls[i], walls[i].s0) && holds(walls[i], walls[i].s1))) walls.splice(i, 1);
}

// Wall lines that hang together: everything joined to the biggest network, plus closed groups inside it (a core).
function connect(lines, m) {
  const all = lines.flatMap((L, axis) =>
    L.map((g) => {
      // stretches separated by more than a wide window belong to different walls
      const parts = [];
      for (const b of g.items) {
        const p = parts.at(-1);
        if (p && b.s0 - p.to <= m(6.5)) {
          p.items.push(b);
          p.to = Math.max(p.to, b.s1);
        } else parts.push({ c: g.c, t: g.t, axis, items: [b], from: b.s0, to: b.s1 });
      }
      return parts;
    }).flat(),
  );
  const solidLen = (g) => g.items.reduce((s, b) => s + b.s1 - b.s0, 0);
  const rect = (g, pad) => (g.axis ? [g.c - g.t / 2 - pad, g.from - pad, g.c + g.t / 2 + pad, g.to + pad] : [g.from - pad, g.c - g.t / 2 - pad, g.to + pad, g.c + g.t / 2 + pad]);
  const up = all.map((_, i) => i);
  const root = (i) => (up[i] === i ? i : (up[i] = root(up[i])));
  const R = all.map((g) => rect(g, m(0.16)));
  // walls end on a door just before a wall across: allow for it along the wall only
  const E = all.map((g) => {
    const e = m(1.3);
    const r = rect(g, 0);
    return g.axis ? [r[0], r[1] - e, r[2], r[3] + e] : [r[0] - e, r[1], r[2] + e, r[3]];
  });
  // two long walls that would meet if both ran on by a metre: a column stands in the corner
  const corner = (i, j) => {
    const [a, b] = [all[i], all[j]];
    if (solidLen(a) < m(3) || solidLen(b) < m(3)) return false;
    const gap = (g, s) => Math.max(g.from - s, s - g.to, 0);
    return gap(a, b.c) < m(1.1) && gap(b, a.c) < m(1.1);
  };
  const hit = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
  const near = [];
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      const cross = all[i].axis !== all[j].axis;
      if (hit(R[i], R[j]) || (cross && corner(i, j))) up[root(i)] = root(j);
      else if (cross && solidLen(all[i]) > m(1) && solidLen(all[j]) > m(1) && (hit(E[i], R[j]) || hit(E[j], R[i]))) near.push([i, j]);
    }
  // Lines that come near a much bigger network without touching it, and lie outside it, are dimension strings.
  const group = (r) => {
    const s = { len: 0, box: [Infinity, Infinity, -Infinity, -Infinity] };
    all.forEach((g, i) => {
      if (root(i) !== r) return;
      const b = rect(g, 0);
      s.len += solidLen(g);
      s.box = [Math.min(s.box[0], b[0]), Math.min(s.box[1], b[1]), Math.max(s.box[2], b[2]), Math.max(s.box[3], b[3])];
    });
    return s;
  };
  for (const [i, j] of near) {
    if (root(i) === root(j)) continue;
    const [small, big] = [group(root(i)), group(root(j))].sort((a, b) => a.len - b.len);
    const mid = [(small.box[0] + small.box[2]) / 2, (small.box[1] + small.box[3]) / 2];
    const out = mid[0] < big.box[0] || mid[0] > big.box[2] || mid[1] < big.box[1] || mid[1] > big.box[3];
    if (out && small.len < big.len * 0.3) continue;
    up[root(i)] = root(j);
  }
  const sets = new Map();
  all.forEach((g, i) => {
    const r = root(i);
    if (!sets.has(r)) sets.set(r, { items: [], len: 0 });
    sets.get(r).items.push(g);
    sets.get(r).len += solidLen(g);
  });
  const list = [...sets.values()].map((s) => {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const g of s.items) {
      const r = rect(g, 0);
      b[0] = Math.min(b[0], r[0]);
      b[1] = Math.min(b[1], r[1]);
      b[2] = Math.max(b[2], r[2]);
      b[3] = Math.max(b[3], r[3]);
    }
    return { ...s, box: b };
  });
  // a double frame around the sheet is long, but it is four unbroken lines with nothing attached
  const worth = (s) => s.len * (s.items.length > 5 || s.items.reduce((n, g) => n + g.items.length, 0) > 9 ? 1 : 0.25);
  list.sort((a, b) => worth(b) - worth(a));
  const main = list[0];
  if (!main || main.len < m(4)) return null;
  const inside = (b) => b[0] >= main.box[0] && b[1] >= main.box[1] && b[2] <= main.box[2] && b[3] <= main.box[3];
  const keep = [...main.items, ...list.slice(1).filter((s) => s.items.length >= 4 && s.len > m(6) && inside(s.box)).flatMap((s) => s.items)];
  // loose ends: short pieces that touch nothing at either end
  return { lines: [keep.filter((g) => !g.axis), keep.filter((g) => g.axis)], box: main.box, metres: main.len / m(1) };
}

// Filled blocks of 30 cm to 1.5 m. Where a column sits against a filled wall, only what sticks out is new.
function columnsOf(blocks, net, m, full) {
  const out = [];
  const B = blocks.filter(([x0, y0, x1, y1]) => x1 - x0 >= m(0.28) && y1 - y0 >= m(0.28) && x1 - x0 <= m(1.6) && y1 - y0 <= m(1.6) && full(x0, y0, x1, y1) > 0.88);
  for (const b of B) {
    if (b[0] < net.box[0] - m(0.7) || b[1] < net.box[1] - m(0.7) || b[2] > net.box[2] + m(0.7) || b[3] > net.box[3] + m(0.7)) continue;
    let r = [...b];
    for (const [axis, L] of net.lines.entries())
      for (const g of L) {
        if (!g.items.some((i) => i.solid)) continue;
        const [lo, hi] = [g.c - g.t / 2, g.c + g.t / 2];
        const [i, j] = axis ? [0, 2] : [1, 3];
        const over = axis ? [r[1], r[3]] : [r[0], r[2]];
        if (g.to < over[0] || g.from > over[1]) continue;
        if (Math.abs(lo - r[i]) < m(0.08) && r[j] - hi > m(0.2)) r[i] = hi;
        else if (Math.abs(hi - r[j]) < m(0.08) && lo - r[i] > m(0.2)) r[j] = lo;
      }
    const [w, h] = [r[2] - r[0], r[3] - r[1]];
    if (w < m(0.25) || h < m(0.25) || Math.max(w, h) > m(1.4) || Math.max(w / h, h / w) > 3) continue;
    if (out.some((o) => Math.min(o[2], r[2]) - Math.max(o[0], r[0]) > w * 0.3 && Math.min(o[3], r[3]) - Math.max(o[1], r[1]) > h * 0.3)) continue;
    out.push(r);
  }
  return out;
}

// Columns drawn as empty squares: several of one size, many of them against a wall (desks and chairs are not).
function hollowPosts(clean, net, m, isThin) {
  const [Hs, Vs] = clean.map((T) => T.filter((t) => isThin(t) && t.s1 - t.s0 >= m(0.28) && t.s1 - t.s0 <= m(1.3)));
  const mid = (t) => (t.c0 + t.c1) / 2;
  const out = [];
  for (const a of Hs)
    for (const b of Hs) {
      const h = mid(b) - mid(a);
      if (h < m(0.28) || h > m(1.3) || Math.abs(a.s0 - b.s0) > 3 || Math.abs(a.s1 - b.s1) > 3) continue;
      const w = a.s1 - a.s0;
      if (Math.max(w / h, h / w) > 2) continue;
      const side = (x) => Vs.some((v) => Math.abs(mid(v) - x) <= 3 && Math.abs(v.s0 - a.c0) <= 4 && Math.abs(v.s1 - b.c1) <= 4);
      if (side(a.s0 + 1) && side(a.s1 - 1) && !out.some((o) => Math.abs(o[0] - a.s0) < 4 && Math.abs(o[1] - a.c0) < 4)) out.push([a.s0, a.c0, a.s1, b.c1]);
    }
  const atWall = ([x0, y0, x1, y1]) => net.lines.some((L, axis) => L.some((g) => (axis ? g.c + g.t / 2 + 3 > x0 && g.c - g.t / 2 - 3 < x1 && g.from < y1 && g.to > y0 : g.c + g.t / 2 + 3 > y0 && g.c - g.t / 2 - 3 < y1 && g.from < x1 && g.to > x0)));
  return out.filter((r) => {
    const same = out.filter((o) => Math.abs(o[2] - o[0] - r[2] + r[0]) <= 3 && Math.abs(o[3] - o[1] - r[3] + r[1]) <= 3);
    return same.length >= 3 && same.filter(atWall).length >= same.length * 0.4;
  });
}

// Measured thicknesses scatter by a pixel: gather them into the few the building has, in whole centimetres.
function steadyWidths(ts) {
  const s = [...ts].sort((a, b) => a - b);
  const groups = [];
  for (const t of s) {
    const g = groups.at(-1);
    if (g && t - g[0] < 0.045) g.push(t);
    else groups.push([t]);
  }
  const mids = groups.map(median);
  return (t) => Math.round((mids.reduce((b, v) => (Math.abs(v - t) < Math.abs(b - t) ? v : b), mids[0] ?? t) || t) * 100) / 100;
}

// ---------------------------------------------------------------- rooms -> units and core
// Rooms are what walls, doors and windows enclose. A unit is a room with daylight; meeting rooms and stores that
// open only into it belong to it. Rooms without daylight are the corridor (many doors) or the core.
export function roomsOf(plan, stairs = [], inkAt = null) {
  const c = 0.05;
  const pts = [...plan.walls.flatMap((w) => [w.a, w.b]), ...plan.openings.map((o) => o.c)];
  const x0 = Math.min(...pts.map((p) => p[0])) - 0.6;
  const y0 = Math.min(...pts.map((p) => p[1])) - 0.6;
  const nx = Math.ceil((Math.max(...pts.map((p) => p[0])) + 0.6 - x0) / c);
  const ny = Math.ceil((Math.max(...pts.map((p) => p[1])) + 0.6 - y0) / c);
  const g = new Int32Array(nx * ny); // -1 wall, 0 free, 1 outside, 2.. rooms
  const bar = (a, b, t) => {
    const [xa, xb] = [Math.min(a[0], b[0]) - (a[0] === b[0] ? t / 2 : 0), Math.max(a[0], b[0]) + (a[0] === b[0] ? t / 2 : 0)];
    const [ya, yb] = [Math.min(a[1], b[1]) - (a[0] === b[0] ? 0 : t / 2), Math.max(a[1], b[1]) + (a[0] === b[0] ? 0 : t / 2)];
    for (let j = Math.max(0, Math.round((ya - y0) / c)); j < Math.min(ny, Math.round((yb - y0) / c)); j++)
      for (let i = Math.max(0, Math.round((xa - x0) / c)); i < Math.min(nx, Math.round((xb - x0) / c)); i++) g[j * nx + i] = -1;
  };
  const ends = (o) => [[o.c[0] - (o.u[0] * o.w) / 2, o.c[1] - (o.u[1] * o.w) / 2], [o.c[0] + (o.u[0] * o.w) / 2, o.c[1] + (o.u[1] * o.w) / 2]];
  for (const w of plan.walls) bar(w.a, w.b, Math.max(w.t, 0.1));
  for (const o of plan.openings) {
    const [a, b] = ends(o);
    // a little longer, so that a doorway closes even when it was measured a pixel short
    const pad = o.u.map((v) => v * 0.08);
    bar([a[0] - pad[0], a[1] - pad[1]], [b[0] + pad[0], b[1] + pad[1]], Math.max(o.t, 0.1));
  }
  // gaps between walls on one line that were not understood still divide rooms (not walls in the result)
  for (const ax of [0, 1]) {
    const on = [...plan.walls.map((w) => [w.a, w.b, w.t]), ...plan.openings.map((o) => [...ends(o), o.t])].filter(([a, b]) => Math.abs(a[ax] - b[ax]) < 1e-6 && Math.hypot(b[0] - a[0], b[1] - a[1]) > 0.4).map(([a, b, t]) => ({ c: a[ax], lo: Math.min(a[1 - ax], b[1 - ax]), hi: Math.max(a[1 - ax], b[1 - ax]), t }));
    const across = plan.walls.filter((w) => w.a[ax] !== w.b[ax] && Math.abs(w.b[ax] - w.a[ax]) > 0.8).map((w) => ({ c: w.a[1 - ax], lo: Math.min(w.a[ax], w.b[ax]), hi: Math.max(w.a[ax], w.b[ax]) }));
    const tee = (s, c) => across.some((x) => Math.abs(x.c - s) < 0.35 && x.lo - 0.1 < c && x.hi + 0.1 > c);
    for (const w of on) {
      const row = on.filter((o) => Math.abs(o.c - w.c) < 0.25);
      if (row.some((o) => o !== w && o.lo <= w.hi + 0.02 && o.hi > w.hi + 0.02)) continue;
      const next = row.filter((o) => o.lo > w.hi).sort((a, b) => a.lo - b.lo)[0];
      // open between two walls across: that is a corridor or a room, not a gap in a wall
      if (!next || next.lo - w.hi > 2.8 || (tee(w.hi, w.c) && tee(next.lo, next.c))) continue;
      const P = (v, c) => (ax ? [v, c] : [c, v]);
      bar(P(w.hi - 0.05, (w.c + next.c) / 2), P(next.lo + 0.05, (w.c + next.c) / 2), Math.max(0.1, Math.abs(w.c - next.c) + 0.1));
    }
  }
  const flood = (from, id, free = (k) => g[k] === 0) => {
    const st = [from];
    let n = 0;
    g[from] = id;
    while (st.length) {
      const k = st.pop();
      n++;
      const i = k % nx;
      if (i > 0 && free(k - 1)) (g[k - 1] = id), st.push(k - 1);
      if (i < nx - 1 && free(k + 1)) (g[k + 1] = id), st.push(k + 1);
      if (k >= nx && free(k - nx)) (g[k - nx] = id), st.push(k - nx);
      if (k < nx * (ny - 1) && free(k + nx)) (g[k + nx] = id), st.push(k + nx);
    }
    return n;
  };
  flood(0, 1);
  const rooms = new Map();
  let id = 1;
  for (let k = 0; k < g.length; k++) if (g[k] === 0) rooms.set(++id, { id, area: flood(k, id) * c * c, windows: 0, doors: new Map(), outside: 0, stairs: 0 });
  const at = (p) => {
    const i = Math.floor((p[0] - x0) / c);
    const j = Math.floor((p[1] - y0) / c);
    return i < 0 || j < 0 || i >= nx || j >= ny ? 1 : g[j * nx + i];
  };
  for (const s of stairs) if (rooms.has(at(s))) rooms.get(at(s)).stairs++;
  for (const o of plan.openings) {
    const n = [-o.u[1], o.u[0]];
    const look = (k) => {
      for (const s of [0, -0.3, 0.3])
        for (const d of [0.1, 0.2, 0.35]) {
          const r = at([o.c[0] + o.u[0] * s * o.w + n[0] * k * (o.t / 2 + d), o.c[1] + o.u[1] * s * o.w + n[1] * k * (o.t / 2 + d)]);
          if (r > 0) return r;
        }
      return 0;
    };
    const [a, b] = [look(1), look(-1)];
    if (o.kind === 'window') {
      o.between = a !== b && (a === 1 || b === 1);
      if (a === 1 && rooms.has(b)) rooms.get(b).windows++;
      if (b === 1 && rooms.has(a)) rooms.get(a).windows++;
    } else if (a !== b) {
      o.outer = a === 1 || b === 1;
      for (const [p, r] of [[a, b], [b, a]]) {
        if (!rooms.has(p)) continue;
        if (r === 1) rooms.get(p).outside++;
        else if (rooms.has(r)) rooms.get(p).doors.set(r, (rooms.get(p).doors.get(r) || 0) + 1);
      }
    }
  }
  const real = [...rooms.values()].filter((r) => r.area >= 1.2);
  const biggest = Math.max(0, ...real.map((r) => r.area));
  if (biggest < 12) {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const [a, b, d, e] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const poly = [[a, b], [d, b], [d, e], [a, e]];
    return { closed: false, units: [{ name: '01', poly, area: polygonArea(poly) }], cores: [], rooms: [] };
  }
  // each wall is shared down the middle; outer walls belong to the room inside
  const own = Int32Array.from(g);
  let front = [];
  for (let k = 0; k < own.length; k++) if (own[k] > 1) front.push(k);
  for (let d = 0; d < 14 && front.length; d++) {
    const next = [];
    for (const k of front) {
      const i = k % nx;
      for (const o of [i > 0 ? -1 : 0, i < nx - 1 ? 1 : 0, k >= nx ? -nx : 0, k < nx * (ny - 1) ? nx : 0]) {
        if (!o || own[k + o] !== -1) continue;
        own[k + o] = own[k];
        next.push(k + o);
      }
    }
    front = next;
  }
  // metres of outer wall that each room has
  const face = new Map();
  for (let k = nx; k < own.length - nx; k++) if (own[k] > 1 && (g[k - 1] === 1 || g[k + 1] === 1 || g[k - nx] === 1 || g[k + nx] === 1)) face.set(own[k], (face.get(own[k]) || 0) + c);
  const lit = real.some((r) => r.windows);
  // corridor: opens onto at least three rooms, or two when it has no daylight
  for (const r of real) {
    const n = [...r.doors.keys()].length;
    const doors = [...r.doors.values()].reduce((a, b) => a + b, 0);
    // a big dark space with several doors is common area even when all of them lead to one tenant
    r.corridor = (r.stairs === 0 && !r.windows && doors >= 2 && r.area > 40) || (r.stairs === 0 && ((n >= 2 && !r.windows) || (n >= 3 && r.windows <= 2 && widthOf(g, nx, r.id, c) < 3.2)));
  }
  // a big room along the outer wall is let space even if no window was seen
  const day = (r) => (lit && r.windows > 0) || (r.area >= (lit ? 20 : 12) && (face.get(r.id) || 0) >= 3);
  // a big room without daylight in the middle of the floor is the core with its corridor, however many doors were seen
  for (const r of real) if (lit && !r.windows && r.area > 60 && r.doors.size && (face.get(r.id) || 0) < 3) r.corridor = true;
  for (const r of real) r.role = r.corridor ? 'corridor' : day(r) && (!r.stairs || r.area > 60) ? 'unit' : 'dark';
  // small rooms and dark rooms that open only into a unit are part of it
  const sorted = real.filter((r) => !r.corridor).sort((a, b) => a.area - b.area);
  for (const r of sorted) {
    const to = [...r.doors.keys()].map((k) => rooms.get(k)).filter((x) => x && x.area >= 1.2);
    if (!to.length || to.some((x) => x.corridor) || r.outside) continue;
    const host = to.filter((x) => x.role === 'unit' && x.area > r.area).sort((a, b) => b.area - a.area)[0];
    if (host && (r.role === 'dark' || r.area < 40)) r.into = host.id;
  }
  const home = (rid) => {
    let r = rooms.get(rid);
    for (let i = 0; r?.into && i < 6; i++) r = rooms.get(r.into);
    return r;
  };
  const lines = [0, 1].map((ax) => plan.walls.filter((w) => (w.a[0] === w.b[0]) === !!ax).flatMap((w) => [w.a[1 - ax], w.a[1 - ax] - w.t / 2, w.a[1 - ax] + w.t / 2]));
  const outline = (test) => traceOutline(own, nx, ny, test, (i, j) => [x0 + i * c, y0 + j * c], lines);
  const units = [];
  const cores = [];
  for (const r of real) {
    if (r.into) continue;
    if (r.role === 'unit' && r.area >= 9) {
      const poly = outline((k) => k > 1 && home(k)?.id === r.id);
      if (poly) units.push({ poly, area: polygonArea(poly) });
    } else if (r.role === 'dark' && r.area >= 2.5) {
      const poly = outline((k) => k === r.id, true);
      if (poly) cores.push(poly);
    } else if (r.corridor && inkAt) {
      // lifts and stairs drawn as a plain outline standing in the corridor
      const keep = new Map();
      for (let k = 0; k < g.length; k++) {
        if (g[k] !== r.id) continue;
        const p = [x0 + ((k % nx) + 0.5) * c, y0 + (Math.floor(k / nx) + 0.5) * c];
        if (inkAt(p[0], p[1])) {
          keep.set(k, 1);
          g[k] = -2;
        }
      }
      const parts = [];
      for (let k = 0; k < g.length; k++) if (g[k] === r.id) parts.push({ id: ++id, area: flood(k, id, (q) => g[q] === r.id) * c * c });
      parts.sort((a, b) => b.area - a.area);
      const doors = new Set();
      for (const o of plan.openings) if (o.kind === 'door') for (const s of [1, -1]) doors.add(at([o.c[0] - o.u[1] * s * (o.t / 2 + 0.3), o.c[1] + o.u[0] * s * (o.t / 2 + 0.3)]));
      for (const p of parts) {
        if (p.area < 12 || doors.has(p.id)) continue;
        const poly = traceOutline(g, nx, ny, (k) => k === p.id, (i, j) => [x0 + i * c, y0 + j * c], [[], []]);
        if (poly) cores.push(poly);
      }
      for (const p of parts) for (let k = 0; k < g.length; k++) if (g[k] === p.id) g[k] = r.id;
      for (const k of keep.keys()) g[k] = r.id;
    }
  }
  // numbered clockwise from the top left
  const mid = [(Math.min(...pts.map((p) => p[0])) + Math.max(...pts.map((p) => p[0]))) / 2, (Math.min(...pts.map((p) => p[1])) + Math.max(...pts.map((p) => p[1]))) / 2];
  const turnOf = (u) => {
    const n = u.poly.length;
    const m = u.poly.reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n], [0, 0]);
    return (Math.atan2(m[0] - mid[0], m[1] - mid[1]) + Math.PI * 2 + 1.5) % (Math.PI * 2);
  };
  units.sort((a, b) => turnOf(a) - turnOf(b));
  units.forEach((u, i) => (u.name = String(i + 1).padStart(2, '0')));
  return { closed: true, lit, units: units.map(({ name, poly, area }) => ({ name, poly, area })), cores, rooms: real };
}

// typical width of a room: area over half its outline
function widthOf(g, nx, id, c) {
  let n = 0;
  let e = 0;
  for (let k = nx; k < g.length - nx; k++) {
    if (g[k] !== id) continue;
    n++;
    e += (g[k - 1] !== id) + (g[k + 1] !== id) + (g[k - nx] !== id) + (g[k + nx] !== id);
  }
  return e ? ((2 * n) / e) * c * 1 : 0;
}

// Outline of the cells that pass the test, squared up and pulled onto wall lines. A hole of 4 m² or more is
// joined to the outside by a seam, the way a whole-floor unit runs around its core.
function traceOutline(g, nx, ny, test, P, lines) {
  const on = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && test(g[j * nx + i]);
  // directed edges with the inside on the left (y up)
  const next = new Map();
  const put = (a, b) => {
    const k = `${a}`;
    if (!next.has(k)) next.set(k, []);
    next.get(k).push(b);
  };
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      if (!on(i, j)) continue;
      if (!on(i, j - 1)) put([i, j], [i + 1, j]);
      if (!on(i + 1, j)) put([i + 1, j], [i + 1, j + 1]);
      if (!on(i, j + 1)) put([i + 1, j + 1], [i, j + 1]);
      if (!on(i - 1, j)) put([i, j + 1], [i, j]);
    }
  const loops = [];
  for (const [k0, list] of next)
    while (list.length) {
      const start = k0.split(',').map(Number);
      const loop = [start];
      let p = list.pop();
      let guard = 0;
      while (`${p}` !== k0 && guard++ < 1e6) {
        const q = loop.at(-1);
        loop.push(p);
        const L = next.get(`${p}`);
        if (!L?.length) break;
        // at a pinch, turn left to stay with the same region
        let pick = L.length - 1;
        if (L.length > 1) {
          const d = [p[0] - q[0], p[1] - q[1]];
          pick = L.findIndex((r) => d[0] * (r[1] - p[1]) - d[1] * (r[0] - p[0]) > 0);
          if (pick < 0) pick = 0;
        }
        p = L.splice(pick, 1)[0];
      }
      loops.push(loop);
    }
  const area = (L) => L.reduce((s, p, i) => s + p[0] * L[(i + 1) % L.length][1] - p[1] * L[(i + 1) % L.length][0], 0) / 2;
  const cell = Math.abs(P(1, 0)[0] - P(0, 0)[0]);
  const outer = loops.filter((L) => area(L) > 0).sort((a, b) => area(b) - area(a))[0];
  if (!outer) return null;
  const main = squareUp(outer.map(([i, j]) => P(i, j)), lines);
  if (!main || polygonArea(main) < 1) return null;
  const holes = loops
    .filter((L) => area(L) < 0 && -area(L) * cell * cell > 4)
    .map((L) => squareUp(L.map(([i, j]) => P(i, j)), lines))
    .filter((h) => h && pointInPolygon(h[0], main));
  let poly = main;
  for (const h of holes.sort((a, b) => polygonArea(b) - polygonArea(a)).slice(0, 1)) poly = seam(poly, h) || poly;
  return poly.map((p) => p.map((v) => Math.round(v * 1000) / 1000));
}

// Staircase outline -> straight sides along x and y, on a wall line where one is within reach.
function squareUp(loop, lines) {
  const n = loop.length;
  // runs of one direction
  let sides = [];
  for (let i = 0; i < n; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % n];
    const v = Math.abs(b[0] - a[0]) < 1e-9 ? 1 : 0;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const s = sides.at(-1);
    if (s && s.v === v && Math.abs(s.at - a[1 - v]) < 1e-9) s.L += L;
    else sides.push({ v, at: a[1 - v], L });
  }
  if (sides.length > 1 && sides[0].v === sides.at(-1).v && Math.abs(sides[0].at - sides.at(-1).at) < 1e-9) sides[0].L += sides.pop().L;
  // drop short jogs, shortest first: the two neighbours become one side
  for (;;) {
    if (sides.length <= 4) break;
    let k = -1;
    sides.forEach((s, i) => (k < 0 || s.L < sides[k].L) && (k = i));
    if (sides[k].L > 0.32) break;
    const p = sides[(k - 1 + sides.length) % sides.length];
    const q = sides[(k + 1) % sides.length];
    const one = { v: p.v, at: (p.at * p.L + q.at * q.L) / (p.L + q.L), L: p.L + q.L };
    // keep the place of the longer one: a jog is an error, not a slope
    one.at = p.L > q.L ? p.at : q.at;
    const rest = sides.filter((s) => s !== sides[k] && s !== p && s !== q);
    const i = sides.indexOf(p);
    const before = sides.slice(0, i).filter((s) => rest.includes(s));
    sides = [...before, one, ...rest.filter((s) => !before.includes(s))];
  }
  for (const s of sides) {
    let best = null;
    for (const v of lines[s.v]) if (Math.abs(v - s.at) < 0.13 && (best == null || Math.abs(v - s.at) < Math.abs(best - s.at))) best = v;
    if (best != null) s.at = best;
  }
  const out = [];
  for (let i = 0; i < sides.length; i++) {
    const a = sides[i];
    const b = sides[(i + 1) % sides.length];
    if (a.v === b.v) continue;
    out.push(a.v ? [a.at, b.at] : [b.at, a.at]);
  }
  return out.length >= 4 ? out : null;
}

function seam(outer, hole) {
  // straight up from the middle of the hole's highest side
  let top = 0;
  const H = hole;
  for (let i = 0; i < H.length; i++) if (H[i][1] + H[(i + 1) % H.length][1] > H[top][1] + H[(top + 1) % H.length][1]) top = i;
  const a = H[top];
  const b = H[(top + 1) % H.length];
  const x = (a[0] + b[0]) / 2;
  let hit = null;
  outer.forEach((p, i) => {
    const q = outer[(i + 1) % outer.length];
    if (Math.abs(p[1] - q[1]) > 1e-6 || (p[0] - x) * (q[0] - x) > 0 || p[1] < a[1]) return;
    if (!hit || p[1] < hit.y) hit = { i, y: p[1] };
  });
  if (!hit) return null;
  const P = [x, hit.y];
  const Q = [x, a[1]];
  // outer runs one way round, the hole the other: walk out, across, round the hole and back
  const ring = [];
  for (let k = 1; k <= H.length; k++) ring.push(H[(top + k) % H.length]);
  const sign = (L) => L.reduce((s, p, i) => s + p[0] * L[(i + 1) % L.length][1] - p[1] * L[(i + 1) % L.length][0], 0);
  const walk = sign(outer) * sign(H) < 0 ? ring : [...ring].reverse();
  const rest = [];
  for (let k = 1; k <= outer.length; k++) rest.push(outer[(hit.i + k) % outer.length]);
  return [P, Q, ...walk, Q, P, ...rest];
}
