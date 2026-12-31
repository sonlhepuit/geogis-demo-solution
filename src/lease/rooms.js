// Leasing Twin: every room of a unit, read from the drawing. No DOM: runs in Node (scripts/test-lease-rooms.mjs).
// The unit is laid out on a fine grid; walls, doors and windows are borders, what stays connected is a room.
// Names come from the text in the drawing. Without text the kind is a guess and marked as such.
import { pointInPolygon, distToSeg, trueBearing, compass8, directSun, OPENING } from './plan.js';

const CELL = 0.1;
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const ends = (o) => [add(o.c, o.u, -o.w / 2), add(o.c, o.u, o.w / 2)];
const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toUpperCase();

export const ROOM_KINDS = {
  bed: ['Phòng ngủ', 'Bedroom', '#7c8fd6'],
  living: ['Phòng khách', 'Living room', '#d9a24a'],
  wc: ['WC, phòng tắm', 'Bathroom', '#4aa7c4'],
  kitchen: ['Bếp', 'Kitchen', '#d98b5f'],
  meeting: ['Phòng họp', 'Meeting room', '#5b8fd0'],
  office: ['Phòng làm việc', 'Office', '#6fae8a'],
  store: ['Kho', 'Storage', '#9a94a8'],
  main: ['Không gian chính', 'Main space', '#6fae8a'],
  other: ['Phòng phụ', 'Side room', '#a59d8f'],
};
export function kindOfName(text) {
  const t = plain(text);
  if (/\bWC\b|VE SINH|TOILET|TAM\b|BATH/.test(t)) return 'wc';
  if (/NGU\b|\bPN\s*\d*\b|BED/.test(t)) return 'bed';
  if (/KHACH|LIVING|PHONG O\b|SINH HOAT|STUDIO/.test(t)) return 'living';
  if (/BEP|KITCHEN|PANTRY/.test(t)) return 'kitchen';
  if (/HOP\b|MEETING/.test(t)) return 'meeting';
  if (/GIAM DOC|LAM VIEC|OFFICE|VAN PHONG/.test(t)) return 'office';
  if (/KHO\b|STORE|STORAGE/.test(t)) return 'store';
  return 'other';
}

// the largest plain rectangle inside a room given as strips stacked in y
export function largestRect(rects) {
  let best = rects[0];
  const size = (q) => (q[2] - q[0]) * (q[3] - q[1]);
  const grow = (q) => {
    if (size(q) > size(best)) best = q;
    for (const s of rects) {
      if (Math.abs(s[1] - q[3]) > 0.02) continue;
      const [x0, x1] = [Math.max(q[0], s[0]), Math.min(q[2], s[2])];
      if (x1 - x0 > 0.3) grow([x0, q[1], x1, s[3]]);
    }
  };
  rects.forEach(grow);
  return best;
}

const cache = new WeakMap(); // plan -> Map(outline -> rooms)
export function roomsOf(plan, unit) {
  if (!cache.has(plan)) cache.set(plan, new Map());
  const mine = cache.get(plan);
  const k = `${plan.north}|${JSON.stringify(unit.poly)}|${unit.use || ''}`;
  if (!mine.has(k)) mine.set(k, read(plan, unit));
  return mine.get(k);
}

