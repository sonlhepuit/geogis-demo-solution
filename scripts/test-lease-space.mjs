// Leasing Twin: splitting and joining units (offline).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sampleDxf, parseDxf, layerSummary, recognizePlan, analyzeUnit, fitOut, polygonArea, pointInPolygon, distToSeg } from '../src/lease/plan.js';
import { splitOptions, bestSplit, trySplit, applySplit, applyMerge, applyOps, neighbours, unite, cutPolygon, childNames, mergedName, undoable, encodeOps, decodeOps, entrances, splitMany, ringLoops, neck, LIMITS } from '../src/lease/space.js';

let n = 0;
const ok = (m) => console.log(`ok ${++n} ${m}`);
const near = (a, b, t, m) => assert.ok(Math.abs(a - b) <= t, `${m}: ${a} vs ${b}`);
const mk = (t) => {
  const d = parseDxf(t);
  return recognizePlan(d, Object.fromEntries(layerSummary(d).map((l) => [l.name, l.kind])));
};
const A = mk(sampleDxf('A'));
const B = mk(sampleDxf('B'));
const C = mk(sampleDxf('C'));
const T7 = mk(fs.readFileSync(new URL('../public/samples/mat-bang-tang-7-mo-phong.dxf', import.meta.url), 'utf8'));
const unit = (p, name) => p.areas.find((a) => a.name === name);

// ---- cutting an outline
{
  const sq = [[0, 0], [10, 0], [10, 6], [0, 6]];
  const c = cutPolygon(sq, [4, 0], [0, 1]);
  near(polygonArea(c.a) + polygonArea(c.b), 60, 1e-6, 'area kept');
  near(Math.min(polygonArea(c.a), polygonArea(c.b)), 24, 1e-6, 'smaller part');
  const U = [[0, 0], [9, 0], [9, 9], [6, 9], [6, 3], [3, 3], [3, 9], [0, 9]];
  assert.equal(cutPolygon(U, [0, 5], [1, 0]), null, 'three pieces are refused');
  assert.equal(cutPolygon(sq, [0, 0], [1, 0]), null, 'a line along an edge is refused');
  ok('outline cut into exactly two pieces, otherwise refused');
}

