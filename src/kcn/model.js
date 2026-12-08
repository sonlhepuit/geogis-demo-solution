// Digital industrial park: lots, utilities, wastewater monitoring and an investor pipeline
// mirrored to Odoo CRM (simulated). Tenants, prices and measurements are invented demo data.
import { distanceM } from '../shared/map.js';

export const LOT_STATUS = {
  free: { label: 'Còn trống', color: '#2f9e6b' },
  nego: { label: 'Đang đàm phán', color: '#f2c14e' },
  reserved: { label: 'Đã giữ chỗ (MOU)', color: '#ff8c42' },
  leased: { label: 'Đã ký thuê', color: '#5b6ee1' },
  building: { label: 'Đang xây dựng', color: '#c56cf0' },
  operating: { label: 'Đang vận hành', color: '#8e9aab' },
};
export const SECTORS = ['Điện tử', 'Cơ khí chính xác', 'Linh kiện ô tô', 'Dược phẩm', 'Thực phẩm', 'Logistics', 'Bao bì', 'Dệt may'];
export const ZONE_SECTORS = [
  ['Điện tử', 'Cơ khí chính xác', 'Linh kiện ô tô'],
  ['Dược phẩm', 'Thực phẩm', 'Bao bì'],
  ['Logistics', 'Bao bì', 'Cơ khí chính xác'],
  ['Điện tử', 'Dệt may', 'Thực phẩm'],
];
export const STAGES = [
  { id: 'lead', label: 'Tiếp cận', odoo: 1 },
  { id: 'visit', label: 'Khảo sát thực địa', odoo: 2 },
  { id: 'quote', label: 'Báo giá', odoo: 3 },
  { id: 'mou', label: 'Giữ chỗ (MOU)', odoo: 4 },
  { id: 'contract', label: 'Ký hợp đồng', odoo: 5 },
];
export const WW = {
  // wastewater parameters at the treatment plant outlet, limits are illustrative permit values
  pH: { label: 'pH', unit: '', lo: 5.5, hi: 9, base: 7.2, dec: 1 },
  COD: { label: 'COD', unit: 'mg/l', hi: 150, base: 62, dec: 0 },
  BOD5: { label: 'BOD₅', unit: 'mg/l', hi: 50, base: 21, dec: 0 },
  TSS: { label: 'TSS', unit: 'mg/l', hi: 100, base: 38, dec: 0 },
  NH4: { label: 'Amoni', unit: 'mg/l', hi: 10, base: 3.1, dec: 1 },
  Q: { label: 'Lưu lượng', unit: 'm³/h', hi: 420, base: 260, dec: 0 },
};
const NAMES = ['Lumen', 'Orion', 'Kaito', 'Sora', 'Vela', 'Nexa', 'Terra', 'Aster', 'Polar', 'Helix', 'Mira', 'Cobalt', 'Zenit', 'Lotus', 'Hikari', 'Nova', 'Atlas', 'Kestrel'];
const COUNTRIES = ['Hàn Quốc', 'Nhật Bản', 'Singapore', 'Đài Loan', 'Việt Nam', 'Đức', 'Trung Quốc', 'Hoa Kỳ'];

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pip = ([x, y], ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

// Lots on a 110 m × 90 m grid inside OSM industrial land, away from roads.
export function generateLots(map, bbox) {
  const rand = rng(424242);
  const polys = [];
  for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'landuse' })) {
    if (f.properties.class !== 'industrial') continue;
    const g = f.geometry;
    const rings = g.type === 'Polygon' ? [g.coordinates[0]] : g.type === 'MultiPolygon' ? g.coordinates.map((p) => p[0]) : [];
    polys.push(...rings);
  }
  const roadPts = [];
  for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' })) {
    if (!['primary', 'secondary', 'tertiary', 'minor', 'service', 'trunk'].includes(f.properties.class)) continue;
    const parts = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
    for (const ln of parts) for (let i = 1; i < ln.length; i++) {
      const n = Math.max(1, Math.ceil(distanceM(ln[i - 1], ln[i]) / 20));
      for (let k = 0; k <= n; k++) roadPts.push([ln[i - 1][0] + ((ln[i][0] - ln[i - 1][0]) * k) / n, ln[i - 1][1] + ((ln[i][1] - ln[i - 1][1]) * k) / n]);
    }
  }
  const RC = 0.0005;
  const rgrid = new Map();
  for (const p of roadPts) {
    const k = `${Math.floor(p[0] / RC)}:${Math.floor(p[1] / RC)}`;
    if (!rgrid.has(k)) rgrid.set(k, []);
    rgrid.get(k).push(p);
  }
  const nearRoad = (p, d) => {
    const cx = Math.floor(p[0] / RC);
    const cy = Math.floor(p[1] / RC);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const q of rgrid.get(`${cx + dx}:${cy + dy}`) || []) if (distanceM(p, q) < d) return true;
    return false;
  };
  const lat0 = (bbox[1] + bbox[3]) / 2;
  const kx = 1 / (111320 * Math.cos((lat0 * Math.PI) / 180));
  const ky = 1 / 110540;
  const CW = 110;
  const CH = 90;
  const useAll = polys.length < 2;
  const cells = [];
  for (let x = bbox[0]; x < bbox[2]; x += CW * kx) {
    for (let y = bbox[1]; y < bbox[3]; y += CH * ky) {
      const c = [x + (CW * kx) / 2, y + (CH * ky) / 2];
      const inside = useAll ? rand() < 0.35 : polys.some((r) => pip(c, r));
      if (!inside || nearRoad(c, 32)) continue;
      cells.push({ x, y, c, i: Math.round((x - bbox[0]) / (CW * kx)), j: Math.round((y - bbox[1]) / (CH * ky)) });
    }
  }
  // merge neighbouring cells into lots of 1–3 cells
  const key = (i, j) => `${i}:${j}`;
  const free = new Map(cells.map((c) => [key(c.i, c.j), c]));
  const lots = [];
  const midX = (bbox[0] + bbox[2]) / 2;
  const midY = (bbox[1] + bbox[3]) / 2;
  for (const c of cells) {
    if (!free.has(key(c.i, c.j))) continue;
    free.delete(key(c.i, c.j));
    let w = 1;
    const want = rand() < 0.35 ? 1 : rand() < 0.6 ? 2 : 3;
    while (w < want && free.has(key(c.i + w, c.j))) {
      free.delete(key(c.i + w, c.j));
      w++;
    }
    const pad = 6;
    const x0 = c.x + pad * kx;
    const x1 = c.x + (w * CW - pad) * kx;
    const y0 = c.y + pad * ky;
    const y1 = c.y + (CH - pad) * ky;
    const center = [(x0 + x1) / 2, (y0 + y1) / 2];
    const zone = center[1] >= midY ? (center[0] < midX ? 0 : 1) : center[0] < midX ? 2 : 3;
    lots.push({ id: lots.length, ring: [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]], center, zone, areaHa: ((w * CW - 2 * pad) * (CH - 2 * pad)) / 10000 });
  }
  const zoneCount = [0, 0, 0, 0];
  lots.sort((a, b) => a.zone - b.zone || b.center[1] - a.center[1] || a.center[0] - b.center[0]);
  for (const l of lots) {
    l.id = lots.indexOf(l);
    l.code = `${'ABCD'[l.zone]}-${String(++zoneCount[l.zone]).padStart(2, '0')}`;
    const r = rand();
    l.status = r < 0.42 ? 'operating' : r < 0.5 ? 'building' : r < 0.58 ? 'leased' : r < 0.62 ? 'reserved' : r < 0.68 ? 'nego' : 'free';
    l.price = Math.round(95 + rand() * 45); // USD/m² for the remaining lease term
    l.powerKVA = Math.round((800 + rand() * 3200) / 100) * 100;
    l.waterM3 = Math.round(80 + rand() * 520);
    l.sectors = ZONE_SECTORS[l.zone];
    if (['operating', 'building', 'leased', 'reserved'].includes(l.status)) {
      const sector = l.sectors[Math.floor(rand() * l.sectors.length)];
      l.tenant = { name: `Công ty TNHH ${sector} ${NAMES[Math.floor(rand() * NAMES.length)]} (mô phỏng)`, country: COUNTRIES[Math.floor(rand() * COUNTRIES.length)], sector, staff: Math.round(80 + rand() * 1400) };
      l.height = 8 + rand() * 12;
    }
  }
  return { lots, polys };
}

