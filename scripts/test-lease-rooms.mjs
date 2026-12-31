// Rooms of a unit, balconies, tenant facts and sales highlights: read from the drawing, nothing invented.
import assert from 'node:assert/strict';
import { planOfType, BUILDINGS, TYPES } from '../src/lease/towers.js';
import { directSun, railings, compass8 } from '../src/lease/plan.js';
import { roomsOf, roomFacts, floorFacts, roomsSvg, kindOfName, largestRect } from '../src/lease/rooms.js';
import { factsOf, fieldsOf, FIELDS, GROUPS } from '../src/lease/facts.js';
import { areaPitch, unitPitch } from '../src/lease/pitch.js';
import { sheetPage } from '../src/lease/sheet.js';
import { walkGrid, nearestFree, findPath } from '../src/lease/walk.js';

const L = (vi) => vi;
const cmp = (x) => x;
const day = '2026-06-21';
const unitsOf = (plan, use, floor = 9) => plan.areas.map((a) => ({ id: `${floor}.${a.name}`, label: a.name, floor, use, poly: a.poly, area: a.area, status: 'vacant', price: 300000 }));

// flats: names from the drawing, a window in every bedroom, a way on to every balcony
const H = planOfType('H');
const flats = unitsOf(H, 'apartment', 20);
assert.equal(H.balconies.length, 12);
const grid = walkGrid(H, null);
const start = nearestFree(grid, [14.1, 12], 3);
let decks = 0;
for (const u of flats) {
  const R = roomsOf(H, u);
  assert.ok(R.length >= 2 && R.some((r) => r.kind === 'wc'), `${u.id}: rooms`);
  assert.equal(new Set(R.map((r) => r.key)).size, R.length, `${u.id}: keys`);
  const net = R.reduce((s, r) => s + r.area, 0);
  assert.ok(net < u.area && net > u.area * 0.75, `${u.id}: rooms add up to ${net.toFixed(1)} of ${u.area.toFixed(1)}`);
  assert.ok(R.some((r) => r.doors.some((d) => d.to.corridor)), `${u.id}: entrance`);
  for (const r of R) {
    assert.ok(r.doors.length, `${u.id}/${r.text}: door`);
    assert.ok(!r.guess, `${u.id}: ${r.kind} is named in the drawing`);
    if (r.kind === 'bed') assert.ok(r.windows.length, `${u.id}/${r.text}: bedroom window`);
    const to = nearestFree(grid, r.at, 2);
    assert.ok(to && findPath(grid, start, to)?.length, `${u.id}/${r.text}: reachable`);
    const f = roomFacts(H, r, { day, elev: 60 });
    assert.ok(f.sun.times.every((t) => t >= 4 && t <= 20));
    if (!r.windows.length) assert.equal(f.sun.times.length, 0);
    for (const b of r.balconies) {
      decks++;
      assert.ok(b.wide > 2 && b.deep > 0.9 && b.deep < 2, `${u.id}: balcony ${b.wide} × ${b.deep}`);
      assert.ok(railings(H, H.balconies[b.i]).length >= 1);
      const c = H.balconies[b.i].poly.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]);
      const spot = nearestFree(grid, c, 1);
      assert.ok(spot && findPath(grid, start, spot)?.length, `${u.id}: on to the balcony`);
    }
  }
}
assert.equal(decks, 12);
// a balcony above shades the glass: never more sun than without it
const deckWin = H.openings.find((o) => o.leaf);
const sunOf = (o) => directSun([o], { day, north: H.north, elev: 60 }).times.length;
assert.ok(sunOf(deckWin) <= sunOf({ ...deckWin, over: 0 }));