// ---- options on the large unit of floors 12-20
const big = splitOptions(B, '01');
{
  assert.ok(big.length >= 3, `options ${big.length}`);
  for (const s of big) {
    near(s.parts[0].area + s.parts[1].area, unit(B, '01').area, 0.5, 'parts add up');
    assert.ok(s.parts.every((p) => p.area >= LIMITS.area && p.windows > 0 && p.door), 'each part: size, window, door');
  }
  ok(`large unit: ${big.length} workable partitions, each part has a window and its own door`);
}
{
  const s = bestSplit(big, 0.5);
  const share = s.parts[0].area / (s.parts[0].area + s.parts[1].area);
  near(share, 0.5, 0.06, 'near half');
  const r = applySplit(B, s);
  assert.deepEqual(r.names, ['01A', '01B']);
  const names = r.plan.areas.map((a) => a.name).sort();
  assert.deepEqual(names, ['01A', '01B', '02']);
  for (const k of r.names) {
    const a = unit(r.plan, k);
    const an = analyzeUnit(r.plan, a);
    assert.ok(an.doors >= 1 && an.windows >= 1, `${k} door ${an.doors} windows ${an.windows}`);
    assert.ok(fitOut(r.plan, a).seats >= 20, `${k} seats`);
  }
  assert.equal(B.areas.length, 2, 'the original plan is untouched');
  assert.ok(!r.plan.footprint.leaked, 'the floor outline stays closed');
  const before = fitOut(B, unit(B, '01')).seats;
  const after = r.names.reduce((t, k) => t + fitOut(r.plan, unit(r.plan, k)).seats, 0);
  assert.ok(after > before * 0.7 && after < before * 1.25, `seats ${before} -> ${after}`);
  ok(`split in half: ${r.names.map((k) => Math.round(unit(r.plan, k).area)).join(' + ')} m², seats ${before} -> ${after}`);
}
// ---- the rules that make a partition impossible
{
  const reasons = {};
  for (let at = 30; at < 2400; at += 10) {
    const r = trySplit(B, '01', 0, at);
    reasons[r.bad || 'ok'] = (reasons[r.bad || 'ok'] || 0) + 1;
    if (!r.bad)
      for (const e of r.walls.flat())
        for (const o of B.openings.filter((x) => x.kind === 'window' && Math.abs(x.u[1]) > 0.9 && Math.abs(x.c[0] - e[0]) < 0.5)) assert.ok(Math.abs(o.c[1] - e[1]) >= o.w / 2 + 0.1, 'partition ends on glass');
  }
  assert.ok(reasons.window && reasons.ok, JSON.stringify(reasons));
  // the meeting room in the top left corner (walls at x = 6 and y = 18) must stay whole
  for (let at = 1850; at < 2350; at += 25) assert.ok(trySplit(B, '01', 0, at).bad, `cuts through the meeting room at ${at}`);
  assert.equal(trySplit(B, '01', 1, 900).bad, 'door', 'a half without corridor access is refused');
  assert.equal(trySplit(B, 'nope', 0, 900).bad, 'unit');
  ok(`refused: on glass, through a room, no corridor access (${JSON.stringify(reasons)})`);
}
{
  // the door sits in the middle of the wall: an even split has to move it
  const mid = trySplit(B, '01', 0, 1185);
  if (!mid.bad) {
    assert.equal(mid.moved.length, 1);
    assert.equal(mid.newDoors, 2);
    const r = applySplit(B, mid);
    assert.equal(r.plan.stats.doors, B.stats.doors + 1);
    assert.equal(entrances(r.plan, r.plan.areas, unit(r.plan, '01A').poly).length, 1);
  }
  ok('a door hit by the partition is closed and replaced');
}
// ---- small units
{
  const o = splitOptions(A, '02');
  assert.ok(o.length && o.every((s) => s.axis === 1), '97 m² along the corridor: only cuts across it work');
  const r = applySplit(A, bestSplit(o, 0.5));
  assert.equal(splitOptions(r.plan, '02A').length, 0, 'about 48 m² cannot be split again');
  ok('small unit: cut across the corridor side only, and not below the minimum size');
}

// ---- joining
{
  assert.deepEqual(neighbours(A, '01').sort(), ['02', '06']);
  assert.ok(!neighbours(A, '01').includes('03'));
  const r = applyMerge(A, ['01', '02']);
  assert.deepEqual(r.names, ['01-02']);
  const m = unit(r.plan, '01-02');
  near(m.area, unit(A, '01').area + unit(A, '02').area, 0.5, 'area adds up');
  assert.deepEqual(m.from, ['01', '02']);
  near(r.removed, 5.9, 0.4, 'only the shared stretch of wall goes');
  assert.equal(r.plan.areas.length, 5);
  assert.ok(fitOut(r.plan, m).seats > fitOut(A, unit(A, '01')).seats + fitOut(A, unit(A, '02')).seats - 10);
  assert.ok(analyzeUnit(r.plan, m).doors === 2, 'both entrances stay');
  assert.ok(r.plan.walls.some((w) => Math.abs(w.a[0] - 13.2) < 0.01 && Math.abs(w.b[0] - 13.2) < 0.01 && Math.min(w.a[1], w.b[1]) > 15), 'the corridor side of the same wall stays');
  assert.equal(applyMerge(A, ['01', '03']), null, 'not neighbours');
  assert.equal(unite([[0, 0], [2, 0], [2, 2], [0, 2]], [[2, 2], [4, 2], [4, 4], [2, 4]]), null, 'touching in a point only');
  ok(`join 01 + 02: ${Math.round(m.area)} m², ${r.removed.toFixed(1)} m of wall removed`);
}
{
  // two large units around the core: joining closes a ring with the corridor inside
  assert.equal(applyMerge(B, ['01', '02']), null, 'a ring is not one outline');
  ok('joining into a ring is refused instead of drawing a wrong outline');
}

