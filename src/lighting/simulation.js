// Simulated street-light operations. All device behaviour here is synthetic.

export const SUNSET = 17 * 60 + 20; // Hà Nội, tháng 12 (làm tròn)
export const SUNRISE = 6 * 60 + 25;
const DAY = 1440;
const BUCKET = 10; // minutes per chart bucket
const BUCKETS = DAY / BUCKET;

const mod = (t) => ((t % DAY) + DAY) % DAY;
export const isNight = (t) => {
  const m = mod(t);
  return m >= SUNSET || m < SUNRISE;
};

export const PROFILES = {
  fixed: { name: 'Cố định 100%', desc: 'Bật 100% từ hoàng hôn đến bình minh.' },
  smart: { name: 'Giảm sáng sau 22h', desc: '100% đến 22:00, 50% từ 22:00 đến 05:00, rồi 100% đến bình minh.' },
  adaptive: { name: 'Thích ứng lưu lượng', desc: 'Mức sáng 30–100% theo lưu lượng giao thông ước tính từng giờ.' },
};

// Relative traffic by hour (0..1), used by the adaptive profile.
const TRAFFIC = [0.22, 0.15, 0.12, 0.12, 0.2, 0.45, 0.75, 0.9, 0.85, 0.7, 0.65, 0.65, 0.6, 0.6, 0.65, 0.7, 0.85, 0.95, 1, 0.95, 0.85, 0.7, 0.5, 0.35];
const traffic = (t) => {
  const h = mod(t) / 60;
  const i = Math.floor(h);
  const f = h - i;
  return TRAFFIC[i] * (1 - f) + TRAFFIC[(i + 1) % 24] * f;
};

export function profileLevel(profile, t) {
  if (!isNight(t)) return 0;
  const m = mod(t);
  if (profile === 'smart') return m >= 22 * 60 || m < 5 * 60 ? 50 : 100;
  if (profile === 'adaptive') return Math.round(30 + 70 * traffic(t));
  return 100;
}

const ledPower = (nominal, level, smart) => (level > 0 ? nominal * (0.08 + 0.92 * (level / 100)) : smart ? 1.5 : 0);

export class Simulation {
  constructor({ lights, cabinets, rand }) {
    this.lights = lights;
    this.cabinets = cabinets;
    this.rand = rand;
    this.time = 17 * 60;
    this.speed = 300;
    this.running = false;
    this.alerts = [];
    this.alertSeq = 1;
    this.changes = new Map();
    this.sum = new Float64Array(BUCKETS); // kW·min per bucket (ring)
    this.base = new Float64Array(BUCKETS);
    this.mins = new Float64Array(BUCKETS);
    this.bucketOf = new Float64Array(BUCKETS).fill(-1);
    this.onTick = () => {};
    this.onAlert = () => {};
    this.noiseSeed = 1;
    this.seedFaults();
    this.prefill();
    this.refresh(false);
  }

  cabinet(id) {
    return this.cabinets[id];
  }

  seedFaults() {
    for (const l of this.lights) {
      const r = this.rand();
      if (r < 0.008) this.setFault(l, 'lamp', this.time - Math.floor(this.rand() * 600));
      else if (r < 0.013) this.setFault(l, 'offline', this.time - Math.floor(this.rand() * 600));
      else if (r < 0.02 && l.smart) l.fault = 'overdraw';
      else if (r < 0.025) {
        l.fault = 'dayburn';
        l.dayOnMinutes = 520;
      }
    }
  }

  setFault(l, kind, time = this.time) {
    l.fault = kind;
    if (kind === 'lamp' || kind === 'offline') {
      this.alerts.unshift({ id: this.alertSeq++, lightId: l.id, kind, time, state: 'new' });
      this.onAlert();
    }
  }

  // State of one light at the current time.
  lightView(l, t = this.time) {
    const night = isNight(t);
    let level;
    if (l.override !== null) level = l.override;
    else if (l.smart) level = profileLevel(this.cabinets[l.cabinet].profile, t);
    else level = night ? 100 : 0;
    if (l.fault === 'dayburn' && !night && l.override === null) level = 100;
    let power = l.smart ? ledPower(l.nominal, level, true) : level > 0 ? l.nominal * 1.1 : 0;
    if (l.fault === 'lamp') {
      return { status: 'lamp', level: 0, power: l.smart ? 1.5 : 0 };
    }
    if (l.fault === 'overdraw' && level > 0) power *= 1.3;
    if (l.fault === 'offline') return { status: 'offline', level, power };
    const status = level <= 0 ? 'off' : level >= 90 ? 'on' : 'dim';
    return { status, level, power };
  }

