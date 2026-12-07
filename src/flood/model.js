// Simplified urban flood model for the demo. A basin storage S (mm) grows with rain and
// shrinks with sewer + pump capacity; S is turned into a water level by flooding the lowest
// share of the terrain first ("bathtub" approach on a 30 m open DEM). Not a hydraulic model.
import { distanceM } from '../shared/map.js';
import { cumulative, along } from '../lighting/routing.js';

export const LEVELS = [
  { id: 0, label: 'Khô ráo', min: 0, color: '#2f9e6b' },
  { id: 1, label: 'Đọng nước', min: 0.05, color: '#7fd1ff' },
  { id: 2, label: 'Cảnh báo (≥ 15 cm)', min: 0.15, color: '#f2c14e' },
  { id: 3, label: 'Nguy hiểm (≥ 30 cm)', min: 0.3, color: '#ff8c42' },
  { id: 4, label: 'Cấm đường (≥ 50 cm)', min: 0.5, color: '#ff3b3b' },
];
export const levelOf = (d) => (d >= 0.5 ? 4 : d >= 0.3 ? 3 : d >= 0.15 ? 2 : d >= 0.05 ? 1 : 0);
export const hhmm = (t) => {
  const m = ((Math.floor(t) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

// Height of the water level above the ground (m, on a coarse DEM) → street water depth that rises
// quickly at first and saturates, so a 30 m DEM still gives plausible depths.
export const depthFromDiff = (diff) => (diff <= 0 ? 0 : 0.62 * (1 - Math.exp(-diff / 2.6)));
const MAX_DEPTH = 1.2;
const BASE_DRAIN = 22; // mm/h, sewer network
const RUNOFF = 0.85;
const SPEED = 250; // m per simulated minute for response teams

export class FloodModel {
  constructor({ dem, q, segments, hotspots, pumps, grid, cellHa, router, depot }) {
    Object.assign(this, { dem, q, segments, hotspots, pumps, grid, cellHa, router, depot });
    this.t = 14 * 60;
    this.speed = 120;
    this.running = false;
    this.S = 0;
    this.rain = []; // [{from, to, mmh}]
    this.manualRain = null;
    this.history = [];
    this.alarms = new Map();
    this.events = [];
    this.listeners = {};
    this.closures = new Set(); // hotspot ids with roads closed
    this.rules = [
      { id: 'pump', name: 'Mưa > 50 mm/h → bật toàn bộ trạm bơm, báo trực ban', enabled: true },
      { id: 'dispatch', name: 'Điểm ngập ≥ 30 cm → điều xe bơm gần nhất theo đường an toàn', enabled: true },
      { id: 'citizen', name: 'Điểm ngập ≥ 30 cm → cảnh báo người dân bán kính 500 m (Zalo/SMS)', enabled: true },
      { id: 'close', name: 'Điểm ngập ≥ 50 cm → yêu cầu CSGT phân luồng, cấm đường', enabled: true },
    ];
    this.teams = [
      { id: 1, name: 'Xe bơm lưu động 01', kind: 'pump', icon: '🚒' },
      { id: 2, name: 'Xe bơm lưu động 02', kind: 'pump', icon: '🚒' },
      { id: 3, name: 'Tổ CSGT phân luồng', kind: 'traffic', icon: '🚓' },
      { id: 4, name: 'Đội cứu hộ', kind: 'rescue', icon: '🚑' },
    ].map((x, i) => ({ ...x, pos: [depot[0] + i * 0.00006, depot[1]], status: 'idle', trip: null, target: null }));
    this.warned = new Set();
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
    this.emit('log', this.events[0]);
  }

  // ---------- rain & drainage ----------
  rainAt(t = this.t) {
    if (this.manualRain !== null) return this.manualRain;
    let r = 0;
    for (const p of this.rain) if (t >= p.from && t < p.to) r = Math.max(r, p.mmh);
    return r;
  }
  drainage() {
    let d = BASE_DRAIN;
    for (const p of this.pumps) if (p.status === 'on') d += p.capacity;
    return d;
  }
  fraction(S = this.S) {
    return 0.28 * (1 - Math.exp(-S / 80));
  }
  level(S = this.S) {
    const f = this.fraction(S);
    return f <= 0.0005 ? -Infinity : this.q(f);
  }
  depthAt(lon, lat, L = this.L) {
    if (!Number.isFinite(L)) return 0;
    return Math.min(MAX_DEPTH, depthFromDiff(L - this.dem.at(lon, lat)));
  }
  hotspotDepth(h, L = this.L) {
    let d = Number.isFinite(L) ? depthFromDiff(L - h.elev) : 0;
    if (h.blocked && this.S > 3) d += 0.18 + Math.min(0.25, this.S / 300);
    if (h.pumping) d *= 0.4;
    return Math.min(MAX_DEPTH, d);
  }

  step(dt) {
    const r = this.rainAt();
    const inflow = r * RUNOFF;
    const out = this.drainage();
    this.S = Math.max(0, this.S + ((inflow - out) * dt) / 60);
    this.t += dt;
    this.moveTeams(dt);
  }
  tick(realSeconds) {
    let dt = (this.speed * realSeconds) / 60;
    while (dt > 0) {
      const d = Math.min(dt, 2);
      this.step(d);
      dt -= d;
    }
    this.evaluate();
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

  // ---------- state evaluation, alarms, rules ----------
  evaluate() {
    this.L = this.level();
    const r = this.rainAt();
    if (r > 50 && this.rule('pump')) {
      const off = this.pumps.filter((p) => p.status === 'off');
      if (off.length) {
        off.forEach((p) => (p.status = 'on'));
        this.log(`Luật: mưa ${Math.round(r)} mm/h → bật ${off.length} trạm bơm, đã báo trực ban (mô phỏng).`, 'rule');
      }
    }
    for (const h of this.hotspots) {
      const d = this.hotspotDepth(h);
      h.depth = d;
      const lv = levelOf(d);
      const prev = h.level ?? 0;
      h.level = lv;
      if (lv >= 2 && lv > prev) this.raise(h, lv);
      if (lv < 2 && this.alarms.has(h.id)) {
        this.alarms.delete(h.id);
        this.log(`${h.name}: nước đã rút dưới 15 cm.`, 'clear');
        this.emit('cleared', h);
      }
      if (lv >= 3 && this.rule('dispatch') && !h.pumping && !this.teams.some((t) => t.target === h.id && t.kind === 'pump')) {
        const team = this.nearestFree('pump', h);
        if (team) this.dispatch(team.id, h.id, 'Luật tự động');
      }
      if (lv >= 3 && this.rule('citizen') && !this.warned.has(h.id)) {
        this.warned.add(h.id);
        this.log(`Luật: gửi cảnh báo ngập tại ${h.road} tới người dân trong bán kính 500 m (Zalo/SMS mô phỏng).`, 'rule');
      }
      if (lv >= 4 && this.rule('close') && !this.closures.has(h.id)) {
        const team = this.nearestFree('traffic', h);
        if (team) this.dispatch(team.id, h.id, 'Luật tự động');
        else this.closeRoad(h.id, 'Lệnh từ trung tâm');
      }
    }
    // roads
    for (const s of this.segments) {
      const d = this.depthAt(s.mid[0], s.mid[1]);
      s.depth = d;
      s.level = levelOf(d);
    }
    if (this.history.length === 0 || this.t - this.history[this.history.length - 1].t >= 5) {
      this.history.push({ t: this.t, rain: r, max: Math.max(0, ...this.hotspots.map((h) => h.depth)), S: this.S });
      if (this.history.length > 72) this.history.shift();
    }
  }
  rule(id) {
    return this.rules.find((r) => r.id === id)?.enabled;
  }
  raise(h, lv) {
    const label = lv >= 4 ? 'Ngập sâu, cần cấm đường' : lv >= 3 ? 'Ngập nguy hiểm' : 'Cảnh báo ngập';
    const a = { id: h.id, hotspot: h, level: lv, label, t: this.t, ack: false };
    this.alarms.set(h.id, a);
    this.log(`${label} tại ${h.road}: ${Math.round(h.depth * 100)} cm.`, 'alarm');
    this.emit('alarm', a);
  }

  // ---------- response teams ----------
  nearestFree(kind, h) {
    const free = this.teams.filter((t) => t.kind === kind && t.status === 'idle');
    return free.sort((a, b) => distanceM(a.pos, h.coord) - distanceM(b.pos, h.coord))[0];
  }
  safeCost() {
    return (a, b, w) => {
      const d = this.depthAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      if (d >= 0.3) return Infinity;
      if (d >= 0.15) return w * 4;
      return w;
    };
  }
  safeRoute(from, to) {
    return this.router.route(from, to, { cost: this.safeCost() });
  }
  dispatch(teamId, hotspotId, by = 'Điều phối viên') {
    const team = this.teams.find((t) => t.id === teamId);
    const h = this.hotspots.find((x) => x.id === hotspotId);
    let r = this.safeRoute(team.pos, h.coord);
    let note = 'đường an toàn, tránh đoạn ngập ≥ 30 cm';
    if (!r) {
      r = this.router.route(team.pos, h.coord);
      note = 'không có đường khô hoàn toàn, đi đường ngắn nhất';
    }
    team.trip = { coords: r.coords, cum: cumulative(r.coords), length: r.length, start: this.t };
    team.status = 'enroute';
    team.target = h.id;
    this.log(`${by}: ${team.name} tới ${h.road} (${(r.length / 1000).toFixed(1)} km, ~${Math.max(1, Math.round(r.length / SPEED))} phút, ${note}).`, 'dispatch');
    this.emit('dispatch', { team, h, r });
  }
  moveTeams(dt) {
    for (const team of this.teams) {
      if (team.status !== 'enroute') continue;
      const d = (this.t + dt - team.trip.start) * SPEED;
      team.pos = along(team.trip.coords, team.trip.cum, d);
      if (d >= team.trip.length) {
        team.status = 'onsite';
        team.trip = null;
        const h = this.hotspots.find((x) => x.id === team.target);
        if (team.kind === 'pump') {
          h.pumping = true;
          this.log(`${team.name} đã tới ${h.road}, bắt đầu bơm hút cục bộ.`, 'dispatch');
        } else if (team.kind === 'traffic') {
          this.closeRoad(h.id, team.name);
        } else {
          this.log(`${team.name} đã tới ${h.road}, hỗ trợ người và phương tiện.`, 'dispatch');
        }
        this.emit('arrived', { team, h });
      }
    }
  }
  recall(teamId) {
    const team = this.teams.find((t) => t.id === teamId);
    const h = this.hotspots.find((x) => x.id === team.target);
    if (h && team.kind === 'pump') h.pumping = false;
    team.status = 'idle';
    team.trip = null;
    team.target = null;
    this.log(`${team.name} hoàn thành, sẵn sàng nhận nhiệm vụ.`, 'dispatch');
  }
  closeRoad(hid, by) {
    const h = this.hotspots.find((x) => x.id === hid);
    this.closures.add(hid);
    this.log(`${by}: phân luồng, cấm phương tiện qua ${h.road}.`, 'close');
    this.emit('closure', h);
  }
  openRoad(hid) {
    const h = this.hotspots.find((x) => x.id === hid);
    this.closures.delete(hid);
    this.log(`Thông xe ${h.road}.`, 'close');
  }

  // ---------- scenarios ----------
  setRain(profile, label) {
    this.manualRain = null;
    const now = this.t;
    this.rain = profile.map(([from, to, mmh]) => ({ from: now + from, to: now + to, mmh }));
    this.log(`Kịch bản mưa: ${label}.`, 'scenario');
  }
  forecast(minutes = 90) {
    // run the storage model forward on the known rain profile (radar nowcast, simulated)
    let S = this.S;
    let peak = { t: this.t, S };
    for (let k = 1; k <= minutes; k++) {
      const t = this.t + k;
      S = Math.max(0, S + (this.rainAt(t) * RUNOFF - this.drainage()) / 60);
      if (S > peak.S) peak = { t, S };
    }
    const L = this.level(peak.S);
    const worst = this.hotspots.map((h) => ({ h, d: this.hotspotDepth(h, L) })).sort((a, b) => b.d - a.d)[0];
    return { peakAt: peak.t, worst, rising: peak.t > this.t };
  }
  stats() {
    const flooded = this.segments.filter((s) => s.level >= 2);
    const km = (lv) => this.segments.filter((s) => s.level >= lv).reduce((a, s) => a + s.length, 0) / 1000;
    const L = this.L;
    const areaHa = Number.isFinite(L) ? this.grid.filter((g) => depthFromDiff(L - g[2]) >= 0.15).length * this.cellHa : 0;
    return {
      rain: this.rainAt(),
      drain: this.drainage(),
      maxDepth: Math.max(0, ...this.hotspots.map((h) => h.depth || 0)),
      hotspots: this.hotspots.filter((h) => h.level >= 2).length,
      kmWarn: km(2),
      kmDanger: km(3),
      kmClosed: km(4),
      flooded,
      areaHa,
      pumpsOn: this.pumps.filter((p) => p.status === 'on').length,
    };
  }
}