function read(plan, unit) {
  const poly = unit.poly;
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  const [x0, y0, x1, y1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const cell = Math.max(CELL, Math.sqrt(((x1 - x0) * (y1 - y0)) / 250000));
  const nx = Math.ceil((x1 - x0) / cell - 1e-6);
  const ny = Math.ceil((y1 - y0) / cell - 1e-6);
  const at = (i, j) => [x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell];
  const zone = new Int32Array(nx * ny); // 0 free, -1 solid, else the number of the room
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (!pointInPolygon(at(i, j), poly)) zone[j * nx + i] = -1;
  const stamp = (pts, grow, test) => {
    const px = pts.map((p) => p[0]);
    const py = pts.map((p) => p[1]);
    for (let j = Math.max(0, Math.floor((Math.min(...py) - grow - y0) / cell)); j < Math.min(ny, Math.ceil((Math.max(...py) + grow - y0) / cell)); j++)
      for (let i = Math.max(0, Math.floor((Math.min(...px) - grow - x0) / cell)); i < Math.min(nx, Math.ceil((Math.max(...px) + grow - x0) / cell)); i++) if (test(at(i, j))) zone[j * nx + i] = -1;
  };
  const bar = (a, b, t, more) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.01) return;
    const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    const half = Math.max(t / 2, cell * 0.55);
    stamp([a, b], half + more, (p) => {
      const d = add(p, a, -1);
      const s = dot(d, u);
      return s >= -more && s <= L + more && Math.abs(d[0] * u[1] - d[1] * u[0]) <= half + 1e-6;
    });
  };
  for (const w of plan.walls) bar(w.a, w.b, w.t, Math.max(0.05, w.t / 2));
  for (const o of plan.openings) bar(...ends(o), o.t, 0.05);
  for (const s of [...plan.columns, ...plan.cores]) stamp(s, 0, (p) => pointInPolygon(p, s));

  const rooms = [];
  let id = 0;
  for (let s = 0; s < zone.length; s++) {
    if (zone[s]) continue;
    const cells = [];
    const todo = [s];
    zone[s] = ++id;
    while (todo.length) {
      const c = todo.pop();
      cells.push(c);
      const i = c % nx;
      for (const k of [i ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, c - nx, c + nx]) if (k >= 0 && k < zone.length && !zone[k]) {
        zone[k] = id;
        todo.push(k);
      }
    }
    if (cells.length * cell * cell < 0.9) continue; // slivers between a column and a wall
    rooms.push({ id, cells });
  }
  const index = (p) => {
    const i = Math.floor((p[0] - x0) / cell);
    const j = Math.floor((p[1] - y0) / cell);
    return i < 0 || j < 0 || i >= nx || j >= ny ? 0 : zone[j * nx + i];
  };
  const byId = new Map(rooms.map((r) => [r.id, r]));
  // which room lies on one side of an opening
  const beside = (o, n) => {
    for (const d of [0.12, 0.3, 0.5]) for (const s of [0, -0.25, 0.25]) {
      const r = byId.get(index(add(add(o.c, n, o.t / 2 + d), o.u, o.w * s)));
      if (r) return r;
    }
    return null;
  };
  const beyond = (p) => {
    const a = plan.areas.find((q) => q.name !== unit.label && !pointInPolygon(p, poly) && pointInPolygon(p, q.poly));
    if (a) return { unit: a.name };
    return !plan.footprint || plan.footprint.leaked || plan.footprint.inside(p) ? { corridor: true } : { outside: true };
  };

  for (const r of rooms) {
    const I = r.cells.map((c) => c % nx);
    const J = r.cells.map((c) => Math.floor(c / nx));
    const [i0, i1, j0, j1] = [I, J].flatMap((v) => [v.reduce((a, b) => Math.min(a, b)), v.reduce((a, b) => Math.max(a, b))]);
    r.box = [x0 + i0 * cell, y0 + j0 * cell, x0 + (i1 + 1) * cell, y0 + (j1 + 1) * cell];
    r.area = r.cells.length * cell * cell;
    r.w = r.box[2] - r.box[0];
    r.d = r.box[3] - r.box[1];
    r.plain = r.area > 0.93 * r.w * r.d; // a simple rectangle
    r.rects = slabs(r, zone, { nx, i0, i1, j0, j1, x0, y0, cell });
    r.main = largestRect(r.rects);
    const mid = [(r.main[0] + r.main[2]) / 2, (r.main[1] + r.main[3]) / 2];
    r.at = mid;
    r.columns = plan.columns.filter((c) => c.some((p) => p[0] > r.box[0] - 0.3 && p[0] < r.box[2] + 0.3 && p[1] > r.box[1] - 0.3 && p[1] < r.box[3] + 0.3) && r.cells.some((k) => distToSeg(at(k % nx, Math.floor(k / nx)), c[0], c[2] || c[1]) < 0.5)).length;
    Object.assign(r, { doors: [], windows: [], balconies: [] });
  }
  for (const o of plan.openings) {
    const n = [-o.u[1], o.u[0]];
    const [a, b] = [beside(o, n), beside(o, [-n[0], -n[1]])];
    if (!a && !b) continue;
    if (o.kind === 'window') {
      const r = a || b;
      const out = o.out || (a ? [-n[0], -n[1]] : n);
      const w = { ...o, n: out, bearing: trueBearing(out, plan.north), sill: o.leaf ? 0 : OPENING.sill, head: OPENING.head };
      r.windows.push(w);
      const deck = plan.balconies?.[o.balcony];
      if (deck && o.leaf && !r.balconies.some((x) => x.i === o.balcony)) {
        const along = deck.poly.map((p) => dot(p, o.u));
        r.balconies.push({ i: o.balcony, poly: deck.poly, area: deck.area, deep: o.over, wide: Math.max(...along) - Math.min(...along), n: out, bearing: w.bearing, door: w });
      }
      continue;
    }
    for (const [r, other, dir] of [[a, b, [-n[0], -n[1]]], [b, a, n]]) {
      if (!r || r === other) continue; // `dir`: out of this room
      const hinge = add(o.c, o.u, -o.w / 2);
      const inward = [-dir[0], -dir[1]];
      const left = [-inward[1], inward[0]]; // of someone about to walk in
      r.doors.push({
        ...o,
        n: dir,
        bearing: trueBearing(dir, plan.north),
        to: other ? { room: other.id } : beyond(add(o.c, dir, o.t / 2 + 0.5)),
        leaves: o.w > 1 ? 2 : 1,
        opens: !o.swing ? null : dot(o.swing, dir) > 0 ? 'out' : 'in',
        hinge: o.w > 1 || !o.swing ? null : dot(add(hinge, o.c, -1), left) > 0 ? 'left' : 'right',
        h: OPENING.door,
      });
    }
  }
  // what is behind the walls, and the longest piece of wall with nothing in it
  for (const r of rooms) {
    r.next = { rooms: {}, units: {}, corridor: 0, outside: 0 };
    r.wall = 0;
    const holes = [...r.doors, ...r.windows];
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const lines = new Map();
      for (const c of r.cells) {
        const [i, j] = [c % nx, Math.floor(c / nx)];
        const inside = i + di >= 0 && j + dj >= 0 && i + di < nx && j + dj < ny;
        if (inside && zone[(j + dj) * nx + i + di] === r.id) continue;
        const p = at(i, j);
        const q = add(p, [di, dj], 0.5);
        const o = index(q);
        const far = o > 0 ? null : beyond(add(p, [di, dj], 0.85));
        if (o > 0 && o !== r.id) r.next.rooms[o] = (r.next.rooms[o] || 0) + cell;
        else if (far?.unit) r.next.units[far.unit] = (r.next.units[far.unit] || 0) + cell;
        else if (far?.outside) r.next.outside += cell;
        else if (!pointInPolygon(add(p, [di, dj], 0.85), poly)) r.next.corridor += cell;
        if (holes.some((h) => distToSeg(p, ...ends(h)) < h.t / 2 + 0.25)) continue;
        const key = di ? i : j;
        lines.has(key) ? lines.get(key).push(di ? j : i) : lines.set(key, [di ? j : i]);
      }
      for (const v of lines.values()) {
        v.sort((p, q) => p - q);
        let run = 1;
        for (let k = 1; k <= v.length; k++) {
          if (v[k] === v[k - 1] + 1) run++;
          else {
            r.wall = Math.max(r.wall, run * cell);
            run = 1;
          }
        }
      }
    }
  }

  const texts = (plan.texts || []).filter((t) => t.kind === 'text' && t.text.length <= 24 && t.text.trim() !== unit.label && !/HANH LANG|THANG MAY|MAT BANG|^\d+$/.test(plain(t.text)));
  rooms.sort((a, b) => b.area - a.area);
  rooms.forEach((r, i) => {
    r.key = r.at.map((v) => Math.round(v * 2) / 2).join('_'); // stays the same as long as the walls do
    const label = texts.find((t) => index(t.p) === r.id);
    r.text = label ? label.text.trim() : '';
    r.guess = !label;
    r.kind = label ? kindOfName(label.text) : i === 0 ? (unit.use === 'apartment' ? 'living' : 'main') : unit.use !== 'apartment' ? 'other' : r.windows.length ? 'bed' : r.area < 7 ? 'wc' : 'other';
  });
  for (const r of rooms) delete r.cells;
  return rooms;
}

