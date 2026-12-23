// Leasing Twin: split a unit in two or join two neighbours, on the recognised 2D plan (no DOM, runs in Node).
// A split is only offered when it could really be let: both halves keep a window, reach the corridor through
// their own door, are big enough, and the new partition does not run into a window or an existing room.
// Changes are kept as a short list of operations per floor, replayed on the original plan:
//   { op: 'split', unit, axis (0 along the long side of the building, 1 across), at (cm from the plan corner) }
//   { op: 'merge', units: [a, b] }
// Operations made in one go (a floor cut into four) share `g` and are taken back together.
import { polygonArea, pointInPolygon, distToSeg, labelPoint, outlineEdges } from './plan.js';
import { applyEdits, addWall, addOpening, removeOpening, nearestWall, project } from './editor-core.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const len = (a) => Math.hypot(a[0], a[1]);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const PART = 0.15; // partition thickness
export const LIMITS = { area: 40, width: 4, neck: 2, door: 1.2 };

const signed = (poly) => poly.reduce((s, p, i) => s + cross(p, poly[(i + 1) % poly.length]), 0) / 2;
const ccw = (poly) => (signed(poly) < 0 ? [...poly].reverse() : poly);
export function simplify(poly, tol = 0.01) {
  const out = poly.filter((p, i) => len(sub(p, poly[(i + 1) % poly.length])) > tol);
  return out.filter((p, i) => distToSeg(p, out[(i + out.length - 1) % out.length], out[(i + 1) % out.length]) > tol);
}

// partition directions follow the longest wall of the unit
function axes(poly) {
  let best = [1, 0];
  let L = 0;
  poly.forEach((p, i) => {
    const d = sub(poly[(i + 1) % poly.length], p);
    if (len(d) > L) [L, best] = [len(d), norm(d)];
  });
  // canonical: axis 0 is the one closer to the plan's x axis, pointing right
  if (Math.abs(best[0]) < Math.abs(best[1])) best = [best[1], -best[0]];
  if (best[0] < 0) best = mul(best, -1);
  return [best, [-best[1], best[0]]];
}
const corner = (plan) => [plan.bbox.minX, plan.bbox.minY];

// The outline of a unit that runs all the way round the core, as two loops [outer, inner]; null for any other unit.
export function ringLoops(poly) {
  const edges = outlineEdges(poly);
  if (edges.length === poly.length) return null;
  const same = (a, b) => len(sub(a, b)) < 0.01;
  const left = [...edges];
  const loops = [];
  while (left.length) {
    const loop = [left.shift()];
    for (;;) {
      const end = loop.at(-1)[1];
      if (same(end, loop[0][0])) break;
      const i = left.findIndex(([a]) => same(a, end));
      if (i < 0) return null;
      loop.push(left.splice(i, 1)[0]);
    }
    loops.push(ccw(simplify(loop.map(([a]) => a))));
  }
  return loops.length === 2 ? loops.sort((a, b) => signed(b) - signed(a)) : null;
}
// The part of a loop on one side of a line, from one crossing to the other; null unless the line crosses it twice.
function arc(loop, p0, dir, side) {
  const s = loop.map((p) => side * cross(dir, sub(p, p0)));
  if (s.some((v) => Math.abs(v) < 0.02)) return null;
  const n = loop.length;
  const at = (i, j) => add(loop[i], mul(sub(loop[j], loop[i]), s[i] / (s[i] - s[j])));
  const into = loop.map((_, i) => i).filter((i) => s[i] < 0 && s[(i + 1) % n] > 0);
  if (into.length !== 1) return null;
  const out = [at(into[0], (into[0] + 1) % n)];
  let i = (into[0] + 1) % n;
  while (s[i] > 0) {
    out.push(loop[i]);
    i = (i + 1) % n;
  }
  return [...out, at((i + n - 1) % n, i)];
}
// A line through the core cuts a ring on both sides of it: two pieces, two partitions.
function cutRing([outer, inner], p0, dir) {
  const piece = (side) => {
    const o = arc(outer, p0, dir, side);
    const i = arc(inner, p0, dir, side);
    return o && i ? { poly: simplify([...o, ...i.reverse()]), walls: [[o[0], i.at(-1)], [i[0], o.at(-1)]] } : null;
  };
  const a = piece(1);
  const b = piece(-1);
  return a && b ? { a: a.poly, b: b.poly, walls: a.walls } : null;
}

