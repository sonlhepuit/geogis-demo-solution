// Pure-logic tests for the Leasing Twin 2D correction editor (runs offline in Node).
import { sampleDxf, parseDxf, layerSummary, recognizePlan } from '../src/lease/plan.js';
import {
  toEditable,
  applyEdits,
  snapPoint,
  splitWallAt,
  fillGap,
  addOpening,
  removeOpening,
  resizeOpening,
  addWall,
  addColumn,
  addArea,
  removeItem,
  hitTest,
  bearingOf,
  createHistory,
  dist,
} from '../src/lease/editor-core.js';

let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!cond) failed++;
};
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const wallKey = (w) => [w.a, w.b].map((p) => p.map((v) => v.toFixed(3)).join(',')).sort().join('|') + `|${w.t.toFixed(3)}`;
const wallSet = (ws) => ws.map(wallKey).sort().join('\n');

const doc = parseDxf(sampleDxf('A'));
const mapping = Object.fromEntries(layerSummary(doc).map((l) => [l.name, l.kind]));
const plan = recognizePlan(doc, mapping);
const before = JSON.stringify({ walls: plan.walls, openings: plan.openings, areas: plan.areas });

const d0 = toEditable(plan);
ok(d0.walls.length === plan.walls.length && d0.openings.length === plan.openings.length && d0.areas.length === plan.areas.length, 'toEditable copies walls, openings, areas');
d0.walls[0].a[0] += 99;
ok(plan.walls[0].a[0] !== d0.walls[0].a[0], 'toEditable is a deep copy');
const data = toEditable(plan);

// pick a long wall and put a 1.0 m door in it
const wi = data.walls.findIndex((w) => dist(w.a, w.b) > 4);
const w = data.walls[wi];
const L = dist(w.a, w.b);
const u = [(w.b[0] - w.a[0]) / L, (w.b[1] - w.a[1]) / L];
const mid = [(w.a[0] + w.b[0]) / 2 - u[1] * 0.05, (w.a[1] + w.b[1]) / 2 + u[0] * 0.05];
const cut = splitWallAt(data.walls, wi, mid, 1.0);
ok(cut && cut.walls.length === data.walls.length + 1, 'splitWallAt makes two pieces');
const pieces = cut.walls.filter((x) => !data.walls.includes(x)).filter((x) => near(x.t, w.t));
const lens = pieces.map((p) => dist(p.a, p.b)).reduce((s, v) => s + v, 0);
ok(near(lens + 1.0, L, 1e-6), `pieces + gap = wall length (${(lens + 1).toFixed(3)} vs ${L.toFixed(3)})`);

const withDoor = addOpening(data, { kind: 'door', p: mid, w: 1.0, tol: 0.3 });
ok(withDoor && withDoor.openings.length === data.openings.length + 1, 'addOpening adds a door');
const door = withDoor.openings.at(-1);
ok(near(Math.abs(door.u[0] * u[1] - door.u[1] * u[0]), 0, 1e-9), 'door runs along the wall');
const onAxis = Math.abs((door.c[0] - w.a[0]) * u[1] - (door.c[1] - w.a[1]) * u[0]);
ok(onAxis < 1e-9, 'door centre snapped onto the wall axis');
ok(door.swing && near(Math.hypot(...door.swing), 1, 1e-9) && door.swing[0] * -u[1] + door.swing[1] * u[0] > 0, 'door swings toward the clicked side');
ok(data.openings.length === plan.openings.length && data.walls.length === plan.walls.length, 'addOpening does not mutate its input');

const back = removeOpening(withDoor, withDoor.openings.length - 1);
ok(back.openings.length === data.openings.length, 'removeOpening removes the door');
ok(wallSet(back.walls) === wallSet(data.walls), 'removing the door fills the gap back to the original wall');

// gap filler when there is no wall to join
const lone = fillGap([], { c: [0, 0], u: [1, 0], w: 2, t: 0.2 });
ok(lone.length === 1 && near(dist(lone[0].a, lone[0].b), 2), 'fillGap adds a filler wall when nothing touches the gap');

// resize keeps the centre and re-cuts
const wide = resizeOpening(withDoor, withDoor.openings.length - 1, 1.6);
const wd = wide.openings.at(-1);
ok(near(wd.w, 1.6) && dist(wd.c, door.c) < 1e-6, 'resizeOpening widens around the same centre');
ok(wallSet(removeOpening(wide, wide.openings.length - 1).walls) === wallSet(data.walls), 'resized door removes cleanly');

