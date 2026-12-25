// Leasing Twin: buildings kept in the browser or sent as a file, floors with their own drawing, where to stand in a unit.
import assert from 'node:assert/strict';
import { createStore } from '../src/lease/store.js';
import { readFileSync } from 'node:fs';
import { sampleDxf, parseDxf, layerSummary, recognizePlan, analyzeUnit, fitOut, pointInPolygon, distToSeg, viewSpot } from '../src/lease/plan.js';
import { packBuilding, unpackBuilding, packPlan, unpackPlan, shareData, stack, resizeFloors, assignFloors, floorRange, nextKey, movePlan, alignPlan } from '../src/lease/library.js';

const load = (text) => {
  const doc = parseDxf(text);
  return recognizePlan(doc, Object.fromEntries(layerSummary(doc).map((l) => [l.name, l.kind])));
};
const A = load(sampleDxf('A'));
const B = load(sampleDxf('B'));
const T7 = load(readFileSync(new URL('../public/samples/mat-bang-tang-7-mo-phong.dxf', import.meta.url), 'utf8'));
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} / ${b}`);

// a building comes back from its file as it went in
const picture = { url: 'data:image/jpeg;base64,/9j/4AAQ', x0: 0, y0: 0, x1: 10, y1: 8 };
const b = { name: 'Tòa thử (mô phỏng)', plans: { U: { ...T7, picture }, V: A, 'U@3': B }, floors: assignFloors(stack(Array.from({ length: 6 }, () => ({ key: 'U' }))), 1, 2, 'V') };
const db = {
  units: { '03.01': { status: 'leased', price: 500000, tenant: 'Đơn vị A (mô phỏng)', heldBy: 'H1' }, x: { status: 'odd', price: -1, tour: 'javascript:alert(1)' } },
  ops: { 3: [{ op: 'split', unit: '01', axis: 0, at: 900 }], 4: [{ op: 'split', unit: 5 }] },
  layouts: [{ id: 'P1', unit: '03.01', code: 'abc', by: 'Khách B' }],
  leads: [{ name: 'Người thật', phone: '0900000000' }],
  clients: [{ phone: '0900000000' }],
  deals: [{ client: { phone: '0900000000' } }],
  holds: [{}],
};
const text = JSON.stringify(packBuilding({ id: 'up:thu.dxf', b, data: shareData(db) }));
assert.ok(!text.includes('0900000000') && !text.includes('Khách B'), 'contact details stay on the computer they were typed on');
const r = unpackBuilding(JSON.parse(text));
assert.equal(r.name, b.name);
assert.equal(r.id, 'up:thu.dxf');
assert.deepEqual(Object.keys(r.plans), ['U', 'V'], 'variants made by splitting units are worked out again, not stored');
assert.deepEqual(r.floors, b.floors);
assert.deepEqual(r.plans.U.walls, T7.walls);
assert.deepEqual(r.plans.U.openings, T7.openings);
assert.deepEqual(r.plans.U.picture, picture);
assert.equal(r.plans.U.edited, false);
near(r.plans.U.footprint.area, T7.footprint.area, 0.01, 'outline');
for (const [i, a] of T7.areas.entries()) {
  assert.deepEqual(r.plans.U.areas[i].poly, a.poly);
  assert.equal(fitOut(r.plans.U, r.plans.U.areas[i]).seats, fitOut(T7, a).seats, `${a.name}: same seats after a reload`);
  assert.deepEqual(analyzeUnit(r.plans.U, r.plans.U.areas[i]).facing, analyzeUnit(T7, a).facing, `${a.name}: same outlook after a reload`);
}
assert.deepEqual(r.data.units['03.01'], { status: 'leased', price: 500000, tenant: 'Đơn vị A (mô phỏng)' });
assert.deepEqual(r.data.units.x, {});
assert.deepEqual(Object.keys(r.data.ops), ['3']);
const twice = packPlan(unpackPlan(JSON.parse(JSON.stringify(packPlan(T7)))));
assert.deepEqual(twice.walls, T7.walls, 'saving again changes nothing');

// files that are not ours, broken or hostile
for (const bad of [null, {}, [], { app: 'x' }, { app: 'leasing-twin', v: 1, plans: {}, floors: [] }, { app: 'leasing-twin', v: 1, plans: { U: { walls: [] } }, floors: [{ key: 'U' }] }]) assert.throws(() => unpackBuilding(bad));
assert.throws(() => unpackBuilding({ ...JSON.parse(text), v: 2 }), /mới hơn/);
const evil = JSON.parse(text);
evil.name = '<img src=x onerror=alert(1)>';
evil.plans.U.areas[0].name = '"><script>alert(1)</script>';
evil.plans.U.walls.push({ a: [0, 'x'], b: null, t: 1 }, { a: [0, 0], b: [1e12, 0], t: 1 });
evil.plans.U.picture.url = 'https://example.invalid/track.png';
evil.plans['U"><b>'] = evil.plans.U;
const e = unpackBuilding(evil);
assert.ok(!/[<>"]/.test(e.name + e.plans.U.areas.map((a) => a.name).join('')), 'no markup from a file');
assert.equal(e.plans.U.walls.length, T7.walls.length);
assert.equal(e.plans.U.picture, undefined, 'a picture is only taken from the file itself');
assert.deepEqual(Object.keys(e.plans), ['U', 'V']);

// floors
const six = stack(Array.from({ length: 6 }, () => ({ key: 'U' })));
assert.deepEqual(six.map((f) => f.elev), [0, 3.8, 7.6, 11.4, 15.2, 19]);
const mixed = assignFloors(assignFloors(six, 2, 1, 'V'), 6, 8, 'W');
assert.equal(mixed.map((f) => f.key).join(''), 'VVUUUWWW', 'a range above the roof adds floors');
assert.equal(floorRange(mixed, 'V'), '1–2');
assert.equal(floorRange(assignFloors(mixed, 4, 4, 'V'), 'V'), '1–2, 4');
assert.equal(resizeFloors(mixed, 3).length, 3);
assert.equal(resizeFloors(mixed, 10).at(-1).key, 'W');
assert.equal(resizeFloors(mixed, 900).length, 40);
assert.equal(nextKey({ U: 1, V: 1 }), 'W');

// another drawing of the same building, drawn somewhere else, lands on the same columns
const far = movePlan(A, [812.4, -377.15]);
near(far.bbox.minX, A.bbox.minX + 812.4, 1e-6, 'moved');
const back = alignPlan(far, A);
assert.equal(back.columns, A.columns.length);
near(back.plan.bbox.minX, A.bbox.minX, 1e-6, 'x');
near(back.plan.bbox.minY, A.bbox.minY, 1e-6, 'y');
// a ground floor that covers only part of the plan: the middles differ, the columns do not
const cut = A.bbox.minX + (A.bbox.maxX - A.bbox.minX) * 0.62;
const part = movePlan({ ...A, walls: A.walls.filter((w) => Math.max(w.a[0], w.b[0]) < cut), openings: A.openings.filter((o) => o.c[0] < cut), columns: A.columns.filter((c) => c[0][0] < cut) }, [-50, 90]);
const half = alignPlan(part, A);
assert.ok(half.columns >= 4, `columns matched: ${half.columns}`);
near(half.plan.bbox.minX, A.bbox.minX, 0.05, 'part x');
near(half.plan.bbox.minY, A.bbox.minY, 0.05, 'part y');
const none = alignPlan({ ...far, columns: [], northFound: false, northManual: false, north: 0 }, A);
assert.equal(none.columns, 0);
near(none.plan.bbox.cx, A.bbox.cx, 1e-6, 'without columns the middles are matched');
assert.equal(none.plan.north, A.north, 'north comes from the building');

// what would be lost when a floor gets another drawing: entries of the visitor, not the sample layouts
const st = createStore('test:floors');
st.seedLayouts?.([{ id: 's1', unit: '02.01', name: 'Mẫu', code: 'x', seats: 4 }]);
assert.deepEqual(st.floorData(2, ['02.01', '02.02']), { units: 0, layouts: 0, split: false }, 'nothing entered');
st.setUnit('02.02', { price: 1 });
st.saveLayout({ unit: '02.01', code: 'y', seats: 5 });
assert.deepEqual(st.floorData(2, ['02.01', '02.02']), { units: 1, layouts: 1, split: false });
assert.deepEqual(st.floorData(3, ['03.01']), { units: 0, layouts: 0, split: false }, 'other floors are not touched');
st.forgetFloor(2, ['02.01', '02.02']);
assert.deepEqual(st.floorData(2, ['02.01', '02.02']), { units: 0, layouts: 0, split: false }, 'gone after the change');

// standing in a unit: inside it, clear of everything, with a window straight ahead
let spots = 0;
for (const [k, plan] of Object.entries({ A, B, C: load(sampleDxf('C')), T7 }))
  for (const u of plan.areas) {
    const an = analyzeUnit(plan, u);
    const dir = an.windowList[0]?.n;
    if (!dir) continue;
    const p = viewSpot(plan, u, dir);
    assert.ok(p, `${k} ${u.name}: a place to stand`);
    assert.ok(pointInPolygon(p, u.poly), `${k} ${u.name}: inside`);
    for (const c of plan.columns) assert.ok(!pointInPolygon(p, c) && c.every((q, i) => distToSeg(p, q, c[(i + 1) % c.length]) >= 0.7), `${k} ${u.name}: clear of columns`);
    // nothing between the eye and the glass ahead
    for (let t = 0.2; t < 2.5; t += 0.2) assert.ok(!plan.columns.some((c) => pointInPolygon([p[0] + dir[0] * t, p[1] + dir[1] * t], c)), `${k} ${u.name}: column in view`);
    spots++;
  }
console.log(`library: file round trip, hostile files, floors, alignment and ${spots} standing spots ok`);
