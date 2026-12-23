// Generates public/samples/mat-bang-tang-7-mo-phong.pdf: the simulated "real-world" floor plan
// (public/samples/mat-bang-tang-7-mo-phong.dxf) exported to vector PDF the way CAD "Export to PDF" does it:
// - one Optional Content Group (PDF layer) per CAD layer, content wrapped in /OC BDC ... EMC
// - model drawn at 1:100 inside a clipped viewport on an A1 landscape sheet, with a paper-space frame,
//   title block and scale bar; coordinates written in 1/10 pt under a `cm` scale
// - arcs and circles as Bézier curves, columns as a filled hatch plus a stroked outline,
//   dimensions as plain lines and text, text in Helvetica (Vietnamese diacritics stripped)
// The plan at 1:100 (about 68 x 51 m with grid bubbles) does not fit A2, hence A1.
// Everything here is invented for the demo (bản vẽ mô phỏng), not taken from any project.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { parseDxf } from '../src/lease/plan.js';

const SRC = resolve(import.meta.dirname, '../public/samples/mat-bang-tang-7-mo-phong.dxf');
const OUT = resolve(import.meta.dirname, '../public/samples/mat-bang-tang-7-mo-phong.pdf');
const RATIO = 100;
const PAPER = [841, 594]; // A1 landscape, mm
const MM = 72 / 25.4; // mm -> pt
const U = 10; // content stream units per pt (`0.1 0 0 0.1 0 0 cm`)

const doc = parseDxf(readFileSync(SRC, 'utf8'));

// ------------------------------------------------------------------ flatten the DXF (model space, mm)
// affine [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const ap = (m, p) => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
const RAD = Math.PI / 180;
const ID = [1, 0, 0, 1, 0, 0];

// Bézier segments for an arc a0 -> a1 (degrees, counter-clockwise)
function arcBeziers(c, r, a0, a1) {
  while (a1 <= a0) a1 += 360;
  const n = Math.max(1, Math.ceil((a1 - a0) / 90 - 1e-9));
  const th = ((a1 - a0) / n) * RAD;
  const k = (4 / 3) * Math.tan(th / 4);
  const segs = [];
  for (let i = 0; i < n; i++) {
    const t0 = a0 * RAD + i * th;
    const t1 = t0 + th;
    const p0 = [c[0] + r * Math.cos(t0), c[1] + r * Math.sin(t0)];
    const p3 = [c[0] + r * Math.cos(t1), c[1] + r * Math.sin(t1)];
    const p1 = [p0[0] - k * r * Math.sin(t0), p0[1] + k * r * Math.cos(t0)];
    const p2 = [p3[0] + k * r * Math.sin(t1), p3[1] - k * r * Math.cos(t1)];
    if (i === 0) segs.push(['M', p0]);
    segs.push(['C', p1, p2, p3]);
  }
  return segs;
}

const paths = []; // { layer, segs, fill }
const texts = []; // { layer, p, h, rot, text }
const SKIP = new Set(['KHUNG TEN']); // the model-space frame is replaced by a paper-space one
const xfSegs = (m, segs) => segs.map(([t, ...ps]) => [t, ...ps.map((p) => ap(m, p))]);

function walk(ents, m, parentLayer, depth) {
  for (const e of ents) {
    const layer = e.layer === '0' && parentLayer ? parentLayer : e.layer;
    if (SKIP.has(layer)) continue;
    if (e.type === 'INSERT') {
      const b = doc.blocks.get(e.name);
      if (!b || depth > 6) continue;
      const cr = Math.cos(e.rot * RAD);
      const sr = Math.sin(e.rot * RAD);
      // T(p) . R(rot) . S(sx, sy) . T(-base)
      let n = [1, 0, 0, 1, -b.base[0], -b.base[1]];
      n = mul([e.sx, 0, 0, e.sy, 0, 0], n);
      n = mul([cr, sr, -sr, cr, 0, 0], n);
      n = mul([1, 0, 0, 1, e.p[0], e.p[1]], n);
      walk(b.entities, mul(m, n), layer, depth + 1);
    } else if (e.type === 'LINE') paths.push({ layer, segs: xfSegs(m, [['M', e.a], ['L', e.b]]) });
    else if (e.type === 'POLY') {
      const segs = e.pts.map((p, i) => [i ? 'L' : 'M', p]);
      if (e.closed) segs.push(['Z']);
      paths.push({ layer, segs: xfSegs(m, segs) });
      if (layer === 'COT' && e.closed) paths.push({ layer, segs: xfSegs(m, segs), fill: true }); // solid hatch
    } else if (e.type === 'ARC') paths.push({ layer, segs: xfSegs(m, arcBeziers(e.c, e.r, e.a0, e.a1)) });
    else if (e.type === 'CIRCLE') paths.push({ layer, segs: xfSegs(m, [...arcBeziers(e.c, e.r, 0, 360), ['Z']]) });
    else if (e.type === 'TEXT') {
      const s = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
      texts.push({ layer, p: ap(m, e.p), h: e.h * s, rot: Math.atan2(m[1], m[0]) / RAD, text: e.text });
    }
  }
}
walk(doc.entities, ID, null, 0);

