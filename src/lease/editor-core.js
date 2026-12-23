// Pure editing operations for the 2D plan correction editor (no DOM, runs in Node).
// The editable data is a plain JSON object { walls, openings, columns, cores, areas, north } in plan metres.
import { finalizePlan, polygonArea, pointInPolygon, distToSeg } from './plan.js';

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
export const dist = (a, b) => len(sub(a, b));
const clone = (x) => JSON.parse(JSON.stringify(x));

export const COLUMN_SIZE = 0.6;

// Editable copy of the parts of a recognized plan that the editor can change. Never mutates the plan.
export function toEditable(plan) {
  return clone({
    walls: plan.walls.map((w) => ({ a: w.a, b: w.b, t: w.t, single: !!w.single })),
    openings: plan.openings,
    columns: plan.columns,
    cores: plan.cores,
    areas: plan.areas.map((a) => ({ name: a.name, poly: a.poly })),
    north: plan.north ?? 0,
  });
}

// Merge the edits back into a full plan and recompute bbox / footprint / areas / stats.
export function applyEdits(plan, data) {
  const d = clone(data);
  return finalizePlan({
    ...plan,
    walls: d.walls,
    openings: d.openings,
    columns: d.columns,
    cores: d.cores,
    areas: d.areas.map((a) => ({ ...a, area: polygonArea(a.poly) })),
    north: d.north,
    northFound: plan.northFound,
    northManual: !!plan.northManual || d.north !== plan.north,
  });
}

// Projection of p onto segment ab: k in [0, 1] along the segment (unclamped), q the foot point.
export function project(p, a, b) {
  const d = sub(b, a);
  const L2 = dot(d, d) || 1e-12;
  const k = dot(sub(p, a), d) / L2;
  return { k, q: add(a, mul(d, k)), L: Math.sqrt(L2) };
}

// Snap a cursor point: wall/vertex endpoints first, then a wall axis, then an orthogonal lock relative to
// `prev` (length rounded to the grid), else the grid. tol is in metres (the caller converts ~12 px).
export function snapPoint(p, { walls = [], extra = [], prev = null, tol = 0.3, grid = 0.05, ortho = true } = {}) {
  let best = null;
  const tryEnd = (q) => {
    const d = dist(p, q);
    if (d <= tol && (!best || d < best.d)) best = { p: [q[0], q[1]], kind: 'end', d };
  };
  for (const w of walls) {
    tryEnd(w.a);
    tryEnd(w.b);
  }
  extra.forEach(tryEnd);
  if (best) return best;

  const g = (v) => Math.round(v / grid) * grid;
  let q = [p[0], p[1]];
  let locked = null; // 0: horizontal (y fixed), 1: vertical (x fixed)
  if (prev && ortho) {
    const dx = p[0] - prev[0];
    const dy = p[1] - prev[1];
    locked = Math.abs(dx) >= Math.abs(dy) ? 0 : 1;
    q = locked === 0 ? [p[0], prev[1]] : [prev[0], p[1]];
  }
  // nearest wall axis
  let ax = null;
  for (const w of walls) {
    const pr = project(q, w.a, w.b);
    if (pr.k < 0 || pr.k > 1) continue;
    const d = dist(q, pr.q);
    if (d <= tol && (!ax || d < ax.d)) ax = { w, q: pr.q, d };
  }
  if (ax) {
    if (locked == null) return { p: ax.q, kind: 'axis', d: ax.d };
    // intersect the locked line with the wall axis
    const u = sub(ax.w.b, ax.w.a);
    const comp = locked === 0 ? 1 : 0; // the fixed coordinate index
    if (Math.abs(u[comp]) > 1e-9) {
      const k = (q[comp] - ax.w.a[comp]) / u[comp];
      if (k >= 0 && k <= 1) {
        const x = add(ax.w.a, mul(u, k));
        if (dist(x, q) <= tol * 2) return { p: x, kind: 'axis', d: dist(x, q) };
      }
    }
  }
  if (locked != null) {
    const free = locked === 0 ? 0 : 1;
    q[free] = prev[free] + g(q[free] - prev[free]);
    return { p: q, kind: 'ortho', d: 0 };
  }
  return { p: [g(q[0]), g(q[1])], kind: 'grid', d: 0 };
}

