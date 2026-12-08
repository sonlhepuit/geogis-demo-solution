// Change detection on real Sentinel-2 L2A imagery (Element 84 Earth Search, AWS open data).
// Finds a low-cloud scene for each period, reads only the AOI window from the Cloud-Optimized
// GeoTIFFs, masks clouds with the scene classification band, compares spectral indices and
// turns changed pixels into patches (polygons with area and type). Runs in browser and Node.
import { fromUrl } from 'geotiff';
import proj4 from 'proj4';

export const STAC = 'https://earth-search.aws.element84.com/v1/search';
export const RES = 10; // m per pixel for the analysis grid

export const CLASSES = {
  build: { label: 'Đất trống / xây dựng mới', color: [255, 90, 40], hex: '#ff5a28', short: 'Xây dựng, san ủi' },
  vegloss: { label: 'Mất thảm thực vật', color: [255, 196, 0], hex: '#ffc400', short: 'Mất cây xanh' },
  waterfill: { label: 'San lấp mặt nước', color: [200, 40, 200], hex: '#c828c8', short: 'Lấp mặt nước' },
  waternew: { label: 'Mặt nước mới', color: [30, 120, 255], hex: '#1e78ff', short: 'Nước mới' },
  veggain: { label: 'Phủ xanh mới', color: [40, 200, 90], hex: '#28c85a', short: 'Phủ xanh' },
};
const CODE = { build: 1, vegloss: 2, waterfill: 3, waternew: 4, veggain: 5 };
const KEYS = Object.keys(CODE);
// SCL classes to drop: no data, saturated, cloud shadow, cloud medium/high, cirrus, snow
const BAD_SCL = new Set([0, 1, 3, 8, 9, 10, 11]);

const utmDef = (epsg) => {
  const zone = epsg % 100;
  return `+proj=utm +zone=${zone} ${epsg > 32700 ? '+south ' : ''}+datum=WGS84 +units=m +no_defs`;
};

export async function searchScenes(bbox, from, to, maxCloud = 20, fetchFn = fetch) {
  const res = await fetchFn(STAC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ collections: ['sentinel-2-l2a'], bbox, datetime: `${from}T00:00:00Z/${to}T23:59:59Z`, query: { 'eo:cloud_cover': { lt: maxCloud } }, limit: 60 }),
  });
  if (!res.ok) throw new Error(`STAC ${res.status}`);
  const j = await res.json();
  const inside = (b) => b[0] <= bbox[0] && b[1] <= bbox[1] && b[2] >= bbox[2] && b[3] >= bbox[3];
  // one item per acquisition (prefer reprocessed "_1_"), AOI fully inside the tile footprint
  const seen = new Map();
  for (const f of j.features) {
    if (!inside(f.bbox)) continue;
    const k = `${f.properties['grid:code']}|${f.properties.datetime.slice(0, 10)}`;
    const prev = seen.get(k);
    if (!prev || f.id.includes('_1_')) seen.set(k, f);
  }
  return [...seen.values()].sort((a, b) => a.properties['eo:cloud_cover'] - b.properties['eo:cloud_cover']);
}

// Pixel window of the AOI on the 10 m grid of a tile.
export function gridFor(item, bbox) {
  const epsg = item.properties['proj:epsg'];
  const t = item.assets.red['proj:transform'];
  const P = proj4('EPSG:4326', utmDef(epsg));
  const pts = [[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[2], bbox[3]], [bbox[0], bbox[3]]].map((p) => P.forward(p));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const col0 = Math.floor((Math.min(...xs) - t[2]) / RES);
  const row0 = Math.floor((t[5] - Math.max(...ys)) / RES);
  const col1 = Math.ceil((Math.max(...xs) - t[2]) / RES);
  const row1 = Math.ceil((t[5] - Math.min(...ys)) / RES);
  const x0 = t[2] + col0 * RES;
  const y0 = t[5] - row0 * RES;
  const W = col1 - col0;
  const H = row1 - row0;
  const inv = (x, y) => P.inverse([x, y]);
  // lon/lat of the four image corners (TL, TR, BR, BL) for map overlays
  const corners = [inv(x0, y0), inv(x0 + W * RES, y0), inv(x0 + W * RES, y0 - H * RES), inv(x0, y0 - H * RES)];
  const toLngLat = (col, row) => inv(x0 + col * RES, y0 - row * RES);
  return { epsg, col0, row0, W, H, x0, y0, corners, toLngLat, tile: item.properties['grid:code'] };
}

const cache = new Map();
async function tiffImage(url) {
  if (!cache.has(url)) cache.set(url, fromUrl(url, { allowFullFile: false }).then((t) => t.getImage()));
  return cache.get(url);
}
async function readBand(item, key, g, opts = {}) {
  const a = item.assets[key];
  const res = a['raster:bands']?.[0]?.spatial_resolution ?? RES;
  const k = res / RES;
  const img = await tiffImage(a.href);
  const win = [Math.floor(g.col0 / k), Math.floor(g.row0 / k), Math.ceil((g.col0 + g.W) / k), Math.ceil((g.row0 + g.H) / k)];
  const data = await img.readRasters({ window: win, width: g.W, height: g.H, resampleMethod: 'nearest', interleave: !!opts.interleave, signal: opts.signal });
  return opts.interleave ? data : data[0];
}

