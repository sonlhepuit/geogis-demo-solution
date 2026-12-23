// Vector PDF floor plans -> the same `doc` shape that parseDxf returns (src/lease/plan.js), so that
// layerSummary(doc) and recognizePlan(doc, mapping, opts) work unchanged.
//
// CAD "Export to PDF" keeps CAD layers as Optional Content Groups (PDF layers); content is wrapped in
// `/OC /name BDC ... EMC`. Paths come from the operator list (pdf.js v6 `constructPath` carries the painting
// operator plus a flat DrawOPS buffer), text from getTextContent(). Without layers, primitives are grouped
// by stroke width + colour so the user can still assign roles in the layer table.
//
// Door and window symbols are plain lines and curves in a PDF. Once the user has said which layers hold
// doors and windows, symbolizeOpenings() clusters those primitives into pseudo-blocks + INSERTs shaped
// like CAD door/window blocks (local x along the wall, y = 0 on the wall line, door swing towards +y).

const PT_MM = 25.4 / 72;
const RAD = Math.PI / 180;

// Browser loader (same pattern as src/odoo/main.js). Node tests import 'pdfjs-dist/legacy/build/pdf.mjs'.
export async function loadPdfjs() {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  return pdfjs;
}

// affine [a, b, c, d, e, f] (x' = a x + c y + e, y' = b x + d y + f); mul(m, n) applies n first
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const ap = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const scl = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const len = (a) => Math.hypot(a[0], a[1]);
const norm = (a) => scl(a, 1 / (len(a) || 1));
const deg360 = (a) => ((a % 360) + 360) % 360;
const hexOf = (c) => (typeof c === 'string' ? c.toLowerCase() : Array.isArray(c) || ArrayBuffer.isView(c) ? `#${[...c].slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}` : '#000000');