// snapping
const sEnd = snapPoint([w.a[0] + 0.1, w.a[1] - 0.08], { walls: data.walls, tol: 0.3 });
const ends = data.walls.flatMap((x) => [x.a, x.b]);
const nearestEnd = Math.min(...ends.map((q) => dist(q, [w.a[0] + 0.1, w.a[1] - 0.08])));
ok(sEnd.kind === 'end' && ends.some((q) => dist(q, sEnd.p) < 1e-9) && near(dist(sEnd.p, [w.a[0] + 0.1, w.a[1] - 0.08]), nearestEnd), 'snaps to the nearest wall endpoint');
const sOrtho = snapPoint([10.33, 5.2], { walls: [], prev: [2, 5], tol: 0.3 });
ok(sOrtho.kind === 'ortho' && sOrtho.p[1] === 5 && near(sOrtho.p[0], 10.35, 1e-9), 'orthogonal lock with grid-rounded length');
const sGrid = snapPoint([1.234, 2.271], { walls: [], tol: 0.1 });
ok(sGrid.kind === 'grid' && near(sGrid.p[0], 1.25) && near(sGrid.p[1], 2.25), 'rounds to the 5 cm grid');
const sAxis = snapPoint(mid, { walls: data.walls, tol: 0.3 });
ok(sAxis.kind === 'axis' && Math.abs((sAxis.p[0] - w.a[0]) * u[1] - (sAxis.p[1] - w.a[1]) * u[0]) < 1e-9, 'snaps onto a wall axis');

// walls, columns, units
const w2 = addWall(data, [0, 0], [3, 0], 0.1);
ok(w2.walls.length === data.walls.length + 1 && w2.walls.at(-1).single, 'addWall adds a thin (single) wall');
ok(addWall(data, [0, 0], [0.01, 0], 0.2) === data, 'ignores zero-length walls');
const c2 = addColumn(data, [5, 5]);
ok(c2.columns.length === data.columns.length + 1 && near(Math.abs(c2.columns.at(-1)[2][0] - c2.columns.at(-1)[0][0]), 0.6), 'addColumn adds a 0.6 m column');
const x0 = plan.bbox.minX + 1;
const y0 = plan.bbox.minY + 1;
const a2 = addArea(data, [[x0, y0], [x0 + 10, y0], [x0 + 10, y0 + 5], [x0, y0 + 5]]);
ok(a2 && a2.areas.at(-1).name === `Ô ${data.areas.length + 1}`, 'addArea gives a default unit name');
ok(addArea(data, [[0, 0], [1, 0]]) === null, 'rejects a degenerate unit outline');
const p2 = applyEdits(plan, a2);
ok(near(p2.areas.at(-1).area, 50, 1e-6) && p2.stats.areas === plan.areas.length + 1, `finalizePlan computes the new unit area (${p2.areas.at(-1).area})`);
ok(p2.footprint && !p2.footprint.leaked && Math.abs(p2.footprint.area - plan.footprint.area) / plan.footprint.area < 0.01, 'footprint survives the round trip');
ok(p2.edited === true && typeof p2.footprint.inside === 'function', 'applyEdits marks the plan as edited and rebuilds inside()');

// hit testing and removal
const hDoor = hitTest(withDoor, door.c, 0.2);
ok(hDoor && hDoor.type === 'opening' && hDoor.i === withDoor.openings.length - 1, 'hitTest picks the opening before the wall');
const cc = plan.columns[0].reduce((s, p) => [s[0] + p[0] / plan.columns[0].length, s[1] + p[1] / plan.columns[0].length], [0, 0]);
ok(hitTest(data, cc, 0.2)?.type === 'column', 'hitTest picks a column');
const ac = plan.areas[0].poly.reduce((s, p) => [s[0] + p[0] / plan.areas[0].poly.length, s[1] + p[1] / plan.areas[0].poly.length], [0, 0]);
const hA = hitTest(data, ac, 0.05);
ok(hA && ['area', 'column', 'core'].includes(hA.type), 'hitTest falls back to the unit outline');
const noWall = removeItem(data, { type: 'wall', i: wi });
ok(noWall.walls.length === data.walls.length - 1, 'removeItem deletes a wall');

// north
ok(near(bearingOf([0, 0], [1, 0]), 90) && near(bearingOf([0, 0], [0, 1]), 0), 'bearingOf is clockwise from drawing +y');
const turned = applyEdits(plan, { ...data, north: 40 });
ok(turned.north === 40 && turned.northManual, 'north edit is kept');

// undo / redo
const h = createHistory(data);
h.push(withDoor);
h.push(wide);
ok(h.canUndo && !h.canRedo && h.dirty, 'history after two edits');
ok(JSON.stringify(h.undo()) === JSON.stringify(withDoor), 'undo returns the previous state');
ok(JSON.stringify(h.undo()) === JSON.stringify(data) && !h.canUndo && !h.dirty, 'undo back to the start');
ok(JSON.stringify(h.redo()) === JSON.stringify(withDoor), 'redo moves forward');
h.push(a2);
ok(!h.canRedo && JSON.stringify(h.current()) === JSON.stringify(a2), 'a new edit drops the redo branch');
ok(h.push(a2) === false, 'identical snapshots are not pushed twice');

ok(JSON.stringify({ walls: plan.walls, openings: plan.openings, areas: plan.areas }) === before, 'original plan was never mutated');

if (failed) {
  console.error(`\n${failed} editor test(s) failed`);
  process.exit(1);
}
console.log('\nAll editor tests passed');
