// Generates public/samples/mat-bang-tang-7-mo-phong.dxf: a synthetic floor plan drawn the way real
// Vietnamese CAD sets often are, to stress the Leasing Twin recogniser:
// - L-shaped floor, whole plan wrapped in a block, inserted far from the origin and rotated 12°
// - no $INSUNITS (unitless), Vietnamese text as \U+XXXX escapes, Vietnamese layer names
// - exterior walls as closed rectangles per piece, partitions as line pairs, a glass partition as single lines
// - mirrored door blocks, window blocks scaled to width, hatched columns, grid axes, dimensions,
//   furniture, title block and a separate north arrow.
// Everything here is invented for the demo (bản vẽ mô phỏng), not taken from any project.
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = resolve(import.meta.dirname, '../public/samples/mat-bang-tang-7-mo-phong.dxf');
const K = 1000; // metres -> millimetres
const out = [];
const g = (c, v) => out.push(String(c), typeof v === 'number' ? String(+v.toFixed(3)) : String(v));
const u = (s) => [...s].map((ch) => (ch.charCodeAt(0) > 127 ? `\\U+${ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}` : ch)).join('');
const xy = (p, c = 10) => {
  g(c, p[0] * K);
  g(c + 10, p[1] * K);
};
const line = (l, a, b) => {
  g(0, 'LINE');
  g(8, l);
  xy(a, 10);
  xy(b, 11);
};
const lw = (l, pts, closed = true) => {
  g(0, 'LWPOLYLINE');
  g(8, l);
  g(90, pts.length);
  g(70, closed ? 1 : 0);
  for (const p of pts) xy(p);
};
const circle = (l, c, r) => {
  g(0, 'CIRCLE');
  g(8, l);
  xy(c);
  g(40, r * K);
};
const arc = (l, c, r, a0, a1) => {
  g(0, 'ARC');
  g(8, l);
  xy(c);
  g(40, r * K);
  g(50, a0);
  g(51, a1);
};
const text = (l, p, h, s) => {
  g(0, 'TEXT');
  g(8, l);
  xy(p);
  g(40, h * K);
  g(1, u(s));
};
const mtext = (l, p, h, s) => {
  g(0, 'MTEXT');
  g(8, l);
  xy(p);
  g(40, h * K);
  g(41, 6 * K);
  g(1, u(s));
};
const insert = (l, name, p, rot = 0, sx = 1, sy = 1) => {
  g(0, 'INSERT');
  g(8, l);
  g(2, name);
  xy(p);
  g(41, sx);
  g(42, sy);
  g(50, rot);
};
const hatch = (l, pts) => {
  g(0, 'HATCH');
  g(8, l);
  g(2, 'SOLID');
  g(70, 1);
  g(91, 1);
  g(92, 2);
  g(72, 0);
  g(73, 1);
  g(93, pts.length);
  for (const p of pts) xy(p);
  g(97, 0);
  g(75, 0);
  g(76, 1);
  g(98, 0);
};
const dim = (l, a, b, off) => {
  g(0, 'DIMENSION');
  g(8, l);
  g(2, '*D');
  xy([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + off]);
  g(70, 32);
  xy(a, 13);
  xy(b, 14);
};

