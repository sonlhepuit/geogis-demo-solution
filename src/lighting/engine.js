// Simulated smart-lighting control platform: assets, schedules, overrides, telemetry, alarms,
// rules, work orders, technicians and inventory. Everything here is synthetic demo data.
import { distanceM } from '../shared/map.js';
import { cumulative, along } from './routing.js';
import { LUMINAIRES, ROAD } from './network.js';

export const SUNSET = 17 * 60 + 20; // Hà Nội, tháng 12 (làm tròn)
export const SUNRISE = 6 * 60 + 25;
const DAY = 1440;
const BUCKET = 10;
const BUCKETS = DAY / BUCKET;
export const START = new Date(2026, 11, 12); // Thứ Bảy

export const mod = (t) => ((t % DAY) + DAY) % DAY;
export const isNight = (t) => {
  const m = mod(t);
  return m >= SUNSET || m < SUNRISE;
};
export const hhmm = (t) => {
  const m = Math.floor(mod(t));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
export const dateOf = (t) => {
  const d = new Date(START);
  d.setMinutes(d.getMinutes() + Math.floor(t));
  return d;
};
const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
export const fmtDate = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
export const fmtSimDate = (t) => {
  const d = dateOf(t);
  return `${DOW[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
};
export const fmtStamp = (t) => `${fmtSimDate(t)} ${hhmm(t)}`;
export const parseHM = (s) => {
  const [h, m] = String(s).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

export const SEVERITY = {
  critical: { label: 'Nghiêm trọng', color: '#ff3b3b', rank: 3 },
  major: { label: 'Cao', color: '#ff8c42', rank: 2 },
  minor: { label: 'Thấp', color: '#c56cf0', rank: 1 },
};
export const ALARM_TYPES = {
  phase_loss: { label: 'Tủ mất pha / mất nguồn', sev: 'critical', asset: 'cabinet', persistent: true },
  tilt: { label: 'Cột đèn nghiêng / va chạm', sev: 'critical', persistent: true },
  lamp_fail: { label: 'Hỏng bóng / driver', sev: 'major', persistent: true },
  door_open: { label: 'Cửa tủ bị mở', sev: 'major', asset: 'cabinet', persistent: true },
  gateway_down: { label: 'Mất kết nối gateway khu vực', sev: 'major', asset: 'zone', persistent: true },
  over_voltage: { label: 'Quá áp', sev: 'major' },
  over_temp: { label: 'Quá nhiệt driver', sev: 'major' },
  comm_loss: { label: 'Mất kết nối bộ điều khiển', sev: 'minor', persistent: true },
  under_voltage: { label: 'Thấp áp', sev: 'minor' },
  low_pf: { label: 'Hệ số công suất thấp', sev: 'minor' },
  over_power: { label: 'Công suất vượt định mức', sev: 'minor' },
  day_burn: { label: 'Sáng ban ngày', sev: 'minor' },
};
export const DEFAULT_THRESHOLDS = { vMax: 242, vMin: 198, pfMin: 0.85, tMax: 75, overPowerPct: 120, dayBurnMin: 30, tiltMax: 5 };
export const THRESHOLD_META = {
  vMax: ['Điện áp tối đa', 'V'],
  vMin: ['Điện áp tối thiểu', 'V'],
  pfMin: ['Hệ số công suất tối thiểu', ''],
  tMax: ['Nhiệt độ driver tối đa', '°C'],
  overPowerPct: ['Công suất tối đa so với định mức', '%'],
  dayBurnMin: ['Sáng ban ngày quá', 'phút'],
  tiltMax: ['Độ nghiêng cột tối đa', '°'],
};

export const WO_STATUS = {
  new: { label: 'Mới', color: '#8e9aab' },
  assigned: { label: 'Đã giao', color: '#5b6ee1' },
  enroute: { label: 'Đang di chuyển', color: '#1f9aa6' },
  onsite: { label: 'Đã check-in', color: '#f2a93b' },
  pending_approval: { label: 'Chờ trụ sở duyệt', color: '#c56cf0' },
  done: { label: 'Hoàn thành', color: '#2f9e6b' },
};

export const INVENTORY = [
  { id: 'drv120', name: 'Driver LED 120–150 W', unit: 'cái', price: 1450000, stock: 14 },
  { id: 'drv60', name: 'Driver LED 60–90 W', unit: 'cái', price: 980000, stock: 22 },
  { id: 'led120', name: 'Bộ đèn LED 120 W', unit: 'bộ', price: 6200000, stock: 6 },
  { id: 'led60', name: 'Bộ đèn LED 60 W', unit: 'bộ', price: 3900000, stock: 9 },
  { id: 'ctrl', name: 'Bộ điều khiển Zhaga / NEMA', unit: 'cái', price: 1650000, stock: 11 },
  { id: 'sodium', name: 'Bóng sodium 150 W', unit: 'bóng', price: 320000, stock: 30 },
  { id: 'cable', name: 'Cáp Cu/XLPE 2×4 mm²', unit: 'm', price: 38000, stock: 400 },
  { id: 'mcb', name: 'Aptomat 1 pha', unit: 'cái', price: 180000, stock: 25 },
  { id: 'contactor', name: 'Khởi động từ tủ 3 pha', unit: 'cái', price: 1250000, stock: 3 },
  { id: 'pole', name: 'Cột thép mạ kẽm 8–10 m', unit: 'cột', price: 9800000, stock: 2 },
  { id: 'tiltsensor', name: 'Cảm biến nghiêng', unit: 'cái', price: 750000, stock: 8 },
];

const TRAFFIC = [0.22, 0.15, 0.12, 0.12, 0.2, 0.45, 0.75, 0.9, 0.85, 0.7, 0.65, 0.65, 0.6, 0.6, 0.65, 0.7, 0.85, 0.95, 1, 0.95, 0.85, 0.7, 0.5, 0.35];
export const traffic = (t) => {
  const h = mod(t) / 60;
  const i = Math.floor(h);
  const f = h - i;
  return TRAFFIC[i] * (1 - f) + TRAFFIC[(i + 1) % 24] * f;
};
const ledPower = (nominal, level, smart) => (level > 0 ? nominal * (0.08 + 0.92 * (level / 100)) : smart ? 1.5 : 0);
const SCOPE_RANK = { city: 0, zone: 1, route: 2, cabinet: 3, light: 4, lights: 4 };
const TECH_COLORS = ['#22c3e6', '#ff7ab6', '#9be15d', '#ffd166'];
const SPEED = 300; // metres per simulated minute (~18 km/h)

export class Engine {
  constructor(net, site) {
    this.site = site;
    this.zones = net.zones;
    this.cabinets = net.cabinets;
    this.routes = net.routes;
    this.rand = net.rand;
    this.zoneOf = net.zoneOf;
    this.lights = net.lights;
    this.byId = new Map(this.lights.map((l) => [l.id, l]));
    this.nextLightId = this.lights.length;
    this.t = 17 * 60;
    this.speed = 300;
    this.running = false;
    this.thresholds = { ...DEFAULT_THRESHOLDS };
    this.env = { visibility: 8000, aqi: 72, temp: 22 };
    this.alarms = new Map();
    this.alarmHistory = [];
    this.alarmSeq = 1;
    this.workOrders = [];
    this.woSeq = 1;
    this.events = [];
    this.inventory = INVENTORY.map((i) => ({ ...i }));
    this.listeners = {};
    this.changed = new Set();
    this.sum = new Float64Array(BUCKETS);
    this.base = new Float64Array(BUCKETS);
    this.mins = new Float64Array(BUCKETS);
    this.bucketOf = new Float64Array(BUCKETS).fill(-1);
    this.router = null;
    this.depot = null;
    this.techs = [];
    this.schedules = defaultSchedules(this);
    this.rules = defaultRules();
    for (const l of this.lights) {
      const r = this.rand();
      if (r < 0.004) l.fault = 'lamp_fail';
      else if (r < 0.0065) l.fault = 'comm_loss';
      else if (r < 0.008 && l.smart) l.fault = 'over_power';
      else if (r < 0.0095) {
        l.fault = 'day_burn';
        l.dayOnMinutes = 240;
      }
    }
    this.prefill();
    this.evaluate(true);
  }

  initTechs(depot) {
    this.depot = depot;
    const names = ['Nguyễn Văn Hùng', 'Trần Minh Đức', 'Lê Quang Huy'];
    this.techs = names.map((name, i) => ({
      id: i + 1,
      name,
      team: this.site.teams[i] || this.site.teams[0],
      phone: `09xx xxx ${String(101 + i * 37).padStart(3, '0')}`,
      skills: i === 2 ? ['Tủ điện', 'Cáp ngầm', 'Đèn'] : ['Đèn', 'Bộ điều khiển'],
      vehicle: i === 2 ? 'Xe thang 12 m' : 'Xe máy + thang rút',
      pos: [depot[0] + (i - 1) * 0.00005, depot[1]],
      status: 'idle',
      color: TECH_COLORS[i % TECH_COLORS.length],
      trip: null,
      plan: null,
    }));
  }

  // ---------- events ----------
  on(ev, fn) {
    (this.listeners[ev] ||= []).push(fn);
  }
  emit(ev, data) {
    (this.listeners[ev] || []).forEach((fn) => fn(data));
  }
  log(text, kind = 'info', ref = null) {
    this.events.unshift({ t: this.t, text, kind, ref });
    if (this.events.length > 300) this.events.pop();
    this.emit('log', this.events[0]);
  }

  // ---------- scope helpers ----------
  inScope(l, s) {
    switch (s.type) {
      case 'city': return true;
      case 'zone': return l.zone === s.id;
      case 'route': return l.route === s.id;
      case 'cabinet': return l.cabinet === s.id;
      case 'light': return l.id === s.id;
      case 'lights': return s.set ? s.set.has(l.id) : (s.set = new Set(s.ids)).has(l.id);
      default: return false;
    }
  }
  scopeLights(s) {
    return this.lights.filter((l) => this.inScope(l, s));
  }
  scopeLabel(s) {
    switch (s.type) {
      case 'city': return `Toàn bộ ${this.site.short}`;
      case 'zone': return this.zones[s.id]?.name ?? 'Khu vực';
      case 'route': return `Tuyến ${this.routes[s.id]?.name ?? ''}`;
      case 'cabinet': return this.cabinets[s.id]?.name ?? 'Tủ';
      case 'light': return `Đèn ${this.byId.get(s.id)?.code ?? s.id}`;
      case 'lights': return s.label || `${s.ids.length} đèn đã chọn`;
      default: return '';
    }
  }

  // ---------- control ----------
  setOverride(scope, level, durationMin = null, source = 'Điều khiển tay') {
    const ls = this.scopeLights(scope);
    const until = durationMin ? this.t + durationMin : null;
    let n = 0;
    for (const l of ls) {
      if (level === null) l.override = null;
      else if (l.smart || level === 0 || level === 100) {
        l.override = { level: l.smart ? level : level > 0 ? 100 : 0, until, source };
        n++;
      }
    }
    const label = this.scopeLabel(scope);
    if (level === null) this.log(`${label}: trả về chạy theo lịch (${ls.length} đèn).`, 'control');
    else this.log(`${label}: ${level === 0 ? 'tắt' : `đặt ${level}%`} cho ${n} đèn${durationMin ? ` trong ${durationMin >= 60 ? `${durationMin / 60} giờ` : `${durationMin} phút`}` : ''} (${source}).`, 'control');
    this.evaluate();
    return n;
  }

  scheduleFor(l, t = this.t) {
    let best = null;
    for (const s of this.schedules) {
      if (!s.enabled || !this.inScope(l, s.scope) || !this.scheduleDay(s, t)) continue;
      const r = SCOPE_RANK[s.scope.type];
      if (!best || r > best.r || (r === best.r && s.id > best.s.id)) best = { s, r };
    }
    return best?.s ?? null;
  }
  window(s) {
    return s.mode === 'astro' ? [mod(SUNSET + (s.onOffset || 0)), mod(SUNRISE + (s.offOffset || 0))] : [parseHM(s.on), parseHM(s.off)];
  }
  scheduleDay(s, t) {
    if (!s.days || !s.days.length || s.days.length === 7) return true;
    const [start, end] = this.window(s);
    const m = mod(t);
    // a night that started yesterday belongs to yesterday's weekday
    const shift = start > end && m < end ? -DAY : 0;
    return s.days.includes(dateOf(t + shift).getDay());
  }
  scheduleLevel(s, t) {
    const [start, end] = this.window(s);
    const m = mod(t);
    const on = start <= end ? m >= start && m < end : m >= start || m < end;
    if (!on) return 0;
    const rel = (x) => (x - start + DAY) % DAY;
    const r = rel(m);
    let level = s.base ?? 100;
    let bestRel = -1;
    for (const st of s.steps || []) {
      const sr = rel(parseHM(st.at));
      if (sr <= r && sr > bestRel) {
        bestRel = sr;
        level = st.level;
      }
    }
    return level;
  }

  targetLevel(l, t = this.t) {
    const cab = this.cabinets[l.cabinet];
    if (cab.fault === 'phase_loss') return 0;
    if (l.override && (l.override.until === null || l.override.until > t)) return l.override.level;
    const s = this.scheduleFor(l, t);
    let level = s ? this.scheduleLevel(s, t) : isNight(t) ? 100 : 0;
    if (!l.smart) level = level > 0 ? 100 : 0;
    else if (s?.adaptive && l.sensors.includes('motion') && level > 0) level = l.motionUntil > t ? level : Math.min(level, s.adaptiveMin ?? 30);
    if (l.fault === 'day_burn' && !isNight(t)) level = 100;
    return level;
  }

  // Electrical / status snapshot of a light (cached per evaluation).
  measure(l, t = this.t) {
    const cab = this.cabinets[l.cabinet];
    const zone = this.zones[l.zone];
    const target = this.targetLevel(l, t);
    const noPower = cab.fault === 'phase_loss';
    const offline = noPower || zone.gatewayDown || l.fault === 'comm_loss';
    let level = l.fault === 'lamp_fail' ? 0 : target;
    const V = noPower ? 0 : cab.phaseV[l.phase] + cab.vOffset + (this.routes[l.route]?.vOffset || 0) + l.vOffset + Math.sin(l.id * 7.1 + t * 0.37) * 1.2;
    let W = l.smart ? ledPower(l.nominal, level, true) : level > 0 ? l.nominal * 1.1 : 0;
    if (l.fault === 'lamp_fail') W = l.smart ? 1.5 : 0;
    if (l.fault === 'over_power' && level > 0) W *= 1.32;
    if (noPower) W = 0;
    W *= V > 0 ? Math.min(1.15, V / 230) : 0;
    const PF = level > 0 && !noPower ? (l.fault === 'low_pf' ? 0.71 : l.smart ? 0.97 - 0.06 * (1 - level / 100) : 0.9) : 0;
    const A = V > 0 && PF > 0 ? W / (V * PF) : V > 0 ? 0.01 : 0;
    const T = noPower ? this.env.temp : this.env.temp + 4 + (l.smart ? 28 * (level / 100) : 40 * (level / 100)) + (l.fault === 'over_temp' ? 38 : 0);
    let status;
    if (offline) status = 'offline';
    else if (l.fault === 'lamp_fail' || l.fault === 'tilt') status = 'fault';
    else if (level <= 0) status = 'off';
    else if (level >= 90) status = 'on';
    else status = 'dim';
    return { target, level, V, W, A, PF, T, status, offline, noPower, tilt: l.tilt };
  }

  // ---------- alarms ----------
  raise(type, assetKind, assetId, extra = {}) {
    const key = `${type}:${assetKind}:${assetId}`;
    const ex = this.alarms.get(key);
    if (ex) return ex;
    const def = ALARM_TYPES[type];
    const a = { id: this.alarmSeq++, key, type, sev: def.sev, label: def.label, assetKind, assetId, raisedAt: this.t, ack: false, woId: null, children: 0, ...extra };
    this.alarms.set(key, a);
    this.alarmHistory.unshift(a);
    if (this.alarmHistory.length > 600) this.alarmHistory.pop();
    if (assetKind === 'light') this.byId.get(assetId)?.history.unshift({ date: dateOf(this.t), kind: 'Cảnh báo', note: def.label, t: this.t });
    if (!this.quiet) {
      this.emit('alarm', a);
      this.runRules('alarm', a);
    }
    return a;
  }
  clear(key) {
    const a = this.alarms.get(key);
    if (!a) return;
    a.clearedAt = this.t;
    this.alarms.delete(key);
    if (!this.quiet) this.emit('cleared', a);
  }
  alarmAsset(a) {
    if (a.assetKind === 'light') return this.byId.get(a.assetId);
    if (a.assetKind === 'cabinet') return this.cabinets[a.assetId];
    return this.zones[a.assetId];
  }
  alarmScope(a) {
    const as = this.alarmAsset(a);
    if (a.assetKind === 'zone') return { zone: a.assetId };
    if (a.assetKind === 'cabinet') return { zone: as.zone, cabinet: as.id };
    return { zone: as?.zone, route: as?.route, cabinet: as?.cabinet };
  }

  evaluate(initial = false) {
    const th = this.thresholds;
    const t = this.t;
    const night = isNight(t);
    const want = new Map();
    const want1 = (type, kind, id, extra) => want.set(`${type}:${kind}:${id}`, { type, kind, id, extra });
    // cabinets & zones first (root causes)
    for (const c of this.cabinets) {
      if (c.fault === 'phase_loss') want1('phase_loss', 'cabinet', c.id);
      if (c.door === 'open') want1('door_open', 'cabinet', c.id);
    }
    for (const z of this.zones) if (z.gatewayDown) want1('gateway_down', 'zone', z.id);
    const childCount = new Map();
    for (const l of this.lights) {
      const m = this.measure(l, t);
      const cab = this.cabinets[l.cabinet];
      const sig = `${m.status}:${Math.round(m.level)}`;
      if (sig !== l.sig) {
        l.sig = sig;
        this.changed.add(l.id);
      }
      l.m = m;
      // correlated: power or gateway loss hides per-light symptoms
      if (cab.fault === 'phase_loss') {
        childCount.set(`phase_loss:cabinet:${cab.id}`, (childCount.get(`phase_loss:cabinet:${cab.id}`) || 0) + 1);
        continue;
      }
      if (this.zones[l.zone].gatewayDown) {
        childCount.set(`gateway_down:zone:${l.zone}`, (childCount.get(`gateway_down:zone:${l.zone}`) || 0) + 1);
        continue;
      }
      if (l.fault === 'comm_loss') {
        want1('comm_loss', 'light', l.id);
        continue;
      }
      if (l.fault === 'lamp_fail' && m.target > 0) want1('lamp_fail', 'light', l.id);
      if (l.fault === 'lamp_fail' && this.alarms.has(`lamp_fail:light:${l.id}`)) want1('lamp_fail', 'light', l.id);
      if (l.tilt > th.tiltMax) want1('tilt', 'light', l.id);
      if (m.V > th.vMax) want1('over_voltage', 'light', l.id);
      if (m.V > 0 && m.V < th.vMin) want1('under_voltage', 'light', l.id);
      if (m.level > 0 && m.PF > 0 && m.PF < th.pfMin) want1('low_pf', 'light', l.id);
      if (m.T > th.tMax) want1('over_temp', 'light', l.id);
      const rated = l.smart ? ledPower(l.nominal, m.level, true) : l.nominal * 1.1;
      if (m.level > 0 && m.W > (rated * th.overPowerPct) / 100) want1('over_power', 'light', l.id);
      if (!night && m.level > 0 && !l.override && l.dayOnMinutes > th.dayBurnMin) want1('day_burn', 'light', l.id);
    }
    this.quiet = initial;
    for (const [key, w] of want) {
      if (!this.alarms.has(key)) this.raise(w.type, w.kind, w.id, w.extra);
    }
    for (const [key, a] of [...this.alarms]) {
      a.children = childCount.get(key) || 0;
      if (!want.has(key)) this.clear(key);
    }
    this.quiet = false;
    // alarm severity per light for the map
    const sevOf = new Map();
    for (const a of this.alarms.values()) {
      const r = SEVERITY[a.sev].rank;
      if (a.assetKind === 'light') sevOf.set(a.assetId, Math.max(sevOf.get(a.assetId) || 0, r));
    }
    for (const l of this.lights) {
      const s = sevOf.get(l.id) || 0;
      if (s !== l.alarmRank) {
        l.alarmRank = s;
        this.changed.add(l.id);
      }
    }
    this.emit('evaluated');
  }

  drainChanges() {
    const out = [...this.changed].map((id) => this.byId.get(id)).filter(Boolean);
    this.changed.clear();
    return out;
  }

  // ---------- rules ----------
  runRules(kind, payload) {
    for (const r of this.rules) {
      if (!r.enabled || r.trigger.kind !== kind) continue;
      if (kind === 'alarm') {
        if (r.trigger.types?.length && !r.trigger.types.includes(payload.type)) continue;
        if (r.trigger.zone !== undefined && r.trigger.zone !== '' && this.alarmScope(payload).zone !== Number(r.trigger.zone)) continue;
        if (r.trigger.mainRoad && payload.assetKind === 'light' && !['primary', 'secondary', 'trunk'].includes(this.byId.get(payload.assetId)?.cls)) continue;
        this.fire(r, payload);
      } else if (kind === 'env') {
        const { metric, op, value } = r.trigger;
        const v = this.env[metric];
        const hit = op === '<' ? v < value : v > value;
        if (hit && !r.active) {
          r.active = true;
          this.fire(r, null);
        } else if (!hit && r.active) {
          r.active = false;
          if (r.actions.some((a) => a.type === 'setLevel')) {
            this.setOverride({ type: 'city' }, null, null, r.name);
            this.log(`Luật “${r.name}”: điều kiện đã hết, trả về chạy theo lịch.`, 'rule');
          }
        }
      }
    }
  }
  fire(rule, alarm) {
    rule.count = (rule.count || 0) + 1;
    const asset = alarm ? this.alarmAsset(alarm) : null;
    const where = alarm ? `${alarm.label} tại ${asset?.code || asset?.name || ''}` : `${this.envLabel(rule.trigger.metric)} ${rule.trigger.op} ${rule.trigger.value}`;
    for (const act of rule.actions) {
      if (act.type === 'workorder' && alarm && !alarm.woId) {
        const wo = this.createWorkOrder({ alarm, priority: act.priority, kind: 'Sửa chữa', auto: rule.name });
        if (act.autoAssign) this.autoAssign(wo);
      } else if (act.type === 'notify') {
        this.log(`Luật “${rule.name}”: gửi ${act.channel} tới ${act.to} — ${where} (mô phỏng).`, 'rule');
      } else if (act.type === 'setLevel') {
        let scope = { type: 'city' };
        if (alarm) {
          const sc = this.alarmScope(alarm);
          if (act.scope === 'route' && sc.route !== undefined) scope = { type: 'route', id: sc.route };
          else if (act.scope === 'zone' && sc.zone !== undefined) scope = { type: 'zone', id: sc.zone };
          else if (act.scope === 'cabinet' && sc.cabinet !== undefined) scope = { type: 'cabinet', id: sc.cabinet };
        }
        this.setOverride(scope, act.level, act.duration || null, `Luật: ${rule.name}`);
      }
    }
    this.log(`Luật “${rule.name}” được kích hoạt: ${where}.`, 'rule');
    this.emit('rule', { rule, alarm });
  }
  envLabel(m) {
    return { visibility: 'Tầm nhìn (m)', aqi: 'AQI', temp: 'Nhiệt độ (°C)' }[m] || m;
  }
  setEnv(patch) {
    Object.assign(this.env, patch);
    this.runRules('env');
    this.emit('env', this.env);
  }

  // ---------- work orders ----------
  createWorkOrder({ alarm = null, assetKind, assetId, priority = 'Cao', kind = 'Sửa chữa', title, auto = null, techId = null }) {
    const ak = alarm ? alarm.assetKind : assetKind;
    const aid = alarm ? alarm.assetId : assetId;
    const asset = ak === 'light' ? this.byId.get(aid) : ak === 'cabinet' ? this.cabinets[aid] : this.zones[aid];
    const coord = ak === 'zone' ? this.zoneCenter(aid) : asset.coord;
    const wo = {
      id: this.woSeq,
      code: `WO-${String(this.woSeq++).padStart(4, '0')}`,
      kind,
      priority,
      assetKind: ak,
      assetId: aid,
      assetCode: asset.code || asset.name,
      coord,
      alarmKey: alarm?.key || null,
      title: title || (alarm ? `${alarm.label} · ${asset.code || asset.name}` : `${kind} · ${asset.code || asset.name}`),
      status: 'new',
      techId: null,
      created: this.t,
      log: [{ t: this.t, text: auto ? `Tạo tự động bởi luật “${auto}”` : 'Tạo lệnh' }],
      report: null,
      proposal: null,
    };
    if (alarm) alarm.woId = wo.id;
    this.workOrders.unshift(wo);
    this.log(`Tạo ${wo.code}: ${wo.title} (ưu tiên ${priority}).`, 'wo', { wo: wo.id });
    if (techId !== null) this.assign(wo, techId);
    this.emit('wo', wo);
    return wo;
  }
  zoneCenter(z) {
    const ls = this.lights.filter((l) => l.zone === z);
    return [ls.reduce((s, l) => s + l.coord[0], 0) / ls.length, ls.reduce((s, l) => s + l.coord[1], 0) / ls.length];
  }
  wo(id) {
    return this.workOrders.find((w) => w.id === id);
  }
  tech(id) {
    return this.techs.find((t) => t.id === id);
  }
  // nearest available technician by road distance
  suggestTech(wo) {
    if (!this.router) return this.techs[0];
    let best = null;
    for (const t of this.techs) {
      const load = this.workOrders.filter((w) => w.techId === t.id && !['done', 'pending_approval'].includes(w.status)).length;
      const d = this.router.route(t.pos, wo.coord).length + load * 800;
      if (!best || d < best.d) best = { t, d };
    }
    return best?.t;
  }
  autoAssign(wo) {
    const t = this.suggestTech(wo);
    if (t) this.assign(wo, t.id);
  }
  assign(wo, techId) {
    const t = this.tech(techId);
    wo.techId = techId;
    if (wo.status === 'new') wo.status = 'assigned';
    wo.log.push({ t: this.t, text: `Giao cho ${t.name}` });
    this.log(`${wo.code} giao cho ${t.name}.`, 'wo', { wo: wo.id });
    this.emit('wo', wo);
  }
  // Ordered stops for a technician's open jobs
  planRoute(techId) {
    const t = this.tech(techId);
    const jobs = this.workOrders.filter((w) => w.techId === techId && ['assigned', 'enroute'].includes(w.status));
    if (!jobs.length || !this.router) return { jobs: [], legs: [], length: 0 };
    const pri = { Khẩn: 0, Cao: 1, Thường: 2 };
    const urgent = jobs.filter((j) => pri[j.priority] === 0);
    const rest = jobs.filter((j) => pri[j.priority] !== 0);
    // urgent jobs first, then the rest in the shortest order
    const ordered = [];
    let from = t.pos;
    for (const group of [urgent, rest]) {
      if (!group.length) continue;
      const tour = this.router.tour(from, group.map((j) => j.coord));
      tour.order.forEach((i) => ordered.push(group[i]));
      from = ordered[ordered.length - 1].coord;
    }
    const legs = [];
    let prev = t.pos;
    let total = 0;
    for (const j of ordered) {
      const r = this.router.route(prev, j.coord);
      legs.push({ wo: j.id, ...r });
      total += r.length;
      prev = j.coord;
    }
    t.plan = { jobs: ordered.map((j) => j.id), legs, length: total };
    return t.plan;
  }
  startTravel(techId, woId) {
    const t = this.tech(techId);
    const wo = this.wo(woId);
    const r = this.router ? this.router.route(t.pos, wo.coord) : { coords: [t.pos, wo.coord], length: distanceM(t.pos, wo.coord) };
    t.trip = { woId, coords: r.coords, cum: cumulative(r.coords), length: r.length, start: this.t };
    t.status = 'enroute';
    wo.status = 'enroute';
    wo.eta = this.t + r.length / SPEED;
    wo.log.push({ t: this.t, text: `${t.name} bắt đầu di chuyển, ${(r.length / 1000).toFixed(1)} km, dự kiến ${Math.max(1, Math.round(r.length / SPEED))} phút` });
    this.log(`${t.name} đang tới ${wo.assetCode} (${wo.code}).`, 'tech', { wo: wo.id });
    this.emit('wo', wo);
  }
  checkIn(woId) {
    const wo = this.wo(woId);
    const t = this.tech(wo.techId);
    const d = distanceM(t.pos, wo.coord);
    if (d > 40) return { ok: false, distance: d };
    wo.status = 'onsite';
    wo.checkIn = { t: this.t, coord: [...t.pos], distance: d };
    t.status = 'onsite';
    wo.log.push({ t: this.t, text: `Check-in tại hiện trường (cách tài sản ${d.toFixed(0)} m)` });
    this.log(`${t.name} check-in tại ${wo.assetCode}.`, 'tech', { wo: wo.id });
    this.emit('wo', wo);
    return { ok: true, distance: d };
  }
  consume(materials) {
    for (const m of materials || []) {
      const it = this.inventory.find((i) => i.id === m.item);
      if (it) it.stock = Math.max(0, it.stock - m.qty);
    }
  }
  completeWorkOrder(woId, report) {
    const wo = this.wo(woId);
    wo.report = { ...report, t: this.t };
    wo.status = 'done';
    wo.closed = this.t;
    this.consume(report.materials);
    this.fixAsset(wo, report.diagnosis || wo.kind);
    const t = this.tech(wo.techId);
    if (t) t.status = 'idle';
    wo.log.push({ t: this.t, text: `Hoàn thành: ${report.diagnosis || ''}` });
    this.log(`${wo.code} hoàn thành bởi ${t?.name ?? '—'}.`, 'wo', { wo: wo.id });
    this.evaluate();
    this.emit('wo', wo);
  }
  submitProposal(woId, proposal) {
    const wo = this.wo(woId);
    wo.proposal = { ...proposal, t: this.t, decision: null };
    wo.status = 'pending_approval';
    const t = this.tech(wo.techId);
    if (t) t.status = 'idle';
    wo.log.push({ t: this.t, text: `Gửi đề xuất về trụ sở: ${proposal.reason}` });
    this.log(`${t?.name ?? 'Thợ'} gửi đề xuất ${wo.code} chờ duyệt (${proposal.total.toLocaleString('vi-VN')} đ).`, 'approval', { wo: wo.id });
    this.emit('wo', wo);
  }
  decide(woId, approve, note = '') {
    const wo = this.wo(woId);
    wo.proposal.decision = approve ? 'approved' : 'rejected';
    wo.proposal.decidedAt = this.t;
    wo.proposal.note = note;
    if (approve) {
      wo.status = 'assigned';
      wo.kind = wo.proposal.kind || 'Thay thế';
      wo.approvedMaterials = wo.proposal.items;
      wo.log.push({ t: this.t, text: `Trụ sở duyệt kế hoạch ${note ? `: ${note}` : ''}` });
      this.log(`Trụ sở duyệt đề xuất ${wo.code}; giao lại thợ thực hiện thay thế.`, 'approval', { wo: wo.id });
    } else {
      wo.status = 'assigned';
      wo.log.push({ t: this.t, text: `Trụ sở từ chối: ${note || 'yêu cầu sửa tại chỗ'}` });
      this.log(`Trụ sở từ chối đề xuất ${wo.code}${note ? `: ${note}` : ''}.`, 'approval', { wo: wo.id });
    }
    this.emit('wo', wo);
  }
  fixAsset(wo, note) {
    const record = { date: dateOf(this.t), kind: wo.kind, note, team: this.tech(wo.techId)?.name || '—', wo: wo.code };
    if (wo.assetKind === 'light') {
      const l = this.byId.get(wo.assetId);
      if (!l) return;
      if (l.fault === 'tilt') l.tilt = 0.4;
      l.fault = null;
      l.vOffset = 0;
      l.dayOnMinutes = 0;
      l.history.unshift(record);
      if (wo.kind !== 'Sửa chữa') l.lastMaint = dateOf(this.t);
    } else if (wo.assetKind === 'cabinet') {
      const c = this.cabinets[wo.assetId];
      c.fault = null;
      c.door = 'closed';
      c.vOffset = 0;
      (c.history ||= []).unshift(record);
    } else {
      this.zones[wo.assetId].gatewayDown = false;
    }
    if (wo.alarmKey) this.clear(wo.alarmKey);
  }

  // ---------- assets ----------
  addLights(coords, tpl) {
    const added = [];
    for (const c of coords) {
      const cab = tpl.cabinet === 'auto' || tpl.cabinet === undefined
        ? this.cabinets.reduce((b, x) => (distanceM(x.coord, c) < distanceM(b.coord, c) ? x : b), this.cabinets[0])
        : this.cabinets[Number(tpl.cabinet)];
      let routeName = tpl.routeName?.trim();
      if (!routeName) {
        const near = this.lights.reduce((b, l) => (!b || distanceM(l.coord, c) < distanceM(b.coord, c) ? l : b), null);
        routeName = near && distanceM(near.coord, c) < 45 ? near.routeName : 'Tuyến mới';
      }
      let route = this.routes.find((r) => r.name === routeName);
      if (!route) {
        route = { id: this.routes.length, name: routeName, vOffset: 0 };
        this.routes.push(route);
      }
      const id = this.nextLightId++;
      const smart = tpl.type !== 'sodium';
      const w = Number(tpl.watt) || 90;
      const l = {
        id,
        kind: 'light',
        code: `${this.site.prefix}-N${String(id + 1).padStart(4, '0')}`,
        coord: c,
        cls: tpl.cls || 'minor',
        roadLabel: 'Lắp mới',
        routeName,
        route: route.id,
        zone: this.zoneOf(c),
        cabinet: cab.id,
        phase: id % 3,
        smart,
        nominal: w,
        legacyW: smart ? Math.round(w * 1.8) : w,
        ledW: smart ? w : Math.round(w / 1.8),
        luminaire: smart ? LUMINAIRES[w] || `LED ${w} W` : `Sodium cao áp ${w} W`,
        cct: tpl.cct || '4000 K',
        controller: smart ? tpl.controller || 'Zhaga D4i · NB-IoT' : 'Không (bật/tắt theo tủ)',
        firmware: smart ? 'v2.6.1' : '—',
        sensors: smart ? [...(tpl.sensors || [])] : [],
        poleHeight: Number(tpl.poleHeight) || 9,
        poleMaterial: 'Thép mạ kẽm',
        installDate: dateOf(this.t),
        warrantyEnd: new Date(dateOf(this.t).getTime() + 5 * 365 * 864e5),
        burnHours: 0,
        history: [{ date: dateOf(this.t), kind: 'Lắp đặt', note: 'Lắp mới, nghiệm thu đạt', team: this.site.teams[0] }],
        lastMaint: dateOf(this.t),
        fault: null,
        override: null,
        dayOnMinutes: 0,
        motionUntil: 0,
        tilt: 0.3,
        vOffset: 0,
        isNew: true,
      };
      this.lights.push(l);
      this.byId.set(id, l);
      added.push(l);
    }
    this.log(`Thêm ${added.length} đèn mới (${added[0]?.luminaire}) vào ${added[0]?.routeName}.`, 'asset');
    this.evaluate();
    this.emit('topology');
    return added;
  }
  removeLights(ids) {
    const set = new Set(ids);
    this.lights = this.lights.filter((l) => !set.has(l.id));
    ids.forEach((id) => this.byId.delete(id));
    for (const [k, a] of [...this.alarms]) if (a.assetKind === 'light' && set.has(a.assetId)) this.alarms.delete(k);
    this.log(`Gỡ ${ids.length} đèn khỏi hệ thống.`, 'asset');
    this.evaluate();
    this.emit('topology');
  }
  bulkUpdate(scope, patch) {
    const ls = this.scopeLights(scope);
    for (const l of ls) {
      if (patch.convertLed && !l.smart) {
        l.smart = true;
        l.nominal = l.ledW;
        l.luminaire = LUMINAIRES[l.ledW] || `LED ${l.ledW} W`;
        l.cct = '4000 K';
        l.controller = 'Zhaga D4i · NB-IoT';
        l.firmware = 'v2.6.1';
      }
      if (patch.watt && l.smart) {
        l.nominal = Number(patch.watt);
        l.ledW = l.nominal;
        l.luminaire = LUMINAIRES[l.nominal] || `LED ${l.nominal} W`;
      }
      if (patch.controller && l.smart) l.controller = patch.controller;
      if (patch.addSensor && l.smart && !l.sensors.includes(patch.addSensor)) l.sensors.push(patch.addSensor);
      if (patch.cabinet !== undefined && patch.cabinet !== '') l.cabinet = Number(patch.cabinet);
      if (patch.firmware && l.smart) l.firmware = patch.firmware;
    }
    this.log(`Cập nhật hàng loạt ${ls.length} đèn (${this.scopeLabel(scope)}).`, 'asset');
    this.evaluate();
    this.emit('topology');
    return ls.length;
  }

  // ---------- simulation ----------
  baselinePower(t) {
    if (!isNight(t)) return 0;
    let w = 0;
    for (const l of this.lights) w += l.legacyW * 1.1;
    return w / 1000;
  }
  totalPower(t) {
    let w = 0;
    for (const l of this.lights) w += this.measure(l, t).W;
    return w / 1000;
  }
  prefill() {
    for (let t = this.t - DAY; t < this.t; t += BUCKET) this.record(t, BUCKET, this.totalPower(t + BUCKET / 2));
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
    const t = this.t;
    const night = isNight(t);
    let w = 0;
    const motionRule = this.rules.find((r) => r.trigger.kind === 'motion' && r.enabled);
    for (const l of this.lights) {
      const m = this.measure(l, t);
      w += m.W;
      if (m.level > 0) l.burnHours += dt / 60;
      if (!night && m.level > 0 && !l.override) l.dayOnMinutes += dt;
      if (night && l.sensors.includes('motion') && this.rand() < (dt / 60) * traffic(t) * 4) {
        l.motionUntil = t + 3;
        if (motionRule) {
          for (const o of this.lights) if (o.route === l.route && o.smart && distanceM(o.coord, l.coord) < 120) o.motionUntil = t + 3;
        }
      }
      // rare background faults
      if (!l.fault && this.rand() < (dt / 60) * 0.00025) {
        const r = this.rand();
        l.fault = r < 0.5 ? 'lamp_fail' : r < 0.8 ? 'comm_loss' : l.smart ? 'over_power' : 'day_burn';
      }
    }
    for (const l of this.lights) if (l.override?.until && l.override.until <= t) l.override = null;
    this.record(t, dt, w / 1000);
    this.moveTechs(dt);
    this.t += dt;
    if (mod(this.t) < mod(t)) for (const l of this.lights) l.dayOnMinutes = 0;
  }
  moveTechs(dt) {
    for (const tech of this.techs) {
      if (tech.status !== 'enroute' || !tech.trip) continue;
      const d = (this.t + dt - tech.trip.start) * SPEED;
      tech.pos = along(tech.trip.coords, tech.trip.cum, d);
      if (d >= tech.trip.length) {
        tech.status = 'arrived';
        const wo = this.wo(tech.trip.woId);
        wo.log.push({ t: this.t, text: `${tech.name} đã tới nơi` });
        this.log(`${tech.name} đã tới ${wo.assetCode}, chờ check-in.`, 'tech', { wo: wo.id });
        tech.trip = null;
        this.emit('wo', wo);
      }
    }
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
  jumpTo(hm) {
    let target = Math.floor(this.t / DAY) * DAY + parseHM(hm);
    if (target <= this.t) target += DAY;
    while (this.t < target) this.step(Math.min(5, target - this.t));
    this.evaluate();
    this.emit('tick');
  }

  history() {
    const cur = Math.floor(this.t / BUCKET);
    const actual = [];
    const baseline = [];
    for (let abs = cur - BUCKETS + 1; abs <= cur; abs++) {
      const i = ((abs % BUCKETS) + BUCKETS) % BUCKETS;
      const ok = this.bucketOf[i] === abs && this.mins[i] > 0;
      actual.push(ok ? this.sum[i] / this.mins[i] : 0);
      baseline.push(ok ? this.base[i] / this.mins[i] : 0);
    }
    return { actual, baseline };
  }
  stats(scope = { type: 'city' }) {
    let total = 0, lit = 0, working = 0, w = 0, offline = 0, faults = 0;
    for (const l of this.lights) {
      if (!this.inScope(l, scope)) continue;
      total++;
      const m = l.m || this.measure(l);
      if (m.level > 0 && m.status !== 'fault') lit++;
      if (m.status !== 'fault' && m.status !== 'offline') working++;
      if (m.status === 'offline') offline++;
      if (m.status === 'fault') faults++;
      w += m.W;
    }
    let alarms = 0;
    for (const a of this.alarms.values()) {
      const sc = this.alarmScope(a);
      if (scope.type === 'city' || (scope.type === 'zone' && sc.zone === scope.id) || (scope.type === 'route' && sc.route === scope.id) || (scope.type === 'cabinet' && sc.cabinet === scope.id) || (scope.type === 'light' && a.assetKind === 'light' && a.assetId === scope.id)) alarms++;
    }
    return { total, lit, working, offline, faults, kw: w / 1000, availability: total ? (working / total) * 100 : 0, alarms };
  }
  energy24() {
    let kwh = 0, base = 0;
    for (let i = 0; i < BUCKETS; i++) {
      kwh += this.sum[i] / 60;
      base += this.base[i] / 60;
    }
    return { kwh, base, saving: base > 0 ? (1 - kwh / base) * 100 : null };
  }
  dueMaintenance() {
    const now = dateOf(this.t);
    return this.lights.filter((l) => (now - l.lastMaint) / 864e5 > 365 || l.burnHours > 45000);
  }

  roiDefaults() {
    const n = this.lights.length;
    const oldW = this.lights.reduce((s, l) => s + l.legacyW, 0) / n;
    const newW = this.lights.reduce((s, l) => s + l.ledW, 0) / n;
    const s = this.schedules.find((x) => x.scope.type === 'city' && x.enabled);
    let prof = 0, full = 0;
    for (let t = SUNSET; t < SUNSET + DAY; t += 10) {
      if (!isNight(t)) continue;
      prof += ledPower(100, s ? this.scheduleLevel(s, t) : 100, true);
      full += ledPower(100, 100, true);
    }
    return { lights: n, oldW: Math.round(oldW), newW: Math.round(newW), hours: 12, dimSaving: Math.round((1 - prof / full) * 100), price: 2000, capex: 6000000, co2: 0.68 };
  }
}

function defaultSchedules(e) {
  const ev = Math.min(e.site.eventZone, e.zones.length - 1);
  return [
    { id: 1, name: 'Lịch thiên văn toàn khu (giảm 40% đêm khuya)', enabled: true, scope: { type: 'city' }, mode: 'astro', onOffset: 0, offOffset: 0, base: 100, steps: [{ at: '22:30', level: 60 }, { at: '05:00', level: 100 }], days: [] },
    { id: 2, name: `Cuối tuần: ${e.zones[ev]?.name ?? 'khu trung tâm'} sáng 100% đến 24h`, enabled: true, scope: { type: 'zone', id: ev }, mode: 'astro', onOffset: -10, offOffset: 0, base: 100, steps: [{ at: '00:00', level: 70 }, { at: '05:00', level: 100 }], days: [5, 6, 0] },
    { id: 3, name: `${e.cabinets[2]?.name ?? 'Tủ T03'}: thích ứng cảm biến chuyển động`, enabled: true, scope: { type: 'cabinet', id: Math.min(2, e.cabinets.length - 1) }, mode: 'astro', onOffset: 0, offOffset: 0, base: 100, steps: [{ at: '21:00', level: 70 }], days: [], adaptive: true, adaptiveMin: 30 },
  ];
}

function defaultRules() {
  return [
    { id: 1, name: 'Tủ mất nguồn → lệnh khẩn + SMS đội trực', enabled: true, trigger: { kind: 'alarm', types: ['phase_loss'] }, actions: [{ type: 'workorder', priority: 'Khẩn', autoAssign: true }, { type: 'notify', channel: 'SMS', to: 'đội trực ca' }] },
    { id: 2, name: 'Cột nghiêng / va chạm → lệnh khẩn + báo Trung tâm điều hành', enabled: true, trigger: { kind: 'alarm', types: ['tilt'] }, actions: [{ type: 'workorder', priority: 'Khẩn', autoAssign: true }, { type: 'notify', channel: 'thông báo', to: 'Trung tâm điều hành đô thị (IOC)' }] },
    { id: 3, name: 'Hỏng đèn trục chính → lệnh sửa chữa ưu tiên cao', enabled: true, trigger: { kind: 'alarm', types: ['lamp_fail'], mainRoad: true }, actions: [{ type: 'workorder', priority: 'Cao', autoAssign: false }] },
    { id: 4, name: 'Mở cửa tủ → cảnh báo an ninh', enabled: true, trigger: { kind: 'alarm', types: ['door_open'] }, actions: [{ type: 'notify', channel: 'thông báo đẩy', to: 'bảo vệ & đội trực' }] },
    { id: 5, name: 'Tầm nhìn < 200 m (sương mù, mưa lớn) → tăng sáng 100%', enabled: true, trigger: { kind: 'env', metric: 'visibility', op: '<', value: 200 }, actions: [{ type: 'setLevel', scope: 'city', level: 100, duration: 120 }, { type: 'notify', channel: 'thông báo', to: 'Trung tâm điều hành' }] },
    { id: 6, name: 'Phát hiện chuyển động → sáng trước 120 m trên cùng tuyến', enabled: true, trigger: { kind: 'motion' }, actions: [] },
  ];
}
