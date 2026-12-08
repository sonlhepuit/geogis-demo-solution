// Urban tree inventory and storm-risk simulation. Trees are generated along OSM streets;
// species mix, sizes, health and storm behaviour are synthetic demo data.
import { distanceM } from '../shared/map.js';
import { cumulative, along } from '../lighting/routing.js';

export const SPECIES = {
  xacu: { name: 'Xà cừ', brittle: 0.9, h: [18, 28], dbh: [60, 120], color: '#3f8f4f' },
  sua: { name: 'Hoa sữa', brittle: 0.85, h: [12, 20], dbh: [35, 70], color: '#5aa35f' },
  phuong: { name: 'Phượng vĩ', brittle: 0.75, h: [10, 16], dbh: [35, 70], color: '#5fae4a' },
  bangso: { name: 'Bàng', brittle: 0.5, h: [10, 16], dbh: [35, 60], color: '#4c9d58' },
  sau: { name: 'Sấu', brittle: 0.3, h: [15, 24], dbh: [45, 90], color: '#2f7d45' },
  bangLang: { name: 'Bằng lăng', brittle: 0.25, h: [8, 14], dbh: [20, 40], color: '#6aa86a' },
  longnao: { name: 'Long não', brittle: 0.35, h: [12, 20], dbh: [40, 80], color: '#367f4c' },
  muong: { name: 'Muồng hoàng yến', brittle: 0.45, h: [8, 12], dbh: [20, 35], color: '#7fb35a' },
  lim: { name: 'Lim xẹt', brittle: 0.4, h: [10, 18], dbh: [30, 60], color: '#4f9454' },
  dieptay: { name: 'Điệp tây (Muồng ngủ)', brittle: 0.8, h: [12, 20], dbh: [45, 90], color: '#55a352' },
};
const MIX = ['sau', 'sau', 'xacu', 'xacu', 'sua', 'bangLang', 'bangLang', 'phuong', 'longnao', 'bangso', 'muong', 'lim', 'dieptay'];
export const HEALTH = [
  { id: 0, label: 'Tốt', f: 0 },
  { id: 1, label: 'Khá', f: 0.08 },
  { id: 2, label: 'Yếu, sâu bệnh', f: 0.22 },
  { id: 3, label: 'Mục thân / rỗng ruột', f: 0.4 },
];
export const RISK = [
  { id: 0, label: 'Thấp', min: 0, color: '#2f9e6b' },
  { id: 1, label: 'Trung bình', min: 0.35, color: '#f2c14e' },
  { id: 2, label: 'Cao', min: 0.58, color: '#ff8c42' },
  { id: 3, label: 'Rất cao', min: 0.78, color: '#ff3b3b' },
];
export const riskLevel = (r) => (r >= 0.78 ? 3 : r >= 0.58 ? 2 : r >= 0.35 ? 1 : 0);
// Beaufort level → m/s (upper bound, rounded)
export const BEAUFORT = { 0: 0, 5: 10.7, 6: 13.8, 7: 17.1, 8: 20.7, 9: 24.4, 10: 28.4, 11: 32.6, 12: 36.9, 13: 41.4, 14: 46.1 };
export const hhmm = (t) => {
  const m = ((Math.floor(t) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const SPEED = 220; // m per simulated minute for crews (traffic after a storm)

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class TreeModel {
  constructor({ trees, router, depot, teams }) {
    this.trees = trees;
    this.byId = new Map(trees.map((t) => [t.id, t]));
    this.router = router;
    this.depot = depot;
    this.t = 9 * 60;
    this.speed = 60;
    this.running = false;
    this.wind = 3; // Beaufort
    this.storm = null; // {start, peak, end, max}
    this.events = [];
    this.listeners = {};
    this.jobs = [];
    this.jobSeq = 1;
    this.rand = rng(77);
    this.crews = teams.map((x, i) => ({ ...x, id: i + 1, pos: [depot[0] + i * 0.00005, depot[1]], status: 'idle', trip: null, job: null, queue: [] }));
    for (const t of trees) t.risk = this.baseRisk(t);
  }
  on(ev, fn) {
    (this.listeners[ev] ||= []).push(fn);
  }
  emit(ev, d) {
    (this.listeners[ev] || []).forEach((f) => f(d));
  }
  log(text, kind = 'info') {
    this.events.unshift({ t: this.t, text, kind });
    if (this.events.length > 200) this.events.pop();
  }

  // Static vulnerability 0..1 (no wind): species, size, lean, health, crown, maintenance.
  vulnerability(t) {
    const sp = SPECIES[t.species];
    const size = Math.min(1, Math.max(0, (t.height - 8) / 20));
    const lean = Math.min(1, t.tilt / 15);
    const crown = t.pruned ? 0.2 : t.crown;
    const v = 0.28 * sp.brittle + 0.16 * size + 0.2 * lean + HEALTH[t.health].f * 1.1 + 0.12 * crown + (t.roots ? 0.1 : 0);
    // crown reduction + deadwood removal cuts wind load substantially
    return Math.min(1, t.pruned ? v * 0.62 : v);
  }
  // Risk under a given wind (Beaufort). Reference storm used for planning is level 10.
  riskAt(t, bf) {
    const w = Math.max(0, (bf - 5) / 7); // 0 at Bf5, 1 at Bf12
    return Math.min(1, Math.max(0, (this.vulnerability(t) - 0.2) * (0.6 + 1.25 * w)));
  }
  baseRisk(t) {
    return this.riskAt(t, 10);
  }
  refreshRisk() {
    for (const t of this.trees) t.risk = this.baseRisk(t);
  }

  // ---------- storm ----------
  startStorm(maxBf, label) {
    this.storm = { start: this.t, peak: this.t + 90, end: this.t + 240, max: maxBf, label };
    this.log(`Kịch bản: ${label} (gió mạnh cấp ${maxBf}).`, 'scenario');
    this.emit('storm');
  }
  windAt(t = this.t) {
    const s = this.storm;
    if (!s || t < s.start || t > s.end) return this.storm && t > this.storm.end ? 3 : this.wind;
    const up = t <= s.peak ? (t - s.start) / (s.peak - s.start) : 1 - (t - s.peak) / (s.end - s.peak);
    return 3 + (s.max - 3) * Math.max(0, Math.min(1, up));
  }
  step(dt) {
    const bf = this.windAt();
    if (bf >= 7) {
      for (const t of this.trees) {
        if (t.fallen) continue;
        const r = this.riskAt(t, bf);
        // hazard per minute rises steeply with risk and wind
        const p = (dt / 60) * Math.pow(r, 4) * 0.55 * ((bf - 6) / 6);
        if (this.rand() < p) this.fall(t);
      }
    }
    this.t += dt;
    this.moveCrews(dt);
  }
  fall(t) {
    t.fallen = { at: this.t, blocking: t.side === 'road' || this.rand() < 0.6 };
    t.history.unshift({ at: this.t, kind: 'Sự cố', note: `Đổ trong gió cấp ${Math.round(this.windAt())}${t.fallen.blocking ? ', chắn đường' : ''}` });
    const job = this.createJob(t, 'Thu dọn cây đổ', t.fallen.blocking ? 'Khẩn' : 'Cao');
    this.log(`Cây đổ: ${SPECIES[t.species].name} ${t.code} trên ${t.road}${t.fallen.blocking ? ', chắn đường' : ''}.`, 'fall');
    this.emit('fall', { tree: t, job });
  }
  tick(realSeconds) {
    let dt = (this.speed * realSeconds) / 60;
    while (dt > 0) {
      const d = Math.min(dt, 2);
      this.step(d);
      dt -= d;
    }
    this.emit('tick');
  }
  start() {
    if (this.running) return;
    this.running = true;
    let last = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      this.tick(Math.min(1, (now - last) / 1000));
      last = now;
    }, 250);
  }
  stop() {
    this.running = false;
    clearInterval(this.timer);
  }

  // ---------- jobs & crews ----------
  createJob(tree, kind, priority) {
    const job = { id: this.jobSeq, code: `CX-${String(this.jobSeq++).padStart(4, '0')}`, tree: tree.id, kind, priority, status: 'new', created: this.t, crew: null };
    this.jobs.unshift(job);
    return job;
  }
  blockers() {
    return this.trees.filter((t) => t.fallen?.blocking && !t.cleared);
  }
  route(from, to) {
    // avoid streets blocked by fallen trees (except at the destination itself)
    const bl = this.blockers();
    const blocked = (a, b) => {
      const mx = (a[0] + b[0]) / 2;
      const my = (a[1] + b[1]) / 2;
      for (const t of bl) if (Math.abs(t.coord[0] - mx) < 0.0003 && Math.abs(t.coord[1] - my) < 0.0003 && distanceM(t.coord, [mx, my]) < 18) return true;
      return false;
    };
    const r = bl.length ? this.router.route(from, to, { cost: (a, b, w) => (distanceM(b, to) > 25 && blocked(a, b) ? Infinity : w) }) : this.router.route(from, to);
    return r || this.router.route(from, to);
  }
  // Expected number of trees that would fall in a storm reaching `maxBf`, given current state.
  expectedFalls(maxBf) {
    let total = 0;
    const steps = [];
    for (let k = 0; k <= 240; k += 4) {
      const up = k <= 90 ? k / 90 : 1 - (k - 90) / 150;
      steps.push(3 + (maxBf - 3) * Math.max(0, Math.min(1, up)));
    }
    for (const t of this.trees) {
      if (t.fallen) continue;
      let h = 0;
      for (const bf of steps) if (bf >= 7) h += (4 / 60) * Math.pow(this.riskAt(t, bf), 4) * 0.55 * ((bf - 6) / 6);
      total += 1 - Math.exp(-h);
    }
    return total;
  }
  assign(job, crewId) {
    const c = this.crews.find((x) => x.id === crewId);
    job.crew = crewId;
    job.status = 'assigned';
    c.queue.push(job.id);
    if (c.status === 'idle') this.nextJob(c);
  }
  autoAssign(job) {
    const tree = this.byId.get(job.tree);
    const kind = job.kind === 'Cắt tỉa' ? 'prune' : 'clear';
    const pool = this.crews.filter((c) => c.kind === kind || c.kind === 'both');
    const c = pool.sort((a, b) => a.queue.length - b.queue.length || distanceM(a.pos, tree.coord) - distanceM(b.pos, tree.coord))[0];
    if (c) this.assign(job, c.id);
  }
  nextJob(c) {
    // drop queued ids whose job no longer exists or is already finished
    c.queue = c.queue.filter((id) => this.jobs.some((j) => j.id === id && j.status !== 'done'));
    if (!c.queue.length) {
      c.status = 'idle';
      c.job = null;
      return;
    }
    // nearest queued job first
    c.queue.sort((a, b) => {
      const pa = { 'Khẩn': 0, Cao: 1, 'Thường': 2 };
      const ja = this.jobs.find((j) => j.id === a);
      const jb = this.jobs.find((j) => j.id === b);
      return pa[ja.priority] - pa[jb.priority] || distanceM(c.pos, this.byId.get(ja.tree).coord) - distanceM(c.pos, this.byId.get(jb.tree).coord);
    });
    const qid = c.queue.shift();
    const job = this.jobs.find((j) => j.id === qid);
    if (!job) return this.nextJob(c);
    const tree = this.byId.get(job.tree);
    const r = this.route(c.pos, tree.coord);
    c.trip = { coords: r.coords, cum: cumulative(r.coords), length: r.length, start: this.t };
    c.status = 'enroute';
    c.job = job.id;
    job.status = 'enroute';
  }
  moveCrews(dt) {
    for (const c of this.crews) {
      if (c.status === 'enroute') {
        const d = (this.t + dt - c.trip.start) * SPEED;
        c.pos = along(c.trip.coords, c.trip.cum, d);
        if (d >= c.trip.length) {
          c.status = 'working';
          c.workUntil = this.t + (this.jobs.find((j) => j.id === c.job).kind === 'Cắt tỉa' ? 25 : 40);
          c.trip = null;
          this.jobs.find((j) => j.id === c.job).status = 'working';
        }
      } else if (c.status === 'working' && this.t >= c.workUntil) {
        const job = this.jobs.find((j) => j.id === c.job);
        const tree = this.byId.get(job.tree);
        job.status = 'done';
        job.closed = this.t;
        if (job.kind === 'Cắt tỉa') {
          tree.pruned = true;
          tree.lastPrune = this.t;
          tree.history.unshift({ at: this.t, kind: 'Cắt tỉa', note: `Cắt tỉa giảm tán bởi ${c.name}` });
          tree.risk = this.baseRisk(tree);
        } else {
          tree.cleared = true;
          tree.history.unshift({ at: this.t, kind: 'Thu dọn', note: `Cắt khúc, thu dọn, thông đường bởi ${c.name}` });
          this.log(`${c.name} đã thu dọn ${tree.code}, thông đường ${tree.road}.`, 'done');
        }
        this.emit('jobdone', { job, tree });
        this.nextJob(c);
      }
    }
  }

  // Pre-storm pruning plan: highest-risk trees first, within a budget.
  planPruning(maxTrees) {
    const cand = this.trees.filter((t) => !t.pruned && !t.fallen && riskLevel(t.risk) >= 2).sort((a, b) => b.risk - a.risk).slice(0, maxTrees);
    for (const t of cand) {
      const job = this.createJob(t, 'Cắt tỉa', 'Thường');
      this.autoAssign(job);
    }
    this.log(`Lập kế hoạch cắt tỉa trước bão: ${cand.length} cây nguy cơ cao nhất.`, 'plan');
    return cand;
  }
  instantPrune(list) {
    for (const t of list) {
      t.pruned = true;
      t.lastPrune = this.t;
      t.history.unshift({ at: this.t, kind: 'Cắt tỉa', note: 'Cắt tỉa giảm tán (theo kế hoạch trước bão)' });
      t.risk = this.baseRisk(t);
    }
    for (const j of this.jobs) if (j.kind === 'Cắt tỉa' && j.status !== 'done') j.status = 'done';
    for (const c of this.crews) {
      if (c.kind === 'prune' || c.kind === 'both') {
        c.queue = [];
        c.status = 'idle';
        c.trip = null;
        c.job = null;
      }
    }
  }
  stats() {
    const lv = [0, 0, 0, 0];
    let fallen = 0, blocking = 0, cleared = 0, pruned = 0;
    for (const t of this.trees) {
      if (t.fallen) {
        fallen++;
        if (t.fallen.blocking && !t.cleared) blocking++;
        if (t.cleared) cleared++;
        continue;
      }
      lv[riskLevel(t.risk)]++;
      if (t.pruned) pruned++;
    }
    return { total: this.trees.length, lv, fallen, blocking, cleared, pruned, wind: this.windAt(), openJobs: this.jobs.filter((j) => j.status !== 'done').length };
  }
}

// Generates street trees along the OSM road network inside a bbox.
export function generateTrees(map, bbox, nameAt) {
  const rand = rng(20261208);
  const lines = (g) => (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []);
  const inBox = ([x, y]) => x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3];
  const SPACING = { primary: 14, secondary: 14, tertiary: 16, minor: 22, trunk: 16 };
  const trees = [];
  const grid = new Map();
  const CELL = 0.0001;
  const near = (p) => {
    const cx = Math.floor(p[0] / CELL);
    const cy = Math.floor(p[1] / CELL);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const q of grid.get(`${cx + dx}:${cy + dy}`) || []) if (distanceM(p, q) < 9) return true;
    return false;
  };
  const kx = 1 / (111320 * Math.cos((((bbox[1] + bbox[3]) / 2) * Math.PI) / 180));
  const ky = 1 / 110540;
  const feats = map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' }).filter((f) => SPACING[f.properties.class]);
  feats.sort((a, b) => (SPACING[a.properties.class] - SPACING[b.properties.class]) || 0);
  for (const f of feats) {
    const sp = SPACING[f.properties.class];
    const offset = f.properties.class === 'minor' ? 5.5 : 9;
    for (const ln of lines(f.geometry)) {
      let carry = sp / 2;
      for (let i = 1; i < ln.length; i++) {
        const a = ln[i - 1];
        const b = ln[i];
        const len = distanceM(a, b);
        if (!len) continue;
        const ux = (b[0] - a[0]) / kx / len;
        const uy = (b[1] - a[1]) / ky / len;
        let d = carry;
        while (d <= len) {
          const t = d / len;
          const base = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          for (const side of [-1, 1]) {
            const p = [base[0] - uy * offset * side * kx, base[1] + ux * offset * side * ky];
            if (!inBox(p) || near(p) || rand() < 0.12) continue;
            const k = `${Math.floor(p[0] / CELL)}:${Math.floor(p[1] / CELL)}`;
            if (!grid.has(k)) grid.set(k, []);
            grid.get(k).push(p);
            trees.push({ coord: p, cls: f.properties.class, along: base });
          }
          d += sp;
        }
        carry = d - len;
      }
    }
    if (trees.length > 4500) break;
  }
  trees.sort((a, b) => b.coord[1] - a.coord[1] || a.coord[0] - b.coord[0]);
  return trees.map((t, i) => {
    const species = MIX[Math.floor(rand() * MIX.length)];
    const S = SPECIES[species];
    const age = 8 + Math.floor(rand() * 60);
    const ageF = Math.min(1, age / 60);
    const height = Math.round((S.h[0] + (S.h[1] - S.h[0]) * (0.35 + 0.65 * ageF) * (0.8 + rand() * 0.3)) * 10) / 10;
    const dbh = Math.round(S.dbh[0] + (S.dbh[1] - S.dbh[0]) * ageF * (0.8 + rand() * 0.3));
    const hr = rand();
    const health = hr < 0.62 ? 0 : hr < 0.84 ? 1 : hr < 0.95 ? 2 : 3;
    const lastPruneDays = Math.floor(rand() * 900);
    return {
      id: i,
      code: `CX-${String(i + 1).padStart(5, '0')}`,
      coord: t.coord,
      road: nameAt(t.along) || 'Phố nội bộ',
      side: t.cls === 'minor' ? 'road' : 'sidewalk',
      species,
      age,
      height,
      dbh,
      crown: Math.min(1, 0.3 + rand() * 0.5 + (lastPruneDays > 540 ? 0.2 : 0)),
      tilt: Math.round((rand() < 0.88 ? rand() * 4 : 5 + rand() * 12) * 10) / 10,
      health,
      roots: rand() < 0.1,
      lastPruneDays,
      pruned: false,
      fallen: null,
      cleared: false,
      history: lastPruneDays < 365 ? [{ at: null, kind: 'Cắt tỉa', note: `Cắt tỉa định kỳ cách đây ${Math.round(lastPruneDays / 30)} tháng` }] : [],
    };
  });
}
