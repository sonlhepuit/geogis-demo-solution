// Leasing Twin furniture layouts (pure logic, runs in Node): a tenant or broker arranges blocks (desk
// clusters, meeting rooms, pantry, reception…) inside one unit. Works on a copy: the landlord's plan is
// never changed. Items are { id, k, x, y, r, n?, w? }: kind, centre in plan metres, quarter turns, and for
// desk clusters the number of facing pairs and the pair width.
import { pointInPolygon, distToSeg, polygonCentroid, outlineEdges, fillDesks } from './plan.js';

const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// code: one letter used in share links (never reuse or change a letter: old links must keep working)
export const CATALOG = {
  desk: { code: 'd', vi: 'Cụm bàn', en: 'Desks', icon: '🪑', d: 2.9, h: 0.9, rots: 2 },
  meeting: { code: 'm', vi: 'Phòng họp 8', en: 'Meeting 8', icon: '👥', w: 3.2, d: 4.0, h: 2.7, rots: 2, room: true, cap: 8, meet: true },
  huddle: { code: 'h', vi: 'Họp nhỏ 4', en: 'Huddle 4', icon: '💬', w: 2.4, d: 2.8, h: 2.7, rots: 2, room: true, cap: 4, meet: true },
  board: { code: 'b', vi: 'Họp lớn 14', en: 'Boardroom 14', icon: '📊', w: 4.2, d: 6.2, h: 2.7, rots: 2, room: true, cap: 14, meet: true },
  office: { code: 'o', vi: 'P. giám đốc', en: 'Office', icon: '💼', w: 3.0, d: 3.6, h: 2.7, rots: 2, room: true, seats: 1 },
  pantry: { code: 'p', vi: 'Pantry', en: 'Pantry', icon: '☕', w: 3.0, d: 4.2, h: 2.7, rots: 2, room: true },
  phone: { code: 'f', vi: 'Buồng gọi', en: 'Phone booth', icon: '📞', w: 1.2, d: 1.2, h: 2.3, rots: 2, room: true },
  reception: { code: 'r', vi: 'Lễ tân', en: 'Reception', icon: '🛎', w: 2.6, d: 1.9, h: 1.1, rots: 4, seats: 1 },
  sofa: { code: 's', vi: 'Tiếp khách', en: 'Lounge', icon: '🛋', w: 2.8, d: 2.4, h: 0.8, rots: 4 },
  cabinet: { code: 'c', vi: 'Tủ hồ sơ', en: 'Cabinets', icon: '🗄', w: 2.4, d: 0.5, h: 1.2, rots: 2 },
};
const BY_CODE = Object.fromEntries(Object.entries(CATALOG).map(([k, c]) => [c.code, k]));
export const DESK_W = 1.4; // default width of a facing pair
export const DESK_MAX = 6; // pairs in one cluster
export const itemLabel = (k, lang = 'vi') => CATALOG[k][lang === 'en' ? 'en' : 'vi'];

let seq = 0;
export const newId = () => `i${(++seq).toString(36)}`;

export function itemSize(it) {
  const c = CATALOG[it.k];
  const w = it.k === 'desk' ? (it.n || 1) * (it.w || DESK_W) : c.w;
  return it.r % 2 ? [c.d, w] : [w, c.d];
}
export function itemRect(it) {
  const [w, d] = itemSize(it);
  return [it.x - w / 2, it.y - d / 2, it.x + w / 2, it.y + d / 2];
}
const rectPoly = (r) => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
export const overlaps = (r, q, e = 0.02) => r[0] < q[2] - e && r[2] > q[0] + e && r[1] < q[3] - e && r[3] > q[1] + e;

// ---------------------------------------------------------------- rectangle geometry
const inRect = (p, r) => p[0] > r[0] && p[0] < r[2] && p[1] > r[1] && p[1] < r[3];
const pointRect = (p, r) => Math.hypot(Math.max(r[0] - p[0], 0, p[0] - r[2]), Math.max(r[1] - p[1], 0, p[1] - r[3]));
function segHitsRect(a, b, r) {
  // Liang–Barsky clip
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - r[0]], [dx, r[2] - a[0]], [-dy, a[1] - r[1]], [dy, r[3] - a[1]]]) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}
export function segRectDist(a, b, r) {
  if (segHitsRect(a, b, r)) return 0;
  return Math.min(pointRect(a, r), pointRect(b, r), ...rectPoly(r).map((c) => distToSeg(c, a, b)));
}

