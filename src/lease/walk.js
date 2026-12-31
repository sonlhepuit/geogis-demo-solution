// Leasing Twin: walking through a floor. Plan coordinates in metres, no DOM and no three.js, so it runs in Node.
// The floor becomes a grid of cells one can stand on; walls, glass, columns, the core and furniture are solid.
import { pointInPolygon, distToSeg, sightLines, railings } from './plan.js';

const BODY = 0.22; // half the width of a visitor
const DOOR = 1; // width of the doorway of a glass room
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const inRect = (p, r, e = 0) => p[0] > r[0] - e && p[0] < r[2] + e && p[1] > r[1] - e && p[1] < r[3] + e;

const benchRect = (p) => (p.horiz ? [p.c[0] - p.w / 2, p.c[1] - 0.7, p.c[0] + p.w / 2, p.c[1] + 0.7] : [p.c[0] - 0.7, p.c[1] - p.w / 2, p.c[0] + 0.7, p.c[1] + p.w / 2]);
const tableRect = ({ kind, rect: [x0, y0, x1, y1] }) => {
  if (!['meeting', 'huddle', 'board'].includes(kind)) return null;
  const long = x1 - x0 >= y1 - y0;
  const l = Math.max(x1 - x0, y1 - y0) / 2 - (kind === 'huddle' ? 0.65 : 0.8);
  const w = kind === 'board' ? 0.65 : kind === 'huddle' ? 0.4 : 0.5;
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  return long ? [cx - l, cy - w, cx + l, cy + w] : [cx - w, cy - l, cx + w, cy + l];
};
const sidesOf = ([x0, y0, x1, y1]) => [
  { a: [x0, y0], u: [1, 0], out: [0, -1], len: x1 - x0 },
  { a: [x0, y1], u: [1, 0], out: [0, 1], len: x1 - x0 },
  { a: [x0, y0], u: [0, 1], out: [-1, 0], len: y1 - y0 },
  { a: [x1, y0], u: [0, 1], out: [1, 0], len: y1 - y0 },
];

// Doorway of a glass room: on the side with the most room in front of it, near a corner rather than behind the table.
// { c, u, out, w } or null when every side stands against something.
export function roomDoor(plan, fit, room) {
  const sight = sightLines(plan);
  const others = [...(fit.rooms || []).filter((r) => r !== room).map((r) => r.rect), ...(fit.props || []).map((r) => r.rect), ...(fit.pairs || []).map(benchRect)];
  let best = null;
  for (const s of sidesOf(room.rect)) {
    if (s.len < DOOR + 0.2) continue;
    const at = DOOR / 2 + 0.12;
    for (const k of [at, s.len - at, s.len / 2]) {
      const c = add(s.a, s.u, k);
      if (sight.look(add(c, s.out, -0.1), s.out)[0] < 1) continue;
      const front = add(c, s.out, 0.6);
      if (plan.footprint && !plan.footprint.leaked && !plan.footprint.inside(front)) continue;
      const near = Math.min(...sight.segs.map(([a, b]) => distToSeg(front, a, b)), ...others.map((r) => (inRect(front, r) ? 0 : Math.hypot(Math.max(r[0] - front[0], 0, front[0] - r[2]), Math.max(r[1] - front[1], 0, front[1] - r[3])))), 1.5);
      if (near < 0.3) continue;
      const score = near + (k === s.len / 2 ? 0 : 0.2);
      if (!best || score > best.score + 1e-6) best = { score, c, u: s.u, out: s.out, w: DOOR };
    }
  }
  return best && { c: best.c, u: best.u, out: best.out, w: best.w };
}

