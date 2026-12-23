// Pure-logic tests for the Leasing Twin furniture editor and share links (offline, Node).
import { readFileSync } from 'node:fs';
import { outlineEdges, sampleDxf, parseDxf, layerSummary, recognizePlan, fitOut, fitForNeed, sunMap } from '../src/lease/plan.js';
import { CATALOG, createSpace, itemRect, itemSize, itemsFromFit, splitDesks, joinDesks, toFit, summary, encodeLayout, decodeLayout, overlaps, segRectDist, sunAtDesks, layoutSvg } from '../src/lease/furnish-core.js';
import { DEMO, signOf } from '../src/lease/demo.js';

let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!cond) failed++;
};
const load = (text) => {
  const doc = parseDxf(text);
  return recognizePlan(doc, Object.fromEntries(layerSummary(doc).map((l) => [l.name, l.kind])));
};
const plans = { A: load(sampleDxf('A')), B: load(sampleDxf('B')), T7: load(readFileSync(new URL('../public/samples/mat-bang-tang-7-mo-phong.dxf', import.meta.url), 'utf8')) };

ok(new Set(Object.values(CATALOG).map((c) => c.code)).size === Object.keys(CATALOG).length, 'every block has its own link letter');
ok(Math.abs(segRectDist([0, 0], [10, 0], [2, 1, 4, 3]) - 1) < 1e-9 && segRectDist([0, 2], [10, 2], [2, 1, 4, 3]) === 0, 'segment to rectangle distance');

for (const [name, plan] of Object.entries(plans))
  for (const u of plan.areas) {
    const sp = createSpace(plan, u);
    for (const fit of [fitOut(plan, u, 'std'), fitOut(plan, u, 'dense'), fitForNeed(plan, u, { people: 20, meeting: 1, pantry: true })]) {
      const items = sp.fromFit(fit);
      const f = toFit(items);
      const bad = sp.issues(items);
      if (f.seats !== fit.seats || f.rooms.length !== (fit.rooms || []).length || bad.size) ok(false, `${name}/${u.name}: automatic layout is valid in the editor (${f.seats}/${fit.seats} seats, ${bad.size} conflicts ${[...bad.values()].join(';')})`);
      const back = decodeLayout(encodeLayout(items, u), u);
      const same = back.length === items.length && back.every((b, i) => b.k === items[i].k && b.r === items[i].r && Math.abs(b.x - items[i].x) < 0.006 && Math.abs(b.y - items[i].y) < 0.006 && (b.n || 0) === (items[i].n || 0));
      if (!same || toFit(back).seats !== fit.seats || sp.issues(back).size) ok(false, `${name}/${u.name}: link round trip`);
    }
  }
ok(!failed, 'automatic layouts of every sample unit convert and round-trip through a link');

const plan = plans.A;
const u = plan.areas[0];
const sp = createSpace(plan, u);
const base = sp.fromFit(fitOut(plan, u, 'std'));
const seats0 = toFit(base).seats;
ok(encodeLayout(base, u).length < 400, `link text stays short (${encodeLayout(base, u).length} characters for ${base.length} blocks)`);

// a unit where the desks leave no free spot for a boardroom
const t7 = plans.T7.areas.find((a) => a.name === 'VP-701');
const s7 = createSpace(plans.T7, t7);
const full = s7.fromFit(fitOut(plans.T7, t7, 'dense'));
const b7 = s7.place('board', full);
const c7 = s7.clearUnder(full, [itemRect(b7.item)]);
ok(b7.lost > 0 && c7.seats === b7.lost * 2 && s7.issues([...c7.items, b7.item]).size === 0, `a boardroom displaces only the desks under it (-${c7.seats} of ${toFit(full).seats} seats)`);

const b = sp.place('meeting', base);
ok(!!b, 'a meeting room finds a place');
const cl = sp.clearUnder([...base, b.item].filter((i) => i !== b.item), [itemRect(b.item)]);
const next = [...cl.items, b.item];
ok(cl.seats === b.lost * 2 && toFit(next).seats === seats0 - cl.seats, `desks elsewhere are untouched (-${cl.seats || 0} seats)`);
ok(sp.issues(next).size === 0, 'no conflicts after displacing desks');
const misfit = Object.keys(CATALOG).filter((k) => {
  const r = sp.place(k, []);
  return !r || sp.check(r.item, []).length;
});
ok(!misfit.length, `every block can be placed in an empty unit ${misfit.join(' ')}`);
const door = sp.doors[0];
ok(sp.check({ id: 'x', k: 'sofa', r: 0, x: door.c[0], y: door.c[1] - 1 }, []).includes('door') || sp.check({ id: 'x', k: 'sofa', r: 0, x: door.c[0], y: door.c[1] + 1 }, []).includes('door'), 'blocking the entrance is reported');
ok(sp.check({ id: 'x', k: 'board', r: 0, x: sp.bb[0], y: sp.bb[1] }, []).includes('out'), 'leaving the unit is reported');
ok(sp.check({ ...b.item, id: 'copy' }, next).includes('overlap'), 'two blocks on the same spot are reported');

