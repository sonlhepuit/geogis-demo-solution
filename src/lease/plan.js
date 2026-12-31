// Leasing Twin: 2D floor plan (DXF) -> 3D-ready plan model.
// Pure logic, no DOM: runs in the browser and in Node (scripts/test-lease.mjs).
//
// Pipeline: parseDxf (text -> entities, blocks, units) -> guessLayerKinds (layer -> role)
// -> recognizePlan (wall line pairs, door/window openings, columns, core, leasable areas, north)
// -> analyzeUnit (orientation, sun, capacity) for the leasing viewer.

export const SITE = { lat: 21.0285, lon: 105.8048, tz: 7, label: 'Hà Nội (vị trí mô phỏng)' };
export const KINDS = [
  ['ignore', 'Bỏ qua'],
  ['wall', 'Tường'],
  ['door', 'Cửa đi'],
  ['window', 'Cửa sổ'],
  ['column', 'Cột'],
  ['core', 'Lõi thang / kỹ thuật'],
  ['area', 'Ranh giới ô / phòng'],
  ['balcony', 'Ban công, lô gia'],
  ['text', 'Chữ, tên phòng'],
];

const RAD = Math.PI / 180;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const len = (a) => Math.hypot(a[0], a[1]);
const norm = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l];
};
const rot = (p, deg) => {
  const c = Math.cos(deg * RAD);
  const s = Math.sin(deg * RAD);
  return [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
};

// ---------------------------------------------------------------- geometry helpers
export function polygonArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

export function polygonCentroid(poly) {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const f = p[0] * q[1] - q[0] * p[1];
    a += f;
    cx += (p[0] + q[0]) * f;
    cy += (p[1] + q[1]) * f;
  }
  if (Math.abs(a) < 1e-9) return poly.reduce((s, p) => [s[0] + p[0] / poly.length, s[1] + p[1] / poly.length], [0, 0]);
  return [cx / (3 * a), cy / (3 * a)];
}

export function pointInPolygon(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Edges of an outline. A unit that runs all the way round the core is one polygon with a seam, a line
// walked once each way: that line is not a real edge, so it is left out.
export function outlineEdges(poly) {
  const E = poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);
  const same = (a, b) => Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;
  return E.filter(([a, b]) => !E.some(([c, d]) => same(a, d) && same(b, c)));
}

// Point inside the polygon used for labels: centroid if inside, otherwise the best grid sample.
export function labelPoint(poly) {
  const c = polygonCentroid(poly);
  if (pointInPolygon(c, poly)) return c;
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  let best = c;
  let bestD = -1;
  for (let i = 1; i < 12; i++)
    for (let j = 1; j < 12; j++) {
      const p = [Math.min(...xs) + ((Math.max(...xs) - Math.min(...xs)) * i) / 12, Math.min(...ys) + ((Math.max(...ys) - Math.min(...ys)) * j) / 12];
      if (!pointInPolygon(p, poly)) continue;
      const d = Math.min(...poly.map((q, k) => distToSeg(p, q, poly[(k + 1) % poly.length])));
      if (d > bestD) [best, bestD] = [p, d];
    }
  return best;
}

export function distToSeg(p, a, b) {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1)));
  return len(sub(p, add(a, mul(ab, t))));
}

// ---------------------------------------------------------------- orientation & sun
const COMPASS = ['Bắc', 'Đông Bắc', 'Đông', 'Đông Nam', 'Nam', 'Tây Nam', 'Tây', 'Tây Bắc'];
export const compass8 = (deg) => COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

// Bearing of a drawing direction (clockwise from drawing +Y), then corrected to true north.
// northDeg: where true north points in the drawing, clockwise from +Y.
export const drawingBearing = (v) => ((Math.atan2(v[0], v[1]) / RAD) % 360 + 360) % 360;
export const trueBearing = (v, northDeg) => ((drawingBearing(v) - northDeg) % 360 + 360) % 360;

// Solar position (low-precision almanac, about 0.5° accuracy, enough for a leasing viewer).
// Returns azimuth clockwise from true north and elevation, both in degrees.
export function sunPosition(date, lat = SITE.lat, lon = SITE.lon) {
  const d = date.getTime() / 86400000 + 2440587.5 - 2451545.0;
  const g = (357.529 + 0.98560028 * d) * RAD;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (((18.697374558 + 24.06570982441908 * d) % 24) + 24) % 24;
  const H = (gmst * 15 + lon) * RAD - ra;
  const phi = lat * RAD;
  const el = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(H));
  return { az: ((az / RAD) % 360 + 360) % 360, el: el / RAD };
}

// Local wall-clock time at the site -> Date.
export function siteDate(isoDay, hour, tz = SITE.tz) {
  const [y, m, d] = isoDay.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0) + (hour - tz) * 3600000);
}

// ---------------------------------------------------------------- DXF writer (sample drawings)
// R12 ASCII DXF, millimetres ($INSUNITS 4), the way most Vietnamese architectural sets are drawn.
class DxfWriter {
  constructor(scale = 1000) {
    this.k = scale;
    this.out = [];
  }
  g(code, v) {
    this.out.push(String(code), typeof v === 'number' ? String(+v.toFixed(4)) : String(v));
  }
  xy(p, c = 10) {
    this.g(c, p[0] * this.k);
    this.g(c + 10, p[1] * this.k);
  }
  line(layer, a, b) {
    this.g(0, 'LINE');
    this.g(8, layer);
    this.xy(a, 10);
    this.xy(b, 11);
  }
  poly(layer, pts, closed = true) {
    this.g(0, 'POLYLINE');
    this.g(8, layer);
    this.g(66, 1);
    this.g(70, closed ? 1 : 0);
    for (const p of pts) {
      this.g(0, 'VERTEX');
      this.g(8, layer);
      this.xy(p);
    }
    this.g(0, 'SEQEND');
  }
  arc(layer, c, r, a0, a1) {
    this.g(0, 'ARC');
    this.g(8, layer);
    this.xy(c);
    this.g(40, r * this.k);
    this.g(50, a0);
    this.g(51, a1);
  }
  insert(layer, name, p, rotDeg = 0) {
    this.g(0, 'INSERT');
    this.g(8, layer);
    this.g(2, name);
    this.xy(p);
    this.g(41, 1);
    this.g(42, 1);
    this.g(50, rotDeg);
  }
  text(layer, p, h, s) {
    this.g(0, 'TEXT');
    this.g(8, layer);
    this.xy(p);
    this.g(40, h * this.k);
    this.g(1, s);
  }
}

// Sample office tower floor, 42 x 24 m, central core with a corridor ring.
// type 'A': 6 small units, type 'B': 2 large units, type 'C': one tenant on the whole floor. Synthetic data made for this demo.
export function samplePlanSpec(type = 'A') {
  const W = 42;
  const H = 24;
  const ext = 0.3;
  const part = 0.15;
  const walls = []; // centre lines {a, b, t}
  const doors = []; // {block, p (jamb insert point), rot}
  const windows = [];
  const areas = [];
  const texts = [];
  const rooms = [];
  const w = (a, b, t = part) => walls.push({ a, b, t });

  // exterior (centre line inset by half thickness)
  const e = ext / 2;
  w([0, e], [W, e], ext);
  w([0, H - e], [W, H - e], ext);
  w([e, 0], [e, H], ext);
  w([W - e, 0], [W - e, H], ext);

  // corridor ring around the core [15,27] x [8,16]
  const R = { x0: 13.2, x1: 28.8, y0: 6.2, y1: 17.8 };
  if (type === 'A') {
    w([R.x0, ext], [R.x0, H - ext]);
    w([R.x1, ext], [R.x1, H - ext]);
    w([ext, 12], [R.x0, 12]);
    w([R.x1, 12], [W - ext, 12]);
  } else {
    w([R.x0, R.y0], [R.x0, R.y1]);
    w([R.x1, R.y0], [R.x1, R.y1]);
    if (type === 'B') {
      w([21, ext], [21, R.y0]);
      w([21, R.y1], [21, H - ext]);
    }
  }
  w([R.x0, R.y0], [R.x1, R.y0]);
  w([R.x0, R.y1], [R.x1, R.y1]);

  const dbl = 1.2;
  if (type === 'A') {
    doors.push({ block: 'DOOR_D12', p: [R.x0, 15 - dbl / 2], rot: 90 });
    doors.push({ block: 'DOOR_D12', p: [R.x0, 9 - dbl / 2], rot: 90 });
    doors.push({ block: 'DOOR_D12', p: [R.x1, 15 + dbl / 2], rot: -90 });
    doors.push({ block: 'DOOR_D12', p: [R.x1, 9 + dbl / 2], rot: -90 });
    doors.push({ block: 'DOOR_D12', p: [21 - dbl / 2, R.y1], rot: 0 });
    doors.push({ block: 'DOOR_D12', p: [21 + dbl / 2, R.y0], rot: 180 });
    // meeting rooms
    w([5, ext], [5, 4.5]);
    w([ext, 4.5], [5, 4.5]);
    doors.push({ block: 'DOOR_S09', p: [5, 2.05], rot: 90 });
    rooms.push({ name: 'Phòng họp', p: [2.6, 2.4] });
    w([37, 19.5], [37, H - ext]);
    w([37, 19.5], [W - ext, 19.5]);
    doors.push({ block: 'DOOR_S09', p: [38.55, 19.5], rot: 0 });
    rooms.push({ name: 'Phòng họp', p: [39.4, 21.6] });
    const U = [
      ['01', [[0, 12], [R.x0, 12], [R.x0, H], [0, H]]],
      ['02', [[R.x0, R.y1], [R.x1, R.y1], [R.x1, H], [R.x0, H]]],
      ['03', [[R.x1, 12], [W, 12], [W, H], [R.x1, H]]],
      ['04', [[R.x1, 0], [W, 0], [W, 12], [R.x1, 12]]],
      ['05', [[R.x0, 0], [R.x1, 0], [R.x1, R.y0], [R.x0, R.y0]]],
      ['06', [[0, 0], [R.x0, 0], [R.x0, 12], [0, 12]]],
    ];
    for (const [n, poly] of U) areas.push({ name: n, poly });
  } else {
    doors.push({ block: 'DOOR_D12', p: [R.x0, 12 - dbl / 2], rot: 90 });
    doors.push({ block: 'DOOR_D12', p: [R.x1, 12 + dbl / 2], rot: -90 });
    if (type === 'B') {
      w([6, 18], [6, H - ext]);
      w([ext, 18], [6, 18]);
      doors.push({ block: 'DOOR_S09', p: [2.55, 18], rot: 0 });
      rooms.push({ name: 'Phòng họp', p: [3.1, 21] });
      w([36, ext], [36, 6]);
      w([36, 6], [W - ext, 6]);
      doors.push({ block: 'DOOR_S09', p: [36, 3.45], rot: -90 });
      rooms.push({ name: 'P. Giám đốc', p: [39, 3] });
    }
    // whole floor: the outline runs around the corridor ring and closes on itself at x = 21
    if (type === 'C') areas.push({ name: '01', poly: [[0, 0], [W, 0], [W, H], [21, H], [21, R.y1], [R.x1, R.y1], [R.x1, R.y0], [R.x0, R.y0], [R.x0, R.y1], [21, R.y1], [21, H], [0, H]] });
    else areas.push({ name: '01', poly: [[0, 0], [21, 0], [21, R.y0], [R.x0, R.y0], [R.x0, R.y1], [21, R.y1], [21, H], [0, H]] });
    if (type === 'B') areas.push({ name: '02', poly: [[21, 0], [W, 0], [W, H], [21, H], [21, R.y1], [R.x1, R.y1], [R.x1, R.y0], [21, R.y0]] });
  }

  // columns on an 8.4 m x 11.4 m grid, inset from the facade
  const cx = [0.6, 8.4, 16.8, 25.2, 33.6, 41.4];
  const cols = [];
  for (const x of cx) cols.push([x, 0.6], [x, 23.4]);
  cols.push([0.6, 12], [41.4, 12], [8.4, 12], [33.6, 12]);

  // windows: 1.8 m panels in every structural bay
  const ww = 1.8;
  for (let i = 0; i < cx.length - 1; i++) {
    for (const f of [0.3, 0.7]) {
      const c = cx[i] + (cx[i + 1] - cx[i]) * f;
      windows.push({ block: 'WIN_18', p: [c - ww / 2, e], rot: 0 });
      windows.push({ block: 'WIN_18', p: [c - ww / 2, H - e], rot: 0 });
    }
  }
  for (const [y0, y1] of [[0.6, 12], [12, 23.4]]) {
    for (const f of [0.2, 0.5, 0.8]) {
      const c = y0 + (y1 - y0) * f;
      windows.push({ block: 'WIN_18', p: [e, c - ww / 2], rot: 90 });
      windows.push({ block: 'WIN_18', p: [W - e, c - ww / 2], rot: 90 });
    }
  }

  texts.push({ p: [17.2, 12], s: 'LÕI THANG MÁY - WC', h: 0.45 });
  texts.push({ p: [14.0, 6.9], s: 'HÀNH LANG', h: 0.3 });
  return { type, W, H, walls, doors, windows, areas, rooms, texts, cols, core: [[15, 8], [27, 8], [27, 16], [15, 16]], north: -25 };
}

