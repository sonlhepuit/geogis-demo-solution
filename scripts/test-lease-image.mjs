// Leasing Twin: reading a scan or a phone photo of a floor plan (offline). The pictures are drawn here from plans that
// are known, so the answer can be compared with the truth. Cases run side by side, one worker each.
import assert from 'node:assert/strict';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import fs from 'node:fs';
import { sampleDxf, parseDxf, layerSummary, recognizePlan, finalizePlan, distToSeg } from '../src/lease/plan.js';
import { drawPlan, drawLines, shoot, cameraQuad } from './lib/plan-picture.mjs';
import { applyM, invM, straighten, fromCorners, readPicture } from '../src/lease/imgplan.js';
import { jobs } from '../src/lease/photo-worker.js';

const mk = (t, o) => {
  const d = parseDxf(t);
  return recognizePlan(d, Object.fromEntries(layerSummary(d).map((l) => [l.name, l.kind])), o);
};
const near = (a, b, t, m) => assert.ok(Math.abs(a - b) <= t, `${m}: ${a} vs ${b}`);
const wide = (p) => p.bbox.maxX - p.bbox.minX;
const deep = (p) => p.bbox.maxY - p.bbox.minY;

// how much of the truth was found, and how much of the result is true
function score(got, want) {
  const [o, g] = [[want.bbox.minX, want.bbox.minY], [got.bbox.minX, got.bbox.minY]];
  const dots = (p, off) =>
    p.walls.flatMap((w) => {
      const n = Math.max(1, Math.round(Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) / 0.25));
      return Array.from({ length: n }, (_, i) => [0, 1].map((k) => w.a[k] + ((w.b[k] - w.a[k]) * (i + 0.5)) / n - off[k]));
    });
  const share = (pts, p, off) => pts.filter((q) => p.walls.some((w) => distToSeg([q[0] + off[0], q[1] + off[1]], w.a, w.b) < 0.2)).length / pts.length;
  const hits = (kind) => {
    const [W, G] = [want, got].map((p) => p.openings.filter((x) => x.kind === kind));
    return { all: W.length, hit: W.filter((x) => G.some((y) => Math.hypot(x.c[0] - o[0] - y.c[0] + g[0], x.c[1] - o[1] - y.c[1] + g[1]) < 0.35)).length, extra: G.length };
  };
  return { found: share(dots(want, o), got, g), right: share(dots(got, g), want, o), doors: hits('door'), windows: hits('window') };
}
const sameUnits = (got, want, tol) => {
  const [a, b] = [got, want].map((p) => p.areas.map((x) => x.area).sort((x, y) => x - y));
  assert.equal(a.length, b.length, `units: ${a.map(Math.round)} vs ${b.map(Math.round)}`);
  a.forEach((v, i) => near(v, b[i], tol, 'unit area'));
};

