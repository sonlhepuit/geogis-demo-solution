import proj4 from 'proj4';

// ---------- Web Mercator ----------
const R = 6378137;
export const toMerc = ([lon, lat]) => [(R * lon * Math.PI) / 180, R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))];
export const fromMerc = ([x, y]) => [(x / R) * (180 / Math.PI), (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI)];
// Mercator metres → ground metres at a latitude
export const groundScale = (lat) => Math.cos((lat * Math.PI) / 180);

// ---------- VN-2000 ----------
// Common 7-parameter shift VN-2000 → WGS84 and 3° TM zones (k = 0.9999).
const TOWGS84 = '-191.90441429,-39.30318279,-111.45032835,-0.00928836,0.01975479,-0.00427372,0.252906278';
export const VN2000_PROVINCES = [
  { name: 'Hà Nội', lon0: 105 },
  { name: 'TP. Hồ Chí Minh', lon0: 105.75 },
  { name: 'Hải Phòng', lon0: 105.75 },
  { name: 'Đà Nẵng', lon0: 107.75 },
  { name: 'Cần Thơ', lon0: 105 },
  { name: 'Quảng Ninh', lon0: 107.75 },
];
const vnDef = (lon0) =>
  `+proj=tmerc +lat_0=0 +lon_0=${lon0} +k=0.9999 +x_0=500000 +y_0=0 +ellps=WGS84 +towgs84=${TOWGS84} +units=m +no_defs`;
// VN-2000 X is northing, Y is easting (Vietnamese survey convention).
export const vn2000ToLonLat = (X, Y, lon0) => proj4(vnDef(lon0), 'WGS84', [Y, X]);
export const lonLatToVn2000 = ([lon, lat], lon0) => {
  const [e, n] = proj4('WGS84', vnDef(lon0), [lon, lat]);
  return { X: n, Y: e };
};
export const formatLon0 = (lon0) => `${Math.floor(lon0)}°${String(Math.round((lon0 % 1) * 60)).padStart(2, '0')}′`;

// ---------- Least squares ----------
function solve(A, b) {
  // normal equations (AᵀA)x = Aᵀb, Gaussian elimination with partial pivoting
  const n = A[0].length;
  const M = Array.from({ length: n }, () => new Array(n + 1).fill(0));
  for (let r = 0; r < A.length; r++)
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) M[i][j] += A[r][i] * A[r][j];
      M[i][n] += A[r][i] * b[r];
    }
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) return null;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/**
 * Fits image pixels (u right, v down) → Web Mercator metres.
 * Returns {A,B,C,D,E,F}: X = A·u + B·v + C, Y = D·u + E·v + F
 */
export function fitTransform(gcps, method) {
  // normalise for numerical stability
  const n = gcps.length;
  const mu = gcps.reduce((s, g) => [s[0] + g.px[0] / n, s[1] + g.px[1] / n], [0, 0]);
  const mm = gcps.reduce((s, g) => [s[0] + g.merc[0] / n, s[1] + g.merc[1] / n], [0, 0]);
  const P = gcps.map((g) => [g.px[0] - mu[0], g.px[1] - mu[1]]);
  const Q = gcps.map((g) => [g.merc[0] - mm[0], g.merc[1] - mm[1]]);
  let T;
  if (method === 'helmert') {
    if (n < 2) return null;
    // X = a u + b v ; Y = b u − a v  (v down, Y up → reflected similarity)
    const A = [];
    const b = [];
    P.forEach(([u, v], i) => {
      A.push([u, v]);
      b.push(Q[i][0]);
      A.push([-v, u]);
      b.push(Q[i][1]);
    });
    const x = solve(A, b);
    if (!x) return null;
    T = { A: x[0], B: x[1], D: x[1], E: -x[0] };
  } else {
    if (n < 3) return null;
    const A = P.map(([u, v]) => [u, v]);
    const x1 = solve(A, Q.map((q) => q[0]));
    const x2 = solve(A, Q.map((q) => q[1]));
    if (!x1 || !x2) return null;
    T = { A: x1[0], B: x1[1], D: x2[0], E: x2[1] };
  }
  T.C = mm[0] - T.A * mu[0] - T.B * mu[1];
  T.F = mm[1] - T.D * mu[0] - T.E * mu[1];
  return T;
}

export const apply = (T, [u, v]) => [T.A * u + T.B * v + T.C, T.D * u + T.E * v + T.F];

export function residuals(T, gcps) {
  const res = gcps.map((g) => {
    const [x, y] = apply(T, g.px);
    const k = groundScale(g.lonlat[1]);
    return Math.hypot(x - g.merc[0], y - g.merc[1]) * k;
  });
  const rms = Math.sqrt(res.reduce((s, r) => s + r * r, 0) / (res.length || 1));
  return { res, rms };
}

// Ground size of one image pixel (m)
export const pixelSize = (T, lat) => Math.sqrt(Math.abs(T.A * T.E - T.B * T.D)) * groundScale(lat);

// ---------- Geometry helpers for digitising ----------
export function lengthM(coords) {
  let s = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = toMerc(coords[i - 1]);
    const b = toMerc(coords[i]);
    s += Math.hypot(b[0] - a[0], b[1] - a[1]) * groundScale((coords[i][1] + coords[i - 1][1]) / 2);
  }
  return s;
}
export function areaM2(ring) {
  const pts = ring.map(toMerc);
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  const lat = ring.reduce((t, c) => t + c[1], 0) / ring.length;
  return (Math.abs(s) / 2) * groundScale(lat) ** 2;
}