const DOOR_W = { DOOR_D12: 1.2, DOOR_S09: 0.9, DOOR_SL18: 1.8 };

// `type`: one of the letters above, or a drawing description of the same shape (towers.js)
export function sampleDxf(type = 'A') {
  const s = typeof type === 'string' ? samplePlanSpec(type) : type;
  const d = new DxfWriter(1000);
  d.g(0, 'SECTION');
  d.g(2, 'HEADER');
  d.g(9, '$ACADVER');
  d.g(1, 'AC1009');
  d.g(9, '$INSUNITS');
  d.g(70, 4);
  d.g(0, 'ENDSEC');

  d.g(0, 'SECTION');
  d.g(2, 'BLOCKS');
  const block = (name, draw) => {
    d.g(0, 'BLOCK');
    d.g(8, '0');
    d.g(2, name);
    d.g(70, 0);
    d.xy([0, 0]);
    d.g(3, name);
    draw();
    d.g(0, 'ENDBLK');
    d.g(8, '0');
  };
  block('DOOR_S09', () => {
    d.line('0', [0, 0], [0, 0.9]);
    d.arc('0', [0, 0], 0.9, 0, 90);
  });
  block('DOOR_D12', () => {
    d.line('0', [0, 0], [0, 0.6]);
    d.line('0', [1.2, 0], [1.2, 0.6]);
    d.arc('0', [0, 0], 0.6, 0, 90);
    d.arc('0', [1.2, 0], 0.6, 90, 180);
  });
  block('DOOR_SL18', () => {
    // sliding: two leaves side by side on their own rails
    d.line('0', [0, -0.04], [0.95, -0.04]);
    d.line('0', [0.85, 0.04], [1.8, 0.04]);
    d.line('0', [0, -0.04], [0, 0.04]);
    d.line('0', [1.8, -0.04], [1.8, 0.04]);
  });
  block('WIN_18', () => {
    for (const y of [-0.15, -0.03, 0.03, 0.15]) d.line('0', [0, y], [1.8, y]);
    d.line('0', [0, -0.15], [0, 0.15]);
    d.line('0', [1.8, -0.15], [1.8, 0.15]);
  });
  block('NORTH', () => {
    d.line('0', [0, -1.2], [0, 1.6]);
    d.poly('0', [[-0.5, 0.4], [0, 1.6], [0.5, 0.4]]);
    d.text('0', [-0.25, 1.9], 0.6, 'N');
  });
  d.g(0, 'ENDSEC');

  d.g(0, 'SECTION');
  d.g(2, 'ENTITIES');

  // walls: two face lines per wall, broken at openings, with jamb caps (as drawn in CAD)
  const openings = [
    ...s.doors.map((o) => ({ ...o, w: DOOR_W[o.block] })),
    ...s.windows.map((o) => ({ ...o, w: 1.8 })),
  ].map((o) => {
    const u = rot([1, 0], o.rot);
    return { a: o.p, b: add(o.p, mul(u, o.w)) };
  });
  for (const wall of s.walls) {
    const u = norm(sub(wall.b, wall.a));
    const L = len(sub(wall.b, wall.a));
    const n = [-u[1], u[0]];
    const cuts = [];
    for (const o of openings) {
      const ou = norm(sub(o.b, o.a));
      if (Math.abs(cross(u, ou)) > 0.01) continue;
      if (Math.abs(dot(sub(o.a, wall.a), n)) > 0.05) continue;
      const t0 = dot(sub(o.a, wall.a), u);
      const t1 = dot(sub(o.b, wall.a), u);
      cuts.push([Math.min(t0, t1), Math.max(t0, t1)]);
    }
    cuts.sort((p, q) => p[0] - q[0]);
    let t = 0;
    const pieces = [];
    for (const [c0, c1] of cuts) {
      if (c1 <= 0 || c0 >= L) continue;
      if (c0 > t) pieces.push([t, c0]);
      t = Math.max(t, c1);
    }
    if (t < L) pieces.push([t, L]);
    for (const [t0, t1] of pieces) {
      for (const side of [-1, 1]) {
        const off = mul(n, (side * wall.t) / 2);
        d.line('A-WALL', add(add(wall.a, mul(u, t0)), off), add(add(wall.a, mul(u, t1)), off));
      }
      for (const tt of [t0, t1]) {
        if (tt <= 0.001 || tt >= L - 0.001) continue;
        const p = add(wall.a, mul(u, tt));
        d.line('A-WALL', add(p, mul(n, -wall.t / 2)), add(p, mul(n, wall.t / 2)));
      }
    }
  }
  for (const o of s.doors) d.insert('A-DOOR', o.block, o.p, o.rot);
  for (const o of s.windows) d.insert('A-GLAZ', o.block, o.p, o.rot);
  for (const c of s.cols) d.poly('S-COLS', [[c[0] - 0.3, c[1] - 0.3], [c[0] + 0.3, c[1] - 0.3], [c[0] + 0.3, c[1] + 0.3], [c[0] - 0.3, c[1] + 0.3]]);
  d.poly('A-CORE', s.core);
  for (const b of s.balconies || []) d.poly('A-BALC', b);
  for (const a of s.areas) {
    d.poly('A-AREA', a.poly);
    const lp = labelPoint(a.poly);
    d.text('A-AREA-IDEN', [lp[0] - 0.4, lp[1]], 0.6, a.name);
  }
  for (const r of s.rooms) d.text('A-ANNO', [r.p[0] - 1, r.p[1]], 0.3, r.name);
  for (const t of s.texts) d.text('A-ANNO', t.p, t.h, t.s);
  d.insert('A-ANNO', 'NORTH', [s.W + 4, s.H - 3], s.north);
  d.text('A-ANNO', [0, -2.2], 0.6, `MAT BANG TANG DIEN HINH - KIEU ${s.type} (BAN VE MO PHONG)`);
  d.g(0, 'ENDSEC');
  d.g(0, 'EOF');
  return d.out.join('\n') + '\n';
}

// ---------------------------------------------------------------- DXF reader
const UNIT_SCALE = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1 };

function cleanMText(s) {
  return s
    .replace(/\\P/g, ' ')
    .replace(/\\[A-Za-z][^;\\{}]*;/g, '')
    .replace(/[{}]/g, '')
    .replace(/\\~/g, ' ')
    .replace(/%%[cdp]/gi, '')
    .trim();
}

function toEntity(type, g) {
  const num = (c, d = 0) => {
    const v = g.find((x) => x[0] === c);
    return v ? parseFloat(v[1]) : d;
  };
  const str = (c, d = '') => g.find((x) => x[0] === c)?.[1] ?? d;
  const layer = str(8, '0');
  switch (type) {
    case 'LINE':
      return { type, layer, a: [num(10), num(20)], b: [num(11), num(21)] };
    case 'LWPOLYLINE': {
      const pts = [];
      for (let i = 0; i < g.length; i++) if (g[i][0] === 10) pts.push([parseFloat(g[i][1]), parseFloat(g[i + 1]?.[0] === 20 ? g[i + 1][1] : 0)]);
      return { type: 'POLY', layer, pts, closed: (num(70) & 1) === 1 };
    }
    case 'ARC':
      return { type, layer, c: [num(10), num(20)], r: num(40), a0: num(50), a1: num(51) };
    case 'CIRCLE':
      return { type, layer, c: [num(10), num(20)], r: num(40) };
    case 'INSERT':
      return { type, layer, name: str(2), p: [num(10), num(20)], sx: num(41, 1), sy: num(42, 1), rot: num(50) };
    case 'TEXT':
      return { type: 'TEXT', layer, p: [num(10), num(20)], h: num(40), text: str(1) };
    case 'MTEXT':
      return { type: 'TEXT', layer, p: [num(10), num(20)], h: num(40), text: cleanMText(g.filter((x) => x[0] === 3 || x[0] === 1).map((x) => x[1]).join('')) };
    default:
      return null;
  }
}