  baselinePower(t) {
    if (!isNight(t)) return 0;
    let w = 0;
    for (const l of this.lights) w += l.legacyW * 1.1;
    return w / 1000;
  }

  totalPower(t = this.time) {
    let w = 0;
    for (const l of this.lights) w += this.lightView(l, t).power;
    return w / 1000;
  }

  prefill() {
    // Previous 24 h, computed from the same profiles so the chart starts meaningful.
    for (let t = this.time - DAY; t < this.time; t += BUCKET) this.record(t, BUCKET, this.totalPower(t + BUCKET / 2));
  }

  record(t, dt, kw) {
    const abs = Math.floor(t / BUCKET);
    const i = ((abs % BUCKETS) + BUCKETS) % BUCKETS;
    if (this.bucketOf[i] !== abs) {
      this.bucketOf[i] = abs;
      this.sum[i] = 0;
      this.base[i] = 0;
      this.mins[i] = 0;
    }
    this.sum[i] += kw * dt;
    this.base[i] += this.baselinePower(t) * dt;
    this.mins[i] += dt;
  }

  step(dt) {
    const t = this.time;
    const night = isNight(t);
    let w = 0;
    for (const l of this.lights) {
      const v = this.lightView(l, t);
      w += v.power;
      if (!night && v.level > 0 && l.override === null && l.fault !== 'offline') l.dayOnMinutes += dt;
      // occasional new faults
      if (!l.fault && this.rand() < (dt / 60) * 0.0006) {
        const r = this.rand();
        this.setFault(l, r < 0.4 ? 'lamp' : r < 0.65 ? 'offline' : r < 0.85 && l.smart ? 'overdraw' : 'dayburn');
      }
    }
    this.record(t, dt, w / 1000);
    this.time += dt;
    if (mod(this.time) < mod(t)) for (const l of this.lights) l.dayOnMinutes = Math.max(0, l.dayOnMinutes * 0.5);
  }

  tick(realSeconds) {
    let dt = (this.speed * realSeconds) / 60;
    while (dt > 0) {
      const d = Math.min(dt, 5);
      this.step(d);
      dt -= d;
    }
    this.refresh();
  }

  refresh(notify = true) {
    this.noiseSeed++;
    for (const l of this.lights) {
      const v = this.lightView(l);
      const lvl = v.status === 'offline' ? 0 : Math.round(v.level);
      const sig = `${v.status}:${lvl}`;
      if (sig !== l.last) {
        l.last = sig;
        this.changes.set(l.id, { id: l.id, level: lvl, status: v.status });
      }
    }
    if (notify) this.onTick();
  }