// Cut an outline with a line; null unless the result is exactly two pieces. `walls`: the partitions it takes.
export function cutPolygon(poly, p0, dir) {
  const ring = ringLoops(poly);
  if (ring) return cutRing(ring, p0, dir);
  const s = poly.map((p) => cross(dir, sub(p, p0)));
  if (s.some((v) => Math.abs(v) < 0.02)) return null;
  const hits = [];
  poly.forEach((p, i) => {
    const j = (i + 1) % poly.length;
    if (s[i] > 0 !== s[j] > 0) hits.push({ i, p: add(p, mul(sub(poly[j], p), s[i] / (s[i] - s[j]))) });
  });
  if (hits.length !== 2) return null;
  const [h, k] = hits;
  const a = [h.p, ...poly.slice(h.i + 1, k.i + 1), k.p];
  const b = [k.p, ...poly.slice(k.i + 1), ...poly.slice(0, h.i + 1), h.p];
  return { a: simplify(a), b: simplify(b), walls: [[h.p, k.p]] };
}

const inCorridor = (plan, areas, p) => (!plan.footprint || plan.footprint.leaked || plan.footprint.inside(p)) && !areas.some((a) => pointInPolygon(p, a.poly)) && !plan.cores.some((c) => pointInPolygon(p, c)) && p[0] > plan.bbox.minX && p[0] < plan.bbox.maxX && p[1] > plan.bbox.minY && p[1] < plan.bbox.maxY;
const outward = (poly) => {
  const P = ccw(poly);
  return P.map((p, i) => {
    const q = P[(i + 1) % P.length];
    const u = norm(sub(q, p));
    return { p, q, u, n: [u[1], -u[0]], L: len(sub(q, p)) };
  });
};

// doors that lead from the corridor into the outline
export function entrances(plan, areas, poly) {
  const out = [];
  plan.openings.forEach((o, i) => {
    if (o.kind !== 'door') return;
    if (!outward(poly).some((e) => distToSeg(o.c, e.p, e.q) < 0.35)) return;
    let n = [-o.u[1], o.u[0]];
    if (pointInPolygon(add(o.c, mul(n, 0.5)), poly)) n = mul(n, -1);
    if (pointInPolygon(add(o.c, mul(n, -0.5)), poly) && inCorridor(plan, areas, add(o.c, mul(n, 0.5)))) out.push({ i, o });
  });
  return out;
}
const windowsOf = (plan, poly) => plan.openings.filter((o) => o.kind === 'window' && [1, -1].some((s) => pointInPolygon(add(o.c, mul([-o.u[1], o.u[0]], 0.6 * s)), poly)));

// where a new entrance could go: on a wall between the outline and the corridor, clear of the corners,
// of other openings and of columns; the spot closest to the lifts wins
function findDoor(plan, areas, poly, w = LIMITS.door, avoid = []) {
  const core = plan.cores[0] ? labelPoint(plan.cores[0]) : [plan.bbox.cx, plan.bbox.cy];
  let best = null;
  for (const e of outward(poly)) {
    if (e.L < w + 0.6) continue;
    for (let t = w / 2 + 0.3; t <= e.L - w / 2 - 0.3 + 1e-9; t += 0.2) {
      const c = add(e.p, mul(e.u, t));
      if (best && len(sub(c, core)) >= best.score) continue; // already further from the lifts than the best spot
      const jambs = [-w / 2, 0, w / 2].map((k) => add(c, mul(e.u, k)));
      if (!jambs.every((j) => inCorridor(plan, areas, add(j, mul(e.n, 0.5))))) continue;
      const host = nearestWall(plan.walls, c, 0.3);
      if (!host) continue;
      if ([...plan.openings, ...avoid].some((o) => len(sub(o.c, c)) < (o.w + w) / 2 + 0.3)) continue;
      const near = plan.columns.some((col) => col.some((q) => len(sub(q, c)) < w / 2 + 0.35));
      const score = len(sub(c, core)) + (near ? 6 : 0);
      if (!best || score < best.score) best = { score, c, u: e.u, n: e.n, w };
    }
  }
  return best;
}

