// Leasing Twin: money side of the building, pure functions (no DOM, runs in Node).
// Months are integers (year * 12 + month 0..11), rents are VND per m² per month.
//   lease  { start, months, rent, esc (%/year), free (months), deposit, tenant?, next?, assumed? }
//   terms  { price, free, months, start, esc, deposit }  what an offer says
//   unit   { id, area, price (asking), status, lease?, vacantSince? }

export const monthOf = (ts = Date.now()) => {
  const d = new Date(ts);
  return d.getFullYear() * 12 + d.getMonth();
};
export const monthText = (m) => `${String((((m % 12) + 12) % 12) + 1).padStart(2, '0')}/${Math.floor(m / 12)}`;

// "03/2027", "2027-03", "15/03/2027", "2027-03-15" -> { m, day } or null
export function parseDate(s) {
  const t = String(s ?? '').trim();
  let y;
  let m;
  let d = null;
  let r;
  if ((r = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?(?:[T ].*)?$/.exec(t))) [y, m, d] = [+r[1], +r[2], r[3] ? +r[3] : null];
  else if ((r = /^(?:(\d{1,2})[-/.])?(\d{1,2})[-/.](\d{4})$/.exec(t))) [d, m, y] = [r[1] ? +r[1] : null, +r[2], +r[3]];
  else return null;
  if (m < 1 || m > 12 || y < 1990 || y > 2100 || (d != null && (d < 1 || d > 31))) return null;
  return { m: y * 12 + m - 1, day: d };
}

export const ASSUME = {
  horizon: 36, // months compared
  discount: 10, // %/year
  conv: 20, // % of suitable enquiries that end in a lease
  m2pp: 8, // m² per person, to turn a headcount into an area
  elastic: 4, // 1% cheaper (net effective) -> this many % more signings
  renew: 65, // % of expiring tenants who stay
  gap: 4, // months empty when they leave
  floor: 92, // lowest net effective rent the leasing team may accept, % of asking
  wall: 1.6e6, // VND per metre of new partition (3 m high, both sides finished)
  door: 9e6, // VND per new or moved entrance door
  strip: 0.5e6, // VND per metre of partition removed
  fit: 0.25e6, // VND per m² to separate power, air and fire detection
};

// ---------------------------------------------------------------- leases
export const leaseEnd = (l) => l.start + l.months - 1; // last month paid for
export function rentOf(l, m) {
  if (!l) return 0;
  if (l.next && m >= l.next.start) return rentOf(l.next, m);
  if (m < l.start || m > leaseEnd(l) || m - l.start < (l.free || 0)) return 0;
  return l.rent * (1 + (l.esc || 0) / 100) ** Math.floor((m - l.start) / 12);
}
export const lastEnd = (l) => leaseEnd(l?.next || l);
export const monthsLeft = (l, now) => lastEnd(l) - now;

// Simulated contract for the sample building: deterministic for a given random stream, always relative to
// today so the demo does not go stale.
export function seedLease(asking, r, now) {
  const months = [24, 36, 36, 60][Math.floor(r() * 4)];
  const gone = Math.floor(r() * months);
  const esc = [0, 3, 5][Math.floor(r() * 3)];
  const rent = Math.round((asking * (0.97 - Math.min(0.16, (gone / 12) * 0.045) + (r() - 0.5) * 0.05)) / 5000) * 5000;
  return { start: now - gone, months, rent, esc, free: 0, deposit: 3 };
}

// Make lease / vacantSince agree with the status, whoever changed it (by hand, by a hold, by a deal).
export function settle(u, now, changedAt = null) {
  if (u.status === 'leased') {
    u.lease ||= { start: changedAt ?? now, months: 36, rent: u.price, esc: 0, free: 0, deposit: 3, assumed: true };
    u.vacantSince = null;
  } else {
    if (u.lease) u.vacantSince = changedAt ?? now;
    u.lease = null;
    u.vacantSince ??= changedAt ?? now;
  }
  return u;
}

export const EXPIRY = [
  { key: 'vacant', label: 'Chưa có hợp đồng', color: '#d13b3b' },
  { key: 'm3', label: 'Hết hạn trong 3 tháng', color: '#c2570c', max: 3 },
  { key: 'm6', label: '4–6 tháng', color: '#ec8a34', max: 6 },
  { key: 'm12', label: '7–12 tháng', color: '#f6c987', max: 12 },
  { key: 'later', label: 'Trên 12 tháng', color: '#7f9ab8', max: Infinity },
];
export function expiryKey(u, now) {
  if (u.status !== 'leased' || !u.lease) return 'vacant';
  const left = monthsLeft(u.lease, now);
  return EXPIRY.find((e) => e.max != null && left <= e.max).key;
}