// Circle through three points, or null when they are (nearly) collinear.
function circle3(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = dot(a, a);
  const b2 = dot(b, b);
  const c2 = dot(c, c);
  const cen = [(a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d, (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d];
  return { c: cen, r: len(sub(a, cen)) };
}

// A subpath made only of curves that lies on one circle becomes an ARC (or CIRCLE), like the CAD original.
function asArc(pts, layer) {
  if (pts.length < 4) return null;
  const closed = len(sub(pts[0], pts[pts.length - 1])) < 1e-6 * (1 + len(pts[0]));
  const fit = closed ? circle3(pts[0], pts[Math.floor(pts.length / 3)], pts[Math.floor((2 * pts.length) / 3)]) : circle3(pts[0], pts[Math.floor(pts.length / 2)], pts[pts.length - 1]);
  if (!fit || !Number.isFinite(fit.r) || fit.r <= 0) return null;
  if (pts.some((p) => Math.abs(len(sub(p, fit.c)) - fit.r) > Math.max(0.03 * fit.r, 1e-6))) return null;
  let sweep = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = sub(pts[i - 1], fit.c);
    const b = sub(pts[i], fit.c);
    sweep += Math.atan2(cross(a, b), dot(a, b)) / RAD;
  }
  if (Math.abs(sweep) > 359) return { type: 'CIRCLE', layer, c: fit.c, r: fit.r };
  const angOf = (p) => deg360(Math.atan2(p[1] - fit.c[1], p[0] - fit.c[0]) / RAD);
  const s = angOf(pts[0]);
  const e = angOf(pts[pts.length - 1]);
  return sweep > 0 ? { type: 'ARC', layer, c: fit.c, r: fit.r, a0: s, a1: e } : { type: 'ARC', layer, c: fit.c, r: fit.r, a0: e, a1: s };
}

// Key that is the same for a path drawn twice (e.g. a hatch fill under its stroked outline).
function entityKey(e) {
  const q = (p) => `${Math.round(p[0])},${Math.round(p[1])}`;
  if (e.type === 'LINE') return `${e.layer}|L|${[q(e.a), q(e.b)].sort().join('|')}`;
  if (e.type === 'CIRCLE') return `${e.layer}|C|${q(e.c)}|${Math.round(e.r)}`;
  if (e.type === 'ARC') return `${e.layer}|A|${q(e.c)}|${Math.round(e.r)}|${Math.round(e.a0)}|${Math.round(e.a1)}`;
  if (e.type === 'POLY') {
    const s = e.pts.map(q);
    if (!e.closed) {
      const f = s.join('|');
      const r = s.slice().reverse().join('|');
      return `${e.layer}|P|${f < r ? f : r}`;
    }
    let best = null;
    for (const seq of [s, s.slice().reverse()])
      for (let i = 0; i < seq.length; i++) {
        const k = [...seq.slice(i), ...seq.slice(0, i)].join('|');
        if (best === null || k < best) best = k;
      }
    return `${e.layer}|PC|${best}`;
  }
  return null;
}

const STROKE_OPS = ['stroke', 'closeStroke', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke'];
const FILL_OPS = ['fill', 'eoFill', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke'];
const CLOSE_OPS = ['closeStroke', 'closeFillStroke', 'closeEOFillStroke'];

// data: ArrayBuffer | Uint8Array. ratio: drawing scale denominator (1:100 -> 100).
// Returns { doc, info }; doc coordinates are real-world millimetres (insunits 4).
export async function pdfToDoc(pdfjs, data, { page = 1, ratio = 100 } = {}) {
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data.slice(0)) : new Uint8Array(data); // pdf.js may detach the buffer
  // verbosity 0: errors only (missing standard-font data only matters for rendering, not for text extraction)
  const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false, verbosity: 0 });
  const pdf = await task.promise;
  try {
    const pageNo = Math.max(1, Math.min(pdf.numPages, page | 0 || 1));
    const pg = await pdf.getPage(pageNo);
    const OPS = pdfjs.OPS;
    const opIs = (fn, names) => names.some((n) => OPS[n] === fn);

    // optional content groups -> layer names
    const ocNames = new Map();
    try {
      const occ = await pdf.getOptionalContentConfig();
      for (const [id, g] of occ) ocNames.set(id, g?.name || id);
    } catch {
      /* no optional content */
    }
    const firstId = (x) => (typeof x === 'string' ? x : Array.isArray(x) ? x.map(firstId).find(Boolean) : null);
    const ocLayer = (oc) => {
      if (!oc) return null;
      const id = oc.id || firstId(oc.ids) || firstId(oc.expression);
      return id ? ocNames.get(id) || `OC ${id}` : null;
    };

    // page box (with /Rotate applied as shown on screen) -> real-world mm
    const [vx0, vy0, vx1, vy1] = pg.view;
    const PW = vx1 - vx0;
    const PH = vy1 - vy0;
    const rotate = deg360(pg.rotate || 0);
    const k = PT_MM * ratio;
    const toMm = ([x, y]) => {
      const u = x - vx0;
      const v = y - vy0;
      const [px, py] = rotate === 90 ? [v, PW - u] : rotate === 180 ? [PW - u, PH - v] : rotate === 270 ? [PH - v, u] : [u, v];
      return [px * k, py * k];
    };
    const paperMm = (rotate === 90 || rotate === 270 ? [PH, PW] : [PW, PH]).map((v) => +(v * PT_MM).toFixed(1));

    const entities = [];
    const seen = new Set();
    const push = (e) => {
      const key = entityKey(e);
      if (key && seen.has(key)) return;
      if (key) seen.add(key);
      entities.push(e);
    };
    const stats = { paths: 0, images: 0, ocUsed: 0 };
    const fallbackLayer = (st, stroked) => {
      if (!stroked) return `PDF tô ${hexOf(st.fill)}`;
      const det = Math.sqrt(Math.abs(st.ctm[0] * st.ctm[3] - st.ctm[1] * st.ctm[2]));
      const w = st.lw * det * PT_MM;
      return `PDF nét ${w.toFixed(2).replace('.', ',')} mm ${hexOf(st.stroke)}`;
    };

    function addPath(op, buf, st, layer) {
      const stroked = opIs(op, STROKE_OPS);
      const filled = opIs(op, FILL_OPS);
      if (!buf || (!stroked && !filled)) return; // endPath (clipping) draws nothing
      stats.paths++;
      const L = layer || fallbackLayer(st, stroked);
      const subs = [];
      let cur = null;
      let pt = [0, 0];
      let start = [0, 0];
      const begin = (p) => {
        cur = { pts: [p], closed: false, curves: 0, lines: 0 };
        subs.push(cur);
      };
      const tp = (x, y) => ap(st.ctm, x, y);
      for (let i = 0; i < buf.length; ) {
        const c = buf[i++];
        if (c === 0) {
          pt = start = [buf[i++], buf[i++]];
          begin(tp(...pt));
        } else if (c === 1) {
          if (!cur) begin(tp(...pt));
          pt = [buf[i++], buf[i++]];
          cur.pts.push(tp(...pt));
          cur.lines++;
        } else if (c === 2 || c === 3) {
          if (!cur) begin(tp(...pt));
          const p0 = pt;
          let p1;
          let p2;
          let p3;
          if (c === 2) {
            p1 = [buf[i++], buf[i++]];
            p2 = [buf[i++], buf[i++]];
            p3 = [buf[i++], buf[i++]];
          } else {
            const q = [buf[i++], buf[i++]];
            p3 = [buf[i++], buf[i++]];
            p1 = add(p0, scl(sub(q, p0), 2 / 3));
            p2 = add(p3, scl(sub(q, p3), 2 / 3));
          }
          const n = 8;
          for (let s = 1; s <= n; s++) {
            const t = s / n;
            const m = 1 - t;
            const x = m * m * m * p0[0] + 3 * m * m * t * p1[0] + 3 * m * t * t * p2[0] + t * t * t * p3[0];
            const y = m * m * m * p0[1] + 3 * m * m * t * p1[1] + 3 * m * t * t * p2[1] + t * t * t * p3[1];
            cur.pts.push(tp(x, y));
          }
          pt = p3;
          cur.curves++;
        } else if (c === 4) {
          if (cur) cur.closed = true;
          pt = start;
          cur = null;
        } else break; // unknown operator: stop reading this path
      }
      if (filled || opIs(op, CLOSE_OPS)) for (const s of subs) if (!s.closed && s.pts.length > 2 && filled) s.closed = true;
      if (opIs(op, CLOSE_OPS) && subs.length) subs[subs.length - 1].closed = true;
      for (const s of subs) {
        let pts = s.pts.map(toMm);
        // drop repeated points
        pts = pts.filter((p, i) => i === 0 || len(sub(p, pts[i - 1])) > 1e-6);
        if (pts.length < 2) continue;
        if (s.closed && pts.length > 2 && len(sub(pts[0], pts[pts.length - 1])) < 1e-6) pts.pop();
        if (s.curves && !s.lines) {
          const arc = asArc(s.closed ? [...pts, pts[0]] : pts, L);
          if (arc) {
            push(arc);
            continue;
          }
        }
        if (pts.length === 2 && !s.closed) push({ type: 'LINE', layer: L, a: pts[0], b: pts[1] });
        else push({ type: 'POLY', layer: L, pts, closed: s.closed && pts.length > 2 });
      }
    }

    // ---- operator list: paths, transforms, styles, marked content
    const ops = await pg.getOperatorList();
    let st = { ctm: [1, 0, 0, 1, 0, 0], lw: 1, stroke: '#000000', fill: '#000000' };
    const stack = [];
    const mc = []; // marked-content stack of layer names (null = not optional content)
    const mcSeq = []; // every BDC/BMC in stream order, for matching text items
    const innermost = (s) => {
      for (let i = s.length - 1; i >= 0; i--) if (s[i]) return s[i];
      return null;
    };
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i];
      switch (fn) {
        case OPS.save:
          stack.push({ ...st });
          break;
        case OPS.restore:
          if (stack.length) st = stack.pop();
          break;
        case OPS.transform:
          st.ctm = mul(st.ctm, args);
          break;
        case OPS.paintFormXObjectBegin:
          stack.push({ ...st });
          if (args?.[0]) st.ctm = mul(st.ctm, args[0]);
          break;
        case OPS.paintFormXObjectEnd:
          if (stack.length) st = stack.pop();
          break;
        case OPS.setLineWidth:
          st.lw = args[0];
          break;
        case OPS.setGState:
          for (const [key, v] of args?.[0] || []) if (key === 'LW') st.lw = v;
          break;
        case OPS.setStrokeRGBColor:
          st.stroke = hexOf(args[0]);
          break;
        case OPS.setFillRGBColor:
          st.fill = hexOf(args[0]);
          break;
        case OPS.beginMarkedContent:
          mc.push(null);
          mcSeq.push(null);
          break;
        case OPS.beginMarkedContentProps: {
          const name = args?.[0] === 'OC' ? ocLayer(args[1]) : null;
          if (name) stats.ocUsed++;
          mc.push(name);
          mcSeq.push(name);
          break;
        }
        case OPS.endMarkedContent:
          mc.pop();
          break;
        case OPS.constructPath:
          addPath(args[0], args[1]?.[0], st, innermost(mc));
          break;
        case OPS.paintImageXObject:
        case OPS.paintInlineImageXObject:
        case OPS.paintImageMaskXObject:
          stats.images++;
          break;
        default:
          break;
      }
    }

    // ---- text: marked-content items appear in the same order as in the operator list
    const tc = await pg.getTextContent({ includeMarkedContent: true });
    const begins = tc.items.filter((it) => it.type === 'beginMarkedContent' || it.type === 'beginMarkedContentProps').length;
    const seqOk = begins === mcSeq.length;
    const tstack = [];
    let kk = 0;
    for (const it of tc.items) {
      if (it.type === 'beginMarkedContent' || it.type === 'beginMarkedContentProps') {
        tstack.push(seqOk ? mcSeq[kk] : null);
        kk++;
        continue;
      }
      if (it.type === 'endMarkedContent') {
        tstack.pop();
        continue;
      }
      const text = (it.str || '').trim();
      if (!text) continue;
      const [a, b, c, d, e, f] = it.transform;
      const size = Math.hypot(c, d);
      const p = toMm([e, f]);
      // rotation as shown on the page
      const q = toMm([e + a, f + b]);
      push({ type: 'TEXT', layer: innermost(tstack) || 'PDF chữ', p, h: size * 0.72 * k, rot: deg360(Math.atan2(q[1] - p[1], q[0] - p[0]) / RAD), text });
    }

    const layers = [...new Set(entities.map((e) => e.layer))].sort((x, y) => x.localeCompare(y));
    const doc = { insunits: 4, blocks: new Map(), entities, unsupported: stats.images ? { 'ảnh raster': stats.images } : {}, source: 'pdf' };
    const info = { pages: pdf.numPages, page: pageNo, layers, ocg: stats.ocUsed > 0, paperMm, ratio, rotate, paths: stats.paths, images: stats.images, textLayers: seqOk };
    return { doc, info };
  } finally {
    task.destroy();
  }
}