const width = (poly) => {
  const c = labelPoint(poly);
  return 2 * Math.min(...outward(poly).map((e) => distToSeg(c, e.p, e.q)));
};
// the tightest place between two parallel walls facing each other: a strip beside the core is not a way through
export function neck(poly) {
  const E = outward(poly);
  let min = Infinity;
  for (const e of E)
    for (const f of E) {
      if (dot(e.u, f.u) > -0.99) continue;
      const d = -dot(e.n, sub(f.p, e.p));
      if (d < 0.01 || d >= min) continue;
      const [s, t] = [dot(e.u, sub(f.p, e.p)), dot(e.u, sub(f.q, e.p))].sort((x, y) => x - y);
      if (Math.min(e.L, t) - Math.max(0, s) > 0.3) min = d;
    }
  return min;
}
const segHit = (a, b, c, d) => {
  const r = sub(b, a);
  const s = sub(d, c);
  const k = cross(r, s);
  if (Math.abs(k) < 1e-9) return null;
  const t = cross(sub(c, a), s) / k;
  const q = cross(sub(c, a), r) / k;
  return t >= 0 && t <= 1 && q >= -0.02 && q <= 1.02 ? t : null;
};

// One possible partition, or { bad: reason }.
export function trySplit(plan, name, axis, at) {
  const area = plan.areas.find((a) => a.name === name);
  if (!area) return { bad: 'unit' };
  const ax = axes(area.poly);
  const dir = ax[axis];
  const nrm = ax[1 - axis];
  const p0 = add(corner(plan), mul(nrm, at / 100));
  const cut = cutPolygon(area.poly, p0, dir);
  if (!cut) return { bad: 'shape' };
  const polys = [cut.a, cut.b];
  const parts = polys.map((poly) => ({ poly, area: polygonArea(poly) }));
  if (parts.some((p) => p.area < LIMITS.area)) return { bad: 'small' };
  if (parts.some((p) => width(p.poly) < LIMITS.width || neck(p.poly) < LIMITS.neck)) return { bad: 'narrow' };
  const ends = cut.walls.flat();
  // the ends must land on solid wall, not on glass
  for (const o of plan.openings)
    if (o.kind === 'window')
      for (const e of ends) if (Math.abs(cross(o.u, sub(e, o.c))) < 0.5 && Math.abs(dot(o.u, sub(e, o.c))) < o.w / 2 + 0.12) return { bad: 'window' };
  // rooms already inside the unit stay whole
  const edges = outward(area.poly);
  for (const w of plan.walls) {
    const mid = mul(add(w.a, w.b), 0.5);
    if (!pointInPolygon(mid, area.poly) || edges.some((e) => distToSeg(mid, e.p, e.q) < 0.35)) continue;
    for (const [e0, e1] of cut.walls) {
      const L = len(sub(e1, e0));
      const u = norm(sub(e1, e0));
      const t = segHit(e0, e1, w.a, w.b);
      if (t != null && t * L > 0.3 && (1 - t) * L > 0.3) return { bad: 'room' };
      const wu = norm(sub(w.b, w.a));
      if (Math.abs(cross(wu, u)) < 0.05 && Math.abs(cross(u, sub(mid, e0))) < 0.9) {
        const [s, f] = [dot(u, sub(w.a, e0)), dot(u, sub(w.b, e0))].sort((x, y) => x - y);
        if (f > 0 && s < L) return { bad: 'room' };
      }
    }
  }
  for (const p of parts) {
    p.windows = windowsOf(plan, p.poly).length;
    if (!p.windows) return { bad: 'dark' };
  }
  // entrances: keep what still works, move a door the partition would hit, cut new ones
  const areas = [...plan.areas.filter((a) => a !== area), ...parts];
  const doors = entrances(plan, plan.areas, area.poly);
  const moved = doors.filter(({ o }) => ends.some((e) => distToSeg(e, sub(o.c, mul(o.u, o.w / 2)), add(o.c, mul(o.u, o.w / 2))) < 0.3));
  const kept = doors.filter((d) => !moved.includes(d));
  const free = { ...plan, openings: plan.openings.filter((o) => !moved.some((m) => m.o === o)) };
  const fresh = [];
  for (const p of parts) {
    const own = kept.find(({ o }) => [0.5, -0.5].some((s) => pointInPolygon(add(o.c, mul([-o.u[1], o.u[0]], s)), p.poly)));
    if (own) p.door = { c: own.o.c, u: own.o.u, w: own.o.w, isNew: false };
    else {
      const d = findDoor(free, areas, p.poly, LIMITS.door, fresh) || findDoor(free, areas, p.poly, 0.9, fresh);
      if (!d) return { bad: 'door' };
      p.door = { c: d.c, u: d.u, n: d.n, w: d.w, isNew: true };
      fresh.push(p.door);
    }
  }
  return { op: 'split', unit: name, axis, at, parts, walls: cut.walls, wall: cut.walls.reduce((s, [a, b]) => s + len(sub(b, a)), 0), moved: moved.map((m) => m.i), newDoors: fresh.length };
}