// ---- a list of operations
{
  const s = bestSplit(big, 0.5);
  const ops = [{ op: 'split', unit: '01', axis: s.axis, at: s.at }, { op: 'merge', units: ['01A', '01B'] }];
  const r = applyOps(B, ops);
  assert.equal(r.failed.length, 0);
  assert.deepEqual(r.plan.areas.map((a) => a.name).sort(), ['01A-01B', '02']);
  near(unit(r.plan, '01A-01B').area, unit(B, '01').area, 0.5, 'joined back');
  assert.deepEqual(unit(r.plan, '01A-01B').from, ['01']);
  assert.deepEqual(undoable(r.done, '01A'), { set: [0], root: '01', blockedBy: ['01A-01B'] });
  assert.deepEqual(undoable(r.done, '01A-01B'), { set: [1], root: '01A' });
  assert.equal(undoable(r.done, '02'), null);
  const bad = applyOps(B, [{ op: 'split', unit: '99', axis: 0, at: 900 }, ops[0]]);
  assert.equal(bad.failed.length, 1);
  assert.equal(bad.done.length, 1);
  ok('operations replay in order; one that no longer fits is skipped');
}
{
  assert.deepEqual(childNames('05'), ['05A', '05B']);
  assert.deepEqual(childNames('05A'), ['05A1', '05A2']);
  assert.deepEqual(childNames('05', ['05A']), ['05B', '05C']);
  assert.equal(mergedName('10', '09'), '09-10');
  ok('names stay unique and readable');
}
// ---- links
{
  const by = { 19: [{ op: 'split', unit: '01', axis: 0, at: 1140 }], 5: [{ op: 'merge', units: ['Ô 1', 'B!2~x'] }, { op: 'split', unit: '03', axis: 1, at: 900 }], 6: [] };
  const back = decodeOps(encodeOps(by));
  assert.deepEqual(back, { 19: by[19], 5: by[5] });
  for (const t of ['', '19', '19~', '19~x!1', '19~s!01!7!10', '19~s!01!0!-5', '%%%~s!a!0!1', '<script>', '1~s!%zz!0!12']) assert.doesNotThrow(() => decodeOps(t));
  assert.deepEqual(decodeOps('19~s!01!7!10'), {});
  ok('floor changes survive a link; broken text is ignored');
}
// ---- a whole floor around the core
{
  const sq = (a, b) => [[a, a], [b, a], [b, b], [a, b]];
  const ring = [[0, 0], [10, 0], [10, 10], [5, 10], [5, 7], [7, 7], [7, 3], [3, 3], [3, 7], [5, 7], [5, 10], [0, 10]];
  near(polygonArea(ring), 84, 1e-6, 'ring area');
  const loops = ringLoops(ring);
  near(polygonArea(loops[0]), 100, 1e-6, 'outer loop');
  near(polygonArea(loops[1]), 16, 1e-6, 'inner loop');
  assert.equal(ringLoops(sq(0, 10)), null);
  const c = cutPolygon(ring, [4, 0], [0, 1]);
  assert.equal(c.walls.length, 2, 'a cut through the core needs a partition on both sides');
  near(polygonArea(c.a) + polygonArea(c.b), 84, 1e-6, 'nothing lost');
  near(Math.min(polygonArea(c.a), polygonArea(c.b)), 36, 1e-6, 'smaller piece');
  assert.equal(cutPolygon(ring, [1, 0], [0, 1]), null, 'a line that misses the core leaves a ring');
  // a strip 5 cm wide beside the core does not join two rooms
  near(neck([[0, 0], [10, 0], [10, 10], [0, 10], [0, 8], [9.95, 8], [9.95, 2], [0, 2]]), 0.05, 1e-6, 'neck');
  ok('ring: cut on both sides of the core, slivers are measured');
}
{
  const two = splitOptions(C, '01');
  assert.ok(two.length >= 10 && two.every((s) => s.walls.length === 2 && s.parts.every((p) => p.door && p.windows && neck(p.poly) >= LIMITS.neck)), `two-way cuts ${two.length}`);
  const seen = [];
  for (const k of [2, 3, 4, 5, 6]) {
    const m = splitMany(C, '01', k);
    assert.ok(m, `${k} units`);
    assert.equal(m.parts.length, k);
    near(m.parts.reduce((s, p) => s + p.area, 0), unit(C, '01').area, 0.5, `${k}: area adds up`);
    // the operations give the same floor again, on any computer
    const again = applyOps(C, decodeOps(encodeOps({ 6: m.ops }))[6]);
    assert.equal(again.failed.length, 0);
    assert.deepEqual(again.plan.areas.map((a) => `${a.name} ${a.area.toFixed(1)}`).sort(), m.parts.map((p) => `${p.name} ${p.area.toFixed(1)}`).sort());
    for (const p of m.parts) {
      const a = analyzeUnit(m.plan, unit(m.plan, p.name));
      assert.ok(a.doors >= 1 && a.windows >= 1 && fitOut(m.plan, unit(m.plan, p.name)).seats >= 10, `${k}: ${p.name}`);
      assert.ok(neck(p.poly) >= LIMITS.neck, `${k}: ${p.name} is one room, not two joined by a slit`);
      // no point of one unit lies in another
      for (const q of m.parts) if (q !== p) for (const [x, y] of p.poly) assert.ok(!pointInPolygon([x, y], q.poly) || q.poly.some((e, i) => distToSeg([x, y], e, q.poly[(i + 1) % q.poly.length]) < 0.02), 'units overlap');
    }
    assert.ok(!m.plan.footprint.leaked);
    seen.push(`${k}: ${m.parts.map((p) => Math.round(p.area)).join('+')}`);
  }
  assert.equal(C.areas.length, 1, 'the original plan is untouched');
  ok(`whole floor cut into ${seen.join(' | ')}`);
}
{
  assert.equal(splitMany(A, '02', 3), null, '97 m² is too small for three');
  assert.equal(splitMany(B, '01', 6), null, 'no fair cut into six');
  assert.equal(splitMany(B, 'nope', 2), null);
  const m = splitMany(C, '01', 4);
  const r = applyOps(C, m.ops.map((o) => ({ ...o, g: 7 })));
  for (const p of m.parts) assert.deepEqual(undoable(r.done, p.name), { set: [0, 1, 2], root: '01' }, 'one step back for the whole cut');
  const part = m.parts.find((p) => splitOptions(r.plan, p.name).length);
  const s = bestSplit(splitOptions(r.plan, part.name));
  const more = applyOps(C, [...m.ops.map((o) => ({ ...o, g: 7 })), { op: 'split', unit: part.name, axis: s.axis, at: s.at }]);
  assert.equal(more.failed.length, 0);
  const other = m.parts.find((p) => p !== part).name;
  assert.deepEqual(undoable(more.done, other).blockedBy, more.done[3].names, 'a later cut has to be taken back first');
  assert.deepEqual(undoable(more.done, more.done[3].names[0]), { set: [3], root: part.name });
  ok('a cut into four is one step to undo, unless one of the four was cut again');
}
// ---- a messier drawing with large coordinates
{
  const got = T7.areas.map((a) => [a.name, splitOptions(T7, a.name)]).filter(([, o]) => o.length);
  assert.ok(got.length >= 1, 'at least one unit can be split');
  for (const [name, o] of got) {
    const r = applySplit(T7, bestSplit(o, 0.5));
    for (const k of r.names) assert.ok(analyzeUnit(r.plan, unit(r.plan, k)).doors >= 1, `${k} has a door`);
  }
  const pair = T7.areas.flatMap((a) => neighbours(T7, a.name).map((b) => [a.name, b])).filter(([a, b]) => a < b);
  let done = 0;
  for (const p of pair) {
    const r = applyMerge(T7, p);
    if (!r) continue;
    done++;
    near(unit(r.plan, r.names[0]).area, unit(T7, p[0]).area + unit(T7, p[1]).area, 1, p.join('+'));
  }
  assert.ok(done >= 2, `joined ${done} of ${pair.length}`);
  ok(`survey-coordinate drawing: ${got.map(([k]) => k).join(', ')} can be split, ${done}/${pair.length} pairs joined`);
}
console.log(`\n${n} checks passed`);