// ---------------------------------------------------------------- one unit, prepared for fast checks
// issue codes: out (outside the unit), wall, solid (column / core), door (blocks an entrance), overlap
export function createSpace(plan, unit) {
  const poly = unit.poly;
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  const bb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const edges = outlineEdges(poly);
  const near = (a, b, m) => Math.max(a[0], b[0]) > bb[0] - m && Math.min(a[0], b[0]) < bb[2] + m && Math.max(a[1], b[1]) > bb[1] - m && Math.min(a[1], b[1]) < bb[3] + m;
  const walls = plan.walls.filter((w) => near(w.a, w.b, 0.6));
  const ends = (o) => [[o.c[0] - (o.u[0] * o.w) / 2, o.c[1] - (o.u[1] * o.w) / 2], [o.c[0] + (o.u[0] * o.w) / 2, o.c[1] + (o.u[1] * o.w) / 2]];
  // facade glass closes the wall: treat it as a wall too
  const glass = plan.openings.filter((o) => o.kind === 'window').map((o) => ({ s: ends(o), t: o.t || 0.1 })).filter((g) => near(g.s[0], g.s[1], 0.6));
  const doors = plan.openings.filter((o) => {
    if ((o.kind !== 'door' && !o.leaf) || !near(o.c, o.c, 0.6)) return false;
    const n = [-o.u[1] * 0.5, o.u[0] * 0.5];
    return pointInPolygon([o.c[0] + n[0], o.c[1] + n[1]], poly) || pointInPolygon([o.c[0] - n[0], o.c[1] - n[1]], poly);
  });
  const solids = [...plan.columns, ...plan.cores].filter((s) => s.some((p) => near(p, p, 0.6)) || pointInPolygon(polygonCentroid(s), poly));

  // lines items can align to
  const vx = [];
  const hy = [];
  const axis = (a, b, t) => {
    // a block touches the low face of a wall with its high edge and the high face with its low edge
    const put = (list, v, p, q) => {
      const from = Math.min(p, q);
      const to = Math.max(p, q);
      if (t > 0) list.push({ v: v - t / 2, from, to, edge: 1 }, { v: v + t / 2, from, to, edge: 0 });
      else list.push({ v, from, to });
    };
    if (Math.abs(a[0] - b[0]) < 0.02) put(vx, a[0], a[1], b[1]);
    else if (Math.abs(a[1] - b[1]) < 0.02) put(hy, a[1], a[0], b[0]);
  };
  walls.forEach((w) => axis(w.a, w.b, w.t));
  glass.forEach((g) => axis(g.s[0], g.s[1], g.t));
  solids.forEach((s) => s.forEach((p, i) => axis(p, s[(i + 1) % s.length], 0)));

  function hard(r) {
    const e = 0.03;
    const q = [r[0] + e, r[1] + e, r[2] - e, r[3] - e];
    const out = [];
    const cs = rectPoly(q);
    if (cs.some((c) => !pointInPolygon(c, poly)) || edges.some(([a, b]) => segHitsRect(a, b, q))) out.push('out');
    if (walls.some((w) => segRectDist(w.a, w.b, q) < w.t / 2) || glass.some((g) => segRectDist(g.s[0], g.s[1], q) < g.t / 2)) out.push('wall');
    if (solids.some((s) => s.some((p, i) => inRect(p, q) || segHitsRect(p, s[(i + 1) % s.length], q)) || pointInPolygon([(q[0] + q[2]) / 2, (q[1] + q[3]) / 2], s))) out.push('solid');
    if (doors.some((d) => pointRect(d.c, q) < d.w / 2 + 0.5)) out.push('door');
    return out;
  }
  const check = (it, items = []) => {
    const r = itemRect(it);
    const out = hard(r);
    if (items.some((o) => o.id !== it.id && overlaps(r, itemRect(o)))) out.push('overlap');
    return out;
  };
  const issues = (items) => {
    const m = new Map();
    for (const it of items) {
      const e = check(it, items);
      if (e.length) m.set(it.id, e);
    }
    return m;
  };

  // align edges with walls, columns and neighbours; otherwise a 5 cm grid
  function snap(it, items = [], tol = 0.22) {
    const [w, d] = itemSize(it);
    const r = itemRect(it);
    const others = items.filter((o) => o.id !== it.id).map(itemRect);
    const lx = [...vx, ...others.flatMap((q) => [{ v: q[0], from: q[1], to: q[3] }, { v: q[2], from: q[1], to: q[3] }])];
    const ly = [...hy, ...others.flatMap((q) => [{ v: q[1], from: q[0], to: q[2] }, { v: q[3], from: q[0], to: q[2] }])];
    const best = (lines, lo, hi, c0, c1) => {
      let b = null;
      for (const l of lines) {
        if (l.to < c0 - 1.5 || l.from > c1 + 1.5) continue;
        for (const [edge, off, side] of [[lo, (hi - lo) / 2, 0], [hi, -(hi - lo) / 2, 1]]) {
          if (l.edge != null && l.edge !== side) continue;
          const gap = Math.abs(l.v - edge);
          if (gap <= tol && (!b || gap < b.gap)) b = { gap, c: l.v + off, v: l.v };
        }
      }
      return b;
    };
    const bx = best(lx, r[0], r[2], r[1], r[3]);
    const by = best(ly, r[1], r[3], r[0], r[2]);
    const g = (v) => Math.round(v * 20) / 20;
    const nx = bx ? bx.c : g(it.x - w / 2) + w / 2;
    const ny = by ? by.c : g(it.y - d / 2) + d / 2;
    return { x: clamp(nx, bb[0], bb[2]), y: clamp(ny, bb[1], bb[3]), gx: bx?.v ?? null, gy: by?.v ?? null };
  }

  const glassDist = (p) => (glass.length ? Math.min(...glass.map((g) => distToSeg(p, g.s[0], g.s[1]))) : 6);
  const doorDist = (p) => (doors.length ? Math.min(...doors.map((d) => len(d.c, p))) : 6);
  const against = (r) => rectPoly(r).filter((a, i, all) => {
    const b = all[(i + 1) % 4];
    const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return walls.some((w) => distToSeg(m, w.a, w.b) < w.t / 2 + 0.12);
  }).length;

  // Find a spot for a new block. Free space first; for rooms and larger pieces desks may be displaced
  // (the caller removes them), preferring spots that cost the fewest seats.
  function place(kind, items, { step = 0.25, displace = true, n = 2 } = {}) {
    const c = CATALOG[kind];
    const fixed = items.filter((o) => o.k !== 'desk').map(itemRect);
    const desks = splitDesks(items.filter((o) => o.k === 'desk')).map(itemRect);
    let best = null;
    for (let r = 0; r < c.rots; r++) {
      const probe = { id: 'new', k: kind, r, x: 0, y: 0, ...(kind === 'desk' ? { n, w: DESK_W } : {}) };
      const [w, d] = itemSize(probe);
      for (let x = bb[0] + w / 2; x <= bb[2] - w / 2 + 1e-6; x += step)
        for (let y = bb[1] + d / 2; y <= bb[3] - d / 2 + 1e-6; y += step) {
          const s = snap({ ...probe, x, y }, items, 0.14);
          const it = { ...probe, x: s.x, y: s.y };
          const q = itemRect(it);
          if (fixed.some((o) => overlaps(q, o))) continue;
          const lost = desks.filter((o) => overlaps(q, o)).length;
          if (lost && (!displace || kind === 'desk')) continue;
          const p = [it.x, it.y];
          const gd = Math.min(glassDist(p), 9);
          const dd = doorDist(p);
          let score = -lost * 2.5 + against(q) * (c.room || kind === 'cabinet' ? 1.6 : 0.4);
          if (c.room) score += gd * 0.8;
          else if (kind === 'desk') score -= gd * 0.4;
          else if (kind === 'reception' || kind === 'sofa') {
            score -= dd * 0.9;
            // face the entrance: the open side (local +y) should look at the nearest door
            const door = doors.reduce((a, o) => (!a || len(o.c, p) < len(a.c, p) ? o : a), null);
            if (door) {
              const f = [[0, 1], [-1, 0], [0, -1], [1, 0]][r];
              const v = [door.c[0] - p[0], door.c[1] - p[1]];
              score += ((f[0] * v[0] + f[1] * v[1]) / (Math.hypot(...v) || 1)) * 1.2;
            }
          }
          if (best && score <= best.score) continue;
          if (hard(q).length) continue;
          best = { score, lost, item: { ...it, id: newId() } };
        }
    }
    return best;
  }

  // remove only the desk pairs a new block sits on; the rest of each cluster stays
  function clearUnder(items, rects) {
    const out = [];
    let lost = 0;
    for (const it of items) {
      if (it.k !== 'desk' || !rects.some((r) => overlaps(itemRect(it), r))) {
        out.push(it);
        continue;
      }
      const keep = splitDesks([it]).filter((p) => !rects.some((r) => overlaps(itemRect(p), r)));
      lost += it.n - keep.length;
      out.push(...joinDesks(keep));
    }
    return { items: out, seats: lost * 2 };
  }

  // let the machine lay out desks again around the rooms the user placed
  function refill(items, density = 'std') {
    const keep = items.filter((o) => o.k !== 'desk');
    const pairs = fillDesks(plan, unit, density, keep.map(itemRect));
    return [...keep, ...joinDesks(pairs.map(pairToItem))];
  }

  // the automatic layout places rooms on a coarse grid: nudge them off walls they slightly touch,
  // one by one, or all together when they stand side by side
  function settle(items) {
    const bad = items.filter((it) => check(it, items).length);
    if (!bad.length) return items;
    const steps = [0.05, 0.1, 0.15, 0.2].flatMap((e) => [[e, 0], [-e, 0], [0, e], [0, -e], [e, e], [-e, e], [e, -e], [-e, -e]]);
    let cur = items;
    for (const it of bad)
      for (const [dx, dy] of steps) {
        const t = { ...it, x: it.x + dx, y: it.y + dy };
        if (check(t, cur).length) continue;
        cur = cur.map((o) => (o.id === it.id ? t : o));
        break;
      }
    if (!issues(cur).size) return cur;
    for (const [dx, dy] of steps) {
      const all = items.map((o) => (o.k === 'desk' ? o : { ...o, x: o.x + dx, y: o.y + dy }));
      if (!issues(all).size) return all;
    }
    return cur;
  }
  const fromFit = (fit) => settle(itemsFromFit(fit));

  return { plan, unit, bb, poly, doors, check, issues, snap, place, clearUnder, refill, fromFit };
}