// dimensions (DIMENSION entities are not parsed by parseDxf): drawn the way a PDF export flattens them
const plan = doc.entities.find((e) => e.type === 'INSERT' && e.name === 'MB-TANG7');
{
  const b = doc.blocks.get('MB-TANG7');
  const cr = Math.cos(plan.rot * RAD);
  const sr = Math.sin(plan.rot * RAD);
  const m = mul([1, 0, 0, 1, plan.p[0], plan.p[1]], mul([cr, sr, -sr, cr, 0, 0], [1, 0, 0, 1, -b.base[0], -b.base[1]]));
  const K = 1000;
  for (const [a0, b0, off] of [[[0, 0], [48, 0], -5.5], [[0, 0], [0, 20], 5.5], [[31, 34], [48, 34], 2.5]]) {
    const a = [a0[0] * K, a0[1] * K];
    const bb = [b0[0] * K, b0[1] * K];
    const L = Math.hypot(bb[0] - a[0], bb[1] - a[1]);
    const d = [(bb[0] - a[0]) / L, (bb[1] - a[1]) / L];
    const n = [-d[1], d[0]];
    const o = (p, k) => [p[0] + n[0] * k * K, p[1] + n[1] * k * K];
    const da = o(a, off);
    const db = o(bb, off);
    const ext = Math.sign(off) * 0.8;
    const seg = (p, q) => paths.push({ layer: 'KICH THUOC', segs: xfSegs(m, [['M', p], ['L', q]]) });
    seg(o(a, Math.sign(off) * 0.6), o(a, off + ext * 0.4));
    seg(o(bb, Math.sign(off) * 0.6), o(bb, off + ext * 0.4));
    seg([da[0] - d[0] * 0.6 * K, da[1] - d[1] * 0.6 * K], [db[0] + d[0] * 0.6 * K, db[1] + d[1] * 0.6 * K]);
    for (const p of [da, db]) {
      const t = 0.25 * K;
      seg([p[0] - (d[0] + n[0]) * t, p[1] - (d[1] + n[1]) * t], [p[0] + (d[0] + n[0]) * t, p[1] + (d[1] + n[1]) * t]); // 45° tick
    }
    const mid = [(da[0] + db[0]) / 2 + n[0] * 0.25 * K - d[0] * 1.2 * K, (da[1] + db[1]) / 2 + n[1] * 0.25 * K - d[1] * 1.2 * K];
    const rotDeg = Math.atan2(d[1], d[0]) / RAD + plan.rot;
    texts.push({ layer: 'KICH THUOC', p: ap(m, mid), h: 0.35 * K, rot: rotDeg, text: String(Math.round(L)) });
  }
}

// ------------------------------------------------------------------ sheet layout
let minX = Infinity;
let maxX = -Infinity;
let minY = Infinity;
let maxY = -Infinity;
for (const p of paths.flatMap((q) => q.segs.flatMap(([, ...ps]) => ps)).concat(texts.map((t) => t.p))) {
  minX = Math.min(minX, p[0]);
  maxX = Math.max(maxX, p[0]);
  minY = Math.min(minY, p[1]);
  maxY = Math.max(maxY, p[1]);
}
const FRAME = { x0: 20, y0: 10, x1: PAPER[0] - 10, y1: PAPER[1] - 10 };
const STRIP = 105; // title strip on the right, mm
const AREA = { x0: FRAME.x0 + 4, y0: FRAME.y0 + 4, x1: FRAME.x1 - STRIP - 4, y1: FRAME.y1 - 4 };
const wMm = (maxX - minX) / RATIO;
const hMm = (maxY - minY) / RATIO;
if (wMm > AREA.x1 - AREA.x0 || hMm > AREA.y1 - AREA.y0) throw new Error(`plan ${wMm.toFixed(0)} x ${hMm.toFixed(0)} mm does not fit the sheet`);
const ox = (AREA.x0 + AREA.x1) / 2 - wMm / 2;
const oy = (AREA.y0 + AREA.y1) / 2 - hMm / 2;
// model mm -> content units (1/10 pt)
const toC = (p) => [((p[0] - minX) / RATIO + ox) * MM * U, ((p[1] - minY) / RATIO + oy) * MM * U];
const n2 = (v) => String(+v.toFixed(2));
const pc = (p) => toC(p).map(n2).join(' ');

// ------------------------------------------------------------------ content stream
const deaccent = (s) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/²/g, '2')
    .replace(/[^\x20-\x7e]/g, '?');
