// Leasing Twin: where a visitor is taken in a unit and which way the arrows on the floor point. No DOM, runs in Node.
import { roomDoor, findPath, nearestFree } from './walk.js';
import { pointInPolygon } from './plan.js';

const on = (p, n, k) => [p[0] + n[0] * k, p[1] + n[1] * k];

// Places worth standing at, in the order a person would show them:
// { id, kind: 'door'|'room'|'side'|'fit'|'deck', p, look, room?, windows?, fit?, deck? }
export function placesOf(plan, rooms, { fit = null, poly = null } = {}) {
  const out = [];
  const add = (x) => out.push(x);
  const main = rooms.find((r) => r.doors.some((d) => !d.to.room)) || rooms[0];
  if (!main) return out;
  const gate = main.doors.find((d) => d.to.corridor) || main.doors.find((d) => !d.to.room);
  if (gate) add({ id: 'door', kind: 'door', p: on(gate.c, gate.n, 0.95), look: [-gate.n[0], -gate.n[1]], room: main, door: gate });
  const deck = (r) => r.balconies.forEach((b) => add({ id: `deck${b.i}`, kind: 'deck', p: on(b.door.c, b.n, Math.max(0.45, b.deep / 2)), look: b.n, room: r, deck: b }));
  const stand = (r) => {
    const w = r.windows.slice().sort((a, b) => b.w - a.w)[0];
    const d = r.doors[0];
    const back = w ? Math.max(0.8, Math.min(3.6, (Math.abs(w.n[0]) > 0.5 ? r.w : r.d) - 0.9)) : 0;
    return w ? { p: on(w.c, w.n, -back), look: w.n } : d ? { p: on(d.c, d.n, -0.5), look: [-d.n[0], -d.n[1]] } : { p: r.at, look: [0, 1] };
  };
  if (rooms.length === 1 && main.windows.length + (fit?.rooms?.length || 0) > 1) {
    // one open space: its window sides, then the rooms of the trial layout
    const sides = new Map();
    for (const w of main.windows) if (!w.leaf) {
      const k = Math.round(w.bearing);
      sides.has(k) ? sides.get(k).push(w) : sides.set(k, [w]);
    }
    for (const [k, ws] of sides) {
      const mid = ws.reduce((s, w) => [s[0] + w.c[0] / ws.length, s[1] + w.c[1] / ws.length], [0, 0]);
      const w = ws.reduce((a, b) => (Math.hypot(b.c[0] - mid[0], b.c[1] - mid[1]) < Math.hypot(a.c[0] - mid[0], a.c[1] - mid[1]) ? b : a));
      add({ id: `side${k}`, kind: 'side', p: on(w.c, w.n, -2.8), look: w.n, room: main, windows: ws });
    }
    const seen = new Set();
    for (const r of fit?.rooms || []) {
      const c = [(r.rect[0] + r.rect[2]) / 2, (r.rect[1] + r.rect[3]) / 2];
      if (r.kind === 'phone' || seen.has(r.kind) || seen.size > 3 || (poly && !pointInPolygon(c, poly))) continue;
      const d = roomDoor(plan, fit, r);
      if (!d) continue;
      seen.add(r.kind);
      add({ id: `fit${seen.size}`, kind: 'fit', p: on(d.c, d.out, 0.9), look: [-d.out[0], -d.out[1]], room: main, fit: r });
    }
    deck(main);
    return out;
  }
  for (const r of [main, ...rooms.filter((x) => x !== main)]) add({ id: `room${r.key}`, kind: 'room', ...stand(r), room: r });
  for (const r of rooms) deck(r); // the view comes last
  return out;
}

// Arrows round someone standing at `p`: one for each way out, towards the nearest place that way.
export function arrowsFrom(grid, p, places, { reach = 2.2, far = 16, max = 6 } = {}) {
  const start = nearestFree(grid, p) || p;
  const found = [];
  for (const x of places) {
    const to = nearestFree(grid, x.p, 1.5);
    const path = to && Math.hypot(to[0] - p[0], to[1] - p[1]) > 0.7 && findPath(grid, start, to);
    if (!path) continue;
    let len = 0;
    for (let i = 1; i < path.length; i++) len += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    if (len > far) continue;
    const first = path.find((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.5) || to;
    const leg = Math.hypot(first[0] - p[0], first[1] - p[1]);
    const dir = [(first[0] - p[0]) / leg, (first[1] - p[1]) / leg];
    found.push({ id: x.id, dir, p: on(p, dir, Math.min(reach, leg)), len });
  }
  found.sort((a, b) => a.len - b.len);
  const out = [];
  for (const a of found) if (out.length < max && !out.some((b) => a.dir[0] * b.dir[0] + a.dir[1] * b.dir[1] > 0.93)) out.push(a);
  return out;
}