// ------------------------------------------------------------------ geometry (metres, block space)
const T_EXT = 0.22;
const T_IN = 0.11;
const OUTLINE = [[0, 0], [48, 0], [48, 34], [31, 34], [31, 20], [0, 20]];
const e = T_EXT / 2;
// exterior centre-line edges with the partitions that meet them (to keep windows clear)
const EXT = [
  { a: [0, e], b: [48, e], joins: [24], win: 2.4 },
  { a: [48 - e, 0], b: [48 - e, 34], joins: [8.6, 10.4, 18.5, 28], win: 1.5 },
  { a: [48, 34 - e], b: [31, 34 - e], joins: [42], win: 2.4 },
  { a: [31 + e, 34], b: [31 + e, 20], joins: [], win: 1.5 },
  { a: [31, 20 - e], b: [0, 20 - e], joins: [15, 31], win: 1.5 },
  { a: [e, 20], b: [e, 0], joins: [8.6, 10.4], win: 1.5 },
];
const PART = [
  [[e, 8.6], [48 - e, 8.6]],
  [[e, 10.4], [31, 10.4]],
  [[41.8, 10.4], [48 - e, 10.4]],
  [[41.8, 10.4], [41.8, 18.5]],
  [[40, 18.5], [48 - e, 18.5]],
  [[15, 10.4], [15, 20 - e]],
  [[31, 18.5], [31, 20 - e]],
  [[24, e], [24, 8.6]],
  [[42, 28], [42, 34 - e]],
  [[42, 28], [48 - e, 28]],
];
const CORE = [[31, 10.4], [40, 10.4], [40, 18.5], [31, 18.5]];
// doors: [block, centre, axis angle, mirrored]
const DOORS = [
  ['D2', [7, 10.4], 0, false],
  ['D2', [23, 10.4], 0, true],
  ['D2', [12, 8.6], 180, true],
  ['D2', [36, 8.6], 180, false],
  ['D1', [41.8, 14.5], -90, false],
  ['D2', [40.9, 18.5], 0, false],
  ['D1', [42, 30.5], -90, true],
];
const DOOR_W = { D1: 0.9, D2: 1.4 };
const UNITS = [
  ['VP-701', [[0, 10.4], [15, 10.4], [15, 20], [0, 20]], 'P. LÀM VIỆC'],
  ['VP-702', [[15, 10.4], [31, 10.4], [31, 20], [15, 20]], 'VĂN PHÒNG MỞ'],
  ['VP-703', [[0, 0], [24, 0], [24, 8.6], [0, 8.6]], 'VĂN PHÒNG'],
  ['VP-704', [[24, 0], [48, 0], [48, 8.6], [24, 8.6]], 'VĂN PHÒNG'],
  ['VP-705', [[41.8, 10.4], [48, 10.4], [48, 18.5], [41.8, 18.5]], 'P. KỸ THUẬT'],
  ['VP-706', [[31, 18.5], [48, 18.5], [48, 34], [31, 34], [31, 20]], 'KHU LÀM VIỆC'],
];
const area = (p) => Math.abs(p.reduce((s, q, i) => s + q[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * q[1], 0)) / 2;
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const norm = (a) => mul(a, 1 / Math.hypot(a[0], a[1]));

// windows along the facade, every 4 m, clear of corners and partition junctions
const WINDOWS = [];
for (const edge of EXT) {
  const d = norm(sub(edge.b, edge.a));
  const L = Math.hypot(...sub(edge.b, edge.a));
  for (let t = 3; t < L - 1.5; t += 4) {
    const along = (v) => Math.abs((edge.a[0] === edge.b[0] ? v - edge.a[1] : v - edge.a[0]) * (edge.a[0] === edge.b[0] ? Math.sign(d[1]) : Math.sign(d[0])) - t);
    if (edge.joins.some((j) => along(j) < edge.win / 2 + 0.4)) continue;
    WINDOWS.push({ c: add(edge.a, mul(d, t)), d, w: edge.win });
  }
}

// cut a centre line by openings lying on it
function pieces(a, b, openings) {
  const d = norm(sub(b, a));
  const L = Math.hypot(...sub(b, a));
  const cuts = openings
    .filter((o) => Math.abs((o.c[0] - a[0]) * -d[1] + (o.c[1] - a[1]) * d[0]) < 0.05)
    .map((o) => {
      const t = (o.c[0] - a[0]) * d[0] + (o.c[1] - a[1]) * d[1];
      return [t - o.w / 2, t + o.w / 2];
    })
    .filter(([t0, t1]) => t1 > 0 && t0 < L)
    .sort((p, q) => p[0] - q[0]);
  const res = [];
  let t = 0;
  for (const [c0, c1] of cuts) {
    if (c0 > t) res.push([t, c0]);
    t = Math.max(t, c1);
  }
  if (t < L) res.push([t, L]);
  return res.map(([t0, t1]) => [add(a, mul(d, t0)), add(a, mul(d, t1))]);
}
const doorOpenings = DOORS.map(([b, c]) => ({ c, w: DOOR_W[b] }));

// ------------------------------------------------------------------ file
g(0, 'SECTION');
g(2, 'HEADER');
g(9, '$ACADVER');
g(1, 'AC1015');
g(9, '$DWGCODEPAGE');
g(3, 'ANSI_1258');
g(0, 'ENDSEC');

g(0, 'SECTION');
g(2, 'BLOCKS');
const block = (name, draw) => {
  g(0, 'BLOCK');
  g(8, '0');
  g(2, name);
  g(70, 0);
  xy([0, 0]);
  g(3, name);
  draw();
  g(0, 'ENDBLK');
  g(8, '0');
};
// door blocks: opening along +X, centred on the insertion point, leaf swinging to +Y
block('D1', () => {
  line('0', [-0.45, 0], [-0.45, 0.9]);
  arc('0', [-0.45, 0], 0.9, 0, 90);
});
block('D2', () => {
  line('0', [-0.7, 0], [-0.7, 0.7]);
  line('0', [0.7, 0], [0.7, 0.7]);
  arc('0', [-0.7, 0], 0.7, 0, 90);
  arc('0', [0.7, 0], 0.7, 90, 180);
});
// window block 1 m wide, scaled in X to the real width
block('S', () => {
  for (const y of [-0.11, -0.02, 0.02, 0.11]) line('0', [-0.5, y], [0.5, y]);
});
block('BAN LV', () => {
  lw('0', [[0, 0], [1.4, 0], [1.4, 0.7], [0, 0.7]]);
  circle('0', [0.7, 1.05], 0.25);
});
block('MUI TEN BAC', () => {
  circle('0', [0, 0], 1.2);
  lw('0', [[-0.45, -0.9], [0, 1.6], [0.45, -0.9], [0, -0.4]]);
  text('0', [-0.3, 1.9], 0.7, 'B');
});
block('MB-TANG7', () => {
  // exterior walls: one closed rectangle per piece between windows
  for (const ed of EXT) {
    const n = [-norm(sub(ed.b, ed.a))[1], norm(sub(ed.b, ed.a))[0]];
    for (const [a, b] of pieces(ed.a, ed.b, WINDOWS)) {
      const o = mul(n, T_EXT / 2);
      lw('TUONG-220', [add(a, o), add(b, o), sub(b, o), sub(a, o)]);
    }
  }
  // core walls 220 + core outline
  for (let i = 0; i < 4; i++) {
    const a = CORE[i];
    const b = CORE[(i + 1) % 4];
    const n = [-norm(sub(b, a))[1], norm(sub(b, a))[0]];
    const o = mul(n, T_EXT / 2);
    lw('TUONG-220', [add(a, o), add(b, o), sub(b, o), sub(a, o)]);
  }
  lw('THANG', CORE);
  for (let i = 0; i < 10; i++) line('THANG', [32 + i * 0.28, 11], [32 + i * 0.28, 14]); // stair treads
  for (const x of [36, 38]) lw('THANG', [[x, 15], [x + 1.8, 15], [x + 1.8, 17.5], [x, 17.5]]); // lift shafts
  // partitions: line pairs broken at doors, with jamb caps
  for (const [a0, b0] of PART) {
    const d = norm(sub(b0, a0));
    const n = [-d[1], d[0]];
    for (const [a, b] of pieces(a0, b0, doorOpenings)) {
      line('TUONG-110', add(a, mul(n, T_IN / 2)), add(b, mul(n, T_IN / 2)));
      line('TUONG-110', sub(a, mul(n, T_IN / 2)), sub(b, mul(n, T_IN / 2)));
      for (const p of [a, b]) if (doorOpenings.some((o) => Math.hypot(...sub(o.c, p)) < 1)) line('TUONG-110', add(p, mul(n, T_IN / 2)), sub(p, mul(n, T_IN / 2)));
    }
  }
  // glass meeting room drawn as single lines (common for vách kính)
  line(u('Vách kính'), [20, 15], [26, 15]);
  line(u('Vách kính'), [20, 15], [20, 19.8]);
  line(u('Vách kính'), [26, 15], [26, 19.8]);
  // doors / windows
  for (const [b, c, r, m] of DOORS) insert('CUA', b, c, r, m ? -1 : 1, 1);
  for (const w of WINDOWS) insert('CUA SO', 'S', w.c, (Math.atan2(w.d[1], w.d[0]) * 180) / Math.PI, w.w, 1);
  // columns: rectangle + solid hatch
  const cols = [[0.36, 0.36], [8, 0.36], [16, 0.36], [32, 0.36], [40, 0.36], [47.64, 0.36], [0.36, 19.64], [8, 19.64], [24, 19.64], [47.64, 26], [31.36, 33.64], [40, 33.64], [47.64, 33.64], [31.36, 26], [16, 8.2], [32, 8.2]];
  for (const [x, y] of cols) {
    const r = [[x - 0.25, y - 0.25], [x + 0.25, y - 0.25], [x + 0.25, y + 0.25], [x - 0.25, y + 0.25]];
    lw('COT', r);
    hatch('COT', r);
  }
  // leasable units and labels
  for (const [name, poly, room] of UNITS) {
    lw('O THUE', poly);
    const c = poly.reduce((s, p) => add(s, mul(p, 1 / poly.length)), [0, 0]);
    mtext('TEN O THUE', add(c, [-1, 0.8]), 0.5, `{\\fArial|b1;${name}}`);
    mtext('CHU', add(c, [-1.5, -0.2]), 0.3, `${room}\\P${area(poly).toFixed(1).replace('.', ',')} m²`);
  }
  mtext('CHU', [6, 9.1], 0.3, 'HÀNH LANG');
  mtext('CHU', [32, 13], 0.3, 'LÕI THANG\\PTHANG MÁY');
  // furniture
  for (let x = 2; x < 13; x += 2.2) for (const y of [13, 16]) insert('NOI THAT', 'BAN LV', [x, y]);
  for (let x = 26; x < 46; x += 2.2) insert('NOI THAT', 'BAN LV', [x, 2]);
  // grid axes with bubbles
  const gx = [0.36, 8, 16, 24, 32, 40, 47.64];
  const gy = [0.36, 8.2, 19.64, 26, 33.64];
  gx.forEach((x, i) => {
    line('TRUC', [x, -3], [x, 37]);
    circle('TRUC', [x, -3.6], 0.6);
    text('TRUC', [x - 0.2, -3.8], 0.5, String(i + 1));
  });
  gy.forEach((y, i) => {
    line('TRUC', [-3, y], [51, y]);
    circle('TRUC', [-3.6, y], 0.6);
    text('TRUC', [-3.8, y - 0.2], 0.5, 'ABCDE'[i]);
  });
  dim('KICH THUOC', [0, 0], [48, 0], -5.5);
  dim('KICH THUOC', [0, 0], [0, 20], -5.5);
  dim('KICH THUOC', [31, 34], [48, 34], 2.5);
});
g(0, 'ENDSEC');

g(0, 'SECTION');
g(2, 'ENTITIES');
const BASE = [532410.25, 2318760.8]; // far from the origin, as in a georeferenced set
insert('MAT BANG', 'MB-TANG7', BASE, 12);
insert('KY HIEU', 'MUI TEN BAC', [BASE[0] + 56, BASE[1] + 38], 0);
lw('KHUNG TEN', [[BASE[0] - 12, BASE[1] - 14], [BASE[0] + 66, BASE[1] - 14], [BASE[0] + 66, BASE[1] + 50], [BASE[0] - 12, BASE[1] + 50]]);
mtext('KHUNG TEN', [BASE[0] + 30, BASE[1] - 11], 0.9, 'MẶT BẰNG TẦNG 7 - TỶ LỆ 1/100\\PTÒA VĂN PHÒNG MÔ PHỎNG - BẢN VẼ DÙNG CHO DEMO');
g(0, 'ENDSEC');
g(0, 'EOF');

mkdirSync(resolve(OUT, '..'), { recursive: true });
writeFileSync(OUT, out.join('\n') + '\n');
console.log(`wrote ${OUT}: ${WINDOWS.length} windows, ${DOORS.length} doors, ${UNITS.length} units, ${(out.length / 2) | 0} group pairs`);
