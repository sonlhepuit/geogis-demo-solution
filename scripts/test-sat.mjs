// Offline check of the change detector on a synthetic 60×60 scene (no network).
import assert from 'node:assert/strict';
import { detect } from '../src/sat/engine.js';

const W = 60;
const H = 60;
const g = { W, H, toLngLat: (c, r) => [106 + c * 1e-4, 21 - r * 1e-4] };
const scene = (fn) => {
  const s = { red: new Float32Array(W * H), green: new Float32Array(W * H), nir: new Float32Array(W * H), swir16: new Float32Array(W * H), scl: new Uint8Array(W * H).fill(4) };
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) fn(s, r * W + c, r, c);
  return s;
};
const veg = (s, i) => ((s.red[i] = 0.04), (s.green[i] = 0.07), (s.nir[i] = 0.35), (s.swir16[i] = 0.16));
const bare = (s, i) => ((s.red[i] = 0.2), (s.green[i] = 0.18), (s.nir[i] = 0.24), (s.swir16[i] = 0.32));
const water = (s, i) => ((s.red[i] = 0.03), (s.green[i] = 0.06), (s.nir[i] = 0.02), (s.swir16[i] = 0.01));
const inBuild = (r, c) => r >= 10 && r < 30 && c >= 10 && c < 30; // 400 px = 4 ha
const inPond = (r, c) => r >= 40 && r < 50 && c >= 40 && c < 52; // 120 px
const A = scene((s, i, r, c) => (inPond(r, c) ? water(s, i) : veg(s, i)));
const B = scene((s, i, r, c) => (inBuild(r, c) || inPond(r, c) ? bare(s, i) : veg(s, i)));
B.scl[0] = 9; // one cloudy pixel
const res = detect(A, B, g, { minPx: 25 });
const types = res.patches.map((p) => p.type).sort();
assert.deepEqual(types, ['build', 'waterfill'], JSON.stringify(types));
const build = res.patches.find((p) => p.type === 'build');
assert.ok(Math.abs(build.areaHa - 4) < 0.3, `build area ${build.areaHa}`);
assert.ok(build.ring.length >= 5 && build.ring[0].join() === build.ring[build.ring.length - 1].join(), 'closed outline');
assert.equal(res.cls[0], 255, 'cloud masked');
console.log('sat detector checks: ok');