const pdfStr = (s) => `(${deaccent(s).replace(/[\\()]/g, (c) => `\\${c}`)})`;

const STYLE = {
  TRUC: { w: 0.13, c: [0.85, 0, 0], dash: [12, 3, 2, 3] },
  'KICH THUOC': { w: 0.13, c: [0, 0.55, 0] },
  'NOI THAT': { w: 0.13, c: [0.55, 0.55, 0.55] },
  'O THUE': { w: 0.3, c: [0.75, 0, 0.75], dash: [6, 3] },
  THANG: { w: 0.25, c: [0.3, 0.3, 0.3] },
  COT: { w: 0.35, c: [0, 0, 0], fill: [0.45, 0.45, 0.45] },
  'TUONG-220': { w: 0.5, c: [0, 0, 0] },
  'TUONG-110': { w: 0.35, c: [0, 0, 0] },
  'Vách kính': { w: 0.18, c: [0, 0.55, 0.8] },
  CUA: { w: 0.18, c: [0.8, 0.3, 0] },
  'CUA SO': { w: 0.18, c: [0, 0.45, 0.8] },
  CHU: { w: 0.18, c: [0.2, 0.2, 0.2] },
  'TEN O THUE': { w: 0.18, c: [0, 0, 0] },
  'KY HIEU': { w: 0.25, c: [0, 0, 0] },
  'KHUNG TEN': { w: 0.5, c: [0, 0, 0] },
};
const usedLayers = [...new Set([...paths.map((p) => p.layer), ...texts.map((t) => t.layer)])];
const ORDER = Object.keys(STYLE).filter((l) => usedLayers.includes(l) || l === 'KHUNG TEN');
for (const l of usedLayers) if (!ORDER.includes(l)) ORDER.push(l);
const ocTag = (l) => `oc${ORDER.indexOf(l)}`;

const out = [];
const rgb = (c) => c.map(n2).join(' ');
function emitLayer(layer, ps, ts, unit) {
  const st = STYLE[layer] || { w: 0.18, c: [0, 0, 0] };
  out.push(`/OC /${ocTag(layer)} BDC`);
  out.push(`${n2(st.w * MM * unit)} w ${rgb(st.c)} RG ${rgb(st.fill || st.c)} rg`);
  if (st.dash) out.push(`[${st.dash.map((v) => n2(v * MM * unit)).join(' ')}] 0 d`);
  for (const p of ps) {
    const ops = p.segs.map(([t, ...q]) => (t === 'M' ? `${pc(q[0])} m` : t === 'L' ? `${pc(q[0])} l` : t === 'C' ? `${q.map(pc).join(' ')} c` : 'h'));
    out.push(`${ops.join(' ')} ${p.fill ? 'f' : 'S'}`);
  }
  if (st.dash) out.push('[] 0 d');
  for (const t of ts) {
    const [x, y] = toC(t.p);
    const size = ((t.h / RATIO) * MM * U) / 0.72; // cap height -> font size
    const c = Math.cos(t.rot * RAD);
    const s = Math.sin(t.rot * RAD);
    out.push(`BT /F1 ${n2(size)} Tf ${n2(c)} ${n2(s)} ${n2(-s)} ${n2(c)} ${n2(x)} ${n2(y)} Tm ${pdfStr(t.text)} Tj ET`);
  }
  out.push('EMC');
}

// model viewport: clipped, coordinates in 1/10 pt
out.push('q', `0.1 0 0 0.1 0 0 cm`);
const clip = [AREA.x0 * MM * U, AREA.y0 * MM * U, (AREA.x1 - AREA.x0) * MM * U, (AREA.y1 - AREA.y0) * MM * U];
out.push(`${clip.map(n2).join(' ')} re W n`);
for (const layer of ORDER) {
  if (layer === 'KHUNG TEN') continue;
  const ps = paths.filter((p) => p.layer === layer);
  const ts = texts.filter((t) => t.layer === layer);
  if (ps.length || ts.length) emitLayer(layer, ps, ts, U);
}
out.push('Q');