const CASES = {
  scan() {
    const want = mk(sampleDxf('A'));
    const img = shoot(drawPlan(want, { style: 'solid' }), { w: 1800, turn: 1.3 });
    const s = straighten(img);
    assert.ok(s.flat && s.ok, 'a scan is flat');
    near(Math.abs(s.angle), 1.3, 0.15, 'angle');
    const { plan, size } = readPicture(img, { width: wide(want) });
    near(size[0], wide(want), 0.1, 'width');
    near(size[1], deep(want), 0.15, 'depth');
    const r = score(plan, want);
    assert.ok(r.found > 0.98 && r.right > 0.98, `walls ${r.found} ${r.right}`);
    assert.deepEqual([r.doors.hit, r.windows.hit], [r.doors.all, r.windows.all]);
    sameUnits(plan, want, 3);
    assert.equal(plan.cores.length, 1);
    return 'crooked scan with filled walls: walls, doors, windows, units and core';
  },
  photo() {
    const want = mk(sampleDxf('B'));
    const c = drawPlan(want, { style: 'lines' });
    const cam = { w: 2800, h: 2100 };
    const img = shoot(c, { ...cam, quad: cameraQuad(c, { ...cam, tilt: 24 }), shadow: 0.5, blur: 1, noise: 5 });
    const { plan, size, rect } = readPicture(img, { width: wide(want) });
    assert.ok(!rect.flat, 'seen as a tilted photo');
    near(size[1] / size[0], deep(want) / wide(want), 0.03, 'proportions');
    const r = score(plan, want);
    assert.ok(r.found > 0.95 && r.right > 0.93, `walls ${r.found} ${r.right}`);
    assert.ok(r.doors.hit >= r.doors.all - 1 && r.windows.hit >= r.windows.all - 2, JSON.stringify(r));
    sameUnits(plan, want, 8);
    assert.ok(!plan.warnings.some((m) => m.startsWith('Ảnh hơi nhỏ')), 'large enough');
    return 'tilted phone photo with shadow and noise, walls drawn as two lines';
  },
  print() {
    const want = mk(fs.readFileSync(new URL('../public/samples/mat-bang-tang-7-mo-phong.dxf', import.meta.url), 'utf8'), { keepAll: true });
    const { plan, size } = readPicture(shoot(drawLines(want), { w: 3400 }), { width: wide(want) }); // 36 pixels per metre
    near(size[1], deep(want), 0.3, 'depth of the L shape');
    const r = score(plan, want);
    assert.ok(r.found > 0.9 && r.right > 0.93, `walls ${r.found} ${r.right}`);
    assert.ok(r.doors.hit === r.doors.all && r.windows.hit >= r.windows.all - 4, JSON.stringify(r));
    sameUnits(plan, want, 5);
    assert.ok(!plan.warnings.some((m) => m.startsWith('Ảnh hơi nhỏ')), 'large enough');
    return 'plot of a real-looking CAD drawing: grid lines, dimensions and furniture are not walls';
  },
  small() {
    const want = mk(sampleDxf('A'));
    const { plan } = readPicture(shoot(drawPlan(want, { style: 'lines' }), { w: 1300 }), { width: wide(want) });
    assert.ok(plan.warnings.some((m) => m.startsWith('Ảnh hơi nhỏ')), 'says that the picture is small');
    const cad = mk(fs.readFileSync(new URL('../public/samples/mat-bang-tang-7-mo-phong.dxf', import.meta.url), 'utf8'), { keepAll: true });
    const print = readPicture(shoot(drawLines(cad), { w: 2600 }), { width: wide(cad) }).plan;
    assert.ok(print.warnings.some((m) => m.startsWith('Ảnh hơi nhỏ')), 'also for a CAD print with thin lines');
    return 'small picture: warned about, not passed off as good';
  },
  worker() {
    const want = mk(sampleDxf('C'));
    const c = drawPlan(want, { style: 'grey' });
    const img = shoot(c, { w: 1700, turn: -1 });
    const d = new Uint8ClampedArray(img.w * img.h * 4);
    img.d.forEach((v, k) => d.set([v, v, v, 255], k * 4));
    const shot = jobs.open({ d, w: img.w, h: img.h });
    assert.equal(shot.d.length, shot.w * shot.h * 4);
    assert.equal(shot.corners.length, 4);
    const ask = { width: wide(want), depth: 0, bias: 0 };
    const r = structuredClone(jobs.read(ask)); // what the page receives
    const plan = finalizePlan(r.plan);
    assert.ok(plan.footprint && !plan.footprint.leaked, 'outline is closed');
    near(plan.areas.reduce((a, x) => a + x.area, 0), want.areas.reduce((a, x) => a + x.area, 0), 12, 'let area');
    // a depth typed in as well sets both sizes
    near(jobs.read({ ...ask, depth: 30 }).size[1], 30, 0.2, 'typed depth');
    // corners given by hand
    const m = fromCorners([[100, 80], [900, 120], [880, 700], [60, 640]]);
    const back = applyM(invM(m), [100, 80]);
    const other = applyM(invM(m), [880, 700]);
    near(back[0], -other[0], 1e-6, 'corners are symmetric');
    assert.ok(!jobs.corners({ q: shot.corners }).error);
    near(jobs.read(ask).size[1], deep(want), 0.5, 'corners by hand keep the proportions');
    // nothing to read
    const blank = { w: 900, h: 700, d: new Uint8ClampedArray(900 * 700).fill(238) };
    assert.equal(readPicture(blank, { width: 30 }).error, 'walls');
    return 'worker messages, typed depth, corners by hand, empty picture refused';
  },
};

if (isMainThread) {
  let n = 0;
  const run = (name) =>
    new Promise((res, rej) => {
      const w = new Worker(new URL(import.meta.url), { workerData: name });
      w.on('message', res);
      w.on('error', rej);
      w.on('exit', (code) => code && rej(new Error(`${name} stopped with ${code}`)));
    });
  const said = await Promise.all(Object.keys(CASES).map(run));
  for (const m of said) console.log(`ok ${++n} ${m}`);
  console.log(`\n${n} checks passed`);
} else parentPort.postMessage(CASES[workerData]());