// ---------------------------------------------------------------- desk clusters
const pairToItem = (p) => ({ id: newId(), k: 'desk', x: p.c[0], y: p.c[1], r: p.horiz ? 0 : 1, n: 1, w: p.w });
export function splitDesks(items) {
  return items.flatMap((it) => {
    const w = it.w || DESK_W;
    return Array.from({ length: it.n || 1 }, (_, i) => {
      const o = (i - ((it.n || 1) - 1) / 2) * w;
      return { ...it, id: newId(), n: 1, w, x: it.x + (it.r % 2 ? 0 : o), y: it.y + (it.r % 2 ? o : 0) };
    });
  });
}
export function joinDesks(pairs, max = 4) {
  const left = pairs.slice().sort((a, b) => a.r - b.r || (a.r % 2 ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x));
  const out = [];
  let run = [];
  const flush = () => {
    if (!run.length) return;
    out.push({ ...run[0], id: newId(), n: run.length, x: run.reduce((s, p) => s + p.x, 0) / run.length, y: run.reduce((s, p) => s + p.y, 0) / run.length });
    run = [];
  };
  for (const p of left) {
    const q = run[run.length - 1];
    const along = q && (p.r % 2 ? p.y - q.y : p.x - q.x);
    const across = q && (p.r % 2 ? p.x - q.x : p.y - q.y);
    if (!q || q.r !== p.r || q.w !== p.w || Math.abs(across) > 0.01 || Math.abs(along - p.w) > 0.02 || run.length >= max) flush();
    run.push(p);
  }
  flush();
  return out;
}