export function rentRoll(units, now) {
  const s = { area: 0, leasedArea: 0, collect: 0, loss: 0, lost: 0, vacant: 0, wale: 0, buckets: Object.fromEntries(EXPIRY.map((e) => [e.key, { n: 0, area: 0, rent: 0 }])) };
  let w = 0;
  for (const u of units) {
    s.area += u.area;
    const b = s.buckets[expiryKey(u, now)];
    b.n++;
    b.area += u.area;
    if (u.status === 'leased' && u.lease) {
      const rent = rentOf(u.lease, now) * u.area;
      s.leasedArea += u.area;
      s.collect += rent;
      b.rent += rent;
      w += rent * Math.max(0, monthsLeft(u.lease, now));
    } else {
      const ask = u.price * u.area;
      s.vacant++;
      s.loss += ask;
      s.lost += ask * Math.max(0, now - (u.vacantSince ?? now));
      b.rent += ask;
    }
  }
  s.wale = s.collect ? w / s.collect / 12 : 0; // years, weighted by rent
  s.occ = s.area ? s.leasedArea / s.area : 0;
  s.occMoney = s.collect + s.loss ? s.collect / (s.collect + s.loss) : 0;
  return s;
}

// Month by month: signed rent, expected renewals and re-lets, open deals (weighted by stage), and what is
// left uncollected. Empty units without a deal are NOT assumed to be let: that is the point of the chart.
export const STAGE_ODDS = { approval: 0.25, sent: 0.3, counter: 0.5, agreed: 0.9 };
export function forecast(units, deals = [], { now, months = 12, assume = ASSUME } = {}) {
  const pr = assume.renew / 100;
  const best = new Map(); // one deal per unit: the likeliest
  for (const d of deals) {
    const o = STAGE_ODDS[d.status];
    if (o && (!best.has(d.unit) || o > STAGE_ODDS[best.get(d.unit).status])) best.set(d.unit, d);
  }
  return Array.from({ length: months }, (_, i) => {
    const m = now + i;
    const r = { m, signed: 0, renew: 0, deals: 0, gap: 0 };
    for (const u of units) {
      const ask = u.price * u.area;
      const d = best.get(u.id);
      if (u.status === 'leased' && u.lease) {
        const rent = rentOf(u.lease, m) * u.area;
        if (m <= lastEnd(u.lease)) {
          r.signed += rent;
          // inside a rent-free period nothing is collected
          if (!rent) r.gap += ask;
          continue;
        }
        const old = rentOf({ ...(u.lease.next || u.lease), free: 0 }, lastEnd(u.lease)) * u.area;
        let exp = pr * old + (m > lastEnd(u.lease) + assume.gap ? (1 - pr) * ask : 0);
        if (d && d.kind === 'renew') {
          const t = termsOf(d);
          const o = STAGE_ODDS[d.status];
          const dv = o * rentOf(asLease(t), m) * u.area;
          r.deals += dv;
          exp *= 1 - o;
          r.renew += exp;
          r.gap += Math.max(0, Math.max(old, ask) - exp - dv);
        } else {
          r.renew += exp;
          r.gap += Math.max(0, Math.max(old, ask) - exp);
        }
      } else {
        const dv = d ? STAGE_ODDS[d.status] * rentOf(asLease(termsOf(d)), m) * u.area : 0;
        r.deals += dv;
        r.gap += Math.max(0, ask - dv);
      }
    }
    return r;
  });
}

// ---------------------------------------------------------------- offers
export const termsOf = (d) => d.rounds[d.rounds.length - 1].terms;
export const asLease = (t) => ({ start: t.start, months: t.months, rent: t.price, esc: t.esc || 0, free: t.free || 0, deposit: t.deposit });
// average rent per m² per month over the whole term, rent-free months and yearly increases included
export function effective(t) {
  if (!(t.months > 0)) return 0;
  let s = 0;
  for (let k = Math.min(t.free || 0, t.months); k < t.months; k++) s += t.price * (1 + (t.esc || 0) / 100) ** Math.floor(k / 12);
  return s / t.months;
}
export const contractValue = (t, area) => effective(t) * t.months * area;
export function cleanTerms(t, { now, asking }) {
  const n = (v, d, lo, hi) => {
    const x = Number(v);
    return v === '' || v == null || !Number.isFinite(x) ? d : Math.max(lo, Math.min(hi, x));
  };
  const months = Math.round(n(t.months, 36, 1, 240));
  return {
    price: Math.round(n(t.price, asking, 0, 1e8)),
    free: Math.min(months - 1, Math.round(n(t.free, 0, 0, 24))),
    months,
    start: Math.round(n(t.start, now + 1, now - 240, now + 240)),
    esc: n(t.esc, 0, 0, 30),
    deposit: Math.round(n(t.deposit, 3, 0, 24)),
  };
}

