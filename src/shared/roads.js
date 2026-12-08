// Helpers that read the OpenMapTiles vector tiles already loaded in a MapLibre map:
// nearest street name, random points along streets, and wards from OSM place labels.
import { distanceM } from './map.js';

const lines = (g) => (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []);
const inBox = (b, [x, y]) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];

export function makeNamer(map, maxM = 35) {
  const NC = 0.0004;
  const named = new Map();
  for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation_name' })) {
    const name = f.properties['name:vi'] || f.properties.name;
    if (!name || /^làn /i.test(name)) continue; // bus-lane ways are not street names
    for (const ln of lines(f.geometry))
      for (let i = 1; i < ln.length; i++) {
        const n = Math.max(1, Math.ceil(distanceM(ln[i - 1], ln[i]) / 10));
        for (let k = 0; k <= n; k++) {
          const p = [ln[i - 1][0] + ((ln[i][0] - ln[i - 1][0]) * k) / n, ln[i - 1][1] + ((ln[i][1] - ln[i - 1][1]) * k) / n];
          const key = `${Math.floor(p[0] / NC)}:${Math.floor(p[1] / NC)}`;
          if (!named.has(key)) named.set(key, []);
          named.get(key).push({ p, name });
        }
      }
  }
  return (p) => {
    let best = null;
    let bd = maxM;
    const cx = Math.floor(p[0] / NC);
    const cy = Math.floor(p[1] / NC);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const s of named.get(`${cx + dx}:${cy + dy}`) || []) {
          const d = distanceM(p, s.p);
          if (d < bd) {
            bd = d;
            best = s.name;
          }
        }
    return best;
  };
}

// Random points on streets inside bbox, weighted by street length (no motorways/tunnels).
export function roadSampler(map, bbox, rand, classes = ['primary', 'secondary', 'tertiary', 'minor', 'service']) {
  const segs = [];
  let total = 0;
  for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' })) {
    if (!classes.includes(f.properties.class) || f.properties.brunnel === 'tunnel' || f.properties.brunnel === 'bridge') continue;
    for (const ln of lines(f.geometry))
      for (let i = 1; i < ln.length; i++) {
        if (!inBox(bbox, ln[i - 1]) || !inBox(bbox, ln[i])) continue;
        const d = distanceM(ln[i - 1], ln[i]);
        if (d < 1) continue;
        total += d;
        segs.push([total, ln[i - 1], ln[i]]);
      }
  }
  const sample = () => {
    const x = rand() * total;
    let lo = 0;
    let hi = segs.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (segs[m][0] < x) lo = m + 1;
      else hi = m;
    }
    const [, a, b] = segs[lo];
    const f = rand();
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  };
  sample.count = segs.length;
  sample.lengthM = total;
  return sample;
}

// Wards approximated by the nearest OSM ward label (labels sit near the ward centre).
export function wardIndex(map, bbox, fallbackNames) {
  const pad = 0.006;
  const labels = [];
  for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'place' })) {
    if (!['suburb', 'quarter', 'neighbourhood'].includes(f.properties.class) || f.geometry.type !== 'Point') continue;
    const name = (f.properties['name:vi'] || f.properties.name || '').trim();
    if (!/^(phường|xã)/i.test(name) && f.properties.class !== 'suburb') continue;
    const [x, y] = f.geometry.coordinates;
    if (x < bbox[0] - pad || x > bbox[2] + pad || y < bbox[1] - pad || y > bbox[3] + pad) continue;
    const full = /^(phường|xã)/i.test(name) ? name : `Phường ${name}`;
    if (!name || labels.some((w) => w.name === full)) continue;
    labels.push({ name: full, coord: [x, y] });
  }
  if (labels.length >= 2) {
    return { wards: labels, wardOf: (p) => labels.reduce((best, w, i) => (distanceM(p, w.coord) < distanceM(p, labels[best].coord) ? i : best), 0), fromOSM: true };
  }
  const midX = (bbox[0] + bbox[2]) / 2;
  const midY = (bbox[1] + bbox[3]) / 2;
  const wards = fallbackNames.map((name, i) => ({ name, coord: [i % 2 ? (midX + bbox[2]) / 2 : (bbox[0] + midX) / 2, i < 2 ? (midY + bbox[3]) / 2 : (bbox[1] + midY) / 2] }));
  return { wards, wardOf: ([x, y]) => (y >= midY ? (x < midX ? 0 : 1) : x < midX ? 2 : 3), fromOSM: false };
}