const free = { ...b.item, x: b.item.x + 0.07, y: b.item.y - 0.06 };
const sn = sp.snap(free, [b.item]);
ok(Math.abs(sn.x - b.item.x) < 0.23 && (sn.gx != null || sn.gy != null || Math.abs(sn.x * 20 - Math.round(sn.x * 20)) < 1), 'dragging snaps to walls or the grid');

const d4 = { id: 'd', k: 'desk', x: 5, y: 5, r: 1, n: 4, w: 1.4 };
ok(itemSize(d4)[1] === 5.6 && splitDesks([d4]).length === 4 && joinDesks(splitDesks([d4])).length === 1, 'desk clusters split and join');
const re = sp.refill([b.item], 'std');
ok(re.includes(b.item) && toFit(re).seats > 0 && sp.issues(re).size === 0, `desks are laid out again around the room (${toFit(re).seats} seats)`);

const f = toFit(next, { need: { people: 10, meeting: 1, pantry: true } });
ok(f.missing === 1 && !f.fits, 'missing pantry is reported against the brief');
ok(/chỗ/.test(summary(next).text) && summary(next).meets === 1, `summary: ${summary(next).text}`);

ok(decodeLayout('2abc', u) === null && decodeLayout(null, u) === null, 'unknown link version is ignored');
ok(decodeLayout('1z001-1.d99zz.<img>.m00zzzzz-zzzzz.d0011-11-<', u).length === 0, 'garbage in a link is dropped');
const s = sunAtDesks(sunMap(plan, '2026-06-21'), toFit(base));
ok(s && s.avg >= 0 && s.hot <= 1, `sun at desks: ${s.avg.toFixed(2)} h on average`);
ok(/<svg[\s\S]*ls-desk[\s\S]*<\/svg>/.test(layoutSvg(plan, u, toFit(next))) && !/NaN|undefined/.test(layoutSvg(plan, u, toFit(next))), 'layout thumbnail');
ok(itemsFromFit({ pairs: [], rooms: [] }).length === 0 && !overlaps([0, 0, 1, 1], [1, 0, 2, 1]), 'empty layout, touching blocks do not collide');

// the demo floor: one company on the whole floor, furniture that comes with the sample building
const whole = load(sampleDxf('C'));
const hq = { ...whole.areas[0], id: '06.01' };
const spC = createSpace(whole, hq);
for (const l of DEMO.layouts) {
  const items = decodeLayout(l.code, hq);
  ok(l.unit === hq.id && items.length === l.code.split('.').length && spC.issues(items).size === 0, `${l.name}: ${summary(items).text}, nothing overlaps`);
}
const seam = { id: 'x', k: 'desk', x: 21, y: 21, r: 0, n: 2, w: 1.4 };
ok(outlineEdges(hq.poly).length === hq.poly.length - 2 && spC.check(seam).length === 0, 'the seam of a ring-shaped unit is not a wall');
ok(spC.check({ ...seam, y: 12 }).length > 0 && spC.check({ ...seam, x: 42 }).length > 0, 'the core and the facade still are');
const bh = { sign: 'BHSOFT', ...DEMO.fixed(24000)['06.01'] };
ok(signOf(bh) === 'BHSOFT' && !signOf({ ...bh, status: 'vacant' }) && !signOf({ ...bh, tenant: 'Đơn vị khác' }) && !signOf({ status: 'leased', tenant: 'BHSOFT' }), 'the name on the plan goes when the tenant goes');
ok(DEMO.planOf(DEMO.floor) === 'C' && DEMO.planOf(5) === 'A' && DEMO.planOf(7) === 'A' && DEMO.planOf(12) === 'B', 'only the demo floor changed');

console.log(failed ? `\n${failed} failed` : '\nAll furniture tests passed');
process.exit(failed ? 1 : 0);