export function seedDeals(lots, rand = rng(7)) {
  const deals = [];
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const nego = lots.filter((l) => l.status === 'nego' || l.status === 'reserved');
  let id = 1;
  for (const l of nego) {
    const sector = pick(l.sectors);
    deals.push({ id: id, odooId: 4100 + id++, investor: `${pick(NAMES)} ${sector} Group`, country: pick(COUNTRIES), sector, needHa: Math.max(0.5, Math.round(l.areaHa * 10) / 10), needKVA: Math.round(l.powerKVA * 0.8), stage: l.status === 'reserved' ? 'mou' : pick(['visit', 'quote']), lot: l.id, valueUSD: Math.round(l.areaHa * 10000 * l.price), next: pick(['Gửi báo giá', 'Đón đoàn khảo sát', 'Họp pháp lý', 'Chờ phản hồi']) });
  }
  for (let k = 0; k < 4; k++) {
    const sector = pick(SECTORS);
    const ha = Math.round((0.8 + rand() * 2.4) * 10) / 10;
    deals.push({ id: id, odooId: 4100 + id++, investor: `${pick(NAMES)} ${sector} Co.`, country: pick(COUNTRIES), sector, needHa: ha, needKVA: Math.round((1000 + rand() * 2000) / 100) * 100, stage: 'lead', lot: null, valueUSD: Math.round(ha * 10000 * 115), next: 'Gửi hồ sơ giới thiệu KCN' });
  }
  return deals;
}

export class Wastewater {
  constructor(tenants, rand = rng(11)) {
    this.rand = rand;
    this.t = 0;
    this.history = [];
    this.tenants = tenants; // operating lots with a discharge meter
    this.spike = null; // {lotId, until}
    this.values = {};
    this.meters = new Map(tenants.map((l) => [l.id, 0]));
    this.step();
  }
  step() {
    this.t++;
    const v = {};
    const daily = Math.sin((this.t / 60) * Math.PI * 2 * 0.4);
    for (const [k, p] of Object.entries(WW)) v[k] = p.base * (1 + 0.06 * daily + (this.rand() - 0.5) * 0.08);
    for (const l of this.tenants) this.meters.set(l.id, 40 + (this.rand() - 0.5) * 12 + (this.spike?.lotId === l.id ? 900 : 0));
    if (this.spike && this.t < this.spike.until) {
      const k = Math.min(1, (this.t - this.spike.start) / 6);
      v.COD *= 1 + 1.9 * k;
      v.BOD5 *= 1 + 1.6 * k;
      v.TSS *= 1 + 1.2 * k;
      v.pH = 7.2 - 2.1 * k;
    } else if (this.spike && this.t >= this.spike.until) this.spike = null;
    this.values = v;
    this.history.push({ t: this.t, ...v });
    if (this.history.length > 120) this.history.shift();
  }
  exceed(v = this.values) {
    return Object.entries(WW).filter(([k, p]) => (p.hi !== undefined && v[k] > p.hi) || (p.lo !== undefined && v[k] < p.lo)).map(([k]) => k);
  }
}