// merged rectangles, for drawing
function slabs(r, zone, { nx, i0, i1, j0, j1, x0, y0, cell }) {
  const out = [];
  let open = new Map();
  for (let j = j0; j <= j1; j++) {
    const next = new Map();
    for (let i = i0; i <= i1; i++) {
      if (zone[j * nx + i] !== r.id) continue;
      const s = i;
      while (i <= i1 && zone[j * nx + i] === r.id) i++;
      const k = `${s}:${i}`;
      const q = open.get(k) || [x0 + s * cell, y0 + j * cell, x0 + i * cell, 0];
      if (!open.has(k)) out.push(q);
      q[3] = y0 + (j + 1) * cell;
      next.set(k, q);
    }
    open = next;
  }
  return out;
}

// How far one can see from a window before the first neighbouring building that is taller, null when nothing is known.
export function viewDistance(w, z, obstacles, far = 200) {
  if (!obstacles?.length) return null;
  let best = Infinity;
  for (const o of obstacles) {
    if (o.h <= z) continue;
    for (let i = 0; i < o.poly.length; i++) {
      const [a, b] = [o.poly[i], o.poly[(i + 1) % o.poly.length]];
      const s = add(b, a, -1);
      const den = w.n[0] * s[1] - w.n[1] * s[0];
      if (Math.abs(den) < 1e-9) continue;
      const q = add(a, w.c, -1);
      const t = (q[0] * s[1] - q[1] * s[0]) / den;
      const u = (q[0] * w.n[1] - q[1] * w.n[0]) / den;
      if (t > 0.5 && u >= 0 && u <= 1 && t < best) best = t;
    }
  }
  return best > far ? Infinity : best;
}