// every plan type: each unit has rooms, a floor has its sides
for (const k of Object.keys(TYPES)) {
  const p = planOfType(k);
  if (!p.areas.length) continue;
  const us = unitsOf(p, 'office');
  for (const u of us) assert.ok(roomsOf(p, u).length, `${k}/${u.label}`);
  const F = floorFacts(p, us, { day });
  assert.ok(F.rented > 0 && F.size.every((v) => v > 5), k);
}
assert.deepEqual(largestRect([[0, 0, 6, 2], [0, 2, 4, 5], [0, 5, 6, 7]]), [0, 0, 4, 7]);
assert.equal(kindOfName('Phòng ngủ 2'), 'bed');

// facts: samples only where the building is a sample; an own building starts empty; clearing stays cleared
const prof = BUILDINGS.find((b) => b.id === 'm1').profile;
const flat = flats[0];
const f1 = factsOf(flat, prof);
assert.ok(f1.rows.find((r) => r.k === 'hot').sample);
assert.deepEqual(f1.missing.map((r) => r.k), ['noise', 'signal', 'state']);
assert.equal(factsOf(flat, null).missing.length, fieldsOf('apartment').length);
const own = factsOf({ ...flat, info: { ac: '', pets: 'Không' } }, prof);
assert.ok(own.missing.some((r) => r.k === 'ac'));
assert.ok(own.rows.some((r) => r.value === 'Không' && !r.sample));
for (const b of BUILDINGS) for (const use of ['office', 'room', 'retail', 'apartment']) for (const r of factsOf({ use }, b.profile, 'en').rows) assert.ok(!/[ăâđêôơưạảấầậắằặẹẻẽếềệỉịọỏốồộớờợụủứừựỳỹ]/i.test(r.value.replaceAll('đ/', '/')), `${b.id}/${use}/${r.k}: ${r.value}`);
for (const x of FIELDS) assert.ok(GROUPS.some((g) => g[0] === x[1]) && x[2] && x[3], x[0]);
for (const use of ['office', 'room', 'retail']) assert.ok(!fieldsOf(use).some((x) => ['pets', 'rail'].includes(x[0])));

// highlights say only what holds
const full = (u, info) => {
  const R = roomsOf(H, u);
  return unitPitch({ L, cmp, unit: u, info, rooms: R.map((r) => ({ ...r, name: r.text, facts: roomFacts(H, r, { day, elev: 60 }) })) });
};
for (const u of flats) {
  const p = full(u, factsOf(u, null));
  assert.equal(p.good.some((x) => x.startsWith('Ban công')), roomsOf(H, u).some((r) => r.balconies.length), u.id);
  assert.ok(p.warn.some((x) => x.startsWith('Chưa có thông tin')));
  assert.ok(!p.good.some((x) => /undefined|NaN/.test(x)) && !/undefined|NaN/.test(p.lead));
}
const list = [{ f: { n: 20, h: 3.3 }, units: flats, facts: floorFacts(H, flats, { day }) }];
const zp = areaPitch({ L, cmp, list, units: flats, info: f1, rooms: (u) => roomsOf(H, u) });
assert.ok(zp.good.includes('12 ban công') && zp.good.some((x) => x.startsWith('Trống trọn tầng')));
assert.ok(areaPitch({ L, cmp, list: [{ ...list[0], units: flats.map((u, i) => ({ ...u, status: i ? 'vacant' : 'leased' })) }], units: flats.map((u, i) => ({ ...u, status: i ? 'vacant' : 'leased' })), info: f1, rooms: (u) => roomsOf(H, u) }).warn.some((x) => x.startsWith('1 ô')));

// drawing and sheet escape what people type
const R = roomsOf(H, flat);
const svg = roomsSvg(H, flat, R, { sel: R[0].key, label: 'x' });
assert.ok(R.every((r) => svg.includes(`data-rm="${r.key}"`)));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const html = sheetPage({ L, esc, lang: 'vi', title: '<img onerror=1>', lead: 'a', pitch: zp, sample: true, day, body: svg, info: factsOf({ ...flat, info: { ac: '<script>1</script>' } }, prof) });
assert.ok(!/<script|<img/.test(html) && html.includes('mô phỏng'));
assert.ok(compass8(0));
console.log('test-lease-rooms: OK');
