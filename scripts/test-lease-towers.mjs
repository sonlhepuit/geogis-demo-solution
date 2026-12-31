// Sample buildings with mixed uses: every drawing must be read back completely by the recogniser.
import assert from 'node:assert/strict';
import { leaseCost } from '../src/lease/plan.js';
import { TYPES, planOfType, BUILDINGS, floorsOf, floorCode, floorText, USES, resourcesOf, askingRent } from '../src/lease/towers.js';
import { walkGrid, nearestFree, findPath } from '../src/lease/walk.js';

const plans = {};
for (const [k, make] of Object.entries(TYPES)) {
  const s = make();
  const p = (plans[k] = planOfType(k));
  if (process.env.V) console.log(k, p.areas.length, p.warnings);
  assert.equal(p.areas.length, s.areas.length, `${k}: units`);
  assert.deepEqual(p.areas.map((a) => a.name).sort(), s.areas.map((a) => a.name).sort(), `${k}: names`);
  assert.equal(p.openings.filter((o) => o.kind === 'door' || o.leaf).length, s.doors.length, `${k}: doors`);
  assert.equal(p.openings.filter((o) => o.kind === 'window' && !o.leaf).length, s.windows.length, `${k}: windows`);
  assert.equal(p.columns.length, s.cols.length, `${k}: columns`);
  assert.ok(!p.footprint.leaked, `${k}: closed outline`);
  assert.deepEqual(p.warnings || [], [], `${k}: no warnings`);
  const [x0, y0, x1, y1] = s.box;
  assert.ok(Math.abs(p.bbox.cx - (x0 + x1) / 2) < 0.1 && Math.abs(p.bbox.cy - (y0 + y1) / 2) < 0.1, `${k}: centred on the tower`);
  // furniture stays on the floor
  for (const [name, f] of Object.entries(s.decor))
    for (const o of [...f.props, ...f.rooms]) {
      const a = s.areas.find((q) => q.name === name);
      const xs = a ? a.poly.map((q) => q[0]) : [x0, x1];
      const ys = a ? a.poly.map((q) => q[1]) : [y0, y1];
      assert.ok(o.rect[0] >= Math.min(...xs) && o.rect[2] <= Math.max(...xs) && o.rect[1] >= Math.min(...ys) && o.rect[3] <= Math.max(...ys), `${k}/${name}: ${o.kind} inside ${o.rect.map((v) => v.toFixed(1))}`);
    }
  // from the corridor one can walk into every unit
  const g = walkGrid(p, null);
  const start = nearestFree(g, [14.1, k === 'H' ? 12 : 7], 3);
  assert.ok(start, `${k}: corridor`);
  for (const a of p.areas) {
    const xs = a.poly.map((q) => q[0]);
    const ys = a.poly.map((q) => q[1]);
    const to = nearestFree(g, [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2], 3);
    assert.ok(to && findPath(g, start, to)?.length, `${k}/${a.name}: reachable`);
  }
}
assert.equal(plans.H.areas.length, 12);
assert.ok(plans.PB.bays.cars > 40);

for (const b of BUILDINGS.filter((x) => x.levels)) {
  const floors = floorsOf(b.levels);
  assert.equal(new Set(floors.map((f) => f.n)).size, floors.length);
  floors.slice(1).forEach((f, i) => assert.ok(Math.abs(f.elev - floors[i].elev - floors[i].h) < 0.02, `${b.id}: floors stacked at ${f.n}`));
  assert.ok(floors.every((f) => USES[f.use]));
  const all = { ...plans, ...Object.fromEntries(['A', 'B', 'C'].map((k) => [k, planOfType(k)])) };
  const res = resourcesOf({ floors, plans: all });
  assert.equal(new Set([...res.rooms, ...res.zones].map((r) => r.id)).size, res.rooms.length + res.zones.length, `${b.id}: ids`);
  assert.ok(res.parking.length);
  assert.ok(b.name.includes('mô phỏng'));
}
assert.deepEqual([floorCode(-2), floorCode(4), floorText(-1), floorText(12, 'en')], ['B2', '04', 'Hầm B1', 'Floor 12']);
const flat = leaseCost({ area: 70, price: 300000, use: 'apartment' }, {});
assert.equal(flat.vat, 0);
assert.equal(flat.service, 70 * 16500);
assert.equal(leaseCost({ area: 100, price: 500000 }, { people: 10 }).service, 9500000);
assert.ok(askingRent('retail', { n: 1 }, () => 0.5, 30) > askingRent('retail', { n: 2 }, () => 0.5, 30));
console.log('test-lease-towers: OK');