// ---------------------------------------------------------------- doors / windows -> pseudo-blocks
const UNIT_M = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1 };
const SYMBOL_TYPES = new Set(['LINE', 'POLY', 'ARC', 'CIRCLE']);

function arcPoints(e, n = 12) {
  let a1 = e.a1;
  while (a1 <= e.a0) a1 += 360;
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = (e.a0 + ((a1 - e.a0) * i) / n) * RAD;
    return [e.c[0] + e.r * Math.cos(a), e.c[1] + e.r * Math.sin(a)];
  });
}
const pointsOf = (e) =>
  e.type === 'LINE' ? [e.a, e.b] : e.type === 'POLY' ? e.pts : e.type === 'ARC' ? arcPoints(e) : e.type === 'CIRCLE' ? arcPoints({ c: e.c, r: e.r, a0: 0, a1: 360 }) : [];
const segsOf = (e) => {
  if (e.type === 'LINE') return [[e.a, e.b]];
  if (e.type !== 'POLY') return [];
  const out = [];
  for (let i = 0; i + 1 < e.pts.length + (e.closed ? 1 : 0); i++) out.push([e.pts[i], e.pts[(i + 1) % e.pts.length]]);
  return out;
};

// For layers mapped to 'door' / 'window', replace their loose primitives by one INSERT per symbol.
// Returns a new doc; the input is not modified.
export function symbolizeOpenings(doc, mapping) {
  const k = UNIT_M[doc.insunits] ?? 0.001; // doc units -> metres
  const kindOf = (l) => mapping[l] || 'ignore';
  const walls = [];
  for (const e of doc.entities) {
    if (kindOf(e.layer) !== 'wall') continue;
    for (const [a, b] of segsOf(e)) {
      const L = len(sub(b, a));
      if (L * k >= 0.5) walls.push({ a, b, u: norm(sub(b, a)), L });
    }
  }
  const keep = [];
  const groups = new Map();
  for (const e of doc.entities) {
    const kind = kindOf(e.layer);
    if ((kind === 'door' || kind === 'window') && SYMBOL_TYPES.has(e.type)) {
      if (!groups.has(e.layer)) groups.set(e.layer, []);
      groups.get(e.layer).push(e);
    } else keep.push(e);
  }
  const blocks = new Map(doc.blocks);
  let count = 0;
  const tol = 0.12 / k;
  for (const [layer, prims] of groups) {
    const kind = kindOf(layer);
    const boxes = prims.map((e) => {
      const pts = pointsOf(e);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys), pts };
    });
    // union-find over touching bounding boxes (sweep along x)
    const parent = prims.map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const order = boxes.map((_, i) => i).sort((p, q) => boxes[p].minX - boxes[q].minX);
    for (let ii = 0; ii < order.length; ii++) {
      const i = order[ii];
      const A = boxes[i];
      for (let jj = ii + 1; jj < order.length; jj++) {
        const j = order[jj];
        const B = boxes[j];
        if (B.minX > A.maxX + tol) break;
        if (B.minY <= A.maxY + tol && B.maxY >= A.minY - tol) parent[find(i)] = find(j);
      }
    }
    const clusters = new Map();
    prims.forEach((_, i) => {
      const r = find(i);
      if (!clusters.has(r)) clusters.set(r, []);
      clusters.get(r).push(i);
    });
    for (const idx of clusters.values()) {
      const members = idx.map((i) => prims[i]);
      const pts = idx.flatMap((i) => boxes[i].pts);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const c = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
      // the longest straight piece: a door leaf (across the wall) or a window line (along the wall)
      let dir = null;
      let best = 0;
      for (const e of members)
        for (const [a, b] of segsOf(e)) {
          const L = len(sub(b, a));
          if (L > best) {
            best = L;
            dir = norm(sub(b, a));
          }
        }
      // host wall: nearby long wall face, parallel to window lines / perpendicular to door leaves
      const near = [];
      for (const w of walls) {
        const lineDist = Math.abs(cross(w.u, sub(c, w.a)));
        if (lineDist * k > 2) continue;
        const t = dot(sub(c, w.a), w.u);
        const gap = t < 0 ? -t : t > w.L ? t - w.L : 0;
        if (gap * k > 2.5) continue;
        const aligned = !dir || (kind === 'window' ? Math.abs(cross(w.u, dir)) < 0.05 : Math.abs(dot(w.u, dir)) < 0.05);
        near.push({ w, score: lineDist + 0.3 * gap, aligned });
      }
      const pool = near.some((x) => x.aligned) ? near.filter((x) => x.aligned) : near;
      pool.sort((p, q) => p.score - q.score);
      const host = pool[0]?.w || null;
      let u = host ? host.u : dir ? (kind === 'window' ? dir : [dir[1], -dir[0]]) : [1, 0];
      let nv = [-u[1], u[0]];
      const ext = () => {
        const lx = pts.map((p) => dot(sub(p, c), u));
        const ly = pts.map((p) => dot(sub(p, c), nv));
        return { x0: Math.min(...lx), x1: Math.max(...lx), y0: Math.min(...ly), y1: Math.max(...ly) };
      };
      let ex = ext();
      let origin;
      if (kind === 'door') {
        // the hinge side is the end of the symbol lying on the wall; flip so the swing goes to +y
        if (host) {
          const dLo = Math.abs(cross(host.u, sub(add(c, scl(nv, ex.y0)), host.a)));
          const dHi = Math.abs(cross(host.u, sub(add(c, scl(nv, ex.y1)), host.a)));
          if (dHi < dLo) {
            u = scl(u, -1);
            nv = scl(nv, -1);
            ex = ext();
          }
        }
        // 1 µm towards the swing keeps the hinge line at local y <= 0 despite rounding, so recognizePlan puts
        // the opening on the hinge line (its test is minY <= 0 <= maxY)
        origin = add(c, add(scl(u, (ex.x0 + ex.x1) / 2), scl(nv, ex.y0 + 1e-6 / k)));
      } else origin = add(c, add(scl(u, (ex.x0 + ex.x1) / 2), scl(nv, (ex.y0 + ex.y1) / 2)));
      const rot = Math.atan2(u[1], u[0]) / RAD;
      const loc = (p) => [dot(sub(p, origin), u), dot(sub(p, origin), nv)];
      const local = members.map((e) => {
        if (e.type === 'LINE') return { type: 'LINE', layer: '0', a: loc(e.a), b: loc(e.b) };
        if (e.type === 'POLY') return { type: 'POLY', layer: '0', pts: e.pts.map(loc), closed: e.closed };
        if (e.type === 'ARC') return { type: 'ARC', layer: '0', c: loc(e.c), r: e.r, a0: deg360(e.a0 - rot), a1: deg360(e.a1 - rot) };
        return { type: 'CIRCLE', layer: '0', c: loc(e.c), r: e.r };
      });
      const name = `PDF-${kind === 'door' ? 'DOOR' : 'WIN'}-${++count}`;
      blocks.set(name, { name, base: [0, 0], entities: local });
      keep.push({ type: 'INSERT', layer, name, p: origin, sx: 1, sy: 1, rot });
    }
  }
  return { ...doc, blocks, entities: keep, symbols: count };
}