// Nearest wall whose body (axis ± t/2 + tol) contains p.
export function nearestWall(walls, p, tol = 0.3) {
  let best = null;
  walls.forEach((w, i) => {
    const pr = project(p, w.a, w.b);
    if (pr.k < -0.01 || pr.k > 1.01) return;
    const d = dist(p, pr.q);
    if (d > w.t / 2 + tol) return;
    if (!best || d < best.d) best = { i, d, q: pr.q, k: pr.k, L: pr.L };
  });
  return best;
}

// Cut a gap of width w centred (as near as possible) on c out of wall i. Returns null when the wall is
// too short. The opening centre is moved onto the wall axis.
export function splitWallAt(walls, i, c, w) {
  const wl = walls[i];
  const d = sub(wl.b, wl.a);
  const L = len(d);
  if (L < w + 0.02) return null;
  const u = norm(d);
  const t = Math.max(w / 2, Math.min(L - w / 2, dot(sub(c, wl.a), u)));
  const pieces = [];
  if (t - w / 2 > 0.02) pieces.push({ ...wl, a: [...wl.a], b: add(wl.a, mul(u, t - w / 2)) });
  if (L - (t + w / 2) > 0.02) pieces.push({ ...wl, a: add(wl.a, mul(u, t + w / 2)), b: [...wl.b] });
  return { walls: [...walls.slice(0, i), ...pieces, ...walls.slice(i + 1)], c: add(wl.a, mul(u, t)), u, t: wl.t };
}

// Close the gap left by an opening: join the collinear wall pieces that end at the gap, or add a filler.
export function fillGap(walls, o) {
  const e0 = sub(o.c, mul(o.u, o.w / 2));
  const e1 = add(o.c, mul(o.u, o.w / 2));
  const touching = (e) =>
    walls.findIndex((w) => {
      const wu = norm(sub(w.b, w.a));
      if (Math.abs(cross(wu, o.u)) > 0.02) return false;
      return dist(w.a, e) < 0.05 || dist(w.b, e) < 0.05;
    });
  const far = (w, e) => (dist(w.a, e) < dist(w.b, e) ? w.b : w.a);
  const iA = touching(e0);
  const iB = touching(e1);
  const out = walls.slice();
  if (iA >= 0 && iB >= 0 && iA !== iB) {
    const A = walls[iA];
    const B = walls[iB];
    const merged = { ...A, a: [...far(A, e0)], b: [...far(B, e1)], t: Math.max(A.t, B.t) };
    return [...out.filter((_, k) => k !== iA && k !== iB), merged];
  }
  if (iA >= 0) {
    const A = walls[iA];
    out[iA] = dist(A.a, e0) < dist(A.b, e0) ? { ...A, a: [...e1] } : { ...A, b: [...e1] };
    return out;
  }
  if (iB >= 0) {
    const B = walls[iB];
    out[iB] = dist(B.a, e1) < dist(B.b, e1) ? { ...B, a: [...e0] } : { ...B, b: [...e0] };
    return out;
  }
  return [...out, { a: e0, b: e1, t: o.t, single: o.t < 0.12 }];
}

// Where an opening clicked at p would go (without changing anything), or null if no wall is near.
export function openingAt(data, { kind, p, w, tol = 0.3 }) {
  const host = nearestWall(data.walls, p, tol);
  if (!host) return null;
  const cut = splitWallAt(data.walls, host.i, p, w);
  if (!cut) return null;
  const n = [-cut.u[1], cut.u[0]];
  const side = Math.sign(cross(cut.u, sub(p, cut.c))) || 1;
  return {
    cut,
    opening: { kind, c: cut.c, u: cut.u, w, t: cut.t, swing: kind === 'door' ? mul(n, side) : null, block: 'SUA-TAY', hosted: true },
  };
}

export function addOpening(data, args) {
  const r = openingAt(data, args);
  if (!r) return null;
  return { ...data, walls: r.cut.walls, openings: [...data.openings, r.opening] };
}

export function removeOpening(data, i) {
  const o = data.openings[i];
  if (!o) return data;
  return { ...data, walls: fillGap(data.walls, o), openings: data.openings.filter((_, k) => k !== i) };
}