export function parseDxf(text) {
  const raw = text.split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const code = parseInt(raw[i].trim(), 10);
    if (Number.isNaN(code)) {
      i -= 1; // resync on stray lines
      continue;
    }
    const v = raw[i + 1].trim();
    pairs.push([code, v.includes('\\U+') ? v.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) : v]);
  }
  const doc = { insunits: 0, blocks: new Map(), entities: [], unsupported: {} };
  let section = null;
  let i = 0;
  let block = null;
  let poly = null;
  const readGroups = () => {
    const g = [];
    i++;
    while (i < pairs.length && pairs[i][0] !== 0) g.push(pairs[i++]);
    return g;
  };
  while (i < pairs.length) {
    const [code, val] = pairs[i];
    if (code !== 0) {
      i++;
      continue;
    }
    if (val === 'SECTION') {
      const g = readGroups();
      section = g.find((x) => x[0] === 2)?.[1];
      if (section === 'HEADER') {
        const k = g.findIndex((x) => x[0] === 9 && x[1] === '$INSUNITS');
        if (k >= 0 && g[k + 1]) doc.insunits = parseInt(g[k + 1][1], 10) || 0;
        // scan header variables until ENDSEC
        while (i < pairs.length && !(pairs[i][0] === 0 && pairs[i][1] === 'ENDSEC')) {
          if (pairs[i][0] === 9 && pairs[i][1] === '$INSUNITS' && pairs[i + 1]) doc.insunits = parseInt(pairs[i + 1][1], 10) || 0;
          i++;
        }
      }
      continue;
    }
    if (val === 'ENDSEC' || val === 'EOF') {
      section = null;
      i++;
      continue;
    }
    if (section !== 'ENTITIES' && section !== 'BLOCKS') {
      i++;
      continue;
    }
    const g = readGroups();
    const target = section === 'BLOCKS' ? block?.entities : doc.entities;
    if (val === 'BLOCK') {
      block = { name: g.find((x) => x[0] === 2)?.[1] ?? '', base: [parseFloat(g.find((x) => x[0] === 10)?.[1] ?? 0), parseFloat(g.find((x) => x[0] === 20)?.[1] ?? 0)], entities: [] };
      continue;
    }
    if (val === 'ENDBLK') {
      if (block) doc.blocks.set(block.name, block);
      block = null;
      continue;
    }
    if (val === 'POLYLINE') {
      poly = { type: 'POLY', layer: g.find((x) => x[0] === 8)?.[1] ?? '0', pts: [], closed: (parseInt(g.find((x) => x[0] === 70)?.[1] ?? '0', 10) & 1) === 1 };
      continue;
    }
    if (val === 'VERTEX') {
      if (poly) poly.pts.push([parseFloat(g.find((x) => x[0] === 10)?.[1] ?? 0), parseFloat(g.find((x) => x[0] === 20)?.[1] ?? 0)]);
      continue;
    }
    if (val === 'SEQEND') {
      if (poly && target) target.push(poly);
      poly = null;
      continue;
    }
    const e = toEntity(val, g);
    if (e && target) target.push(e);
    else if (!e && section === 'ENTITIES') doc.unsupported[val] = (doc.unsupported[val] || 0) + 1;
  }
  return doc;
}

// A container block holds geometry on named layers (a whole plan, an xref bound as a block).
// A symbol block (door, window, furniture) is drawn on layer 0 and takes the insert's layer.
const isContainer = (b) => !!b && b.entities.some((e) => e.layer !== '0');
const isNorthName = (name) => /NORTH|N-ARROW|MUI TEN BAC|HUONG BAC|^BAC$/.test(deaccent(name));

// Flatten nested blocks (except door/window/north symbols) into world-space entities.
function explode(doc, symbolLayers, { containersOnly = false } = {}) {
  const out = [];
  const walk = (ents, xf, depth, parentLayer) => {
    for (const e of ents) {
      const layer = e.layer === '0' && parentLayer ? parentLayer : e.layer;
      if (e.type === 'INSERT') {
        const b = doc.blocks.get(e.name);
        const world = { ...e, layer, p: xf.pt(e.p), rot: e.rot + xf.rot, sx: e.sx * xf.s, sy: e.sy * xf.s };
        if (!b || depth > 4 || symbolLayers.has(layer) || isNorthName(e.name) || (containersOnly && !isContainer(b))) {
          out.push(world);
          continue;
        }
        const inner = {
          pt: (p) => xf.pt(add(e.p, rot([(p[0] - b.base[0]) * e.sx, (p[1] - b.base[1]) * e.sy], e.rot))),
          rot: xf.rot + e.rot,
          s: xf.s * Math.abs(e.sx),
        };
        walk(b.entities, inner, depth + 1, layer);
        continue;
      }
      if (e.type === 'LINE') out.push({ ...e, layer, a: xf.pt(e.a), b: xf.pt(e.b) });
      else if (e.type === 'POLY') out.push({ ...e, layer, pts: e.pts.map(xf.pt) });
      else if (e.type === 'TEXT') out.push({ ...e, layer, p: xf.pt(e.p), h: e.h * xf.s });
      else if (e.type === 'CIRCLE' || e.type === 'ARC') out.push({ ...e, layer, c: xf.pt(e.c), r: e.r * xf.s });
    }
  };
  walk(doc.entities, { pt: (p) => p, rot: 0, s: 1 }, 0, null);
  return out;
}

const deaccent = (s) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toUpperCase();

// Per-layer statistics plus a guessed role for each layer.
export function layerSummary(doc) {
  const layers = new Map();
  const bump = (e) => {
    if (!layers.has(e.layer)) layers.set(e.layer, { name: e.layer, LINE: 0, POLY: 0, INSERT: 0, TEXT: 0, ARC: 0, CIRCLE: 0, blocks: new Set() });
    const L = layers.get(e.layer);
    L[e.type] = (L[e.type] || 0) + 1;
    if (e.type === 'INSERT') L.blocks.add(e.name);
  };
  explode(doc, new Set(), { containersOnly: true }).forEach(bump);
  for (const L of layers.values()) L.kind = guessKind(L);
  return [...layers.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function guessKind(L) {
  const n = deaccent(L.name);
  const blocks = deaccent([...(L.blocks || [])].join(' '));
  if (/VACH|PARTITION/.test(n)) return 'wall';
  if (/GLAZ|WIN|CUA[ _-]?SO|WINDOW|KINH/.test(n) || (L.INSERT && /WIN|CUASO|CUA_SO/.test(blocks))) return 'window';
  if (/DOOR|CUA[ _-]?DI|^CUA$/.test(n) || (L.INSERT && /DOOR|CUADI|CUA_DI/.test(blocks))) return 'door';
  if (/WALL|TUONG/.test(n)) return 'wall';
  if (/BALC|BAN[ _-]?CONG|LO[ _-]?GIA|LOGGIA|TERRACE/.test(n)) return 'balcony';
  if (/COL|COT/.test(n)) return 'column';
  if (/CORE|LOI|STAIR|LIFT|THANG|ELEV/.test(n)) return 'core';
  if (/IDEN|TEXT|ANNO|CHU|TEN|LABEL/.test(n)) return 'text';
  if (/AREA|ROOM|UNIT|PHONG|SPACE|O[ _-]?THUE|RANH/.test(n)) return 'area';
  return 'ignore';
}

function detectScale(doc, ents) {
  if (UNIT_SCALE[doc.insunits]) return { scale: UNIT_SCALE[doc.insunits], source: `$INSUNITS = ${doc.insunits}` };
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const e of ents) {
    for (const p of e.type === 'LINE' ? [e.a, e.b] : e.type === 'POLY' ? e.pts : []) {
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]);
      maxY = Math.max(maxY, p[1]);
    }
  }
  const span = Math.max(maxX - minX, maxY - minY);
  if (!Number.isFinite(span)) return { scale: 1, source: 'mặc định (m)' };
  if (span > 2000) return { scale: 0.001, source: 'đoán theo kích thước bản vẽ (mm)' };
  if (span > 300) return { scale: 0.01, source: 'đoán theo kích thước bản vẽ (cm)' };
  return { scale: 1, source: 'đoán theo kích thước bản vẽ (m)' };
}

function blockExtents(doc, name) {
  const b = doc.blocks.get(name);
  if (!b) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const put = (p) => {
    minX = Math.min(minX, p[0] - b.base[0]);
    maxX = Math.max(maxX, p[0] - b.base[0]);
    minY = Math.min(minY, p[1] - b.base[1]);
    maxY = Math.max(maxY, p[1] - b.base[1]);
  };
  for (const e of b.entities) {
    if (e.type === 'LINE') [e.a, e.b].forEach(put);
    else if (e.type === 'POLY') e.pts.forEach(put);
    else if (e.type === 'ARC') {
      let a1 = e.a1;
      while (a1 < e.a0) a1 += 360;
      for (let a = e.a0; a <= a1 + 0.01; a += Math.max(1, (a1 - e.a0) / 16)) put(add(e.c, rot([e.r, 0], a)));
    } else if (e.type === 'CIRCLE') [add(e.c, [e.r, e.r]), sub(e.c, [e.r, e.r])].forEach(put);
  }
  return Number.isFinite(minX) ? { minX, maxX, minY, maxY } : null;
}

