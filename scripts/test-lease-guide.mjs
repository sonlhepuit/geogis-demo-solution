// The guide: every place can be reached on foot, arrows lead somewhere, the view comes last.
import assert from 'node:assert/strict';
import { TYPES, planOfType } from '../src/lease/towers.js';
import { roomsOf } from '../src/lease/rooms.js';
import { placesOf, arrowsFrom } from '../src/lease/guide.js';
import { walkGrid, nearestFree, findPath } from '../src/lease/walk.js';

for (const k of Object.keys(TYPES)) {
  const plan = planOfType(k);
  if (!plan.areas.length) continue;
  const g = walkGrid(plan, null);
  for (const a of plan.areas) {
    const u = { label: a.name, use: k === 'H' ? 'apartment' : 'office', poly: a.poly };
    const R = roomsOf(plan, u);
    const P = placesOf(plan, R, { poly: a.poly });
    const id = `${k}/${a.name}`;
    assert.ok(P.length, id);
    assert.equal(new Set(P.map((x) => x.id)).size, P.length, `${id}: ids`);
    if (k === 'H') {
      assert.equal(P[0].kind, 'door', id);
      assert.equal(P.at(-1).kind, 'deck', id);
      assert.equal(P.filter((x) => x.kind === 'room').length, R.length, id);
    }
    const spots = P.map((x) => nearestFree(g, x.p, 1.5));
    P.forEach((x, i) => {
      assert.ok(spots[i], `${id}/${x.id}: somewhere to stand`);
      assert.ok(Math.abs(Math.hypot(...x.look) - 1) < 0.01, `${id}/${x.id}: look`);
      if (i) assert.ok(findPath(g, spots[i - 1], spots[i]), `${id}: ${P[i - 1].id} to ${x.id}`);
      const A = arrowsFrom(g, spots[i], P);
      if (P.length > 1 && k === 'H') assert.ok(A.length, `${id}/${x.id}: a way on`);
      assert.ok(A.every((q) => q.id !== x.id || Math.hypot(spots[i][0] - x.p[0], spots[i][1] - x.p[1]) > 0.5), `${id}/${x.id}: no arrow to where one stands`);
    });
  }
}
console.log('test-lease-guide: OK');