export function walkGrid(plan, fit = null) {
  const decks = plan.balconies || [];
  const out = decks.flatMap((d) => d.poly);
  const b = { minX: Math.min(plan.bbox.minX, ...out.map((p) => p[0])), minY: Math.min(plan.bbox.minY, ...out.map((p) => p[1])), maxX: Math.max(plan.bbox.maxX, ...out.map((p) => p[0])), maxY: Math.max(plan.bbox.maxY, ...out.map((p) => p[1])) };
  const [W, H] = [b.maxX - b.minX, b.maxY - b.minY];
  const cell = Math.max(0.2, Math.sqrt((W * H) / 160000));
  const nx = Math.ceil(W / cell) + 1;
  const ny = Math.ceil(H / cell) + 1;
  const free = new Uint8Array(nx * ny);
  const at = (i, j) => [b.minX + (i + 0.5) * cell, b.minY + (j + 0.5) * cell];
  const floor = plan.footprint && !plan.footprint.leaked ? plan.footprint.inside : () => true;
  const outline = (p) => floor(p) || decks.some((d) => pointInPolygon(p, d.poly));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) free[j * nx + i] = outline(at(i, j)) ? 1 : 0;
  const within = new Uint8Array(free);
  // every cell in the box around some points that passes the test
  const paint = (pts, grow, test, value) => {
    const lo = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1]))];
    const hi = [Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
    const i1 = Math.min(nx - 1, Math.ceil((hi[0] + grow - b.minX) / cell));
    const j1 = Math.min(ny - 1, Math.ceil((hi[1] + grow - b.minY) / cell));
    for (let j = Math.max(0, Math.floor((lo[1] - grow - b.minY) / cell)); j <= j1; j++)
      for (let i = Math.max(0, Math.floor((lo[0] - grow - b.minX) / cell)); i <= i1; i++) if (test(at(i, j))) free[j * nx + i] = value & within[j * nx + i];
  };
  // a straight piece of wall: `ends` and `side` = how far it reaches beyond its ends and its middle line
  const bar = (p, q, side, ends, value) => {
    const L = dist(p, q);
    if (L < 0.02) return;
    const u = [(q[0] - p[0]) / L, (q[1] - p[1]) / L];
    paint([p, q], Math.max(side, ends), (c) => {
      const d = [c[0] - p[0], c[1] - p[1]];
      const along = d[0] * u[0] + d[1] * u[1];
      return along > -ends && along < L + ends && Math.abs(d[0] * u[1] - d[1] * u[0]) < side;
    }, value);
  };
  const block = (r, e) => paint([[r[0], r[1]], [r[2], r[3]]], e, (p) => inRect(p, r, e), 0);

  for (const p of fit?.pairs || []) block(benchRect(p), 0.1);
  for (const r of fit?.props || []) block(r.rect, 0.1);
  const doors = [];
  for (const r of fit?.rooms || []) {
    const door = r.kind === 'phone' ? null : roomDoor(plan, fit, r);
    if (!door) {
      block(r.rect, BODY);
      continue;
    }
    for (const s of sidesOf(r.rect)) bar(s.a, add(s.a, s.u, s.len), BODY, BODY, 0);
    const table = tableRect(r);
    if (table) block(table, 0.1);
    doors.push(door);
  }
  for (const d of doors) bar(add(d.c, d.u, -d.w / 2 + 0.2), add(d.c, d.u, d.w / 2 - 0.2), BODY + 0.15, 0, 1);

  for (const w of plan.walls) bar(w.a, w.b, w.t / 2 + BODY, BODY, 0);
  for (const o of plan.openings) if (o.kind === 'window' && !(o.leaf && decks[o.balcony])) bar(add(o.c, o.u, -o.w / 2), add(o.c, o.u, o.w / 2), o.t / 2 + BODY, 0, 0);
  for (const d of decks) for (const [p, q] of railings(plan, d)) bar(p, q, BODY, BODY, 0);
  // narrow doors stay passable whatever the grid makes of them
  for (const o of plan.openings) if (o.kind === 'door' || (o.leaf && decks[o.balcony])) bar(add(o.c, o.u, -Math.max(0.1, o.w / 2 - 0.15)), add(o.c, o.u, Math.max(0.1, o.w / 2 - 0.15)), o.t / 2 + BODY + 0.1, 0, 1);
  for (const s of [...plan.columns, ...plan.cores]) paint(s, BODY, (p) => pointInPolygon(p, s) || s.some((q, i) => distToSeg(p, q, s[(i + 1) % s.length]) < BODY), 0);

  // which cells can be reached from one another
  const zone = new Int32Array(nx * ny);
  const size = [0];
  for (let s = 0; s < free.length; s++) {
    if (!free[s] || zone[s]) continue;
    const id = size.length;
    const todo = [s];
    zone[s] = id;
    let n = 0;
    while (todo.length) {
      const c = todo.pop();
      n++;
      const i = c % nx;
      for (const k of [i > 0 ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, c - nx, c + nx]) if (k >= 0 && k < free.length && free[k] && !zone[k]) {
        zone[k] = id;
        todo.push(k);
      }
    }
    size.push(n);
  }
  const index = (p) => {
    const i = Math.floor((p[0] - b.minX) / cell);
    const j = Math.floor((p[1] - b.minY) / cell);
    return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i;
  };
  return { cell, nx, ny, free, zone, size, index, point: (c) => at(c % nx, Math.floor(c / nx)), look: sightLines(plan).look };
}

