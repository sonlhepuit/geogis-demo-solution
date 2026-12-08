// Synthetic structural-monitoring data. Each sensor value is a function of the day, so the
// whole history can be replayed; scenario events (excavation, piling, rain, strengthening)
// change the curves from the day they start. Numbers are illustrative, not engineering advice.

export const TYPES = {
  settle: { label: 'Lún', unit: 'mm', alert: 15, alarm: 25, dec: 1, icon: '⬇', desc: 'Mốc đo lún chân cột' },
  tilt: { label: 'Nghiêng', unit: '‰', alert: 1.0, alarm: 2.0, dec: 2, icon: '⟋', desc: 'Máy đo nghiêng (độ lệch / chiều cao)' },
  crack: { label: 'Nứt', unit: 'mm', alert: 0.2, alarm: 0.4, dec: 2, icon: '≋', desc: 'Đo bề rộng vết nứt tường' },
  vib: { label: 'Rung', unit: 'mm/s', alert: 5, alarm: 10, dec: 1, icon: '∿', desc: 'Gia tốc kế, vận tốc dao động cực đại (PPV)' },
  gw: { label: 'Nước ngầm', unit: 'm', alert: -6.5, alarm: -8, dec: 2, icon: '💧', desc: 'Giếng quan trắc mực nước ngầm (âm = dưới mặt đất)', lowerIsWorse: true },
};
export const STATUS = [
  { label: 'Bình thường', color: '#2f9e6b' },
  { label: 'Cảnh báo', color: '#ff8c42' },
  { label: 'Báo động', color: '#ff3b3b' },
];
export const TODAY = 180;
const START = new Date(2026, 5, 11); // day 0
export const dayLabel = (d) => {
  const x = new Date(START);
  x.setDate(x.getDate() + Math.floor(d));
  return `${String(x.getDate()).padStart(2, '0')}/${String(x.getMonth() + 1).padStart(2, '0')}`;
};

const noise = (seed, d) => {
  const x = Math.sin(seed * 12.9898 + Math.floor(d * 4) * 78.233) * 43758.5453;
  return x - Math.floor(x) - 0.5;
};

export class SHMSim {
  constructor(sensors) {
    this.sensors = sensors;
    this.day = TODAY;
    this.events = [
      { kind: 'excavation', start: 120, mag: 18, label: 'Công trình phía Nam bắt đầu đào hố móng sâu 9 m' },
      { kind: 'piling', start: 150, end: 156, mag: 7, label: 'Ép cọc thử tại công trường phía Nam' },
    ];
    this.log = [];
  }
  add(ev) {
    this.events.push({ ...ev, start: this.day });
  }
  // effective growth day for excavation curves, slowed down after strengthening
  effective(d, start) {
    const fix = this.events.find((e) => e.kind === 'fix' && e.start > start && e.start <= d);
    if (!fix) return d - start;
    return fix.start - start + (d - fix.start) * 0.12;
  }
  excavation(d, s) {
    let v = 0;
    for (const e of this.events) {
      if (e.kind !== 'excavation' || d < e.start) continue;
      v += e.mag * Math.pow(s.south, 1.5) * (1 - Math.exp(-this.effective(d, e.start) / 24));
    }
    return v;
  }
  rain(d) {
    let v = 0;
    for (const e of this.events) if (e.kind === 'rain' && d >= e.start) v += 2.2 * (1 - Math.exp(-(d - e.start) / 10));
    return v;
  }
  value(s, d = this.day) {
    const n = noise(s.seed, d);
    switch (s.type) {
      case 'settle':
        return s.a * (1 - Math.exp(-d / 120)) + this.excavation(d, s) + this.rain(d) * (0.6 + s.south * 0.4) + n * 0.25;
      case 'tilt': {
        // differential settlement across the building depth → tilt ‰ (mm per m)
        const south = s.a * 0.9 + this.excavation(d, { south: 1 });
        const north = s.a * 0.9 + this.excavation(d, { south: 0.05 });
        return Math.max(0, ((south - north) / s.depth) * s.k + 0.12 + n * 0.03);
      }
      case 'crack':
        return Math.max(0, s.w0 + 0.018 * Math.sin((2 * Math.PI * d) / 365 + s.seed) + 0.0085 * this.excavation(d, s) + n * 0.008);
      case 'vib': {
        let v = 0.4 + Math.abs(n) * 0.5;
        for (const e of this.events) if (e.kind === 'piling' && d >= e.start && d <= (e.end ?? e.start + 7)) v = Math.max(v, e.mag * s.k * (0.75 + Math.abs(noise(s.seed + 3, d)) * 0.6));
        return v;
      }
      case 'gw': {
        let v = -4.6 + 0.6 * Math.sin((2 * Math.PI * (d - 60)) / 365) + n * 0.05;
        for (const e of this.events) {
          if (e.kind === 'excavation' && d >= e.start) v -= 1.4 * (1 - Math.exp(-this.effective(d, e.start) / 30));
          if (e.kind === 'rain' && d >= e.start) v += 0.9 * (1 - Math.exp(-(d - e.start) / 8));
        }
        return v;
      }
      default:
        return 0;
    }
  }
  status(s, d = this.day) {
    const T = TYPES[s.type];
    const v = this.value(s, d);
    if (T.lowerIsWorse) return v <= T.alarm ? 2 : v <= T.alert ? 1 : 0;
    return v >= T.alarm ? 2 : v >= T.alert ? 1 : 0;
  }
  series(s, from = 0, to = this.day) {
    const out = [];
    for (let d = from; d <= to; d++) out.push([d, this.value(s, d)]);
    return out;
  }
  // linear trend over the last 14 days and days until the alarm threshold
  trend(s, d = this.day) {
    const pts = this.series(s, Math.max(0, Math.floor(d) - 14), Math.floor(d));
    const n = pts.length;
    const mx = pts.reduce((a, p) => a + p[0], 0) / n;
    const my = pts.reduce((a, p) => a + p[1], 0) / n;
    const slope = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / (pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0) || 1);
    const T = TYPES[s.type];
    const v = this.value(s, d);
    let toAlarm = null;
    if (!T.lowerIsWorse && slope > 1e-4 && v < T.alarm) toAlarm = (T.alarm - v) / slope;
    if (T.lowerIsWorse && slope < -1e-4 && v > T.alarm) toAlarm = (T.alarm - v) / slope;
    return { slope, toAlarm };
  }
}