// Dominant wall direction modulo 90°, weighted by length. Returns degrees in (-45, 45].
function dominantAngle(ents) {
  const bins = new Float64Array(360); // 0.25° bins over [0, 90)
  const segs = [];
  for (const e of ents) {
    const pts = e.type === 'LINE' ? [e.a, e.b] : e.type === 'POLY' ? [...e.pts, ...(e.closed ? [e.pts[0]] : [])] : [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const d = sub(pts[i + 1], pts[i]);
      const L = len(d);
      if (!L) continue;
      const a = (((Math.atan2(d[1], d[0]) / RAD) % 90) + 90) % 90;
      bins[Math.floor(a * 4) % 360] += L;
      segs.push([a, L]);
    }
  }
  if (!segs.length) return 0;
  let peak = 0;
  for (let i = 1; i < 360; i++) if (bins[i] > bins[peak]) peak = i;
  const pa = (peak + 0.5) / 4;
  let sw = 0;
  let sa = 0;
  for (const [a, L] of segs) {
    let d = a - pa;
    if (d > 45) d -= 90;
    if (d < -45) d += 90;
    if (Math.abs(d) > 1) continue;
    sw += L;
    sa += (pa + d) * L;
  }
  let ang = sa / sw;
  if (ang > 45) ang -= 90;
  return Math.abs(ang) < 0.2 ? 0 : ang;
}

// Floor footprint: rasterise walls (and openings) on a 25 cm grid, flood the outside from the border,
// everything not reached is the floor. Handles L/U-shaped plans; small gaps in the envelope are closed
// by a one-cell dilation. Returns merged rectangles for meshing and an inside() test.
function footprintOf(walls, openings, bb) {
  const c = 0.25;
  const pad = 1;
  const x0 = bb.minX - pad;
  const y0 = bb.minY - pad;
  const nx = Math.ceil((bb.maxX - bb.minX + 2 * pad) / c);
  const ny = Math.ceil((bb.maxY - bb.minY + 2 * pad) / c);
  if (nx * ny > 6e6) return null;
  const grid = new Uint8Array(nx * ny);
  const mark = (p) => {
    const i = Math.floor((p[0] - x0) / c);
    const j = Math.floor((p[1] - y0) / c);
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        const ii = i + di;
        const jj = j + dj;
        if (ii >= 0 && jj >= 0 && ii < nx && jj < ny) grid[jj * nx + ii] = 1;
      }
  };
  const band = (a, b, t) => {
    const d = sub(b, a);
    const L = len(d);
    const u = norm(d);
    const n = [-u[1], u[0]];
    for (let s = 0; s <= L; s += c / 2)
      for (let w = -t / 2; w <= t / 2 + 1e-9; w += c / 2) mark(add(add(a, mul(u, s)), mul(n, w)));
  };
  for (const w of walls) band(w.a, w.b, w.t);
  for (const o of openings) band(sub(o.c, mul(o.u, o.w / 2)), add(o.c, mul(o.u, o.w / 2)), o.t);
  // flood fill outside (2)
  const stack = [0];
  grid[0] = 2;
  while (stack.length) {
    const k = stack.pop();
    const i = k % nx;
    const j = (k - i) / nx;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ii = i + di;
      const jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
      const kk = jj * nx + ii;
      if (grid[kk]) continue;
      grid[kk] = 2;
      stack.push(kk);
    }
  }
  let count = 0;
  for (let k = 0; k < grid.length; k++) if (grid[k] !== 2) count++;
  const bboxCells = ((bb.maxX - bb.minX) * (bb.maxY - bb.minY)) / (c * c);
  const leaked = count < bboxCells * 0.25;
  const inside = leaked
    ? (p) => p[0] >= bb.minX && p[0] <= bb.maxX && p[1] >= bb.minY && p[1] <= bb.maxY
    : (p) => {
        const i = Math.floor((p[0] - x0) / c);
        const j = Math.floor((p[1] - y0) / c);
        return i >= 0 && j >= 0 && i < nx && j < ny && grid[j * nx + i] !== 2;
      };
  // row runs merged vertically into rectangles
  const rects = [];
  if (leaked) rects.push([bb.minX, bb.minY, bb.maxX, bb.maxY]);
  else {
    let open = new Map(); // "i0:i1" -> rect index
    for (let j = 0; j < ny; j++) {
      const next = new Map();
      let i = 0;
      while (i < nx) {
        if (grid[j * nx + i] === 2) {
          i++;
          continue;
        }
        const s0 = i;
        while (i < nx && grid[j * nx + i] !== 2) i++;
        const key = `${s0}:${i}`;
        if (open.has(key)) {
          const r = rects[open.get(key)];
          r[3] = y0 + (j + 1) * c;
          next.set(key, open.get(key));
        } else {
          rects.push([x0 + s0 * c, y0 + j * c, x0 + i * c, y0 + (j + 1) * c]);
          next.set(key, rects.length - 1);
        }
      }
      open = next;
    }
  }
  return { rects, area: leaked ? (bb.maxX - bb.minX) * (bb.maxY - bb.minY) : count * c * c, leaked, inside };
}

// Wall faces -> walls. Two face lines that are parallel, 5–50 cm apart and overlap form a wall.
function pairWalls(segs) {
  const walls = [];
  const usedPair = new Set();
  const paired = new Set();
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const cands = [];
    for (let j = 0; j < segs.length; j++) {
      if (i === j) continue;
      const o = segs[j];
      if (Math.abs(cross(s.u, o.u)) > 0.02) continue;
      const d = Math.abs(cross(s.u, sub(o.a, s.a)));
      if (d < 0.05 || d > 0.5) continue;
      const t0 = dot(sub(o.a, s.a), s.u);
      const t1 = dot(sub(o.b, s.a), s.u);
      const lo = Math.max(0, Math.min(t0, t1));
      const hi = Math.min(s.L, Math.max(t0, t1));
      if (hi - lo < Math.max(0.25, 1.5 * d)) continue;
      cands.push({ j, d, lo, hi });
    }
    cands.sort((p, q) => p.d - q.d);
    const covered = [];
    for (const c of cands) {
      const over = covered.reduce((acc, [a, b]) => acc + Math.max(0, Math.min(b, c.hi) - Math.max(a, c.lo)), 0);
      if (over > 0.7 * (c.hi - c.lo)) continue;
      covered.push([c.lo, c.hi]);
      const key = i < c.j ? `${i}:${c.j}` : `${c.j}:${i}`;
      paired.add(i).add(c.j);
      if (usedPair.has(key)) continue;
      usedPair.add(key);
      const o = segs[c.j];
      const side = Math.sign(cross(s.u, sub(o.a, s.a))) || 1;
      const n = [-s.u[1] * side, s.u[0] * side];
      const a = add(add(s.a, mul(s.u, c.lo)), mul(n, c.d / 2));
      const b = add(add(s.a, mul(s.u, c.hi)), mul(n, c.d / 2));
      walls.push({ a, b, t: c.d, single: false });
    }
  }
  let singles = 0;
  for (let i = 0; i < segs.length; i++) {
    if (paired.has(i) || segs[i].L < 0.6) continue;
    walls.push({ a: segs[i].a, b: segs[i].b, t: 0.1, single: true });
    singles++;
  }
  return { walls, singles };
}

