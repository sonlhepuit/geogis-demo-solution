// Leasing Twin: walking inside a floor. Nobody passes through walls, every unit can be entered, glass rooms have a door.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sampleDxf, parseDxf, layerSummary, recognizePlan, fitForNeed, fitOut, labelPoint, pointInPolygon, distToSeg } from '../src/lease/plan.js';
import { walkGrid, canStand, nearestFree, findPath, slide, walkTarget, roomDoor } from '../src/lease/walk.js';

const load = (text) => {
  const doc = parseDxf(text);
  return recognizePlan(doc, Object.fromEntries(layerSummary(doc).map((l) => [l.name, l.kind])));
};
const plans = { A: load(sampleDxf('A')), B: load(sampleDxf('B')), C: load(sampleDxf('C')), T7: load(readFileSync(new URL('../public/samples/mat-bang-tang-7-mo-phong.dxf', import.meta.url), 'utf8')) };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const length = (path) => path.slice(1).reduce((s, p, i) => s + dist(p, path[i]), 0);

let walks = 0;
let doors = 0;
let slowest = 0;
for (const [k, plan] of Object.entries(plans)) {
  // a step along the route may not touch a wall, a window, a column or the core
  const solid = (p) =>
    plan.walls.some((w) => distToSeg(p, w.a, w.b) < Math.min(0.1, w.t / 2)) ||
    plan.openings.some((o) => o.kind === 'window' && distToSeg(p, [o.c[0] - (o.u[0] * o.w) / 2, o.c[1] - (o.u[1] * o.w) / 2], [o.c[0] + (o.u[0] * o.w) / 2, o.c[1] + (o.u[1] * o.w) / 2]) < 0.05) ||
    [...plan.columns, ...plan.cores].some((s) => pointInPolygon(p, s));
  const check = (g, path, what) => {
    for (let i = 1; i < path.length; i++) {
      const n = Math.ceil(dist(path[i - 1], path[i]) / 0.05);
      for (let s = 0; s <= n; s++) {
        const p = [0, 1].map((x) => path[i - 1][x] + ((path[i][x] - path[i - 1][x]) * s) / n);
        assert.ok(!solid(p), `${k} ${what}: route passes something solid at ${p.map((x) => x.toFixed(2))}`);
      }
    }
    walks++;
  };
  for (const u of plan.areas)
    for (const fit of [null, fitOut(plan, u), fitForNeed(plan, u, { people: 20, meeting: 2, pantry: true })]) {
      let t = performance.now();
      const g = walkGrid(plan, fit);
      const home = nearestFree(g, labelPoint(u.poly), 4);
      assert.ok(home, `${k} ${u.name}: somewhere to stand`);
      // from this unit to every other one, through the doors and the corridor
      for (const v of plan.areas) {
        if (v === u) continue;
        const to = nearestFree(g, labelPoint(v.poly), 4);
        const path = findPath(g, home, to);
        // the drawing of T7 has a partitioned room without a door inside VP-702
        if (!path && k === 'T7' && [u.name, v.name].includes('VP-702')) continue;
        assert.ok(path, `${k}: ${u.name} to ${v.name}`);
        assert.ok(length(path) >= dist(home, to) - 1e-6);
        check(g, path, `${u.name} to ${v.name}`);
      }
      slowest = Math.max(slowest, performance.now() - t);
      // glass rooms are entered from outside the unit: through its entrance, then through their own door
      const open = plan.areas.filter((v) => v !== u && !(k === 'T7' && v.name === 'VP-702'));
      const hall = open.length ? nearestFree(g, labelPoint(open[0].poly), 4) : home;
      for (const r of fit?.rooms || []) {
        const d = roomDoor(plan, fit, r);
        assert.ok(d, `${k} ${u.name}: ${r.kind} has a door`);
        doors++;
        const inside = [d.c[0] - d.out[0] * 0.5, d.c[1] - d.out[1] * 0.5];
        const path = findPath(g, hall, nearestFree(g, inside, 0.6, hall) || inside);
        assert.ok(path, `${k} ${u.name}: into the ${r.kind}`);
        const [x0, y0, x1, y1] = r.rect;
        assert.ok(path.at(-1)[0] > x0 && path.at(-1)[0] < x1 && path.at(-1)[1] > y0 && path.at(-1)[1] < y1, `${k} ${u.name}: inside the ${r.kind}`);
      }
      // walking by hand in any direction for a long time never leaves the floor
      let p = home;
      for (let i = 0; i < 400; i++) {
        const a = i * 0.7;
        const q = slide(g, p, [Math.cos(a) * 0.15, Math.sin(a) * 0.15]);
        assert.ok(canStand(g, q) && !solid(q));
        p = q;
      }
      // pointing at the glass stops in front of it, pointing at the floor goes there
      for (let a = 0; a < 6.28; a += 0.4) {
        const dir = [Math.cos(a), Math.sin(a)];
        const w = walkTarget(g, home, dir);
        if (w) assert.ok(canStand(g, w) && findPath(g, home, w), `${k} ${u.name}: target can be reached`);
        const n = walkTarget(g, home, dir, 1);
        if (n) assert.ok(dist(home, n) < 2.3);
      }
    }
}
// rooms placed for a brief never cut a unit off from its entrance or from its other half
let fits = 0;
for (const [k, plan] of Object.entries(plans))
  for (const u of plan.areas) {
    const lost = (fit) => {
      const grid = walkGrid(plan, fit);
      const n = {};
      for (let c = 0; c < grid.free.length; c++) if (grid.free[c] && pointInPolygon(grid.point(c), u.poly)) n[grid.zone[c]] = (n[grid.zone[c]] || 0) + 1;
      const all = Object.values(n).reduce((a, b) => a + b, 0);
      return 1 - Math.max(...Object.values(n)) / all;
    };
    const bare = lost(null);
    for (let meeting = 0; meeting < 5; meeting++) {
      const fit = fitForNeed(plan, u, { people: 30, meeting, pantry: true });
      assert.ok(lost(fit) < bare + 0.08, `${k} ${u.name}, ${meeting} meeting rooms: ${Math.round(lost(fit) * 100)}% cut off`);
      fits++;
    }
  }
const g = walkGrid(plans.A);
const b = plans.A.bbox;
assert.equal(canStand(g, [b.minX - 1, b.cy]), false);
assert.equal(findPath(g, [b.minX - 5, b.cy], [b.cx, b.cy]), null);
assert.equal(nearestFree(g, [b.minX - 50, b.cy]), null);
console.log(`walk: ${walks} routes between units, ${doors} doors of glass rooms ok, ${fits} layouts passable, slowest floor ${Math.round(slowest)} ms`);