// every partition that works, ordered by position; plans are never changed in place, so the answer is kept
const known = new WeakMap();
export function splitOptions(plan, name) {
  if (!known.has(plan)) known.set(plan, new Map());
  const m = known.get(plan);
  if (!m.has(name)) m.set(name, findSplits(plan, name));
  return m.get(name);
}
function findSplits(plan, name, step = 30) {
  const area = plan.areas.find((a) => a.name === name);
  if (!area) return [];
  const ax = axes(area.poly);
  const o = corner(plan);
  const out = [];
  for (const axis of [0, 1]) {
    const s = area.poly.map((p) => dot(ax[1 - axis], sub(p, o)) * 100);
    const lo = Math.ceil(Math.min(...s) / step) * step;
    for (let at = lo; at < Math.max(...s); at += step) {
      // a line through a corner of the outline is ambiguous: step aside
      let r = trySplit(plan, name, axis, at);
      if (r.bad === 'shape') r = trySplit(plan, name, axis, at + 6);
      if (!r.bad) out.push(r);
    }
  }
  return out;
}
// closest to the wanted share for one of the two halves; fewer door works and a shorter wall break ties
const rankSplits = (options, share) =>
  options
    .map((s) => {
      const t = s.parts[0].area + s.parts[1].area;
      const off = Math.min(...s.parts.map((p) => Math.abs(p.area / t - share)));
      return { ...s, score: off * 100 + s.newDoors * 1.5 + s.moved.length * 1.5 + s.wall * 0.12 };
    })
    .sort((a, b) => a.score - b.score);
export const bestSplit = (options, share = 0.5) => rankSplits(options, share)[0] || null;