// mapping: { layerName: kind }. opts: { scale, north } overrides.
export function recognizePlan(doc, mapping, opts = {}) {
  const kindOf = (layer) => mapping[layer] || 'ignore';
  const symbolLayers = new Set(Object.keys(mapping).filter((l) => ['door', 'window'].includes(mapping[l])));
  const ents = explode(doc, symbolLayers);
  const det = opts.scale ? { scale: opts.scale, source: 'người dùng chọn' } : detectScale(doc, ents);
  const k = det.scale;
  const skew = opts.deskew === false ? 0 : dominantAngle(ents.filter((e) => kindOf(e.layer) === 'wall'));
  const S = skew ? (p) => rot([p[0] * k, p[1] * k], -skew) : (p) => [p[0] * k, p[1] * k];
  const warnings = [];

  // wall faces
  const segs = [];
  for (const e of ents) {
    if (kindOf(e.layer) !== 'wall') continue;
    const pts = e.type === 'LINE' ? [e.a, e.b] : e.type === 'POLY' ? [...e.pts, ...(e.closed ? [e.pts[0]] : [])] : [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = S(pts[i]);
      const b = S(pts[i + 1]);
      const L = len(sub(b, a));
      if (L < 0.02) continue;
      segs.push({ a, b, L, u: norm(sub(b, a)) });
    }
  }
  const { walls, singles } = pairWalls(segs);

  // openings from door / window symbols
  const openings = [];
  let north = null;
  for (const e of ents) {
    if (e.type !== 'INSERT') continue;
    if (isNorthName(e.name) && north == null) {
      north = (((-e.rot + skew) % 360) + 360) % 360;
      continue;
    }
    const kind = kindOf(e.layer);
    if (kind !== 'door' && kind !== 'window') continue;
    const ext = blockExtents(doc, e.name);
    if (!ext) continue;
    const w = (ext.maxX - ext.minX) * Math.abs(e.sx) * k;
    if (w < 0.4 || w > 6) continue;
    const ly = ext.minY <= 0 && ext.maxY >= 0 ? 0 : (ext.minY + ext.maxY) / 2;
    const lc = [((ext.minX + ext.maxX) / 2) * e.sx, ly * e.sy];
    const c = S(add(e.p, rot(lc, e.rot)));
    const u = rot([1, 0], e.rot - skew);
    const swing = kind === 'door' && ext.maxY > Math.abs(ext.minY) ? rot([0, Math.sign(e.sy) || 1], e.rot - skew) : null;
    // nearest collinear wall gives the thickness
    let best = null;
    for (const wl of walls) {
      const wu = norm(sub(wl.b, wl.a));
      if (Math.abs(cross(wu, u)) > 0.1) continue;
      const off = Math.abs(cross(wu, sub(c, wl.a)));
      if (off > wl.t / 2 + 0.25) continue;
      const t = dot(sub(c, wl.a), wu);
      const L = len(sub(wl.b, wl.a));
      const gap = t < 0 ? -t : t > L ? t - L : 0;
      if (gap > w / 2 + 2.5) continue;
      const score = off + gap * 0.1;
      if (!best || score < best.score) best = { score, wl };
    }
    openings.push({ kind, c, u, w, t: best ? best.wl.t : kind === 'window' ? 0.3 : 0.15, swing, block: e.name, hosted: !!best });
  }
  const orphan = openings.filter((o) => !o.hosted).length;
  if (orphan) warnings.push(`${orphan} cửa không nằm trên tường nào, vẫn dựng nhưng nên kiểm tra lại.`);

  // cut openings out of walls drawn as continuous lines
  const cutWalls = [];
  for (const wl of walls) {
    const wu = norm(sub(wl.b, wl.a));
    const L = len(sub(wl.b, wl.a));
    const cuts = [];
    for (const o of openings) {
      if (Math.abs(cross(wu, o.u)) > 0.1) continue;
      if (Math.abs(cross(wu, sub(o.c, wl.a))) > wl.t / 2 + 0.05) continue;
      const t = dot(sub(o.c, wl.a), wu);
      cuts.push([t - o.w / 2, t + o.w / 2]);
    }
    cuts.sort((p, q) => p[0] - q[0]);
    let t = 0;
    for (const [c0, c1] of cuts) {
      if (c1 <= 0 || c0 >= L) continue;
      if (c0 > t + 0.02) cutWalls.push({ ...wl, a: add(wl.a, mul(wu, t)), b: add(wl.a, mul(wu, c0)) });
      t = Math.max(t, c1);
    }
    if (t < L - 0.02) cutWalls.push({ ...wl, a: add(wl.a, mul(wu, t)), b: wl.b });
  }

  const closedPolys = (kind) =>
    ents
      .filter((e) => kindOf(e.layer) === kind)
      .flatMap((e) => {
        if (e.type === 'POLY' && e.pts.length >= 3) return [e.pts.map(S)];
        if (e.type === 'CIRCLE') return [Array.from({ length: 12 }, (_, i) => S(add(e.c, rot([e.r, 0], i * 30))))];
        return [];
      });
  const columns = closedPolys('column');
  const cores = closedPolys('core');
  const balconies = closedPolys('balcony').filter((p) => polygonArea(p) >= 0.5).map((poly) => ({ poly, area: polygonArea(poly) }));
  joinBalconies(openings, balconies);
  const texts = ents.filter((e) => e.type === 'TEXT' && e.text).map((e) => ({ p: S(e.p), text: e.text, layer: e.layer, kind: kindOf(e.layer) }));

  const areas = [];
  for (const poly of closedPolys('area')) {
    const area = polygonArea(poly);
    if (area < 4) continue;
    const inside = texts.filter((t) => pointInPolygon(t.p, poly));
    const label =
      inside.find((t) => /^[A-Z]{0,4}[-. ]?\d{1,4}[A-Z]?$/i.test(t.text.trim())) || inside.find((t) => t.kind === 'text' && t.text.length <= 12) || inside.find((t) => t.text.length <= 12);
    areas.push({ name: label ? label.text.trim() : `Ô ${areas.length + 1}`, poly, area });
  }

  // footprint
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const wl of walls)
    for (const p of [wl.a, wl.b]) {
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]);
      maxY = Math.max(maxY, p[1]);
    }
  if (!walls.length) warnings.push('Không tìm thấy tường. Kiểm tra lại lớp nào là tường trong bảng gán lớp.');
  if (!areas.length && walls.length) {
    warnings.push('Không có lớp ranh giới ô, tạm coi cả tầng là một ô cho thuê.');
    const poly = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]];
    areas.push({ name: '01', poly, area: polygonArea(poly) });
  }
  if (singles) warnings.push(`${singles} tường vẽ một nét, dựng với độ dày 10 cm.`);
  if (north == null) warnings.push('Không thấy mũi tên chỉ Bắc, dùng hướng nhập tay.');
  if (opts.north != null) north = opts.north;
  if (Math.abs(skew) > 0.01) warnings.unshift(`Bản vẽ bị xoay ${(+skew.toFixed(1)).toLocaleString('vi-VN')}°, đã tự xoay thẳng (hướng Bắc vẫn giữ đúng).`);
  const footprint = walls.length ? footprintOf(cutWalls, openings, { minX, maxX, minY, maxY }) : null;
  if (footprint?.leaked) warnings.push('Tường bao chưa khép kín, dùng hình chữ nhật bao ngoài làm sàn.');

  // raw drawing lines for the 2D overlay (all visible layers, capped)
  const lines2d = [];
  for (const e of ents) {
    if (kindOf(e.layer) === 'ignore' && !opts.keepAll) continue;
    if (e.type === 'LINE') lines2d.push([S(e.a), S(e.b)]);
    else if (e.type === 'POLY') for (let i = 0; i + 1 < e.pts.length + (e.closed ? 1 : 0); i++) lines2d.push([S(e.pts[i]), S(e.pts[(i + 1) % e.pts.length])]);
    else if (e.type === 'INSERT') {
      const b = doc.blocks.get(e.name);
      if (!b) continue;
      const xf = (p) => S(add(e.p, rot([(p[0] - b.base[0]) * e.sx, (p[1] - b.base[1]) * e.sy], e.rot)));
      for (const be of b.entities) {
        if (be.type === 'LINE') lines2d.push([xf(be.a), xf(be.b)]);
        else if (be.type === 'ARC') {
          let a1 = be.a1;
          while (a1 < be.a0) a1 += 360;
          const n = 8;
          for (let s = 0; s < n; s++)
            lines2d.push([xf(add(be.c, rot([be.r, 0], be.a0 + ((a1 - be.a0) * s) / n))), xf(add(be.c, rot([be.r, 0], be.a0 + ((a1 - be.a0) * (s + 1)) / n)))]);
        }
      }
    }
    if (lines2d.length > 60000) break;
  }

  return {
    scale: k,
    scaleSource: det.source,
    walls: cutWalls,
    openings,
    columns,
    cores,
    balconies,
    areas,
    texts,
    lines2d,
    bbox: { minX, maxX, minY, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 },
    footprint,
    deskew: skew,
    north: north ?? 0,
    northFound: !warnings.some((w) => w.startsWith('Không thấy mũi tên')),
    northManual: opts.north != null,
    stats: {
      faces: segs.length,
      walls: walls.length - singles,
      singles,
      doors: openings.filter((o) => o.kind === 'door').length,
      windows: openings.filter((o) => o.kind === 'window').length,
      columns: columns.length,
      cores: cores.length,
      areas: areas.length,
      texts: texts.length,
      unsupported: doc.unsupported,
    },
    warnings,
  };
}

// A door or window that gives on to a balcony. The door is glazed: for light, outlook and sun it counts as a window
// down to the floor (`leaf`), and one can walk through it. `out` points outside, `over` is the depth of the balcony,
// taken as the depth of the one above too, which keeps the high sun out.
function joinBalconies(openings, balconies) {
  for (const o of openings) {
    for (const [i, b] of balconies.entries()) {
      const n = [-o.u[1], o.u[0]];
      const at = (k) => pointInPolygon(add(o.c, mul(n, k * (o.t / 2 + 0.3))), b.poly);
      if (at(1) === at(-1)) continue;
      const out = at(1) ? n : mul(n, -1);
      const over = Math.max(...b.poly.map((p) => dot(sub(p, o.c), out))) - o.t / 2;
      Object.assign(o, { balcony: i, out, over: Math.max(0, over) });
      if (o.kind === 'door') Object.assign(o, { kind: 'window', leaf: true, slide: !o.swing });
      break;
    }
  }
}
// the open sides of a balcony, where the railing stands
export function railings(plan, b) {
  return outlineEdges(b.poly).filter(([p, q]) => {
    const m = mul(add(p, q), 0.5);
    return len(sub(q, p)) > 0.1 && !plan.walls.some((w) => distToSeg(m, w.a, w.b) < w.t / 2 + 0.15) && !plan.openings.some((o) => distToSeg(m, sub(o.c, mul(o.u, o.w / 2)), add(o.c, mul(o.u, o.w / 2))) < o.t / 2 + 0.15);
  });
}

// Recompute the derived fields (bbox, footprint, areas, stats) after walls, openings, columns, cores or
// unit outlines were edited by hand. Walls are taken as already cut at openings. Returns a new plan.
export function finalizePlan(plan) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const put = (p) => {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]);
    maxY = Math.max(maxY, p[1]);
  };
  for (const wl of plan.walls) [wl.a, wl.b].forEach(put);
  if (!Number.isFinite(minX)) for (const a of plan.areas) a.poly.forEach(put);
  const bb = Number.isFinite(minX) ? { minX, maxX, minY, maxY } : { minX: 0, maxX: 1, minY: 0, maxY: 1 };
  const areas = plan.areas.map((a) => ({ ...a, area: polygonArea(a.poly) }));
  const footprint = plan.walls.length ? footprintOf(plan.walls, plan.openings, bb) : null;
  const singles = plan.walls.filter((w) => w.single).length;
  return {
    ...plan,
    areas,
    bbox: { ...bb, cx: (bb.minX + bb.maxX) / 2, cy: (bb.minY + bb.maxY) / 2 },
    footprint,
    stats: {
      ...plan.stats,
      walls: plan.walls.length - singles,
      singles,
      doors: plan.openings.filter((o) => o.kind === 'door').length,
      windows: plan.openings.filter((o) => o.kind === 'window').length,
      columns: plan.columns.length,
      cores: plan.cores.length,
      areas: areas.length,
    },
    edited: true,
  };
}