export function itemsFromFit(fit) {
  const rooms = (fit.rooms || []).filter((r) => CATALOG[r.kind]).map((r) => {
    const [x0, y0, x1, y1] = r.rect;
    const c = CATALOG[r.kind];
    return { id: newId(), k: r.kind, x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: Math.abs(x1 - x0 - c.w) < 0.05 ? 0 : 1 };
  });
  return [...rooms, ...joinDesks((fit.pairs || []).map(pairToItem))];
}

// items -> the { pairs, seats, rooms } shape used by the 3D scene and the brochure
export function toFit(items, { lang = 'vi', need = null } = {}) {
  const pairs = splitDesks(items.filter((i) => i.k === 'desk')).map((p) => ({ c: [p.x, p.y], horiz: p.r % 2 === 0, w: p.w }));
  const rooms = [];
  const props = [];
  let seats = pairs.length * 2;
  let meetSeats = 0;
  for (const it of items) {
    if (it.k === 'desk') continue;
    const c = CATALOG[it.k];
    const rect = itemRect(it);
    seats += c.seats || 0;
    if (c.meet) meetSeats += c.cap;
    const o = { kind: it.k, cap: c.cap || 0, rect, poly: rectPoly(rect), label: itemLabel(it.k, lang), r: it.r };
    (c.room ? rooms : props).push(o);
  }
  const meets = rooms.filter((r) => CATALOG[r.kind].meet).length;
  const fit = { pairs, seats, rooms, props, meets, meetSeats, density: 'custom', custom: true };
  if (need) {
    fit.need = need;
    fit.missing = Math.max(0, (need.meeting || 0) - meets) + (need.pantry && !rooms.some((r) => r.kind === 'pantry') ? 1 : 0);
    fit.fits = seats >= (need.people || 0) && !fit.missing;
  }
  return fit;
}