// Ways to answer a tenant that cost the landlord the same: each reaches the target net effective rent.
export function counterIdeas(owner, tenant, { floor = 0 } = {}) {
  const target = Math.max(floor, (effective(owner) + effective(tenant)) / 2);
  const ok = (t) => effective(t) >= target - 0.5;
  const out = [];
  let a = null;
  for (let free = 0; free <= 12; free++) {
    const t = { ...tenant, price: owner.price, esc: owner.esc, free };
    if (ok(t)) a = t;
    else break;
  }
  if (a) out.push({ key: 'headline', terms: a });
  for (const [months, esc] of [[tenant.months, 3], [tenant.months, 5], [Math.max(60, tenant.months), 5], [Math.max(60, tenant.months), 7]]) {
    const t = { ...tenant, months, esc: Math.max(esc, tenant.esc || 0) };
    if (ok(t)) {
      out.push({ key: 'growth', terms: t });
      break;
    }
  }
  const unitEff = effective({ ...tenant, price: 1 });
  if (unitEff > 0) {
    const price = Math.min(owner.price, Math.ceil(target / unitEff / 5000) * 5000);
    const t = { ...tenant, price };
    if (ok(t)) out.push({ key: 'middle', terms: t });
  }
  const same = (x, y) => ['price', 'free', 'months', 'esc'].every((k) => (x[k] || 0) === (y[k] || 0));
  return out.filter((x, i) => !same(x.terms, tenant) && !same(x.terms, owner) && out.findIndex((y) => same(x.terms, y.terms)) === i).map((x) => ({ ...x, eff: effective(x.terms) }));
}

// ---------------------------------------------------------------- demand and the "what should we do with this space" comparison
// How well a space suits an enquiry: 1 when it is about the size asked for, fading out when too small or too big.
export function suits(area, need) {
  if (!need) return 0;
  const r = area / need;
  if (r < 0.8 || r > 1.9) return 0;
  if (r < 0.95) return (r - 0.8) / 0.15;
  return r <= 1.3 ? 1 : (1.9 - r) / 0.6;
}
// Expected signings per month for a space of this size: every enquiry of the last `days` days counts, shared
// with the other empty spaces that would suit it as well.
export function demand(area, leads, stock, { days = 30, assume = ASSUME } = {}) {
  let n = 0;
  let share = 0;
  for (const l of leads) {
    const need = (l.people || 0) * assume.m2pp;
    const w = suits(area, need);
    if (!w) continue;
    n += w;
    share += w / Math.max(1, w + stock.reduce((s, a) => s + suits(a, need), 0));
  }
  return { asks: n, rate: (share * (30 / days) * assume.conv) / 100 + 0.03 };
}
// `since`: months that this kind of space has already been on offer without a tenant. The enquiries count as much
// as two lettings would, so every two months of standing empty add one month to the estimate.
export function waitMonths(rate, { price, asking, free = 0, months = 36, since = 0 }, assume = ASSUME) {
  const eff = (price * (months - free)) / months;
  const cut = Math.max(-0.2, 1 - eff / asking);
  return Math.max(1, Math.min(24, (1 / rate + Math.max(0, since) / 2) / Math.max(0.2, 1 + assume.elastic * cut)));
}

// option { parts: [{ area, price, free, wait, esc }], capex, commission } -> cash over the horizon
export function evaluate(option, assume = ASSUME) {
  const H = assume.horizon;
  const d = (1 + assume.discount / 100) ** (1 / 12) - 1;
  const cash = new Array(H).fill(0);
  cash[0] -= option.capex || 0;
  for (const p of option.parts) {
    const from = p.wait + (p.free || 0);
    for (let m = 0; m < H; m++) {
      const share = Math.max(0, Math.min(1, m + 1 - from));
      if (share) cash[m] += share * p.area * p.price * (1 + (p.esc || 0) / 100) ** Math.floor(Math.max(0, m - p.wait) / 12);
    }
    const at = Math.floor(p.wait);
    if (at < H) cash[at] -= (option.commission || 0) * p.area * p.price;
  }
  let npv = 0;
  let sum = 0;
  let back = null;
  cash.forEach((c, m) => {
    npv += c / (1 + d) ** m;
    sum += c;
    if (back == null && sum >= 0 && m >= Math.min(...option.parts.map((p) => p.wait))) back = m + 1;
  });
  return { npv, collected: sum, cash, first: Math.min(...option.parts.map((p) => p.wait)), full: Math.max(...option.parts.map((p) => p.wait)), payback: back };
}
// How soon would the whole-space tenant have to sign for waiting to beat `target`? null: never.
export function breakEven(option, target, assume = ASSUME) {
  const at = (wait) => evaluate({ ...option, parts: option.parts.map((p) => ({ ...p, wait })) }, assume).npv;
  if (at(0) <= target) return null;
  let lo = 0;
  let hi = assume.horizon;
  if (at(hi) >= target) return hi;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid) >= target) lo = mid;
    else hi = mid;
  }
  return lo;
}