// ---------------------------------------------------------------- leasing analytics
// Hours of direct sun through a set of windows ({ c, bearing, over }) on one day; `times`: the half hours with sun.
export function directSun(windows, { day, north = 0, obstacles = null, elev = 0 }) {
  const out = { morning: 0, afternoon: 0, shaded: 0, times: [] };
  for (let h = 6; h <= 18; h += 0.5) {
    const s = sunPosition(siteDate(day, h));
    if (s.el < 5) continue;
    const sv = [Math.sin(s.az * RAD), Math.cos(s.az * RAD)];
    const db = (s.az + north) * RAD;
    const te = Math.tan(s.el * RAD);
    const facingSun = windows.filter((w) => {
      const wb = w.bearing * RAD;
      const k = dot(sv, [Math.sin(wb), Math.cos(wb)]);
      return k > 0.17 && !(w.over && STOREY - (w.over / k) * te < 0.3);
    });
    if (!facingSun.length) continue;
    const hit = !obstacles?.length || facingSun.some((w) => !blockedBy(obstacles, w.c, elev + WINDOW_MID, Math.sin(db), Math.cos(db), te));
    if (hit) {
      out[h < 12 ? 'morning' : 'afternoon'] += 0.5;
      out.times.push(h);
    } else out.shaded += 0.5;
  }
  return out;
}
export function analyzeUnit(plan, unit, { day = '2026-12-22', obstacles = null, elev = 0 } = {}) {
  const poly = unit.poly;
  const nearEdge = (p, tol) => poly.some((q, i) => distToSeg(p, q, poly[(i + 1) % poly.length]) < tol);
  const center = [plan.bbox.cx, plan.bbox.cy];
  const windows = [];
  const doors = [];
  for (const o of plan.openings) {
    let n = [-o.u[1], o.u[0]];
    if (o.kind === 'window') {
      // outward: the side that is outside the floor footprint (falls back to "away from centre")
      if (o.out) n = o.out;
      else if (plan.footprint && !plan.footprint.leaked) {
        if (plan.footprint.inside(add(o.c, mul(n, o.t / 2 + 0.4)))) n = mul(n, -1);
      } else if (dot(sub(o.c, center), n) < 0) n = mul(n, -1);
      if (!pointInPolygon(add(o.c, mul(n, -0.6)), poly)) continue;
      windows.push({ ...o, n, bearing: trueBearing(n, plan.north) });
    } else {
      if (!nearEdge(o.c, 0.4)) continue;
      // door normal pointing out of the unit; skip doors that do not cross the unit boundary
      if (pointInPolygon(add(o.c, mul(n, 0.5)), poly)) n = mul(n, -1);
      if (pointInPolygon(add(o.c, mul(n, 0.5)), poly) || !pointInPolygon(add(o.c, mul(n, -0.5)), poly)) continue;
      doors.push({ ...o, n, bearing: trueBearing(n, plan.north) });
    }
  }
  const facing = {};
  for (const w of windows) {
    const c = compass8(w.bearing);
    facing[c] = (facing[c] || 0) + 1;
  }
  // direct sun through this unit's windows, hour by hour (no shading by neighbours)
  const { morning, afternoon, shaded: shadedHours } = directSun(windows, { day, north: plan.north, obstacles, elev });
  const sunHours = { morning, afternoon };
  const core = plan.cores[0] ? polygonCentroid(plan.cores[0]) : center;
  const entrance = doors[0] || null;
  return {
    area: unit.area,
    windows: windows.length,
    windowList: windows,
    facing: Object.entries(facing).sort((a, b) => b[1] - a[1]),
    entrance,
    doors: doors.length,
    sunHours,
    shadedHours,
    toCore: entrance ? len(sub(entrance.c, core)) : len(sub(labelPoint(poly), core)),
    seats: [Math.floor(unit.area / 10), Math.floor(unit.area / 7)],
    glazing: windows.reduce((s, w) => s + w.w, 0),
  };
}

// ---------------------------------------------------------------- fit-out (desk layout)
export const OPENING = { sill: 0.6, head: 2.7, door: 2.25 };
const STOREY = 3; // clear height under the slab (or the balcony) above
export const DENSITY = {
  airy: { label: 'Thoáng', along: 1.6, aisle: 1.6 },
  std: { label: 'Tiêu chuẩn', along: 1.4, aisle: 1.2 },
  dense: { label: 'Dày', along: 1.2, aisle: 0.9 },
};

// Bench layout: pairs of facing desks with chairs, benches run along the longer side of the unit,
// a cross aisle every 4 desks. Keeps clear of walls, facade, columns, core and door swings.
// Returns { pairs: [{ c, horiz, w }], seats }.
export function fitOut(plan, unit, density = 'std') {
  // a denser setting must never give fewer seats than a sparser one (grid alignment can make it so):
  // if a more spacious layout fits more desks, use it
  const order = Object.keys(DENSITY);
  const upto = Math.max(0, order.indexOf(density));
  let best = null;
  for (let i = 0; i <= upto; i++) {
    const r = layoutDesks(plan, unit, DENSITY[order[i]]);
    if (!best || r.length > best.length) best = r;
  }
  return { pairs: best, seats: best.length * 2, density };
}

// Test fit for a tenant's brief: place meeting rooms and a pantry first (on the side away from the
// windows, against walls, clear of doors), then fill the rest with benches.
// need = { people, meeting (count), pantry (bool), density }.
export const ROOMS = {
  meeting: { w: 3.2, d: 4.0, cap: 8 },
  pantry: { w: 3.0, d: 4.2, cap: 0 },
};
export function fitForNeed(plan, unit, need = {}) {
  const want = [...Array(Math.max(0, Math.min(4, need.meeting | 0))).fill('meeting'), ...(need.pantry ? ['pantry'] : [])];
  const poly = unit.poly;
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  const bb = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  const nearBB = (a, b, m = 2) => Math.max(a[0], b[0]) > bb.minX - m && Math.min(a[0], b[0]) < bb.maxX + m && Math.max(a[1], b[1]) > bb.minY - m && Math.min(a[1], b[1]) < bb.maxY + m;
  const walls = plan.walls.filter((w) => nearBB(w.a, w.b));
  const wins = plan.openings.filter((o) => o.kind === 'window').map((o) => [sub(o.c, mul(o.u, o.w / 2)), add(o.c, mul(o.u, o.w / 2))]).filter(([a, b]) => nearBB(a, b, 1));
  const doors = plan.openings.filter((o) => (o.kind === 'door' || o.leaf) && nearBB(o.c, o.c, 2));
  const solids = [...plan.columns, ...plan.cores];
  const placed = [];
  const overlaps = (r, q) => r[0] < q[2] - 0.01 && r[2] > q[0] + 0.01 && r[1] < q[3] - 0.01 && r[3] > q[1] + 0.01;
  const rectOk = (r) => {
    if (placed.some((q) => overlaps(r, q.rect))) return false;
    const nx = Math.ceil((r[2] - r[0]) / 0.45) + 1;
    const ny = Math.ceil((r[3] - r[1]) / 0.45) + 1;
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++) {
        const p = [r[0] + 0.12 + ((r[2] - r[0] - 0.24) * i) / (nx - 1), r[1] + 0.12 + ((r[3] - r[1] - 0.24) * j) / (ny - 1)];
        if (!pointInPolygon(p, poly)) return false;
        if (walls.some((w) => distToSeg(p, w.a, w.b) < w.t / 2 + 0.03)) return false;
        if (doors.some((d) => len(sub(p, d.c)) < d.w / 2 + 1.0)) return false;
        if (solids.some((s) => pointInPolygon(p, s))) return false;
      }
    return true;
  };
  const touches = (a, b) => walls.some((w) => distToSeg(mul(add(a, b), 0.5), w.a, w.b) < w.t / 2 + 0.3);
  // The open floor as a coarse grid. A room may not cut a part of it (or the entrance) off from the rest, and needs
  // one side people can get to. The margins leave passages of about 0.9 m.
  const S = 0.4;
  const [gx, gy] = [Math.ceil((bb.maxX - bb.minX) / S), Math.ceil((bb.maxY - bb.minY) / S)];
  const cellAt = (c) => [bb.minX + ((c % gx) + 0.5) * S, bb.minY + (Math.floor(c / gx) + 0.5) * S];
  const open = want.length ? Array.from({ length: gx * gy }, (_, c) => ((p) => pointInPolygon(p, poly) && !walls.some((w) => distToSeg(p, w.a, w.b) < w.t / 2 + 0.2) && !solids.some((s) => pointInPolygon(p, s) || s.some((q, i) => distToSeg(p, q, s[(i + 1) % s.length]) < 0.35)))(cellAt(c))) : [];
  const fronts = doors.flatMap((d) => [0.7, -0.7].map((k) => add(d.c, [-d.u[1] * k, d.u[0] * k]))).filter((p) => pointInPolygon(p, poly));
  const flood = (rects) => {
    const free = open.map((o, c) => {
      const p = cellAt(c);
      return o && !rects.some((r) => p[0] > r[0] - 0.45 && p[0] < r[2] + 0.45 && p[1] > r[1] - 0.45 && p[1] < r[3] + 0.45);
    });
    const part = new Int32Array(gx * gy);
    const sizes = [0];
    for (let s = 0; s < part.length; s++) {
      if (!free[s] || part[s]) continue;
      const id = sizes.length;
      const todo = [s];
      part[s] = id;
      let n = 0;
      while (todo.length) {
        const c = todo.pop();
        n++;
        for (const k of [c % gx ? c - 1 : -1, (c + 1) % gx ? c + 1 : -1, c - gx, c + gx]) if (k >= 0 && free[k] && !part[k]) {
          part[k] = id;
          todo.push(k);
        }
      }
      sizes.push(n);
    }
    const main = sizes.indexOf(Math.max(...sizes));
    const near = (test) => part.some((x, c) => x === main && test(cellAt(c)));
    return {
      inMain: (c) => part[c] === main,
      lost: (sizes.reduce((a, b) => a + b, 0) - sizes[main]) * S * S,
      doors: fronts.filter((f) => near((p) => len(sub(p, f)) < 0.6)).length,
      rooms: rects.every((r) => near((p) => {
        const [dx, dy] = [Math.max(r[0] - p[0], 0, p[0] - r[2]), Math.max(r[1] - p[1], 0, p[1] - r[3])];
        return (dx ? !dy && dx < 0.95 && p[1] > r[1] + 0.5 && p[1] < r[3] - 0.5 : dy < 0.95 && p[0] > r[0] + 0.5 && p[0] < r[2] - 0.5);
      })),
    };
  };
  const bare = want.length ? flood([]) : null;
  const passable = (rects) => {
    // not in a closed part of the unit, such as a partitioned room drawn without a door
    const r = rects.at(-1);
    if (open.some((o, c) => o && !bare.inMain(c) && ((p) => p[0] > r[0] && p[0] < r[2] && p[1] > r[1] && p[1] < r[3])(cellAt(c)))) return false;
    const f = flood(rects);
    return f.rooms && f.doors >= bare.doors && f.lost <= bare.lost + 1.5;
  };
  for (const kind of want) {
    const R = ROOMS[kind];
    const found = [];
    for (const [W, H] of [[R.w, R.d], [R.d, R.w]])
      for (let x0 = bb.minX; x0 + W <= bb.maxX + 1e-6; x0 += 0.5)
        for (let y0 = bb.minY; y0 + H <= bb.maxY + 1e-6; y0 += 0.5) {
          const r = [x0, y0, x0 + W, y0 + H];
          const c = [x0 + W / 2, y0 + H / 2];
          const wd = wins.length ? Math.min(...wins.map(([a, b]) => distToSeg(c, a, b))) : 6;
          const corners = [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
          let score = Math.min(wd, 9);
          for (let i = 0; i < 4; i++) if (touches(corners[i], corners[(i + 1) % 4])) score += 1.5;
          if (placed.some((q) => !overlaps(r, q.rect) && Math.max(r[0], q.rect[0]) <= Math.min(r[2], q.rect[2]) + 0.05 && Math.max(r[1], q.rect[1]) <= Math.min(r[3], q.rect[3]) + 0.05)) score += 1.2;
          found.push({ score, rect: r });
        }
    found.sort((a, b) => b.score - a.score);
    const taken = placed.map((q) => q.rect);
    const best = found.find((x) => rectOk(x.rect) && passable([...taken, x.rect]));
    if (best) placed.push({ kind, rect: best.rect });
  }
  const order = Object.keys(DENSITY);
  const upto = Math.max(0, order.indexOf(need.density || 'std'));
  let pairs = null;
  for (let i = 0; i <= upto; i++) {
    const r = layoutDesks(plan, unit, DENSITY[order[i]], placed.map((q) => q.rect));
    if (!pairs || r.length > pairs.length) pairs = r;
  }
  const rooms = placed.map(({ kind, rect: r }) => ({ kind, cap: ROOMS[kind].cap, rect: r, poly: [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]] }));
  const seats = pairs.length * 2;
  return { pairs, seats, rooms, density: need.density || 'std', need, missing: want.length - rooms.length, fits: seats >= (need.people || 0) && rooms.length === want.length };
}

