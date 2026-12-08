// EV charging site selection: demand on a hexagon grid from OSM points of interest,
// drive-time catchments on the road graph, weighted scoring and a greedy coverage optimiser.
// Weights, prices and adoption figures are assumptions for the demo.
import { distanceM } from '../shared/map.js';

export const POI_WEIGHT = {
  parking: 5, motorcycle_parking: 1.5, fuel: 3,
  grocery: 3, shop: 1.2, clothing_store: 1, mall: 6,
  restaurant: 1, cafe: 1, fast_food: 1, bar: 0.8,
  lodging: 3, office: 2.5, bank: 1, atm: 0.3,
  hospital: 2.5, college: 1.5, school: 0.5, attraction: 2, cinema: 2, sports_centre: 1.5,
};
export const SITE_TYPES = {
  parking: { label: 'Bãi đỗ xe', bonus: 1, color: '#22c3e6' },
  fuel: { label: 'Cây xăng', bonus: 0.85, color: '#f2c14e' },
  grocery: { label: 'Siêu thị / TTTM', bonus: 0.9, color: '#c56cf0' },
  lodging: { label: 'Khách sạn', bonus: 0.7, color: '#7fb6ff' },
  office: { label: 'Tòa văn phòng', bonus: 0.75, color: '#9be15d' },
};
export const BANDS = [
  { max: 5, color: '#35e08f', label: '≤ 5 phút' },
  { max: 10, color: '#f2c14e', label: '5–10 phút' },
  { max: 15, color: '#ff8c42', label: '10–15 phút' },
];
export const SPEED_M_MIN = 300; // ~18 km/h in city traffic

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// flat-top hexagons of radius r metres covering bbox
export function hexGrid(bbox, r) {
  const lat0 = (bbox[1] + bbox[3]) / 2;
  const kx = 1 / (111320 * Math.cos((lat0 * Math.PI) / 180));
  const ky = 1 / 110540;
  const w = 1.5 * r;
  const h = Math.sqrt(3) * r;
  const W = (bbox[2] - bbox[0]) / kx;
  const H = (bbox[3] - bbox[1]) / ky;
  const cells = [];
  for (let i = 0; i * w <= W + w; i++) {
    for (let j = 0; j * h <= H + h; j++) {
      const cx = i * w;
      const cy = j * h + (i % 2 ? h / 2 : 0);
      const center = [bbox[0] + cx * kx, bbox[1] + cy * ky];
      const ring = [];
      for (let k = 0; k <= 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        ring.push([center[0] + Math.cos(a) * r * kx, center[1] + Math.sin(a) * r * ky]);
      }
      cells.push({ id: cells.length, center, ring, demand: 0, pois: 0, bld: 0 });
    }
  }
  const cellAt = ([x, y]) => {
    const px = (x - bbox[0]) / kx;
    const py = (y - bbox[1]) / ky;
    let best = null;
    const i0 = Math.round(px / w);
    for (let i = i0 - 1; i <= i0 + 1; i++) {
      const j0 = Math.round((py - (i % 2 ? h / 2 : 0)) / h);
      for (let j = j0 - 1; j <= j0 + 1; j++) {
        if (i < 0 || j < 0) continue;
        const nJ = Math.floor((H + h) / h) + 1;
        const c = cells[i * nJ + j];
        if (!c) continue;
        const d = Math.hypot((c.center[0] - x) / kx, (c.center[1] - y) / ky);
        if (!best || d < best.d) best = { c, d };
      }
    }
    return best && best.d <= r * 1.01 ? best.c : null;
  };
  return { cells, cellAt };
}

export class EVModel {
  constructor({ cells, candidates, existing, router }) {
    this.cells = cells;
    this.candidates = candidates;
    this.existing = existing;
    this.router = router;
    this.weights = { demand: 1, competition: 0.7, grid: 0.5, type: 0.4 };
    this.adoption = 1; // EV share multiplier vs today
    this.catchMin = 5;
    this.k = 8;
    this.chosen = [];
    this.fin = { sessionsPerDemand: 0.016, kwh: 24, price: 3800, cost: 2600, chargers: 4, capex: 450000000, opex: 6000000 };
    const rand = rng(99);
    for (const c of candidates) c.grid = 0.35 + rand() * 0.65; // spare transformer capacity (simulated)
  }