// Change an opening's width: close its gap, then cut again around the same centre.
export function resizeOpening(data, i, w) {
  const o = data.openings[i];
  const base = removeOpening(data, i);
  const host = nearestWall(base.walls, o.c, 0.05);
  if (!host) return null;
  const cut = splitWallAt(base.walls, host.i, o.c, w);
  if (!cut) return null;
  const openings = base.openings.slice();
  openings.splice(i, 0, { ...o, c: cut.c, w });
  return { ...base, walls: cut.walls, openings };
}

export function addWall(data, a, b, t) {
  if (dist(a, b) < 0.05) return data;
  return { ...data, walls: [...data.walls, { a: [...a], b: [...b], t, single: t < 0.12 }] };
}

export function addColumn(data, c, size = COLUMN_SIZE) {
  const h = size / 2;
  return { ...data, columns: [...data.columns, [[c[0] - h, c[1] - h], [c[0] + h, c[1] - h], [c[0] + h, c[1] + h], [c[0] - h, c[1] + h]]] };
}

export function uniqueAreaName(areas) {
  const names = new Set(areas.map((a) => a.name));
  let n = areas.length + 1;
  while (names.has(`Ô ${n}`)) n++;
  return `Ô ${n}`;
}

export function addArea(data, poly, name = uniqueAreaName(data.areas)) {
  if (poly.length < 3 || polygonArea(poly) < 0.5) return null;
  return { ...data, areas: [...data.areas, { name, poly: poly.map((p) => [...p]) }] };
}

export function removeItem(data, sel) {
  if (!sel) return data;
  const drop = (arr) => arr.filter((_, k) => k !== sel.i);
  switch (sel.type) {
    case 'wall':
      return { ...data, walls: drop(data.walls) };
    case 'opening':
      return removeOpening(data, sel.i);
    case 'column':
      return { ...data, columns: drop(data.columns) };
    case 'core':
      return { ...data, cores: drop(data.cores) };
    case 'area':
      return { ...data, areas: drop(data.areas) };
    default:
      return data;
  }
}

const nearPoly = (p, poly, tol) => pointInPolygon(p, poly) || poly.some((q, i) => distToSeg(p, q, poly[(i + 1) % poly.length]) <= tol);

// What is under p: openings, then columns and cores, then walls, then unit outlines.
export function hitTest(data, p, tol) {
  const cands = [];
  data.openings.forEach((o, i) => {
    const d = distToSeg(p, sub(o.c, mul(o.u, o.w / 2)), add(o.c, mul(o.u, o.w / 2)));
    if (d <= o.t / 2 + tol) cands.push({ type: 'opening', i, pr: 0, d });
  });
  data.columns.forEach((c, i) => nearPoly(p, c, tol) && cands.push({ type: 'column', i, pr: 1, d: 0 }));
  data.cores.forEach((c, i) => nearPoly(p, c, tol) && cands.push({ type: 'core', i, pr: 1.5, d: 0 }));
  data.walls.forEach((w, i) => {
    const d = distToSeg(p, w.a, w.b);
    if (d <= w.t / 2 + tol) cands.push({ type: 'wall', i, pr: 2, d });
  });
  data.areas.forEach((a, i) => {
    if (pointInPolygon(p, a.poly)) cands.push({ type: 'area', i, pr: 3, d: polygonArea(a.poly) });
  });
  cands.sort((x, y) => x.pr - y.pr || x.d - y.d);
  return cands[0] ? { type: cands[0].type, i: cands[0].i } : null;
}

// Drawing bearing (degrees clockwise from drawing +y) of the direction from `from` to `to`.
export const bearingOf = (from, to) => ((Math.atan2(to[0] - from[0], to[1] - from[1]) * 180) / Math.PI + 360) % 360;

// Snapshot undo/redo stack.
export function createHistory(initial, limit = 200) {
  const stack = [JSON.stringify(initial)];
  let i = 0;
  return {
    push(d) {
      const s = JSON.stringify(d);
      if (s === stack[i]) return false;
      stack.length = i + 1;
      stack.push(s);
      if (stack.length > limit) stack.shift();
      i = stack.length - 1;
      return true;
    },
    undo() {
      if (i > 0) i--;
      return JSON.parse(stack[i]);
    },
    redo() {
      if (i < stack.length - 1) i++;
      return JSON.parse(stack[i]);
    },
    current: () => JSON.parse(stack[i]),
    get canUndo() {
      return i > 0;
    },
    get canRedo() {
      return i < stack.length - 1;
    },
    get dirty() {
      return stack[i] !== stack[0];
    },
  };
}