// Cut a unit into `n` pieces of about the same size: halve it, then halve the halves. Each step obeys the same
// rules as a single partition. Returns null when there is no such cut, otherwise the operations and the outcome
// in the same shape as a single split, plus the finished plan.
export function splitMany(plan, name, n) {
  const area = plan.areas.find((a) => a.name === name);
  if (!area || n < 2 || area.area / n < LIMITS.area) return null;
  const cut = (p, unit, k) => {
    if (k === 1) return { plan: p, ops: [], walls: [], names: [unit] };
    const few = Math.floor(k / 2);
    for (const s of rankSplits(splitOptions(p, unit), few / k).slice(0, 5)) {
      const r = applySplit(p, s);
      if (!r) continue;
      const total = s.parts[0].area + s.parts[1].area;
      const size = (x) => r.plan.areas.find((a) => a.name === x).area / total;
      const [small, large] = Math.abs(size(r.names[0]) - few / k) <= Math.abs(size(r.names[1]) - few / k) ? r.names : [r.names[1], r.names[0]];
      const one = cut(r.plan, small, few);
      const two = one && cut(one.plan, large, k - few);
      if (two) return { plan: two.plan, ops: [{ op: 'split', unit, axis: s.axis, at: s.at }, ...one.ops, ...two.ops], walls: [...s.walls, ...one.walls, ...two.walls], names: [...one.names, ...two.names] };
    }
    return null;
  };
  const r = cut(plan, name, n);
  if (!r) return null;
  const sizes = r.names.map((x) => r.plan.areas.find((a) => a.name === x).area);
  if (Math.max(...sizes) > Math.min(...sizes) * 2) return null; // not "about the same size"
  const had = (o) => plan.openings.some((q) => q.kind === 'door' && len(sub(q.c, o.c)) < 0.05);
  const stays = (o) => r.plan.openings.some((q) => q.kind === 'door' && len(sub(q.c, o.c)) < 0.05);
  const parts = r.names
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .map((x) => {
      const a = r.plan.areas.find((q) => q.name === x);
      const o = entrances(r.plan, r.plan.areas, a.poly)[0]?.o;
      return { name: x, poly: a.poly, area: a.area, windows: windowsOf(r.plan, a.poly).length, door: o && { c: o.c, u: o.u, w: o.w, isNew: !had(o) } };
    });
  if (parts.some((p) => !p.door || !p.windows)) return null;
  return {
    n,
    unit: name,
    ops: r.ops,
    plan: r.plan,
    parts,
    walls: r.walls,
    wall: r.walls.reduce((s, [a, b]) => s + len(sub(b, a)), 0),
    moved: plan.openings.map((o, i) => (o.kind === 'door' && !stays(o) ? i : -1)).filter((i) => i >= 0),
    newDoors: r.plan.openings.filter((o) => o.kind === 'door' && !had(o)).length,
  };
}