export function summary(items, lang = 'vi') {
  const f = toFit(items, { lang });
  const count = {};
  for (const it of items) if (it.k !== 'desk') count[it.k] = (count[it.k] || 0) + 1;
  const rooms = Object.entries(count).map(([k, n]) => `${n > 1 ? `${n} × ` : ''}${itemLabel(k, lang)}`);
  return { seats: f.seats, meets: f.meets, meetSeats: f.meetSeats, rooms, text: [`${f.seats} ${lang === 'en' ? 'seats' : 'chỗ'}`, ...rooms].join(', ') };
}

// ---------------------------------------------------------------- share links
// Compact text for a URL: "1" + items joined by "." ; each item = kind letter, turn, pairs, then x, y (and
// pair width when not standard) in cm from the unit's corner, base 36, separated by "-".
export function encodeLayout(items, unit) {
  const x0 = Math.min(...unit.poly.map((p) => p[0]));
  const y0 = Math.min(...unit.poly.map((p) => p[1]));
  const cm = (v) => Math.max(0, Math.round(v * 100)).toString(36);
  return `1${items
    .map((i) => `${CATALOG[i.k].code}${i.r}${i.k === 'desk' ? i.n : 0}${cm(i.x - x0)}-${cm(i.y - y0)}${i.k === 'desk' && Math.abs((i.w || DESK_W) - DESK_W) > 0.001 ? `-${cm(i.w)}` : ''}`)
    .join('.')}`;
}
// Links are untrusted input: unknown kinds, broken numbers and out-of-range positions are dropped.
export function decodeLayout(text, unit) {
  if (typeof text !== 'string' || text[0] !== '1' || text.length > 6000) return null;
  const xs = unit.poly.map((p) => p[0]);
  const ys = unit.poly.map((p) => p[1]);
  const [x0, y0, x1, y1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const items = [];
  for (const part of text.slice(1).split('.').slice(0, 300)) {
    const m = /^([a-z])([0-3])([0-6])([0-9a-z]{1,5})-([0-9a-z]{1,5})(?:-([0-9a-z]{1,3}))?$/.exec(part);
    const k = m && BY_CODE[m[1]];
    if (!k) continue;
    const x = x0 + parseInt(m[4], 36) / 100;
    const y = y0 + parseInt(m[5], 36) / 100;
    if (x > x1 + 0.5 || y > y1 + 0.5) continue;
    const it = { id: newId(), k, x, y, r: Number(m[2]) % CATALOG[k].rots };
    if (k === 'desk') {
      it.n = clamp(Number(m[3]) || 1, 1, DESK_MAX);
      it.w = m[6] ? clamp(parseInt(m[6], 36) / 100, 1, 2) : DESK_W;
    }
    items.push(it);
  }
  return items;
}

// ---------------------------------------------------------------- comparison figures
// average direct-sun hours at the desks and the share of desks with more than `glare` hours
export function sunAtDesks(map, fit, glare = 2) {
  if (!map || !fit.pairs.length) return null;
  let sum = 0;
  let hot = 0;
  let n = 0;
  for (const p of fit.pairs)
    for (const s of [1, -1]) {
      const q = p.horiz ? [p.c[0], p.c[1] + s * 0.7] : [p.c[0] + s * 0.7, p.c[1]];
      const i = Math.floor((q[0] - map.minX) / map.step);
      const j = Math.floor((q[1] - map.minY) / map.step);
      if (i < 0 || j < 0 || i >= map.nx || j >= map.ny) continue;
      const h = map.hours[j * map.nx + i];
      sum += h;
      if (h > glare) hot++;
      n++;
    }
  return n ? { avg: sum / n, hot: hot / n } : null;
}

// Small plan of one unit with its furniture (used in comparison, proposals and the admin lead list).
export function layoutSvg(plan, unit, fit, { width = 220, height = 150, labels = true } = {}) {
  const s = createSpaceBox(unit);
  const pad = 0.5;
  const W = s[2] - s[0] + pad * 2;
  const H = s[3] - s[1] + pad * 2;
  const f = (v) => v.toFixed(2);
  const X = (x) => x - s[0] + pad;
  const Y = (y) => s[3] - y + pad;
  const pts = (poly) => poly.map((p) => `${f(X(p[0]))},${f(Y(p[1]))}`).join(' ');
  const rect = (r, cls) => `<rect class="${cls}" x="${f(X(r[0]))}" y="${f(Y(r[3]))}" width="${f(r[2] - r[0])}" height="${f(r[3] - r[1])}"/>`;
  const near = (a, b) => Math.max(a[0], b[0]) > s[0] - pad && Math.min(a[0], b[0]) < s[2] + pad && Math.max(a[1], b[1]) > s[1] - pad && Math.min(a[1], b[1]) < s[3] + pad;
  const line = (a, b, w, cls) => `<line class="${cls}" x1="${f(X(a[0]))}" y1="${f(Y(a[1]))}" x2="${f(X(b[0]))}" y2="${f(Y(b[1]))}" stroke-width="${f(w)}"/>`;
  const ends = (o) => [[o.c[0] - (o.u[0] * o.w) / 2, o.c[1] - (o.u[1] * o.w) / 2], [o.c[0] + (o.u[0] * o.w) / 2, o.c[1] + (o.u[1] * o.w) / 2]];
  const out = [`<polygon class="ls-unit" points="${pts(unit.poly)}"/>`];
  for (const r of fit?.rooms || []) out.push(rect(r.rect, r.kind === 'pantry' ? 'ls-pantry' : 'ls-room'));
  for (const r of fit?.props || []) out.push(rect(r.rect, 'ls-prop'));
  for (const p of fit?.pairs || []) {
    const h = p.w / 2 - 0.03;
    out.push(rect(p.horiz ? [p.c[0] - h, p.c[1] - 0.7, p.c[0] + h, p.c[1] + 0.7] : [p.c[0] - 0.7, p.c[1] - h, p.c[0] + 0.7, p.c[1] + h], 'ls-desk'));
  }
  for (const w of plan.walls) if (near(w.a, w.b)) out.push(line(w.a, w.b, Math.max(0.12, w.t), 'ls-wall'));
  for (const o of plan.openings) {
    const [a, b] = ends(o);
    if (near(a, b)) out.push(line(a, b, 0.2, o.kind === 'window' ? 'ls-win' : 'ls-door'));
  }
  for (const c of [...plan.columns, ...plan.cores]) if (c.some((p) => near(p, p))) out.push(`<polygon class="ls-col" points="${pts(c)}"/>`);
  if (labels)
    for (const r of fit?.rooms || []) out.push(`<text class="ls-t" font-size="${f(Math.min(1.4, Math.max(0.7, W * 0.05)))}" x="${f(X((r.rect[0] + r.rect[2]) / 2))}" y="${f(Y((r.rect[1] + r.rect[3]) / 2) + 0.35)}">${CATALOG[r.kind]?.meet ? r.cap : { pantry: 'P', office: 'GĐ', phone: '☎' }[r.kind] || ''}</text>`);
  return `<svg class="layout-svg" viewBox="0 0 ${f(W)} ${f(H)}" width="${width}" height="${height}" role="img" aria-label="layout">${out.join('')}</svg>`;
}
const createSpaceBox = (unit) => {
  const xs = unit.poly.map((p) => p[0]);
  const ys = unit.poly.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