  // nodes reached within `min` minutes from a point
  catchment(p, min) {
    const { dist } = this.router.reach(p, min * SPEED_M_MIN);
    return dist;
  }
  // which hex cells are inside a catchment (by their nearest road node)
  cellsIn(dist) {
    const set = new Set();
    for (const c of this.cells) if (c.node !== undefined && dist.has(c.node)) set.add(c.id);
    return set;
  }
  prepare(progress) {
    for (const c of this.cells) c.node = this.router.nearestNode(c.center);
    const all = [...this.candidates, ...this.existing];
    all.forEach((s, i) => {
      s.catch5 = this.cellsIn(this.catchment(s.coord, this.catchMin));
      if (progress && i % 10 === 0) progress(i / all.length);
    });
  }
  covered(sites) {
    const set = new Set();
    for (const s of sites) for (const id of s.catch5) set.add(id);
    return set;
  }
  demandOf(set) {
    let d = 0;
    for (const id of set) d += this.cells[id].demand;
    return d * this.adoption;
  }
  totalDemand() {
    return this.cells.reduce((a, c) => a + c.demand, 0) * this.adoption;
  }
  // score 0..100 with explainable parts
  score(s, baseCovered = this.covered(this.existing)) {
    const tot = this.totalDemand() || 1;
    let dem = 0;
    let comp = 0;
    for (const id of s.catch5) {
      const d = this.cells[id].demand * this.adoption;
      dem += d;
      if (baseCovered.has(id)) comp += d;
    }
    const demand = Math.min(1, (dem / tot) * 9);
    const competition = dem ? comp / dem : 0;
    const type = SITE_TYPES[s.kind]?.bonus ?? 0.6;
    const w = this.weights;
    const raw = w.demand * demand - w.competition * competition * demand + w.grid * s.grid * 0.6 + w.type * type * 0.6;
    const max = w.demand + w.grid * 0.6 + w.type * 0.6 || 1;
    return { total: Math.max(0, Math.min(100, (raw / max) * 100)), parts: { demand, competition, grid: s.grid, type }, dem, newDem: dem - comp };
  }
  rankAll() {
    const base = this.covered(this.existing);
    for (const s of this.candidates) Object.assign(s, { sc: this.score(s, base) });
    return [...this.candidates].sort((a, b) => b.sc.total - a.sc.total);
  }
  // greedy maximum coverage with the scoring as tie-breaker
  optimise(k = this.k) {
    const covered = this.covered(this.existing);
    const chosen = [];
    const pool = [...this.candidates];
    for (let n = 0; n < k && pool.length; n++) {
      let best = null;
      for (const s of pool) {
        if (chosen.some((c) => distanceM(c.coord, s.coord) < 600)) continue;
        let gain = 0;
        for (const id of s.catch5) if (!covered.has(id)) gain += this.cells[id].demand;
        const sc = this.score(s, covered).total;
        const value = gain * this.adoption * (0.6 + 0.4 * (sc / 100)) * (0.7 + 0.3 * s.grid);
        if (!best || value > best.value) best = { s, value, gain };
      }
      if (!best || best.gain <= 0) break;
      for (const id of best.s.catch5) covered.add(id);
      chosen.push(best.s);
      pool.splice(pool.indexOf(best.s), 1);
    }
    this.chosen = chosen;
    return chosen;
  }
  finance(s) {
    const f = this.fin;
    const sessions = Math.min(f.chargers * 16, s.sc.newDem * f.sessionsPerDemand * this.adoption + s.sc.dem * 0.004 * this.adoption + 6);
    const kwhDay = sessions * f.kwh;
    const margin = kwhDay * (f.price - f.cost) * 365 - f.opex * 12;
    const capex = f.capex * f.chargers;
    return { sessions, kwhDay, util: kwhDay / (f.chargers * 60 * 24), revenue: kwhDay * f.price * 365, margin, capex, payback: margin > 0 ? capex / margin : Infinity };
  }
}