// ---------------------------------------------------------------- joining
// stretches of boundary two outlines have in common: [{ a, b }]
export function sharedEdges(A, B, tol = 0.2) {
  const out = [];
  for (const e of outward(A))
    for (const f of outward(B)) {
      if (dot(e.u, f.u) > -0.99 || Math.abs(cross(e.u, sub(f.p, e.p))) > tol) continue;
      const s = [dot(e.u, sub(f.p, e.p)), dot(e.u, sub(f.q, e.p))].sort((x, y) => x - y);
      const lo = Math.max(0, s[0]);
      const hi = Math.min(e.L, s[1]);
      if (hi - lo > 0.05) out.push({ a: add(e.p, mul(e.u, lo)), b: add(e.p, mul(e.u, hi)) });
    }
  return out;
}
export function neighbours(plan, name, min = 2) {
  const A = plan.areas.find((a) => a.name === name);
  if (!A) return [];
  return plan.areas.filter((b) => b !== A && sharedEdges(A.poly, b.poly).reduce((s, e) => s + len(sub(e.b, e.a)), 0) >= min).map((b) => b.name);
}
export function unite(A, B, tol = 0.2) {
  const a = ccw(A);
  const b = ccw(B).map((p) => a.find((q) => len(sub(p, q)) < tol) || p);
  const withPoints = (poly, pts) =>
    poly.flatMap((p, i) => {
      const q = poly[(i + 1) % poly.length];
      const L = len(sub(q, p));
      const on = pts
        .map((r) => ({ r, k: project(r, p, q).k * L }))
        .filter(({ r, k }) => k > 0.02 && k < L - 0.02 && distToSeg(r, p, q) < tol)
        .sort((x, y) => x.k - y.k)
        .map((x) => x.r);
      return [p, ...on];
    });
  const pa = withPoints(a, b);
  const pb = withPoints(b, a);
  const id = (p) => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`;
  const edges = (poly) => poly.map((p, i) => [p, poly[(i + 1) % poly.length]]).filter(([p, q]) => id(p) !== id(q));
  const ea = edges(pa);
  const eb = edges(pb);
  const back = new Set(eb.map(([p, q]) => `${id(q)}|${id(p)}`));
  const fwd = new Set(ea.map(([p, q]) => `${id(q)}|${id(p)}`));
  const rest = [...ea.filter(([p, q]) => !back.has(`${id(p)}|${id(q)}`)), ...eb.filter(([p, q]) => !fwd.has(`${id(p)}|${id(q)}`))];
  if (rest.length === ea.length + eb.length) return null; // nothing in common
  const from = new Map();
  for (const e of rest) {
    if (from.has(id(e[0]))) return null; // outlines meet in a point: not one clean loop
    from.set(id(e[0]), e);
  }
  const loop = [];
  let e = rest[0];
  while (e && loop.length <= rest.length) {
    loop.push(e[0]);
    from.delete(id(e[0]));
    e = from.get(id(e[1]));
  }
  return from.size ? null : simplify(loop);
}

// take the stretches `cuts` out of the walls
function removeWalls(data, cuts) {
  const walls = [];
  let removed = 0;
  for (const w of data.walls) {
    const L = len(sub(w.b, w.a));
    const u = norm(sub(w.b, w.a));
    let keep = [[0, L]];
    for (const c of cuts) {
      if (Math.abs(cross(u, norm(sub(c.b, c.a)))) > 0.05 || Math.abs(cross(u, sub(c.a, w.a))) > 0.3) continue;
      const [s, f] = [dot(u, sub(c.a, w.a)), dot(u, sub(c.b, w.a))].sort((x, y) => x - y);
      keep = keep.flatMap(([a, b]) => [[a, Math.min(b, s)], [Math.max(a, f), b]].filter(([x, y]) => y - x > 0.02));
    }
    const left = keep.reduce((s, [a, b]) => s + b - a, 0);
    removed += L - left;
    if (Math.abs(left - L) < 1e-6) walls.push(w);
    else for (const [a, b] of keep) if (b - a > 0.1) walls.push({ ...w, a: add(w.a, mul(u, a)), b: add(w.a, mul(u, b)) });
  }
  const openings = data.openings.filter((o) => !cuts.some((c) => distToSeg(o.c, c.a, c.b) < 0.3 && Math.abs(cross(o.u, norm(sub(c.b, c.a)))) < 0.05));
  return { data: { ...data, walls, openings }, removed };
}

// ---------------------------------------------------------------- applying operations
const editable = (plan) => ({
  walls: plan.walls.map((w) => ({ a: [...w.a], b: [...w.b], t: w.t, single: !!w.single })),
  openings: plan.openings.map((o) => ({ ...o })),
  columns: plan.columns,
  cores: plan.cores,
  areas: plan.areas.map((a) => ({ name: a.name, poly: a.poly, from: a.from || [a.name] })),
  north: plan.north ?? 0,
});
export function childNames(name, taken = []) {
  const used = new Set(taken);
  const kinds = /[A-Z]$/.test(name) ? ['1', '2', '3', '4', '5', '6'] : [...'ABCDEFGH'];
  return kinds.map((k) => name + k).filter((n) => !used.has(n)).slice(0, 2);
}
export const mergedName = (a, b) => (a.localeCompare(b, 'en', { numeric: true }) < 0 ? `${a}-${b}` : `${b}-${a}`);

export function applySplit(plan, s) {
  let d = editable(plan);
  for (const i of [...s.moved].sort((a, b) => b - a)) d = removeOpening(d, i);
  // stop the partitions at the middle of the walls they meet
  const trim = (e, dirIn) => {
    const host = nearestWall(d.walls, add(e, mul(dirIn, 0.1)), 0.4);
    const w = host && d.walls[host.i];
    if (!w || Math.abs(cross(norm(sub(w.b, w.a)), dirIn)) < 0.5) return e;
    return add(e, mul(dirIn, Math.max(0, dot(sub(project(e, w.a, w.b).q, e), dirIn))));
  };
  const built = s.walls.map(([p, q]) => {
    const u = norm(sub(q, p));
    return [trim(p, u), trim(q, mul(u, -1))];
  });
  for (const [p, q] of built) d = addWall(d, p, q, PART);
  for (const part of s.parts)
    if (part.door.isNew) {
      const r = addOpening(d, { kind: 'door', p: sub(part.door.c, mul(part.door.n, 0.05)), w: part.door.w, tol: 0.35 });
      if (!r) return null;
      d = r;
    }
  const old = d.areas.find((a) => a.name === s.unit);
  const names = childNames(s.unit, d.areas.map((a) => a.name));
  // A is the half nearer the top left of the drawing, so names read the way the plan does
  const parts = [...s.parts].sort((a, b) => cy(b.poly) - cx(b.poly) * 0.2 - (cy(a.poly) - cx(a.poly) * 0.2));
  d.areas = d.areas.flatMap((a) => (a === old ? parts.map((x, k) => ({ name: names[k], poly: x.poly, from: old.from })) : [a]));
  return { plan: applyEdits(plan, d), names };
}
const cx = (poly) => labelPoint(poly)[0];
const cy = (poly) => labelPoint(poly)[1];

export function applyMerge(plan, [a, b]) {
  const A = plan.areas.find((x) => x.name === a);
  const B = plan.areas.find((x) => x.name === b);
  if (!A || !B || A === B) return null;
  const poly = unite(A.poly, B.poly);
  if (!poly) return null;
  const { data, removed } = removeWalls(editable(plan), sharedEdges(A.poly, B.poly));
  const name = mergedName(a, b);
  const from = [...new Set([...(A.from || [a]), ...(B.from || [b])])];
  const at = data.areas.findIndex((x) => x.name === a);
  data.areas[at] = { name, poly, from };
  data.areas = data.areas.filter((x) => x.name !== b);
  return { plan: applyEdits(plan, data), names: [name], removed };
}

// Replay a floor's operations. An operation that no longer fits (the base plan was edited) is skipped.
export function applyOps(base, ops) {
  let plan = base;
  const done = [];
  const failed = [];
  for (const op of ops) {
    let r = null;
    if (op.op === 'split') {
      const s = trySplit(plan, op.unit, op.axis, op.at);
      if (!s.bad) r = applySplit(plan, s);
    } else if (op.op === 'merge') r = applyMerge(plan, op.units);
    if (r) {
      plan = r.plan;
      done.push({ ...op, names: r.names });
    } else failed.push(op);
  }
  return { plan, done, failed };
}
export const opInputs = (op) => (op.op === 'split' ? [op.unit] : op.units);
// The operations that made this unit: { set (their places in the list), root (the unit they started from) }, with
// `blockedBy` when a later operation used the products again; null for a unit as drawn.
export function undoable(done, name) {
  const i = done.findIndex((o) => o.names.includes(name));
  if (i < 0) return null;
  const set = done.map((_, k) => k).filter((k) => k === i || (done[i].g && done[k].g === done[i].g));
  const made = set.flatMap((k) => done[k].names);
  const later = done.find((o, k) => k > set[0] && !set.includes(k) && opInputs(o).some((n) => made.includes(n)));
  return { set, root: opInputs(done[set[0]])[0], ...(later ? { blockedBy: later.names } : {}) };
}

// ---------------------------------------------------------------- in a link: "19~s!01!0!1140;m!02!03,07~…"
const enc = (s) => encodeURIComponent(s).replace(/!/g, '%21').replace(/~/g, '%7E');
export const encodeOps = (byFloor) =>
  Object.entries(byFloor)
    .filter(([, ops]) => ops?.length)
    .map(([n, ops]) => `${n}~${ops.map((o) => (o.op === 'split' ? `s!${enc(o.unit)}!${o.axis}!${o.at}` : `m!${o.units.map(enc).join('!')}`)).join(';')}`)
    .join(',');
export function decodeOps(text) {
  const out = {};
  const dec = (s) => {
    try {
      return decodeURIComponent(s).slice(0, 40);
    } catch {
      return '';
    }
  };
  for (const part of String(text || '').slice(0, 2000).split(',').slice(0, 12)) {
    const m = /^(\d{1,3})~(.+)$/.exec(part);
    if (!m) continue;
    const ops = m[2]
      .split(';')
      .slice(0, 12)
      .map((x) => {
        const f = x.split('!');
        if (f[0] === 's' && f.length === 4 && /^[01]$/.test(f[2]) && /^\d{1,6}$/.test(f[3])) return { op: 'split', unit: dec(f[1]), axis: Number(f[2]), at: Number(f[3]) };
        if (f[0] === 'm' && f.length === 3) return { op: 'merge', units: [dec(f[1]), dec(f[2])] };
        return null;
      })
      .filter(Boolean);
    if (ops.length) out[Number(m[1])] = ops;
  }
  return out;
}
