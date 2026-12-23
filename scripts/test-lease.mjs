// Offline checks for the Leasing Twin DXF -> plan pipeline (src/lease/plan.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sampleDxf, parseDxf, layerSummary, recognizePlan, analyzeUnit, sunPosition, siteDate, compass8, fitOut, sunMap, sunStats, pointInPolygon, distToSeg } from '../src/lease/plan.js';

const mappingOf = (doc) => Object.fromEntries(layerSummary(doc).map((l) => [l.name, l.kind]));

for (const type of ['A', 'B', 'C']) {
  const doc = parseDxf(sampleDxf(type));
  const layers = layerSummary(doc);
  const kinds = Object.fromEntries(layers.map((l) => [l.name, l.kind]));
  assert.equal(kinds['A-WALL'], 'wall');
  assert.equal(kinds['A-DOOR'], 'door');
  assert.equal(kinds['A-GLAZ'], 'window');
  assert.equal(kinds['S-COLS'], 'column');
  assert.equal(kinds['A-CORE'], 'core');
  assert.equal(kinds['A-AREA'], 'area');
  assert.equal(kinds['A-AREA-IDEN'], 'text');

  const plan = recognizePlan(doc, mappingOf(doc));
  assert.equal(plan.scale, 0.001, 'mm drawing');
  assert.match(plan.scaleSource, /INSUNITS/);
  assert.equal(plan.stats.singles, 0, `type ${type}: no single-line walls expected`);
  assert.equal(plan.stats.windows, 32, `type ${type}: windows`);
  assert.equal(plan.stats.doors, { A: 8, B: 4, C: 2 }[type], `type ${type}: doors`);
  assert.equal(plan.stats.columns, 16);
  assert.equal(plan.stats.cores, 1);
  assert.equal(plan.stats.areas, { A: 6, B: 2, C: 1 }[type]);
  assert.ok(plan.openings.every((o) => o.hosted), 'every opening sits on a wall');
  assert.ok(Math.abs(plan.north - 25) < 1e-6, 'north arrow read');
  assert.ok(Math.abs(plan.bbox.maxX - plan.bbox.minX - 42) < 0.01 && Math.abs(plan.bbox.maxY - plan.bbox.minY - 24) < 0.01, 'footprint 42 x 24 m');
  const ext = plan.walls.filter((w) => Math.abs(w.t - 0.3) < 0.01);
  assert.ok(ext.length > 10, 'exterior walls 30 cm');
  const names = plan.areas.map((a) => a.name).sort();
  assert.deepEqual(names, { A: ['01', '02', '03', '04', '05', '06'], B: ['01', '02'], C: ['01'] }[type]);
  const total = plan.areas.reduce((s, a) => s + a.area, 0);
  assert.ok(total > 800 && total < 1008, `leasable area ${total}`);

  for (const u of plan.areas) {
    const a = analyzeUnit(plan, u, { day: '2026-06-21' });
    assert.equal(a.doors, type === 'C' ? 2 : 1, `type ${type} unit ${u.name}: entrances (got ${a.doors})`);
    assert.ok(a.windows >= 3, `unit ${u.name} has windows`);
  }
  console.log(`type ${type}: ${plan.stats.walls} walls, ${plan.stats.doors} doors, ${plan.stats.windows} windows, ${plan.areas.length} units, ${total.toFixed(1)} m²`);
}

// orientation: bottom facade normal (0,-1) with north rotated 25° clockwise -> 155° (Đông Nam)
const docA = parseDxf(sampleDxf('A'));
const planA = recognizePlan(docA, mappingOf(docA));
const south = planA.areas.find((a) => a.name === '05');
const r = analyzeUnit(planA, south);
assert.equal(r.facing[0][0], 'Đông Nam');
assert.equal(compass8(0), 'Bắc');
assert.equal(compass8(240), 'Tây Nam');

// sun sanity checks for Hà Nội
const june = sunPosition(siteDate('2026-06-21', 12));
assert.ok(june.el > 84, `June noon elevation ${june.el}`);
const dec = sunPosition(siteDate('2026-12-21', 12));
assert.ok(dec.el > 43 && dec.el < 47 && Math.abs(dec.az - 180) < 10, `December noon ${dec.el} / ${dec.az}`);
const eve = sunPosition(siteDate('2026-06-21', 17));
assert.ok(eve.az > 270 && eve.az < 300, `June 17h azimuth ${eve.az}`);