  drainChanges() {
    const out = [...this.changes.values()];
    this.changes.clear();
    return out;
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

  history() {
    const cur = Math.floor(this.time / BUCKET);
    const actual = [];
    const baseline = [];
    for (let abs = cur - BUCKETS + 1; abs <= cur; abs++) {
      const i = ((abs % BUCKETS) + BUCKETS) % BUCKETS;
      const ok = this.bucketOf[i] === abs && this.mins[i] > 0;
      actual.push(ok ? this.sum[i] / this.mins[i] : 0);
      baseline.push(ok ? this.base[i] / this.mins[i] : 0);
    }
    return { actual, baseline, cursor: cur };
  }

  kpis() {
    let lit = 0;
    let w = 0;
    for (const l of this.lights) {
      const v = this.lightView(l);
      if (v.level > 0 && v.status !== 'lamp') lit++;
      w += v.power;
    }
    let kwh = 0;
    let base = 0;
    for (let i = 0; i < BUCKETS; i++) {
      kwh += this.sum[i] / 60;
      base += this.base[i] / 60;
    }
    return {
      total: this.lights.length,
      lit,
      kw: w / 1000,
      kwh24: kwh,
      saving24: base > 0 ? (1 - kwh / base) * 100 : null,
      openAlerts: this.alerts.filter((a) => a.state !== 'resolved').length,
    };
  }

  cabinetStats(id) {
    let count = 0, smart = 0, lit = 0, faults = 0, w = 0;
    for (const l of this.lights) {
      if (l.cabinet !== id) continue;
      count++;
      if (l.smart) smart++;
      const v = this.lightView(l);
      if (v.level > 0 && v.status !== 'lamp') lit++;
      if (l.fault === 'lamp' || l.fault === 'offline') faults++;
      w += v.power;
    }
    return { count, smart, lit, faults, kw: w / 1000 };
  }

  assign(alertId) {
    const a = this.alerts.find((x) => x.id === alertId);
    if (a) a.state = 'assigned';
  }

  resolve(alertId) {
    const a = this.alerts.find((x) => x.id === alertId);
    if (!a) return;
    a.state = 'resolved';
    const l = this.lights[a.lightId];
    if (l.fault === a.kind) l.fault = null;
    this.refresh();
  }

  // Statistical checks that surface faults devices do not report themselves.
  detectAnomalies() {
    const found = [];
    const noise = (id) => {
      const x = Math.sin(id * 12.9898 + this.noiseSeed * 78.233) * 43758.5453;
      return 1 + ((x - Math.floor(x)) - 0.5) * 0.08; // ±4 % metering noise
    };
    const groups = new Map();
    for (const l of this.lights) {
      if (l.fault === 'lamp' || l.fault === 'offline') continue;
      const v = this.lightView(l);
      if (v.level <= 0) continue;
      const expected = l.smart ? ledPower(l.nominal, v.level, true) : l.nominal * 1.1;
      const ratio = (v.power * noise(l.id)) / expected;
      const k = `${l.cabinet}:${l.smart}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push({ l, ratio, measured: v.power * noise(l.id) });
    }
    for (const arr of groups.values()) {
      if (arr.length < 5) continue;
      const mean = arr.reduce((s, x) => s + x.ratio, 0) / arr.length;
      const sd = Math.sqrt(arr.reduce((s, x) => s + (x.ratio - mean) ** 2, 0) / arr.length) || 0.01;
      for (const x of arr) {
        const z = (x.ratio - mean) / sd;
        if (z > 2.5 && x.ratio > 1.15) {
          found.push({
            light: x.l,
            kind: 'overdraw',
            score: z,
            reason: `Công suất đo ${Math.round(x.measured)} W, cao hơn ${Math.round((x.ratio / mean - 1) * 100)}% so với đèn cùng loại trong ${this.cabinets[x.l.cabinet].name} (z = ${z.toFixed(1)}). Nghi driver xuống cấp.`,
          });
        }
      }
    }
    for (const l of this.lights) {
      if (l.dayOnMinutes > 45 && l.fault !== 'offline') {
        found.push({
          light: l,
          kind: 'dayburn',
          score: l.dayOnMinutes / 60,
          reason: `Sáng khoảng ${(l.dayOnMinutes / 60).toFixed(1)} giờ khi trời còn sáng. Nghi cảm biến quang / rơ-le kẹt.`,
        });
      }
    }
    return found.sort((a, b) => b.score - a.score);
  }

  roiDefaults() {
    const n = this.lights.length;
    const oldW = this.lights.reduce((s, l) => s + l.legacyW, 0) / n;
    const newW = this.lights.reduce((s, l) => s + l.ledW, 0) / n;
    // Saving from dimming = energy with current profiles vs 100 % all night, for LED lights.
    let prof = 0;
    let full = 0;
    for (let t = SUNSET; t < SUNSET + DAY; t += 10) {
      if (!isNight(t)) continue;
      for (const c of this.cabinets) {
        prof += ledPower(100, profileLevel(c.profile, t), true);
        full += ledPower(100, 100, true);
      }
    }
    return {
      lights: n,
      oldW: Math.round(oldW),
      newW: Math.round(newW),
      hours: 12,
      dimSaving: Math.round((1 - prof / full) * 100),
      price: 2000,
      capex: 6000000,
      co2: 0.68,
    };
  }
}