export function roomFacts(plan, r, { day, obstacles = null, elev = 0 } = {}) {
  const sun = directSun(r.windows, { day, north: plan.north, obstacles, elev });
  const facing = {};
  for (const w of r.windows) facing[compass8(w.bearing)] = (facing[compass8(w.bearing)] || 0) + w.w;
  const glass = r.windows.reduce((s, w) => s + w.w * (w.head - w.sill), 0);
  const views = r.windows.map((w) => viewDistance(w, elev + 1.9, obstacles)).filter((v) => v != null);
  const [a, b] = [r.main[2] - r.main[0], r.main[3] - r.main[1]].sort((p, q) => p - q);
  const bed = [1.8, 1.6, 1.4, 1.2, 0.9].find((w) => a >= w + 0.7 && b >= 2.9) || 0;
  return { sun, facing: Object.entries(facing).sort((p, q) => q[1] - p[1]), glass, daylight: glass / r.area, view: views.length ? Math.min(...views) : null, bed };
}

// One floor: its four sides, the units on it and what they share.
export function floorFacts(plan, units, { day, obstacles = null, elev = 0 } = {}) {
  const sides = new Map();
  for (const o of plan.openings) {
    if (o.kind !== 'window') continue;
    let n = o.out || [-o.u[1], o.u[0]];
    if (!o.out && plan.footprint && !plan.footprint.leaked && plan.footprint.inside(add(o.c, n, o.t / 2 + 0.4))) n = [-n[0], -n[1]];
    const bearing = trueBearing(n, plan.north);
    const k = compass8(bearing);
    if (!sides.has(k)) sides.set(k, { side: k, bearing, windows: [], glass: 0 });
    const s = sides.get(k);
    s.windows.push({ ...o, n, bearing });
    s.glass += o.w;
  }
  const rented = units.reduce((s, u) => s + u.area, 0);
  return {
    sides: [...sides.values()].map((s) => ({ ...s, sun: directSun(s.windows, { day, north: plan.north, obstacles, elev }) })).sort((a, b) => a.bearing - b.bearing),
    gross: plan.footprint?.area || 0,
    rented,
    balconies: plan.balconies?.length || 0,
    columns: plan.columns.length,
    size: [plan.bbox.maxX - plan.bbox.minX, plan.bbox.maxY - plan.bbox.minY],
  };
}