// files without $INSUNITS or layer names still produce something sensible
const bare = sampleDxf('B').replace('$INSUNITS\n70\n4', '$DUMMY\n70\n0').replaceAll('A-WALL', 'TUONG');
const docBare = parseDxf(bare);
const m = mappingOf(docBare);
assert.equal(m.TUONG, 'wall');
const pb = recognizePlan(docBare, m);
assert.equal(pb.scale, 0.001);
assert.ok(pb.walls.length > 20);
// "real-world style" drawing: plan in a block, rotated 12°, unitless, Vietnamese layers, L-shaped
const messy = parseDxf(readFileSync(new URL('../public/samples/mat-bang-tang-7-mo-phong.dxf', import.meta.url), 'utf8'));
const mm = mappingOf(messy);
assert.equal(mm['TUONG-220'], 'wall');
assert.equal(mm['Vách kính'], 'wall', 'layer name decoded from \\U+ escapes');
assert.equal(mm['CUA SO'], 'window');
assert.equal(mm['CUA'], 'door');
assert.equal(mm['O THUE'], 'area');
assert.equal(mm['TEN O THUE'], 'text');
const pm = recognizePlan(messy, mm);
assert.equal(pm.scale, 0.001);
assert.ok(Math.abs(pm.deskew - 12) < 0.05, `deskew ${pm.deskew}`);
assert.ok(Math.abs(pm.north - 12) < 0.05, `north ${pm.north}`);
assert.equal(pm.stats.windows, 30);
assert.equal(pm.stats.doors, 7);
assert.equal(pm.stats.columns, 16);
assert.equal(pm.stats.singles, 3, 'glass partition lines');
assert.ok(pm.openings.every((o) => o.hosted));
assert.deepEqual(pm.areas.map((a) => a.name).sort(), ['VP-701', 'VP-702', 'VP-703', 'VP-704', 'VP-705', 'VP-706']);
assert.ok(Math.abs(pm.bbox.maxX - pm.bbox.minX - 48) < 0.05 && Math.abs(pm.bbox.maxY - pm.bbox.minY - 34) < 0.05, 'deskewed footprint 48 x 34');
assert.ok(!pm.footprint.leaked && pm.footprint.area > 1150 && pm.footprint.area < 1300, `L footprint ${pm.footprint.area}`);
assert.ok(!pm.footprint.inside([pm.bbox.minX + 10, pm.bbox.maxY - 5]), 'empty corner of the L is outside');
for (const a of pm.areas) assert.equal(analyzeUnit(pm, a).doors, 1, `${a.name} entrance`);
const wing = analyzeUnit(pm, pm.areas.find((a) => a.name === 'VP-706'));
assert.ok(wing.facing.some(([d]) => d === 'Tây'), 'inner-corner facade of the L faces west');
console.log(`messy: ${pm.stats.walls}+${pm.stats.singles} walls, ${pm.stats.doors} doors, ${pm.stats.windows} windows, footprint ${pm.footprint.area.toFixed(0)} m², deskew ${pm.deskew.toFixed(1)}°`);
// fit-out: seats grow with density, desks stay inside the unit and clear of walls and doors
for (const u of pm.areas) {
  const [airy, std, dense] = ['airy', 'std', 'dense'].map((d) => fitOut(pm, u, d));
  assert.ok(airy.seats <= std.seats && std.seats <= dense.seats, `${u.name} density order ${airy.seats}/${std.seats}/${dense.seats}`);
  if (u.area > 100) assert.ok(std.seats >= u.area / 9 && std.seats <= u.area / 4, `${u.name} plausible seats ${std.seats} for ${u.area.toFixed(0)} m²`);
  for (const p of std.pairs) {
    assert.ok(pointInPolygon(p.c, u.poly));
    assert.ok(pm.walls.every((w) => distToSeg(p.c, w.a, w.b) > 0.5), 'desk centre clear of walls');
    assert.ok(pm.openings.filter((o) => o.kind === 'door').every((o) => Math.hypot(p.c[0] - o.c[0], p.c[1] - o.c[1]) > 1.2), 'clear of doors');
  }
}
// sun map: December, the south-facing units get sun, the north-facing ones do not
const smDec = sunMap(pm, '2026-12-22');
const sNorth = sunStats(smDec, pm.areas.find((a) => a.name === 'VP-702').poly);
const sSouth = sunStats(smDec, pm.areas.find((a) => a.name === 'VP-703').poly);
assert.equal(sNorth.litShare, 0, 'north facade has no direct sun in December');
assert.ok(sSouth.litShare > 0.3 && sSouth.avg > 0.5, `south units get sun ${sSouth.litShare} / ${sSouth.avg}`);
// in June the sun is high: much less penetration through south windows than in December
const smJun = sunMap(pm, '2026-06-21');
const sSouthJun = sunStats(smJun, pm.areas.find((a) => a.name === 'VP-703').poly);
assert.ok(sSouthJun.avg < sSouth.avg, `June ${sSouthJun.avg} < December ${sSouth.avg}`);
console.log(`fit-out VP-703: ${fitOut(pm, pm.areas.find((a) => a.name === 'VP-703')).seats} seats; sun VP-703 Dec ${sSouth.avg.toFixed(1)} h vs Jun ${sSouthJun.avg.toFixed(1)} h`);
console.log('lease tests passed');