// Reads reflectance bands, SCL mask and true colour for one scene on grid g.
export async function readScene(item, g, onStep = () => {}, signal) {
  const keys = ['red', 'green', 'nir', 'swir16', 'scl', 'visual'];
  let done = 0;
  const raws = await Promise.all(
    keys.map((key) =>
      readBand(item, key, g, { signal, interleave: key === 'visual' }).then((r) => {
        onStep(key, ++done, keys.length);
        return r;
      }),
    ),
  );
  const bands = { scl: raws[4], rgb: raws[5] };
  keys.slice(0, 4).forEach((key, j) => {
    const raw = raws[j];
    const rb = item.assets[key]['raster:bands']?.[0] || {};
    const scale = rb.scale ?? 0.0001;
    const offset = rb.offset ?? 0;
    const out = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw[i] === 0 ? NaN : raw[i] * scale + offset;
    bands[key] = out;
  });
  let valid = 0;
  for (let i = 0; i < bands.scl.length; i++) if (!BAD_SCL.has(bands.scl[i]) && Number.isFinite(bands.red[i])) valid++;
  bands.validFrac = valid / bands.scl.length;
  return bands;
}

const nd = (a, b) => (a - b) / (a + b + 1e-6);

// Per-pixel change class between two scenes, then patches.
export function detect(A, B, g, opts = {}) {
  const { minPx = 25, sens = 1 } = opts;
  const n = g.W * g.H;
  const cls = new Uint8Array(n);
  const dNDVI = new Float32Array(n);
  const s = sens;
  let validPx = 0;
  for (let i = 0; i < n; i++) {
    if (BAD_SCL.has(A.scl[i]) || BAD_SCL.has(B.scl[i]) || !Number.isFinite(A.red[i]) || !Number.isFinite(B.red[i])) {
      cls[i] = 255;
      continue;
    }
    validPx++;
    const v0 = nd(A.nir[i], A.red[i]);
    const v1 = nd(B.nir[i], B.red[i]);
    const w0 = nd(A.green[i], A.swir16[i]);
    const w1 = nd(B.green[i], B.swir16[i]);
    const b0 = nd(A.swir16[i], A.nir[i]);
    const b1 = nd(B.swir16[i], B.nir[i]);
    const dv = v1 - v0;
    dNDVI[i] = dv;
    // brightness of the visible bands catches new roofs and concrete
    const br0 = (A.red[i] + A.green[i]) / 2;
    const br1 = (B.red[i] + B.green[i]) / 2;
    // open water is dark in near-infrared; blue metal roofs are not
    const water0 = w0 > 0.1 && A.nir[i] < 0.1 && v0 < 0.1;
    const water1 = w1 > 0.15 && B.nir[i] < 0.09 && v1 < 0.05;
    if (water0 && w1 < -0.05 && v1 < 0.35) cls[i] = CODE.waterfill;
    else if (w0 < -0.05 && water1) cls[i] = CODE.waternew;
    else if (v0 > 0.35 && dv < -0.28 / s && (b1 - b0 > 0.08 / s || br1 - br0 > 0.04 / s) && w1 < 0.1) cls[i] = CODE.build;
    else if (v0 > 0.4 && dv < -0.3 / s && w1 < 0.1) cls[i] = CODE.vegloss;
    else if (v0 < 0.25 && dv > 0.3 / s && v1 > 0.45) cls[i] = CODE.veggain;
  }
  // 3×3 majority clean-up removes speckle and edge noise from co-registration
  const clean = new Uint8Array(n);
  for (let r = 0; r < g.H; r++)
    for (let c = 0; c < g.W; c++) {
      const i = r * g.W + c;
      const k = cls[i];
      if (!k || k === 255) {
        clean[i] = k;
        continue;
      }
      let same = 0;
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr >= 0 && rr < g.H && cc >= 0 && cc < g.W && cls[rr * g.W + cc] === k) same++;
        }
      clean[i] = same >= 4 ? k : 0;
    }
  const patches = label(clean, dNDVI, g, minPx);
  const totals = {};
  for (const p of patches) totals[p.type] = (totals[p.type] || 0) + p.areaHa;
  return { cls: clean, patches, totals, validFrac: validPx / n };
}