export const canStand = (g, p) => {
  const c = g.index(p);
  return c >= 0 && g.free[c] === 1;
};

// closest place to stand, optionally one that can be reached from `from`
export function nearestFree(g, p, max = 2, from = null) {
  const zone = from ? g.zone[g.index(from)] : 0;
  const ok = (c) => c >= 0 && g.free[c] && (zone ? g.zone[c] === zone : g.size[g.zone[c]] * g.cell * g.cell > 1);
  if (ok(g.index(p))) return p;
  let best = null;
  const n = Math.ceil(max / g.cell);
  for (let j = -n; j <= n; j++)
    for (let i = -n; i <= n; i++) {
      const c = g.index([p[0] + i * g.cell, p[1] + j * g.cell]);
      if (!ok(c)) continue;
      const q = g.point(c);
      const d = dist(p, q);
      if (d <= max && (!best || d < best.d)) best = { d, q };
    }
  return best && best.q;
}

const straight = (g, a, b) => {
  const n = Math.ceil(dist(a, b) / (g.cell * 0.4));
  for (let k = 1; k < n; k++) if (!canStand(g, [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])) return false;
  return true;
};

// Shortest way round everything solid: the points where it turns, or null.
export function findPath(g, from, to) {
  const s = g.index(from);
  const t = g.index(to);
  if (s < 0 || t < 0 || !g.zone[s] || g.zone[s] !== g.zone[t]) return null;
  if (straight(g, from, to)) return [from, to];
  const { nx, free } = g;
  const [tx, ty] = [t % nx, Math.floor(t / nx)];
  const cost = new Map([[s, 0]]);
  const came = new Map();
  const done = new Set();
  const heap = [[0, s]];
  const push = (x) => {
    let i = heap.push(x) - 1;
    while (i && heap[(i - 1) >> 1][0] > x[0]) {
      heap[i] = heap[(i - 1) >> 1];
      i = (i - 1) >> 1;
    }
    heap[i] = x;
  };
  const pop = () => {
    const top = heap[0];
    const x = heap.pop();
    if (!heap.length) return top;
    let i = 0;
    for (;;) {
      let k = 2 * i + 1;
      if (k >= heap.length) break;
      if (k + 1 < heap.length && heap[k + 1][0] < heap[k][0]) k++;
      if (heap[k][0] >= x[0]) break;
      heap[i] = heap[k];
      i = k;
    }
    heap[i] = x;
    return top;
  };
  while (heap.length) {
    const c = pop()[1];
    if (c === t) break;
    if (done.has(c)) continue;
    done.add(c);
    const [x, y] = [c % nx, Math.floor(c / nx)];
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || x + dx < 0 || x + dx >= nx) continue;
        const k = c + dx + dy * nx;
        if (k < 0 || k >= free.length || !free[k] || (dx && dy && (!free[c + dx] || !free[c + dy * nx]))) continue;
        const v = cost.get(c) + (dx && dy ? Math.SQRT2 : 1);
        if (v >= (cost.get(k) ?? Infinity)) continue;
        cost.set(k, v);
        came.set(k, c);
        push([v + Math.hypot(x + dx - tx, y + dy - ty), k]);
      }
  }
  if (!came.has(t)) return null;
  const cells = [to];
  for (let c = came.get(t); c !== s; c = came.get(c)) cells.push(g.point(c));
  cells.push(from);
  cells.reverse();
  // pull the string tight
  const out = [from];
  for (let i = 0; i < cells.length - 1; ) {
    let k = cells.length - 1;
    while (k > i + 1 && !straight(g, cells[i], cells[k])) k--;
    out.push(cells[k]);
    i = k;
  }
  return out;
}

// One step by hand: along the wall when the way ahead is blocked.
export function slide(g, p, d) {
  for (const [x, y] of [d, [d[0], 0], [0, d[1]]]) {
    const q = [p[0] + x, p[1] + y];
    if ((x || y) && canStand(g, q)) return q;
  }
  return p;
}

// Where someone at `p` goes who points along `dir` (unit vector) at the floor `far` metres away (Infinity: above the
// floor). Pointing at a wall or a window means: up to it.
export function walkTarget(g, p, dir, far = Infinity) {
  const wall = g.look(p, dir)[0];
  const d = Math.min(far, wall - 0.5, 14);
  if (d < 0.25) return null;
  const q = nearestFree(g, add(p, dir, d), 1.2, nearestFree(g, p) || p);
  return q && dist(p, q) > 0.2 ? q : null;
}