// paper space (pt): frame, title strip, scale bar
{
  const P = (x, y) => `${n2(x * MM)} ${n2(y * MM)}`;
  const line = (a, b) => `${P(...a)} m ${P(...b)} l S`;
  const rect = (x0, y0, x1, y1) => `${P(x0, y0)} m ${P(x1, y0)} l ${P(x1, y1)} l ${P(x0, y1)} l h S`;
  const txt = (x, y, size, s) => `BT /F1 ${size} Tf 1 0 0 1 ${n2(x * MM)} ${n2(y * MM)} Tm ${pdfStr(s)} Tj ET`;
  const sx = FRAME.x1 - STRIP;
  out.push(`/OC /${ocTag('KHUNG TEN')} BDC`, `${n2(0.7 * MM)} w 0 0 0 RG 0 0 0 rg`);
  out.push(rect(FRAME.x0, FRAME.y0, FRAME.x1, FRAME.y1), line([sx, FRAME.y0], [sx, FRAME.y1]));
  out.push(`${n2(0.25 * MM)} w`);
  const rows = [FRAME.y0 + 20, FRAME.y0 + 40, FRAME.y0 + 60, FRAME.y0 + 80, FRAME.y0 + 110, FRAME.y0 + 140];
  for (const y of rows) out.push(line([sx, y], [FRAME.x1, y]));
  const tx = sx + 4;
  out.push(
    txt(tx, FRAME.y0 + 7, 9, 'SO BAN VE: KT-07   KHO GIAY: A1'),
    txt(tx, FRAME.y0 + 27, 9, 'TY LE: 1:100   DON VI: mm'),
    txt(tx, FRAME.y0 + 47, 9, 'DON VI THIET KE A (mo phong)'),
    txt(tx, FRAME.y0 + 67, 9, 'CHU DAU TU DN-07 (mo phong)'),
    txt(tx, FRAME.y0 + 93, 12, 'MAT BANG TANG 7'),
    txt(tx, FRAME.y0 + 86, 8, 'Hang muc: kien truc'),
    txt(tx, FRAME.y0 + 123, 11, 'TOA VAN PHONG DN-07'),
    txt(tx, FRAME.y0 + 116, 8, 'Cong trinh mo phong'),
    txt(tx, FRAME.y0 + 155, 8, 'BAN VE MO PHONG - DUNG CHO DEMO,'),
    txt(tx, FRAME.y0 + 150, 8, 'KHONG PHAI HO SO CUA DU AN THAT.'),
  );
  // scale bar 0-5 m (50 mm at 1:100)
  const bx = tx;
  const by = FRAME.y0 + 175;
  out.push(rect(bx, by, bx + 50, by + 3));
  for (let i = 1; i < 5; i++) out.push(line([bx + i * 10, by], [bx + i * 10, by + 3]));
  out.push(txt(bx, by + 5, 7, '0'), txt(bx + 48, by + 5, 7, '5 m'));
  out.push('EMC');
}
const content = deflateSync(Buffer.from(out.join('\n'), 'latin1'));

// ------------------------------------------------------------------ PDF objects
const pdfName = (s) => (/^[\x20-\x7e]*$/.test(s) ? `(${s.replace(/[\\()]/g, (c) => `\\${c}`)})` : `<FEFF${[...s].map((ch) => ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')).join('')}>`);
const objs = [];
const add = (body) => objs.push(body) && objs.length; // returns object number
const W = PAPER[0] * MM;
const H = PAPER[1] * MM;
const ocgFirst = 6;
const ocgRefs = ORDER.map((_, i) => `${ocgFirst + i} 0 R`);
add(`<< /Type /Catalog /Pages 2 0 R /PageMode /UseOC /OCProperties << /OCGs [${ocgRefs.join(' ')}] /D << /Name (Layers) /Order [${ocgRefs.join(' ')}] /ON [${ocgRefs.join(' ')}] /OFF [] >> >> >>`);
add('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n2(W)} ${n2(H)}] /Resources << /Font << /F1 5 0 R >> /Properties << ${ORDER.map((l, i) => `/${ocTag(l)} ${ocgFirst + i} 0 R`).join(' ')} >> >> /Contents 4 0 R >>`);
add(null); // content stream (binary), written below
add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
for (const l of ORDER) add(`<< /Type /OCG /Name ${pdfName(l)} >>`);
const info = add('<< /Title (Mat bang tang 7 - mo phong) /Subject (Ban ve mo phong cho demo Leasing Twin) /Creator (generate-sample-pdf.mjs) >>');

const chunks = [];
let size = 0;
const put = (b) => {
  const buf = typeof b === 'string' ? Buffer.from(b, 'latin1') : b;
  chunks.push(buf);
  size += buf.length;
};
put('%PDF-1.6\n%\xe2\xe3\xcf\xd3\n');
const offsets = [];
objs.forEach((body, i) => {
  offsets.push(size);
  if (i === 3) {
    put(`${i + 1} 0 obj\n<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`);
    put(content);
    put('\nendstream\nendobj\n');
  } else put(`${i + 1} 0 obj\n${body}\nendobj\n`);
});
const xref = size;
put(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
put(`trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

mkdirSync(resolve(OUT, '..'), { recursive: true });
writeFileSync(OUT, Buffer.concat(chunks));
console.log(`wrote ${OUT}: ${paths.length} paths, ${texts.length} texts, ${ORDER.length} layers, A1 ${PAPER.join('x')} mm at 1:${RATIO}, plan ${wMm.toFixed(0)} x ${hMm.toFixed(0)} mm, ${size} bytes`);