// Desks only, around rectangles that are already taken (rooms placed by hand in the furniture editor).
export function fillDesks(plan, unit, density = 'std', rects = []) {
  const order = Object.keys(DENSITY);
  const upto = Math.max(0, order.indexOf(density));
  let best = [];
  for (let i = 0; i <= upto; i++) {
    const r = layoutDesks(plan, unit, DENSITY[order[i]], rects);
    if (r.length > best.length) best = r;
  }
  return best;
}

// Monthly cost of a unit (simulated tariff): rent + service charge + parking + VAT, deposit in months.
export const COST = { service: 95000, vat: 0.1, car: 1500000, bike: 120000, deposit: 3 };
// other uses than offices have their own service charge and VAT (made-up tariffs)
const USE_COST = { retail: { service: 130000 }, room: { service: 0 }, apartment: { service: 16500, vat: 0, cars: 1, bikes: 2 } };
export const costOf = (unit, tariff = {}) => ({ ...COST, ...tariff, ...(USE_COST[unit?.use] || {}) });
// tariff: { car, bike } of the building, when it has its own
export function leaseCost(unit, { people = 0, cars, tariff } = {}) {
  const C = costOf(unit, tariff);
  const rent = unit.price * unit.area;
  const service = C.service * unit.area;
  const nCars = cars ?? C.cars ?? Math.max(1, Math.round(unit.area / 100));
  const nBikes = C.bikes ?? Math.round(people * 0.6);
  const parking = nCars * C.car + nBikes * C.bike;
  const vat = (rent + service) * C.vat;
  const total = rent + service + parking + vat;
  return { rent, service, parking, nCars, nBikes, vat, total, deposit: (rent + service) * COST.deposit, perPerson: people ? total / people : null };
}