// Connected components (8-neighbour) → patches with outline rings in lon/lat.
function label(cls, dNDVI, g, minPx) {
  const { W, H } = g;
  const lab = new Int32Array(W * H);
  const out = [];
  let next = 0;
  const stack = [];
  for (let i = 0; i < W * H; i++) {
    const k = cls[i];
    if (!k || k === 255 || lab[i]) continue;
    next++;
    const px = [];
    stack.push(i);
    lab[i] = next;
    while (stack.length) {
      const j = stack.pop();
      px.push(j);
      const r = (j / W) | 0;
      const c = j - r * W;
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr < 0 || rr >= H || cc < 0 || cc >= W) continue;
          const q = rr * W + cc;
          if (!lab[q] && cls[q] === k) {
            lab[q] = next;
            stack.push(q);
          }
        }
    }
    if (px.length < minPx) {
      for (const j of px) lab[j] = -1;
      continue;
    }
    let sr = 0;
    let sc = 0;
    let sdv = 0;
    let r0 = H;
    let r1 = 0;
    let c0 = W;
    let c1 = 0;
    for (const j of px) {
      const r = (j / W) | 0;
      const c = j - r * W;
      sr += r;
      sc += c;
      sdv += dNDVI[j];
      r0 = Math.min(r0, r);
      r1 = Math.max(r1, r);
      c0 = Math.min(c0, c);
      c1 = Math.max(c1, c);
    }
    const id = out.length + 1;
    out.push({ id, lab: next, type: KEYS[k - 1], px: px.length, areaHa: (px.length * RES * RES) / 1e4, dNDVI: sdv / px.length, center: g.toLngLat(sc / px.length + 0.5, sr / px.length + 0.5), box: [c0, r0, c1 + 1, r1 + 1] });
  }
  for (const p of out) p.ring = outline(lab, p.lab, p.box, g);
  return out.sort((a, b) => b.areaHa - a.areaHa).map((p, i) => ({ ...p, id: i + 1 }));
}

// Traces the outer boundary of one labelled region along pixel edges.
function outline(lab, id, box, g) {
  const { W } = g;
  const at = (c, r) => r >= box[1] && r < box[3] && c >= box[0] && c < box[2] && lab[r * W + c] === id;
  const edges = new Map(); // start "x,y" → list of end points
  const add = (x0, y0, x1, y1) => {
    const k = `${x0},${y0}`;
    if (!edges.has(k)) edges.set(k, []);
    edges.get(k).push([x1, y1]);
  };
  for (let r = box[1]; r < box[3]; r++)
    for (let c = box[0]; c < box[2]; c++) {
      if (!at(c, r)) continue;
      if (!at(c, r - 1)) add(c, r, c + 1, r);
      if (!at(c + 1, r)) add(c + 1, r, c + 1, r + 1);
      if (!at(c, r + 1)) add(c + 1, r + 1, c, r + 1);
      if (!at(c - 1, r)) add(c, r + 1, c, r);
    }
  // longest closed ring = outer boundary
  let best = [];
  const used = new Set();
  for (const [k, ends] of edges) {
    for (const e0 of ends) {
      const ek = `${k}>${e0}`;
      if (used.has(ek)) continue;
      const ring = [k.split(',').map(Number)];
      let cur = e0;
      used.add(ek);
      let guard = 0;
      while (guard++ < 200000) {
        ring.push(cur);
        const ck = `${cur[0]},${cur[1]}`;
        if (ck === k) break;
        const opts = edges.get(ck) || [];
        const nx = opts.find((o) => !used.has(`${ck}>${o}`));
        if (!nx) break;
        used.add(`${ck}>${nx}`);
        cur = nx;
      }
      if (ring.length > best.length) best = ring;
    }
  }
  // drop collinear vertices, convert to lon/lat
  const simp = best.filter((p, i, a) => {
    if (i === 0 || i === a.length - 1) return true;
    const [ax, ay] = a[i - 1];
    const [bx, by] = a[i + 1];
    return !((ax === p[0] && p[0] === bx) || (ay === p[1] && p[1] === by));
  });
  return simp.map(([c, r]) => g.toLngLat(c, r));
}

// RGBA images for map overlays.
export function rgbImage(bands, g) {
  const out = new Uint8ClampedArray(g.W * g.H * 4);
  const rgb = bands.rgb;
  for (let i = 0; i < g.W * g.H; i++) {
    const k = i * 3;
    // TCI is already stretched; a light gamma lifts the dark tropical scenes
    out[i * 4] = Math.min(255, rgb[k] * 1.15 + 8);
    out[i * 4 + 1] = Math.min(255, rgb[k + 1] * 1.15 + 8);
    out[i * 4 + 2] = Math.min(255, rgb[k + 2] * 1.15 + 8);
    out[i * 4 + 3] = rgb[k] || rgb[k + 1] || rgb[k + 2] ? 255 : 0;
  }
  return out;
}
export function changeImage(res, g, show = KEYS, alpha = 170) {
  const out = new Uint8ClampedArray(g.W * g.H * 4);
  for (let i = 0; i < g.W * g.H; i++) {
    const k = res.cls[i];
    if (k === 255) {
      out.set([120, 120, 140, 70], i * 4);
      continue;
    }
    if (!k || !show.includes(KEYS[k - 1])) continue;
    out.set([...CLASSES[KEYS[k - 1]].color, alpha], i * 4);
  }
  return out;
}