// ---------------------------------------------------------------- what to do today
export function tasks({ units, deals = [], holds = [], leads = [], now, limit = 8 }) {
  const out = [];
  const byId = new Map(units.map((u) => [u.id, u]));
  const open = deals.filter((d) => STAGE_ODDS[d.status]);
  const busy = new Set(open.map((d) => d.unit));
  for (const d of open) {
    const u = byId.get(d.unit);
    if (!u) continue;
    const v = termsOf(d).price * u.area;
    if (d.status === 'counter') out.push({ kind: 'reply', unit: u.id, deal: d.id, value: v, score: v * 2.2 });
    if (d.status === 'approval') out.push({ kind: 'approve', unit: u.id, deal: d.id, value: v, score: v * 2.1 });
    if (d.status === 'agreed') out.push({ kind: 'sign', unit: u.id, deal: d.id, value: v, score: v * 2.5 });
  }
  for (const h of holds) {
    const u = byId.get(h.unit);
    if (u && h.status === 'pending' && u.status === 'vacant') out.push({ kind: 'hold', unit: u.id, hold: h.id, value: u.price * u.area, score: u.price * u.area * 1.7 });
  }
  for (const u of units) {
    if (u.status === 'leased' && u.lease) {
      const left = monthsLeft(u.lease, now);
      if (left > 6 || busy.has(u.id)) continue;
      const rent = rentOf({ ...(u.lease.next || u.lease), free: 0 }, Math.min(now, lastEnd(u.lease))) || u.lease.rent;
      const v = rent * u.area;
      out.push({ kind: left < 0 ? 'overdue' : 'renew', unit: u.id, left, end: lastEnd(u.lease), value: v, gapPct: 1 - rent / u.price, score: v * (left <= 3 ? 1.6 : 1.1) });
    } else if (u.status === 'vacant' && !busy.has(u.id)) {
      const n = now - (u.vacantSince ?? now);
      const v = u.price * u.area;
      if (n >= 3) out.push({ kind: 'fill', unit: u.id, since: n, value: v, lost: v * n, score: v * (0.7 + n / 12) });
    }
  }
  for (const l of leads) {
    const u = byId.get(l.unit);
    if (u && u.status !== 'leased' && !busy.has(u.id) && ['visit', 'nego'].includes(l.status)) out.push({ kind: 'quote', unit: u.id, lead: l.id, value: u.price * u.area, score: u.price * u.area * (l.status === 'nego' ? 1.5 : 1.2) });
  }
  out.sort((a, b) => b.score - a.score);
  // a mix is more useful than eight of the same
  const seen = {};
  const used = new Set();
  const top = [];
  for (const t of out) {
    const k = `${t.unit}`;
    if (used.has(k) || (seen[t.kind] || 0) >= 3) continue;
    used.add(k);
    seen[t.kind] = (seen[t.kind] || 0) + 1;
    top.push(t);
    if (top.length >= limit) break;
  }
  return top;
}