// extra: rectangles [x0, y0, x1, y1] kept clear (rooms placed by fitForNeed), with an aisle around them
function layoutDesks(plan, unit, D, extra = []) {
  const poly = unit.poly;
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  const bb = { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  const horiz = bb.maxX - bb.minX >= bb.maxY - bb.minY;
  const deskD = 0.7;
  const chair = 0.75;
  const halfB = deskD + chair;
  const pitchB = 2 * halfB + D.aisle;
  const near = (p, q) => len(sub(p, q));
  const segs = [
    ...plan.walls.map((w) => [w.a, w.b, w.t / 2 + 0.3]),
    ...plan.openings.filter((o) => o.kind === 'window').map((o) => [sub(o.c, mul(o.u, o.w / 2)), add(o.c, mul(o.u, o.w / 2)), o.t / 2 + 0.25]),
  ].filter(([a, b]) => {
    // only walls near this unit matter
    const m = mul(add(a, b), 0.5);
    const r = len(sub(b, a)) / 2 + 2;
    return m[0] > bb.minX - r && m[0] < bb.maxX + r && m[1] > bb.minY - r && m[1] < bb.maxY + r;
  });
  const doors = plan.openings.filter((o) => o.kind === 'door' || o.leaf).map((o) => [o.c, o.w / 2 + 1.1]);
  const solids = [...plan.columns, ...plan.cores];
  // most obstacles are far from most points: a box around each (grown by its clearance) settles those without measuring
  const boxOf = (pts, r) => [Math.min(...pts.map((q) => q[0])) - r - 1e-6, Math.min(...pts.map((q) => q[1])) - r - 1e-6, Math.max(...pts.map((q) => q[0])) + r + 1e-6, Math.max(...pts.map((q) => q[1])) + r + 1e-6];
  const away = (p, b, m = 0) => p[0] < b[0] - m || p[1] < b[1] - m || p[0] > b[2] + m || p[1] > b[3] + m;
  segs.forEach((s) => s.push(boxOf([s[0], s[1]], s[2])));
  const solidBox = new Map(solids.map((s) => [s, boxOf(s, 0.3)]));
  const edgeNearer = (p, ring, d) => ring.some((q, i) => distToSeg(p, q, ring[(i + 1) % ring.length]) < d);
  const clear = (p, segs, doors, solids) =>
    segs.every(([a, b, r, bx]) => away(p, bx) || distToSeg(p, a, b) >= r) &&
    doors.every(([c, r]) => near(p, c) >= r) &&
    !solids.some((s) => !away(p, solidBox.get(s)) && (pointInPolygon(p, s) || edgeNearer(p, s, 0.3))) &&
    !extra.some(([x0, y0, x1, y1]) => p[0] > x0 - 0.6 && p[0] < x1 + 0.6 && p[1] > y0 - 0.6 && p[1] < y1 + 0.6);
  const cellOk = (c, w) => {
    const ha = w / 2;
    // the middle first, then only what is close enough to touch this cell
    if (!pointInPolygon(c, poly) || !clear(c, segs, doors, solids)) return false;
    const R = Math.hypot(ha, halfB) + 0.01;
    const mySegs = segs.filter(([a, b, r, bx]) => !away(c, bx, R) && distToSeg(c, a, b) < R + r);
    const myDoors = doors.filter(([q, r]) => near(c, q) < R + r);
    const mySolids = solids.filter((s) => !away(c, solidBox.get(s), R) && edgeNearer(c, s, R + 0.3));
    const inside = !edgeNearer(c, poly, R + 1e-9);
    const ok = (p) => (inside || pointInPolygon(p, poly)) && clear(p, mySegs, myDoors, mySolids);
    // sample points no further apart than the thinnest obstacle band (0.6 m), so thin walls cannot slip between them
    for (let i = 0; i <= 4; i++)
      for (let j = 0; j <= 6; j++) {
        const da = -ha + (i * 2 * ha) / 4;
        const db = -halfB + (j * 2 * halfB) / 6;
        if (!ok(horiz ? [c[0] + da, c[1] + db] : [c[0] + db, c[1] + da])) return false;
      }
    return true;
  };
  const [a0, a1] = horiz ? [bb.minX, bb.maxX] : [bb.minY, bb.maxY];
  const [b0, b1] = horiz ? [bb.minY, bb.maxY] : [bb.minX, bb.maxX];
  let best = [];
  for (const oa of [0, 0.25, 0.5, 0.75])
    for (const ob of [0, 0.2, 0.4, 0.6, 0.8]) {
      const list = [];
      for (let b = b0 + ob * pitchB + halfB; b + halfB <= b1; b += pitchB) {
        for (let i = 0; ; i++) {
          const a = a0 + oa * D.along + D.along / 2 + i * D.along + Math.floor(i / 4) * 1.1;
          if (a + D.along / 2 > a1) break;
          const c = horiz ? [a, b] : [b, a];
          if (cellOk(c, D.along)) list.push({ c, horiz, w: D.along });
        }
      }
      if (list.length > best.length) best = list;
    }
  return best;
}

// ---------------------------------------------------------------- shading by neighbouring buildings
// obstacles: [{ poly, h }] in plan metres (h = roof height above ground). A point at height z is shaded
// when the ray towards the sun (drawing direction vx, vy; rising tanEl per metre) enters a building
// before climbing above its roof.
export function blockedBy(obstacles, p, z, vx, vy, tanEl) {
  if (!obstacles?.length || tanEl <= 0) return false;
  for (const o of obstacles) {
    if (o.h <= z) continue;
    if (!o.bb) {
      const xs = o.poly.map((q) => q[0]);
      const ys = o.poly.map((q) => q[1]);
      o.bb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    }
    const reach = (o.h - z) / tanEl;
    const ex = p[0] + vx * reach;
    const ey = p[1] + vy * reach;
    if (Math.max(p[0], ex) < o.bb[0] || Math.min(p[0], ex) > o.bb[2] || Math.max(p[1], ey) < o.bb[1] || Math.min(p[1], ey) > o.bb[3]) continue;
    const P = o.poly;
    for (let i = 0; i < P.length; i++) {
      const a = P[i];
      const b = P[(i + 1) % P.length];
      const sx = b[0] - a[0];
      const sy = b[1] - a[1];
      const den = vx * sy - vy * sx;
      if (Math.abs(den) < 1e-12) continue;
      const qx = a[0] - p[0];
      const qy = a[1] - p[1];
      const t = (qx * sy - qy * sx) / den;
      if (t <= 0 || t > reach) continue;
      const u = (qx * vy - qy * vx) / den;
      if (u >= 0 && u <= 1) return true;
    }
  }
  return false;
}
export const WINDOW_MID = 0.3 + (0.6 + 2.7) / 2; // window centre above floor level (slab + sill..head)

// ---------------------------------------------------------------- standing inside a unit
// What a level look from `p` along the unit vector `d` meets first: look(p, d) -> [distance, 1 for a window or 0].
// Doorways are open.
export function sightLines(plan) {
  const segs = [];
  for (const w of plan.walls) segs.push([w.a, w.b, 0]);
  for (const s of [...plan.columns, ...plan.cores]) s.forEach((q, i) => segs.push([q, s[(i + 1) % s.length], 0]));
  for (const o of plan.openings) if (o.kind === 'window' && !(o.leaf && plan.balconies?.[o.balcony])) segs.push([sub(o.c, mul(o.u, o.w / 2)), add(o.c, mul(o.u, o.w / 2)), 1]);
  for (const b of plan.balconies || []) for (const [p, q] of railings(plan, b)) segs.push([p, q, 1]);
  const look = (p, d) => {
    let t = Infinity;
    let win = 0;
    for (const [a, b, w] of segs) {
      const s = sub(b, a);
      const den = d[0] * s[1] - d[1] * s[0];
      if (Math.abs(den) < 1e-9) continue;
      const q = sub(a, p);
      const k = (q[0] * s[1] - q[1] * s[0]) / den;
      const u = (q[0] * d[1] - q[1] * d[0]) / den;
      if (k > 1e-4 && k < t && u >= 0 && u <= 1) [t, win] = [k, w];
    }
    return [t, win];
  };
  return { segs, look };
}

// Where to stand to look out along `dir`: some metres back from the glass, with no column or wall in the way.
// Null when no spot in the unit sees a window that way.
export function viewSpot(plan, unit, dir) {
  const poly = unit.poly;
  const { segs, look } = sightLines(plan);
  const fan = [-32, -24, -16, -8, 0, 8, 16, 24, 32].map((deg) => {
    const [c, s] = [Math.cos(deg * RAD), Math.sin(deg * RAD)];
    return { d: [dir[0] * c - dir[1] * s, dir[0] * s + dir[1] * c], w: deg ? 1 : 1.5 };
  });
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  const mid = labelPoint(poly);
  let best = null;
  for (let x = Math.min(...xs) + 0.7; x < Math.max(...xs); x += 0.7)
    for (let y = Math.min(...ys) + 0.7; y < Math.max(...ys); y += 0.7) {
      const p = [x, y];
      if (!pointInPolygon(p, poly)) continue;
      // elbow room: a wall right beside the visitor fills the picture as soon as the head turns
      const free = segs.reduce((m, [a, b]) => Math.min(m, distToSeg(p, a, b)), 2.2);
      if (free < 0.7) continue;
      let score = (free - 2.2) * 2;
      let ahead = 0;
      for (const { d, w } of fan) {
        const [t, win] = look(p, d);
        if (win) score += w;
        else if (t < 2.5) score -= 1;
        if (w > 1) ahead = win ? t : 0;
      }
      if (!ahead) continue;
      score -= Math.abs(ahead - 6.5) * 0.3 + len(sub(p, mid)) * 0.01;
      if (!best || score > best.score) best = { score, p };
    }
  return best && best.p;
}

// ---------------------------------------------------------------- sun map
// Direct-sun hours on a grid over the floor, at desk height, for one day. Rays toward the sun are cast
// in plan; a cell is lit when the first thing the ray meets is a window and the ray passes the glass
// between sill and head height. Neighbouring buildings are not considered.
// The rays only depend on the plan and the day: sunRays() is kept and reused for every floor with that plan.
export function sunMap(plan, day, { obstacles = null, elev = 0, rays = null, ...grid } = {}) {
  const R = rays || sunRays(plan, day, grid);
  const { nx, ny, dt, times, wins, hits } = R;
  // per window and time: is the window itself in the shadow of a neighbouring building?
  const T = times.length;
  const blk = obstacles?.length ? new Uint8Array(wins.length * T) : null;
  if (blk) wins.forEach((c, k) => times.forEach(([vx, vy, te], ti) => (blk[k * T + ti] = blockedBy(obstacles, c, elev + WINDOW_MID, vx, vy, te) ? 1 : 0)));
  const hours = new Float32Array(nx * ny);
  let shadedHits = 0;
  let max = 0;
  for (let i = 0; i < hits.length; i += 2) {
    if (blk && blk[hits[i + 1]]) shadedHits++;
    else if ((hours[hits[i]] += dt) > max) max = hours[hits[i]];
  }
  return { nx, ny, step: R.step, minX: R.minX, minY: R.minY, hours, inside: R.inside, max, day, shaded: !!blk, shadedHits };
}

// hits: pairs [cell, window * number of times + time] for every ray that comes in through a window
export function sunRays(plan, day, grid) {
  const work = sunRaysInSteps(plan, day, grid);
  for (;;) {
    const r = work.next();
    if (r.done) return r.value;
  }
}
// the same in small steps (a few rows of cells each), for a page that has to stay responsive meanwhile
export function* sunRaysInSteps(plan, day, { step = 0.5, from = 6, to = 18, dt = 0.5, height = 0.75 } = {}) {
  const bb = plan.bbox;
  const nx = Math.max(1, Math.ceil((bb.maxX - bb.minX) / step));
  const ny = Math.max(1, Math.ceil((bb.maxY - bb.minY) / step));
  const segs = [];
  const push = (a, b, win) => segs.push(a[0], a[1], b[0], b[1], win);
  for (const w of plan.walls) push(w.a, w.b, 0);
  for (const s of [...plan.columns, ...plan.cores]) s.forEach((q, i) => push(q, s[(i + 1) % s.length], 0));
  const wins = plan.openings.filter((o) => o.kind === 'window');
  wins.forEach((o, i) => push(sub(o.c, mul(o.u, o.w / 2)), add(o.c, mul(o.u, o.w / 2)), i + 1));
  const S = new Float64Array(segs);
  const n = S.length / 5;
  const times = [];
  for (let h = from; h <= to + 1e-9; h += dt) {
    const s = sunPosition(siteDate(day, h));
    if (s.el < 2) continue;
    const b = (s.az + plan.north) * RAD;
    times.push([Math.sin(b), Math.cos(b), Math.tan(s.el * RAD)]);
  }
  const T = times.length;
  // Seen along a ray, a segment covers an interval across it. Per time of day the segments are sorted into lanes
  // half a metre wide, so a ray is only tested against those in its own lane.
  const lanes = times.map(([vx, vy]) => {
    const across = (x, y) => x * vy - y * vx;
    const ends = [across(bb.minX, bb.minY), across(bb.maxX, bb.minY), across(bb.minX, bb.maxY), across(bb.maxX, bb.maxY)];
    const c0 = Math.min(...ends) - 1;
    const list = Array.from({ length: Math.ceil((Math.max(...ends) + 1 - c0) * 2) + 1 }, () => []);
    for (let k = 0; k < n; k++) {
      const a = across(S[k * 5], S[k * 5 + 1]);
      const b = across(S[k * 5 + 2], S[k * 5 + 3]);
      const last = Math.min(list.length - 1, Math.floor((Math.max(a, b) + 1e-6 - c0) * 2));
      for (let i = Math.max(0, Math.floor((Math.min(a, b) - 1e-6 - c0) * 2)); i <= last; i++) list[i].push(k);
    }
    return { c0, list };
  });
  const hits = [];
  const inside = new Uint8Array(nx * ny);
  const inFp = plan.footprint && !plan.footprint.leaked ? plan.footprint.inside : () => true;
  for (let j = 0; j < ny; j++) {
    if (j % 8 === 7) yield;
    for (let i = 0; i < nx; i++) {
      const px = bb.minX + (i + 0.5) * step;
      const py = bb.minY + (j + 0.5) * step;
      if (!inFp([px, py])) continue;
      inside[j * nx + i] = 1;
      for (let ti = 0; ti < T; ti++) {
        const [vx, vy, tanEl] = times[ti];
        const { c0, list } = lanes[ti];
        const lane = list[Math.floor((px * vy - py * vx - c0) * 2)];
        let tMin = Infinity;
        let win = 0;
        for (let m = 0; m < lane.length; m++) {
          const k = lane[m];
          const ax = S[k * 5];
          const ay = S[k * 5 + 1];
          const sx = S[k * 5 + 2] - ax;
          const sy = S[k * 5 + 3] - ay;
          const den = vx * sy - vy * sx;
          if (den > -1e-9 && den < 1e-9) continue;
          const qx = ax - px;
          const qy = ay - py;
          const t = (qx * sy - qy * sx) / den;
          if (t <= 1e-4 || t >= tMin) continue;
          const u = (qx * vy - qy * vx) / den;
          if (u < 0 || u > 1) continue;
          tMin = t;
          win = S[k * 5 + 4];
        }
        if (win) {
          const z = height + tMin * tanEl;
          const o = wins[win - 1];
          // the balcony above cuts off the high sun
          if (o.over && z + (o.over / Math.max(0.05, Math.abs(vx * o.out[0] + vy * o.out[1]))) * tanEl > STOREY) continue;
          if (z > OPENING.sill && z < OPENING.head) hits.push(j * nx + i, (win - 1) * T + ti);
        }
      }
    }
  }
  return { nx, ny, step, dt, minX: bb.minX, minY: bb.minY, inside, times, wins: wins.map((o) => o.c), hits };
}

// Average sun hours and share of the unit with more than `glare` hours of direct sun.
export function sunStats(map, poly, glare = 2) {
  let cells = 0;
  let sum = 0;
  let hot = 0;
  let lit = 0;
  for (let j = 0; j < map.ny; j++)
    for (let i = 0; i < map.nx; i++) {
      const k = j * map.nx + i;
      if (!map.inside[k]) continue;
      if (!pointInPolygon([map.minX + (i + 0.5) * map.step, map.minY + (j + 0.5) * map.step], poly)) continue;
      cells++;
      sum += map.hours[k];
      if (map.hours[k] > 0) lit++;
      if (map.hours[k] > glare) hot++;
    }
  return cells ? { avg: sum / cells, litShare: lit / cells, hotShare: hot / cells } : { avg: 0, litShare: 0, hotShare: 0 };
}