// Little plan of a unit with its rooms, doors, windows and balconies. Labels are numbers; the list explains them.
export function roomsSvg(plan, unit, rooms, { sel = null, label = '' } = {}) {
  const decks = rooms.flatMap((r) => r.balconies);
  const all = [...unit.poly, ...decks.flatMap((d) => d.poly)];
  const m = 0.7;
  const x0 = Math.min(...all.map((p) => p[0])) - m;
  const y1 = Math.max(...all.map((p) => p[1])) + m;
  const y0 = Math.min(...all.map((p) => p[1])) - m;
  const x1 = Math.max(...all.map((p) => p[0])) + m;
  const W = x1 - x0 + Math.max(x1 - x0, y1 - y0) / 7; // room for the north arrow
  const H = y1 - Math.min(...all.map((p) => p[1])) + m;
  const f = (v) => v.toFixed(2);
  const P = (p) => `${f(p[0] - x0)} ${f(y1 - p[1])}`;
  const path = (pts, close = false) => pts.map((p, i) => `${i ? 'L' : 'M'}${P(p)}`).join('') + (close ? 'Z' : '');
  const near = (p) => p[0] > x0 && p[0] < x1 && p[1] < y1 && p[1] > y1 - H;
  const s = Math.max(W, H);
  const arcs = new Set();
  const doors = rooms.flatMap((r) => r.doors).filter((d) => !arcs.has(d.c.join()) && arcs.add(d.c.join())).map((d) => {
    const [a, b] = ends(d);
    if (!d.swing) return `<path class="rp-door" d="${path([a, b])}"/>`;
    const leaf = (h, r, u) => `<path class="rp-door" d="${path([h, add(h, d.swing, r)])}"/><path class="rp-arc" d="${path(Array.from({ length: 9 }, (_, i) => add(add(h, u, r * Math.cos((i * Math.PI) / 16)), d.swing, r * Math.sin((i * Math.PI) / 16))))}"/>`;
    return d.leaves === 2 ? leaf(a, d.w / 2, d.u) + leaf(b, d.w / 2, [-d.u[0], -d.u[1]]) : leaf(a, d.w, d.u);
  });
  const nd = [Math.sin((plan.north * Math.PI) / 180), Math.cos((plan.north * Math.PI) / 180)]; // north on the sheet
  const c = [W - 1.1 * (s / 14), 1.1 * (s / 14)];
  const k = s / 14;
  return `<svg class="room-plan" viewBox="0 0 ${f(W)} ${f(H)}" style="aspect-ratio:${(W / H).toFixed(3)}" role="img" aria-label="${label}">
    ${decks.map((d) => `<path class="rp-deck" d="${path(d.poly, true)}"/>`).join('')}
    ${rooms.map((r, i) => `<g class="rp-room${r.key === sel ? ' on' : ''}" data-rm="${r.key}" style="--c:${ROOM_KINDS[r.kind][2]}"><path d="${r.rects.map((q) => path([[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]], true)).join('')}"/><text x="${f(r.at[0] - x0)}" y="${f(y1 - r.at[1])}" font-size="${f(Math.min(0.75 * k, r.w * 0.5, r.d * 0.6))}">${i + 1}</text></g>`).join('')}
    <path class="rp-wall" style="stroke-width:${f(Math.max(0.12, s / 90))}" d="${plan.walls.filter((w) => near(w.a) || near(w.b)).map((w) => path([w.a, w.b])).join('')}"/>
    <path class="rp-glass" style="stroke-width:${f(Math.max(0.16, s / 70))}" d="${rooms.flatMap((r) => r.windows).map((o) => path(ends(o))).join('')}"/>
    ${doors.join('')}
    <g class="rp-north" transform="translate(${f(c[0])} ${f(c[1])})"><circle r="${f(0.8 * k)}"/><path d="M${f(nd[0] * 0.65 * k)} ${f(-nd[1] * 0.65 * k)}L${f(nd[1] * 0.25 * k)} ${f(nd[0] * 0.25 * k)}L${f(-nd[1] * 0.25 * k)} ${f(-nd[0] * 0.25 * k)}Z"/></g></svg>`;
}