// ---------------------------------------------------------------- rent roll file (CSV from Excel)
const plain = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
export function parseCsv(text) {
  const t = String(text).replace(/^\ufeff/, '');
  const head = t.split(/\r?\n/, 1)[0];
  const sep = ['\t', ';', ','].map((c) => [head.split(c).length, c]).sort((a, b) => b[0] - a[0])[0][1];
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"' && !cell) q = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((x) => x.trim()));
}
// "520.000", "520,000", "520 000đ", "520" (thousand) -> VND
export function parseRent(s) {
  let t = String(s ?? '').replace(/[^\d.,]/g, '');
  if (!t) return null;
  if (/^\d{1,3}([.,]\d{3})+$/.test(t)) t = t.replace(/[.,]/g, '');
  else if (/^\d{1,3}(\.\d{3})+,\d+$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(,\d{3})+\.\d+$/.test(t)) t = t.replace(/,/g, '');
  else t = t.replace(',', '.');
  const v = Number(t);
  if (!Number.isFinite(v) || v < 0) return null;
  return Math.round(v < 5000 ? v * 1000 : v);
}
const COLS = {
  unit: ['o', 'ma o', 'o thue', 'unit', 'can'],
  tenant: ['khach thue', 'ten khach', 'khach', 'tenant'],
  start: ['bat dau', 'ngay bat dau', 'start'],
  end: ['ket thuc', 'ngay ket thuc', 'het han', 'ngay het han', 'end', 'expiry'],
  rent: ['gia thue', 'gia', 'don gia', 'rent'],
  esc: ['tang gia', 'tang gia nam', 'escalation'],
};
const HEAD = ['Ô', 'Tầng', 'Diện tích (m²)', 'Trạng thái', 'Khách thuê', 'Bắt đầu', 'Kết thúc', 'Giá thuê (đ/m²/tháng)', 'Tăng giá (%/năm)', 'Giá chào (đ/m²/tháng)'];
const STATUS_VI = { vacant: 'Còn trống', hold: 'Đang đàm phán', leased: 'Đã thuê' };
const csvCell = (v) => {
  const t = String(v ?? '');
  return `"${(/^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`;
};
export function rentRollCsv(units) {
  const rows = units.map((u) => [u.id, u.floor, Math.round(u.area * 10) / 10, STATUS_VI[u.status], u.status === 'leased' ? u.tenant : '', u.lease ? monthText(u.lease.start) : '', u.lease ? monthText(leaseEnd(u.lease)) : '', u.lease ? u.lease.rent : '', u.lease ? u.lease.esc || 0 : '', u.price]);
  return `\ufeff${[HEAD, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}`;
}
// Returns the change per unit, and why any row was left out. Units missing from the file stay as they are.
export function readRentRoll(text, units) {
  const rows = parseCsv(text);
  const errors = [];
  if (rows.length < 2) return { changes: [], errors: ['File không có dòng dữ liệu nào.'] };
  const head = rows[0].map((h) => plain(h.replace(/\(.*?\)/g, '')));
  const col = Object.fromEntries(Object.entries(COLS).map(([k, names]) => [k, head.findIndex((h) => names.includes(h))]));
  if (col.unit < 0) return { changes: [], errors: ['Không thấy cột “Ô”. Hãy dùng file mẫu tải từ nút Xuất.'] };
  const key = (s) => String(s).trim().toLowerCase().replace(/^'/, '');
  // Excel turns 05.03 into 5.03
  const loose = (s) => key(s).replace(/^0+(?=\d)/, '');
  const byId = new Map(units.map((u) => [key(u.id), u]));
  const byLoose = new Map(units.map((u) => [loose(u.id), u]));
  const changes = [];
  rows.slice(1).forEach((r, i) => {
    const at = (k) => (col[k] < 0 ? '' : String(r[col[k]] ?? '').trim());
    const u = byId.get(key(at('unit'))) || byLoose.get(loose(at('unit')));
    const n = `Dòng ${i + 2}`;
    if (!u) return errors.push(`${n}: không có ô “${at('unit').slice(0, 30)}” trong tòa nhà.`);
    if (!at('tenant') && !at('start') && !at('end')) {
      if (u.status === 'leased') changes.push({ id: u.id, status: 'vacant', tenant: '', lease: null });
      return;
    }
    const s = parseDate(at('start'));
    const e = parseDate(at('end'));
    if (!s || !e) return errors.push(`${n} (${u.id}): ngày ${s ? 'kết thúc' : 'bắt đầu'} không đọc được, cần dạng mm/yyyy hoặc dd/mm/yyyy.`);
    const end = e.day === 1 ? e.m - 1 : e.m; // ending on the 1st: the month before is the last one paid
    if (end < s.m) return errors.push(`${n} (${u.id}): ngày kết thúc trước ngày bắt đầu.`);
    const rent = parseRent(at('rent')) ?? u.lease?.rent ?? u.price;
    const esc = Math.max(0, Math.min(30, Number(at('esc').replace('%', '').replace(',', '.')) || 0));
    changes.push({ id: u.id, status: 'leased', tenant: at('tenant').slice(0, 80), lease: { start: s.m, months: end - s.m + 1, rent, esc, free: 0, deposit: u.lease?.deposit ?? 3 } });
  });
  return { changes, errors };
}
