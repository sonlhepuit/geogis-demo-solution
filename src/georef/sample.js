// Builds a synthetic "scanned paper map" from the OpenStreetMap vector tiles loaded in the map,
// drawn with an unknown rotation/skew and a VN-2000 grid, so the visitor can georeference it.
import { toMerc, fromMerc, vn2000ToLonLat, lonLatToVn2000, formatLon0 } from './transform.js';

export const SAMPLE_BOUNDS = [105.8455, 21.0235, 105.8575, 21.0335];
export const SAMPLE_LON0 = 105;
const W = 1700;
const H = 1400;

export function buildSample(map) {
  const [w, s, e, n] = SAMPLE_BOUNDS;
  const m0 = toMerc([w, s]);
  const m1 = toMerc([e, n]);
  const cx = (m0[0] + m1[0]) / 2;
  const cy = (m0[1] + m1[1]) / 2;
  // page transform: rotate, scale and skew slightly like a hand-fed scan
  const theta = (-6.5 * Math.PI) / 180;
  const scale = (W * 0.78) / (m1[0] - m0[0]);
  const sx = scale;
  const sy = scale * 0.982;
  const shear = 0.015;
  const ox = W / 2 + 20;
  const oy = H / 2 + 30;
  const toPage = ([lon, lat]) => {
    const [x, y] = toMerc([lon, lat]);
    const dx = (x - cx) * sx;
    const dy = (y - cy) * sy;
    const rx = dx * Math.cos(theta) - dy * Math.sin(theta);
    const ry = dx * Math.sin(theta) + dy * Math.cos(theta);
    return [ox + rx + shear * ry, oy - ry];
  };
  const toLonLat = ([u, v]) => {
    const ry = oy - v;
    const rx = u - ox - shear * ry;
    const dx = rx * Math.cos(theta) + ry * Math.sin(theta);
    const dy = -rx * Math.sin(theta) + ry * Math.cos(theta);
    return fromMerc([dx / sx + cx, dy / sy + cy]);
  };

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');

  // paper
  g.fillStyle = '#efe5cc';
  g.fillRect(0, 0, W, H);
  const rnd = mulberry(7);
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = `rgba(120,95,50,${rnd() * 0.06})`;
    g.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  const vignette = g.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.85);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(90,70,30,0.22)');
  g.fillStyle = vignette;
  g.fillRect(0, 0, W, H);

  const query = (layer) => map.querySourceFeatures('openmaptiles', { sourceLayer: layer });
  const polys = (f) =>
    f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
  const linesOf = (f) =>
    f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
  const path = (ring) => {
    ring.forEach((c, i) => {
      const [x, y] = toPage(c);
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    });
  };

  g.save();
  // clip to the map frame
  const frame = [toPage([w, n]), toPage([e, n]), toPage([e, s]), toPage([w, s])];
  g.beginPath();
  frame.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.clip();

  // water
  let lake = null;
  g.fillStyle = '#b9c8c4';
  g.strokeStyle = '#5d7470';
  g.lineWidth = 1.6;
  for (const f of query('water')) {
    for (const p of polys(f)) {
      g.beginPath();
      p.forEach(path);
      g.fill('evenodd');
      g.stroke();
      const area = Math.abs(ringArea(p[0]));
      if (!lake || area > lake.area) lake = { area, ring: p[0] };
    }
  }
  // parks
  g.fillStyle = 'rgba(140,160,110,0.25)';
  for (const f of query('park')) for (const p of polys(f)) {
    g.beginPath();
    p.forEach(path);
    g.fill('evenodd');
  }
  // buildings
  g.fillStyle = '#e0cfa9';
  g.strokeStyle = '#7d6a45';
  g.lineWidth = 0.8;
  for (const f of query('building')) for (const p of polys(f)) {
    g.beginPath();
    p.forEach(path);
    g.fill('evenodd');
    g.stroke();
  }
  // roads: dark casing then paper core
  const roads = query('transportation').filter((f) => ['primary', 'secondary', 'tertiary', 'minor', 'trunk', 'service'].includes(f.properties.class));
  const width = (c) => ({ trunk: 16, primary: 15, secondary: 13, tertiary: 11, minor: 8, service: 5 })[c] ?? 6;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const pass of [0, 1]) {
    for (const f of roads) {
      g.strokeStyle = pass ? '#f6efdc' : '#4b3c22';
      g.lineWidth = width(f.properties.class) - (pass ? 3 : 0);
      for (const l of linesOf(f)) {
        g.beginPath();
        path(l);
        g.stroke();
      }
    }
  }
  g.restore();

  // VN-2000 grid every 200 m with crosses and edge labels
  const corners = [[w, s], [e, s], [e, n], [w, n]].map((c) => lonLatToVn2000(c, SAMPLE_LON0));
  const Xmin = Math.min(...corners.map((c) => c.X));
  const Xmax = Math.max(...corners.map((c) => c.X));
  const Ymin = Math.min(...corners.map((c) => c.Y));
  const Ymax = Math.max(...corners.map((c) => c.Y));
  const STEP = 200;
  const crosses = [];
  g.strokeStyle = 'rgba(40,40,40,0.55)';
  g.fillStyle = '#2a2a2a';
  g.lineWidth = 1;
  g.font = '600 17px "Be Vietnam Pro", system-ui, sans-serif';
  const inFrame = (pt) => pointInPoly(pt, frame);
  for (let X = Math.ceil(Xmin / STEP) * STEP; X <= Xmax; X += STEP) {
    for (let Y = Math.ceil(Ymin / STEP) * STEP; Y <= Ymax; Y += STEP) {
      const ll = vn2000ToLonLat(X, Y, SAMPLE_LON0);
      const p = toPage(ll);
      if (!inFrame(p)) continue;
      crosses.push({ X, Y, px: p, lonlat: ll });
      g.beginPath();
      g.moveTo(p[0] - 14, p[1]);
      g.lineTo(p[0] + 14, p[1]);
      g.moveTo(p[0], p[1] - 14);
      g.lineTo(p[0], p[1] + 14);
      g.lineWidth = 2;
      g.strokeStyle = '#1f1f1f';
      g.stroke();
    }
  }
  // edge labels along the frame: X on the left edge, Y on the bottom edge
  g.save();
  g.font = '500 15px "Be Vietnam Pro", system-ui, sans-serif';
  for (const c of crosses.filter((k) => k.X % 400 === 0 && k.Y % 400 === 0)) {
    g.fillStyle = 'rgba(239,229,204,0.85)';
    const label = `X ${fmtCoord(c.X)}`;
    const label2 = `Y ${fmtCoord(c.Y)}`;
    g.fillRect(c.px[0] + 6, c.px[1] + 4, 128, 38);
    g.fillStyle = '#1f1f1f';
    g.fillText(label, c.px[0] + 10, c.px[1] + 20);
    g.fillText(label2, c.px[0] + 10, c.px[1] + 37);
  }
  g.restore();

  // frame
  g.strokeStyle = '#2b2414';
  g.lineWidth = 4;
  g.beginPath();
  frame.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.stroke();

  // lake label
  if (lake) {
    const c = lake.ring.reduce((a, p) => [a[0] + p[0] / lake.ring.length, a[1] + p[1] / lake.ring.length], [0, 0]);
    const [x, y] = toPage(c);
    g.save();
    g.translate(x, y);
    g.rotate(-theta);
    g.fillStyle = '#2f4744';
    g.font = 'italic 600 22px Georgia, serif';
    g.textAlign = 'center';
    g.fillText('HỒ HOÀN KIẾM', 0, 0);
    g.restore();
  }

  // title block
  g.fillStyle = 'rgba(246,239,220,0.95)';
  g.strokeStyle = '#2b2414';
  g.lineWidth = 2;
  g.fillRect(40, H - 150, 640, 112);
  g.strokeRect(40, H - 150, 640, 112);
  g.fillStyle = '#1f1a10';
  g.font = '700 24px "Be Vietnam Pro", system-ui, sans-serif';
  g.fillText('BẢN ĐỒ HIỆN TRẠNG KHU VỰC (MẪU MINH HỌA)', 58, H - 112);
  g.font = '500 17px "Be Vietnam Pro", system-ui, sans-serif';
  g.fillText(`Hệ tọa độ VN-2000 · KTT ${formatLon0(SAMPLE_LON0)} · múi 3° · lưới 200 m`, 58, H - 84);
  g.fillText('Nguồn nền: © OpenStreetMap contributors · bản scan giả lập', 58, H - 58);

  // a few scanner streaks
  for (let i = 0; i < 4; i++) {
    g.fillStyle = 'rgba(80,60,20,0.05)';
    g.fillRect(rnd() * W, 0, 2 + rnd() * 4, H);
  }

  return { canvas, toLonLat, crosses, lon0: SAMPLE_LON0, name: 'ban-do-hien-trang-mau.png' };
}

const fmtCoord = (v) => Math.round(v).toLocaleString('vi-VN').replace(/\./g, ' ');

function ringArea(r) {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = r[(i + 1) % r.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

function pointInPoly([x, y], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function mulberry(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
