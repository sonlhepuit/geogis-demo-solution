// Leasing Twin: running a building after (and just before) the signature. Viewings, packages of several floors,
// contracts and deposits, handover, invoices, meters, repairs, extra services, rooms and seats by the hour or day.
// Pure logic (no DOM, runs in Node). Data live in the simulated store (store.js); messages are written to an
// outbox and never sent. Every change goes through one place that checks the role and writes the log.
import { asLease, lastEnd, leaseEnd, monthOf, monthText, rentOf, termsOf } from './finance.js';
import { costOf, leaseCost } from './plan.js';
import { useOf, USES } from './towers.js';

const DAY = 86400000;
export const pad = (n) => String(n).padStart(2, '0');
export const isoDay = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
export const dayText = (iso) => iso.split('-').reverse().join('/');
export const addDays = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDay(new Date(y, m - 1, d + n).getTime());
};
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const clock = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const round = (v) => Math.round(v / 1000) * 1000;
const vnd = (v) => `${Math.round(v).toLocaleString('vi-VN')} đ`;
const clean = (s, n = 200) => String(s ?? '').trim().slice(0, n);
function rng(text) {
  let a = [...text].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 11);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- who may do what
export const STAFF = [
  { id: 'manager', name: 'Quản lý tòa nhà', can: null }, // everything
  { id: 'leasing', name: 'Nhân viên cho thuê', can: ['visit', 'package', 'contract', 'booking', 'service', 'message'] },
  { id: 'account', name: 'Kế toán', can: ['invoice', 'deposit', 'meter', 'commission', 'message'] },
  { id: 'tech', name: 'Kỹ thuật', can: ['ticket', 'handover', 'meter'] },
];
const GUESTS = { tenant: ['visit-ask', 'package-ask', 'ticket-new', 'ticket-rate', 'service', 'booking', 'handover-sign', 'pay-note'], broker: ['visit-ask', 'package-ask', 'booking'] };
export const RIGHTS = { visit: 'Lịch xem', package: 'Gói nhiều tầng', contract: 'Hợp đồng', deposit: 'Tiền cọc', invoice: 'Hóa đơn', meter: 'Chỉ số điện nước', ticket: 'Sự cố', handover: 'Bàn giao', service: 'Dịch vụ', booking: 'Phòng, chỗ ngồi', commission: 'Hoa hồng', message: 'Tin nhắn' };
export function may(actor, right) {
  const s = STAFF.find((x) => x.id === actor);
  if (s) return !s.can || s.can.includes(right.split('-')[0]);
  return !!GUESTS[actor]?.includes(right);
}

// ---------------------------------------------------------------- services sold on top of the rent
export const SERVICES = [
  { id: 'clean', name: 'Vệ sinh hằng ngày', en: 'Daily cleaning', unit: 'm²/tháng', price: 12000, by: 'area', uses: ['office', 'retail', 'room'] },
  { id: 'homeclean', name: 'Dọn căn hộ, 2 buổi/tuần', en: 'Housekeeping, twice a week', unit: 'gói/tháng', price: 1400000, by: 'flat', uses: ['apartment'] },
  { id: 'car', name: 'Thêm chỗ ô tô', en: 'Extra car space', unit: 'xe/tháng', price: 1500000, by: 'qty', uses: ['office', 'retail', 'room', 'apartment'] },
  { id: 'ev', name: 'Sạc xe điện tại chỗ đỗ', en: 'EV charging at the bay', unit: 'xe/tháng', price: 900000, by: 'qty', uses: ['office', 'room', 'apartment'] },
  { id: 'ac', name: 'Điều hòa ngoài giờ', en: 'After-hours air conditioning', unit: 'giờ', price: 180000, by: 'qty', uses: ['office', 'retail'] },
  { id: 'net', name: 'Internet riêng 300 Mbps', en: 'Private 300 Mbps line', unit: 'đường/tháng', price: 2200000, by: 'qty', uses: ['office', 'retail', 'room'] },
  { id: 'desk', name: 'Lễ tân và nhận thư', en: 'Reception and mail', unit: 'gói/tháng', price: 3500000, by: 'flat', uses: ['office'] },
  { id: 'green', name: 'Cây xanh văn phòng', en: 'Office plants', unit: 'chậu/tháng', price: 90000, by: 'qty', uses: ['office', 'room'] },
  { id: 'guard', name: 'Trông xe khách mua hàng', en: 'Customer valet', unit: 'gói/tháng', price: 4500000, by: 'flat', uses: ['retail'] },
];
// bundles: cheaper than the parts
export const BUNDLES = [
  { id: 'std', name: 'Gói Vận hành', en: 'Operations bundle', items: { clean: 1, net: 1, green: 6 }, off: 10, uses: ['office'] },
  { id: 'pro', name: 'Gói Trọn vẹn', en: 'All-in bundle', items: { clean: 1, net: 1, green: 10, desk: 1, car: 2 }, off: 15, uses: ['office'] },
  { id: 'shop', name: 'Gói Mở cửa hàng', en: 'Shopkeeper bundle', items: { clean: 1, net: 1, guard: 1 }, off: 12, uses: ['retail'] },
  { id: 'home', name: 'Gói Ở an tâm', en: 'Easy living bundle', items: { homeclean: 1, ev: 1 }, off: 10, uses: ['apartment'] },
];
export const serviceById = (id) => SERVICES.find((s) => s.id === id) || BUNDLES.find((b) => b.id === id);
export function servicePrice(id, unit, qty = 1) {
  const b = BUNDLES.find((x) => x.id === id);
  if (b) return round((Object.entries(b.items).reduce((s, [k, n]) => s + servicePrice(k, unit, n), 0) * (100 - b.off)) / 100);
  const s = SERVICES.find((x) => x.id === id);
  return !s ? 0 : s.by === 'area' ? round(s.price * unit.area) : s.by === 'flat' ? s.price : s.price * qty;
}

export const TICKET = {
  kinds: { ac: 'Điều hòa', power: 'Điện, chiếu sáng', water: 'Nước, vệ sinh', lift: 'Thang máy', lock: 'Cửa, khóa, thẻ', net: 'Mạng', other: 'Khác' },
  level: { high: { name: 'Khẩn', hours: 4 }, mid: { name: 'Bình thường', hours: 24 }, low: { name: 'Không gấp', hours: 72 } },
  status: { new: 'Mới', doing: 'Đang xử lý', done: 'Đã xong' },
};
export const CHECKLIST = ['Sàn, trần, vách đúng hiện trạng đã thống nhất', 'Đèn, ổ cắm, tủ điện hoạt động', 'Điều hòa chạy thử 30 phút', 'Đầu báo cháy, đầu phun, đèn thoát hiểm', 'Cửa, khóa, thẻ ra vào', 'Cửa sổ, kính không nứt, không thấm', 'Chốt chỉ số điện, nước đầu kỳ'];

// ---------------------------------------------------------------- package: several units, floors or the whole building
// tier by full floors taken; a five-year term adds two points
export const TIERS = [
  { floors: 0, off: 0 },
  { floors: 1, off: 3 },
  { floors: 2, off: 5 },
  { floors: 4, off: 8 },
  { floors: 8, off: 11 },
];
export const NAMING_FEE = 45e6; // per month, free from half of the building
export function planPackage({ picked, all, start, months = 36, esc = 5, naming = false, wait = 12, tariff }) {
  const items = picked
    .map((u) => {
      const free = u.status === 'vacant' ? start : u.status === 'leased' && u.lease ? Math.max(start, lastEnd(u.lease) + 1) : null;
      const state = u.status === 'hold' ? 'hold' : free - start > wait ? 'late' : free > start ? 'later' : 'now';
      return { unit: u.id, floor: u.floor, area: u.area, ask: u.price, use: useOf(u), from: free, state };
    })
    .sort((a, b) => a.floor - b.floor || a.unit.localeCompare(b.unit));
  const inn = items.filter((x) => ['now', 'later'].includes(x.state));
  const got = new Set(inn.map((x) => x.unit));
  const floors = [...new Set(inn.map((x) => x.floor))].filter((n) => all.filter((u) => u.floor === n).every((u) => got.has(u.id)));
  const area = inn.reduce((s, x) => s + x.area, 0);
  const total = all.reduce((s, u) => s + u.area, 0);
  const share = total ? area / total : 0;
  const tier = [...TIERS].reverse().find((t) => floors.length >= t.floors);
  const off = tier.off + (tier.off && months >= 60 ? 2 : 0);
  const next = TIERS.find((t) => t.floors > floors.length) || null;
  const nameFee = naming ? (share >= 0.5 ? 0 : NAMING_FEE) : 0;
  const units = new Map(all.map((u) => [u.id, u]));
  // one end date for the whole package, whenever each part starts
  const end = start + months - 1;
  const rows = [];
  let list = 0;
  let sum = 0;
  let service = 0;
  for (let m = start; m <= end; m++) {
    const grow = (1 + esc / 100) ** Math.floor((m - start) / 12);
    const on = inn.filter((x) => x.from <= m);
    const full = on.reduce((s, x) => s + x.area * x.ask, 0) * grow;
    const pay = (full * (100 - off)) / 100;
    const fee = on.reduce((s, x) => s + leaseCost({ ...units.get(x.unit) }, { tariff }).service, 0);
    rows.push({ m, area: on.reduce((s, x) => s + x.area, 0), rent: pay, service: fee, naming: nameFee });
    list += full;
    sum += pay + nameFee;
    service += fee;
  }
  const phases = [...new Set(inn.map((x) => x.from))].sort((a, b) => a - b).map((m) => ({ m, units: inn.filter((x) => x.from === m).map((x) => x.unit), area: inn.filter((x) => x.from === m).reduce((s, x) => s + x.area, 0) }));
  const fullMonth = inn.reduce((s, x) => s + (x.area * x.ask * (100 - off)) / 100, 0);
  return { items, inn, floors, area, share, off, next, nameFee, rows, phases, start, end, months, esc, naming, list, sum, service, saved: list - (sum - nameFee * rows.length), monthly: fullMonth + nameFee, deposit: fullMonth * 3 };
}

// ---------------------------------------------------------------- invoice arithmetic
export function invoiceLines(u, m, { tariff = {}, power = 3400, water = 22000, meter = null, subs = [], usage = 0 } = {}) {
  const rent = rentOf(u.lease, m) * u.area;
  const c = leaseCost(u, { people: Math.round(u.area / 10), tariff });
  const lines = [
    ['rent', 'Tiền thuê', rent],
    ['service', 'Phí dịch vụ', c.service],
    ['parking', `Gửi xe (${c.nCars} ô tô, ${c.nBikes} xe máy)`, c.parking],
  ];
  if (meter) {
    lines.push(['power', `Điện ${(meter.p[1] - meter.p[0]).toLocaleString('vi-VN')} kWh`, (meter.p[1] - meter.p[0]) * power]);
    lines.push(['water', `Nước ${meter.w[1] - meter.w[0]} m³`, (meter.w[1] - meter.w[0]) * water]);
  }
  for (const s of subs) lines.push(['extra', `${serviceById(s.service)?.name || s.service}${s.qty > 1 ? ` × ${s.qty}` : ''}`, servicePrice(s.service, u, s.qty)]);
  if (usage) lines.push(['booking', 'Phòng họp, tiện ích đã dùng', usage]);
  const list = lines.filter((l) => l[2] > 0).map(([k, t, v]) => [k, t, Math.round(v)]);
  const sum = list.reduce((s, l) => s + l[2], 0);
  const vat = Math.round(sum * costOf(u).vat);
  return { lines: list, sum, vat, total: sum + vat };
}
export const paidOf = (inv) => (inv.paid || []).reduce((s, p) => s + p.amount, 0);
export function invoiceState(inv, today) {
  const left = inv.total - paidOf(inv);
  return left <= 0 ? 'paid' : inv.due < today ? 'overdue' : paidOf(inv) ? 'part' : 'due';
}
export const INV_STATE = { paid: 'Đã thu', due: 'Chưa tới hạn', part: 'Thu một phần', overdue: 'Quá hạn' };
export const VISIT_STATE = { ask: 'Chờ xác nhận', ok: 'Đã xác nhận', done: 'Đã xem', no: 'Đã hủy' };
export const PACK_STATE = { ask: 'Chờ duyệt', ok: 'Đã duyệt, đang giữ chỗ', signed: 'Đã ký', no: 'Không duyệt' };

// ---------------------------------------------------------------- desk of one building
// app: { store, building, units (Map), profile, resources { rooms, zones, parking }, clock () => ms }
export function createDesk({ store, building, units, profile = {}, resources = { rooms: [], zones: [], parking: [] }, clock: nowMs = Date.now }) {
  let actor = 'manager';
  const list = () => [...units.values()];
  const today = () => isoDay(nowMs());
  const month = () => monthOf(nowMs());
  const tariff = { car: profile.carFee ?? 1500000, bike: profile.bikeFee ?? 120000 };
  const db = () => {
    let d = store.svc();
    if (!d) store.setSvc((d = seed()));
    return d;
  };
  let seq = 0;
  const id = (p) => `${p}${nowMs().toString(36)}${(seq++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`.toUpperCase();
  const keep = (d) => {
    if (d.log.length > 300) d.log.length = 300;
    if (d.outbox.length > 200) d.outbox.length = 200;
    store.setSvc(d);
  };
  const who = () => STAFF.find((s) => s.id === actor)?.name || { tenant: 'Khách thuê', broker: 'Môi giới' }[actor] || actor;
  // one door for every change: right -> work -> log -> message
  function act(right, unit, fn) {
    if (!may(actor, right)) return { ok: false, reason: 'perm', text: `Vai “${who()}” không có quyền: ${RIGHTS[right.split('-')[0]] || right}.` };
    const d = db();
    const r = fn(d) || {};
    if (r.ok === false) return r;
    if (r.log) d.log.unshift({ ts: nowMs(), who: who(), unit, text: r.log });
    if (r.msg) d.outbox.unshift({ id: id('M'), ts: nowMs(), channel: 'Zalo OA', ...r.msg });
    keep(d);
    return { ok: true, ...r };
  }
  const find = (arr, key) => arr.find((x) => x.id === key);

  const api = {
    get actor() {
      return actor;
    },
    as(a) {
      actor = a;
      return api;
    },
    may: (right) => may(actor, right),
    who,
    today,
    data: db,
    resources,
    profile,

    // ---- viewings: 45-minute slots, two guides, so at most two groups at the same time
    slots(day, { guides = 2 } = {}) {
      const [open, close] = ['08:30', '17:15'].map(mins);
      const dow = new Date(`${day}T12:00:00`).getDay();
      const out = [];
      const cur = new Date(nowMs());
      const nowMin = day === today() ? cur.getHours() * 60 + cur.getMinutes() : -1;
      if (dow === 0) return out; // closed on Sundays
      for (let t = open; t + 45 <= close; t += 45) {
        const used = db().visits.filter((v) => v.day === day && v.time === clock(t) && ['ask', 'ok'].includes(v.status)).length;
        out.push({ time: clock(t), free: day < today() || t <= nowMin ? 0 : Math.max(0, guides - used) });
      }
      return out;
    },
    addVisit({ unit, day, time, name, phone = '', people = null, partner = null, leadId = null, note = '' }) {
      return act(STAFF.some((s) => s.id === actor) ? 'visit' : 'visit-ask', unit, (d) => {
        const s = api.slots(day).find((x) => x.time === time);
        if (!s?.free) return { ok: false, reason: 'full', text: 'Khung giờ này vừa hết chỗ, chọn giờ khác.' };
        const v = { id: id('V'), unit, day, time, name: clean(name, 80), phone: clean(phone, 30), people, partner, leadId, note: clean(note), status: 'ask', sim: false };
        d.visits.push(v);
        return { visit: v, log: `Khách ${v.name || 'mới'} đặt lịch xem ${time} ${dayText(day)}`, msg: { to: v.name, text: `Đã nhận lịch xem ô ${unit} lúc ${time} ngày ${dayText(day)}. Đội cho thuê sẽ xác nhận sớm.` } };
      });
    },
    setVisit(key, status, { day, time } = {}) {
      const v = find(db().visits, key);
      return act('visit', v?.unit, () => {
        if (!v) return { ok: false };
        if (day && time && (day !== v.day || time !== v.time)) {
          if (!api.slots(day).find((x) => x.time === time)?.free) return { ok: false, reason: 'full', text: 'Khung giờ này đã kín.' };
          Object.assign(v, { day, time });
        }
        v.status = status;
        const when = `${v.time} ngày ${dayText(v.day)}`;
        const text = { ok: `Lịch xem ô ${v.unit} đã được xác nhận: ${when}. Gặp tại sảnh chính.`, no: `Lịch xem ô ${v.unit} lúc ${when} đã hủy. Anh/chị có thể chọn giờ khác trên trang.` }[status];
        return { visit: v, log: `Lịch xem ${when}: ${VISIT_STATE[status].toLowerCase()}`, msg: text && { to: v.name, text } };
      });
    },
    visits: (day = null) => db().visits.filter((v) => !day || v.day === day).sort((a, b) => (a.day + a.time).localeCompare(b.day + b.time)),

    // ---- packages
    plan: (opt) => planPackage({ all: list(), tariff, ...opt }),
    askPackage({ picked, start, months, esc, naming, client, phone = '' }) {
      const own = STAFF.some((s) => s.id === actor);
      return act(own ? 'package' : 'package-ask', null, (d) => {
        const p = api.plan({ picked: picked.map((k) => units.get(k)).filter(Boolean), start, months, esc, naming });
        if (!p.inn.length) return { ok: false, text: 'Chưa có ô nào thuê được trong gói.' };
        const x = { id: id('G'), ts: nowMs(), client: clean(client, 80), phone: clean(phone, 30), units: p.inn.map((i) => ({ unit: i.unit, from: i.from, price: Math.round((i.ask * (100 - p.off)) / 100) })), start, months, esc, naming, off: p.off, area: p.area, monthly: p.monthly, sum: p.sum, deposit: p.deposit, status: 'ask', signed: [], sim: false };
        d.packages.unshift(x);
        return { pack: x, log: `Đề nghị thuê gói ${x.units.length} ô, ${Math.round(x.area).toLocaleString('vi-VN')} m² (${x.client})`, msg: { to: x.client, channel: 'E-mail', text: `Đã nhận đề nghị thuê gói ${Math.round(x.area).toLocaleString('vi-VN')} m². Tiền thuê khi nhận đủ khoảng ${vnd(x.monthly)}/tháng, chưa gồm phí và VAT.` } };
      });
    },
    // returns the patches to put on units: hold when approved, leases when signed
    setPackage(key, status) {
      const x = find(db().packages, key);
      return act('package', null, () => {
        if (!x || (status === 'signed' && x.status !== 'ok') || (['ok', 'no'].includes(status) && !['ask', 'ok'].includes(x.status))) return { ok: false, text: 'Gói này đã được xử lý.' };
        const patches = [];
        const mine = (u) => store.unitPatch(u.id)?.heldBy === x.id;
        if (status === 'ok') {
          // a unit is lost when someone else holds it, or its tenant now stays past the date the package counts on
          const lost = x.units.filter((i) => {
            const u = units.get(i.unit);
            return !u || (u.status === 'hold' && !mine(u)) || (u.status === 'leased' && (!u.lease || lastEnd(u.lease) >= i.from));
          });
          if (lost.length) return { ok: false, text: `Ô ${lost.map((i) => i.unit).join(', ')} không còn trống. Lập lại gói.` };
          for (const i of x.units) if (units.get(i.unit)?.status === 'vacant') patches.push([i.unit, { status: 'hold', heldBy: x.id }]);
        }
        if (status === 'no') for (const i of x.units) if (units.get(i.unit) && mine(units.get(i.unit))) patches.push([i.unit, { status: 'vacant', heldBy: null }]);
        x.status = status;
        if (status === 'signed') return { patches: signPart(x), pack: x, log: `Ký hợp đồng gói với ${x.client}`, msg: { to: x.client, channel: 'E-mail', text: 'Hợp đồng gói đã ký. Lịch bàn giao từng đợt nằm trong mục Của tôi.' } };
        patches.forEach(([u, p]) => store.setUnit(u, p));
        return { patches, pack: x, log: `Gói của ${x.client}: ${PACK_STATE[status].toLowerCase()}`, msg: { to: x.client, channel: 'E-mail', text: status === 'ok' ? 'Đề nghị thuê gói đã được duyệt, các ô đang được giữ chỗ.' : 'Đề nghị thuê gói chưa được duyệt.' } };
      });
    },
    // floors that were still let when the package was signed, handed over once they are empty
    nextPart(key) {
      const x = find(db().packages, key);
      return act('package', null, () => {
        const p = x?.status === 'signed' ? signPart(x) : [];
        return p.length ? { patches: p, log: `Bàn giao thêm ${p.length} ô cho gói của ${x.client}` } : { ok: false, text: 'Các ô còn lại chưa trống.' };
      });
    },
    packages: () => db().packages,

    // ---- contracts and deposits (one per running lease)
    contracts() {
      const D = db().deposits;
      return list()
        .filter((u) => u.status === 'leased' && u.lease)
        .map((u) => {
          const due = Math.round((u.lease.deposit ?? 3) * u.lease.rent * u.area);
          // contracts signed since the desk was opened start without a deposit
          const paid = Math.min(due, D[u.id]?.start === u.lease.start ? D[u.id].paid : fresh(u) ? 0 : due);
          return { unit: u.id, no: `HĐ-${u.id.replace(/[^\w]+/g, '')}-${monthText(u.lease.start).replace('/', '')}`, tenant: u.tenant || '', lease: u.lease, due, paid, area: u.area, use: useOf(u), fresh: fresh(u) };
        });
    },
    payDeposit(unit, amount) {
      return act('deposit', unit, (d) => {
        const c = api.contracts().find((x) => x.unit === unit);
        const v = Math.min(c ? c.due - c.paid : 0, Math.round(Number(amount) || 0));
        if (v <= 0) return { ok: false, text: 'Số tiền không hợp lệ.' };
        d.deposits[unit] = { start: c.lease.start, paid: c.paid + v };
        return { log: `Ghi nhận cọc ${vnd(v)}`, msg: { to: c.tenant, text: `Đã nhận tiền cọc ${vnd(v)} cho ô ${unit}.` } };
      });
    },

    // ---- handover
    handovers: () => db().handovers,
    toHandover: () => api.contracts().filter((c) => c.fresh && !db().handovers.some((x) => x.unit === c.unit)),
    openHandover(unit) {
      return act('handover', unit, (d) => {
        if (d.handovers.some((h) => h.unit === unit && h.status !== 'done')) return { ok: false, text: 'Ô này đang có biên bản bàn giao.' };
        const h = newHandover(unit);
        d.handovers.unshift(h);
        return { handover: h, log: 'Lập biên bản bàn giao' };
      });
    },
    checkHandover(key, i, value) {
      const h = find(db().handovers, key);
      return act('handover', h?.unit, () => {
        if (!h || h.status === 'done' || !(i in h.items)) return { ok: false };
        h.items[i] = value;
      });
    },
    // both sides sign; the owner only when every line has been checked
    signHandover(key, side) {
      const h = find(db().handovers, key);
      return act(side === 'tenant' ? 'handover-sign' : 'handover', h?.unit, () => {
        if (!h || h.status === 'done') return { ok: false };
        if (h.items.some((x) => x == null)) return { ok: false, text: 'Còn mục chưa kiểm tra.' };
        h[side] = nowMs();
        if (h.tenant && h.owner) h.status = 'done';
        const bad = CHECKLIST.filter((_, i) => h.items[i] === false);
        if (h.status === 'done' && bad.length) for (const b of bad) db().tickets.unshift(newTicket({ unit: h.unit, kind: 'other', level: 'mid', text: `Tồn đọng khi bàn giao: ${b}` }));
        return { handover: h, log: `${side === 'tenant' ? 'Khách' : 'Ban quản lý'} xác nhận bàn giao${h.status === 'done' && bad.length ? `, ${bad.length} mục chuyển thành phiếu sửa` : ''}` };
      });
    },

    // ---- meters: the new reading may not go back; a jump is pointed out, not blocked
    meter: (unit) => db().meters[unit] || null,
    unread: () => list().filter((u) => u.status === 'leased' && u.lease && u.lease.start <= month() && (db().meters[u.id]?.m ?? 0) < month()),
    readMeter(unit, { power, water }, { sure = false } = {}) {
      return act('meter', unit, (d) => {
        const cur = d.meters[unit] || { m: month() - 1, p: [0, 0], w: [0, 0] };
        const again = cur.m === month(); // correcting this month's reading
        const from = again ? [cur.p[0], cur.w[0]] : [cur.p[1], cur.w[1]];
        const [p, w] = [Number(power), Number(water)];
        if (![p, w].every(Number.isFinite)) return { ok: false, text: 'Nhập đủ chỉ số điện và nước.' };
        if (p < from[0] || w < from[1]) return { ok: false, text: `Chỉ số mới nhỏ hơn kỳ trước (điện ${from[0]}, nước ${from[1]}).` };
        const usual = cur.avg || cur.p[1] - cur.p[0];
        if (!sure && usual > 0 && p - from[0] > usual * 1.8) return { ok: false, reason: 'jump', text: `Điện tăng ${((p - from[0]) / usual).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} lần so với kỳ trước. Kiểm tra lại rồi bấm lưu lần nữa.` };
        d.meters[unit] = { m: month(), p: [from[0], Math.round(p)], w: [from[1], Math.round(w)], avg: usual };
        return { log: `Ghi chỉ số: điện ${Math.round(p)}, nước ${Math.round(w)}` };
      });
    },
    // "ô;điện;nước" per line, from Excel
    importMeters(text) {
      const done = [];
      const errors = [];
      for (const [i, raw] of String(text).split(/\r?\n/).slice(0, 2000).entries()) {
        const c = raw.replace(/^\ufeff/, '').split(/[;,\t]/).map((x) => x.trim().replace(/^"|"$/g, ''));
        if (!c[0] || (i === 0 && !/^\d+$/.test(c[1] || ''))) continue;
        const u = units.get(c[0]);
        const r = !u ? { ok: false, text: 'không có ô này' } : u.status !== 'leased' ? { ok: false, text: 'ô chưa cho thuê' } : api.readMeter(c[0], { power: c[1] === '' ? NaN : c[1], water: c[2] === undefined || c[2] === '' ? NaN : c[2] });
        r.ok ? done.push(c[0]) : errors.push(`Dòng ${i + 1} (${c[0].slice(0, 20)}): ${r.text}`);
      }
      return { done, errors };
    },

    // ---- invoices: one per lease and month; making them twice adds nothing
    invoices: ({ unit, state } = {}) => db().invoices.filter((x) => (!unit || x.unit === unit) && (!state || invoiceState(x, today()) === state)).sort((a, b) => b.m - a.m || a.unit.localeCompare(b.unit)),
    invoice: (key) => find(db().invoices, key) || null,
    makeInvoices(m = month()) {
      return act('invoice', null, (d) => {
        const n = bill(d, m, addDays(isoDay(nowMs()), 7));
        const miss = list().filter((u) => u.status === 'leased' && u.lease && u.lease.start <= m && (d.meters[u.id]?.m ?? 0) < m).length;
        return n ? { n, miss, log: `Lập ${n} hóa đơn tháng ${monthText(m)}` } : { ok: false, text: `Tháng ${monthText(m)} đã lập đủ hóa đơn.` };
      });
    },
    payInvoice(key, amount) {
      const x = api.invoice(key);
      return act('invoice', x?.unit, () => {
        const v = Math.min(x ? x.total - paidOf(x) : 0, Math.round(Number(amount) || 0));
        if (v <= 0) return { ok: false, text: 'Số tiền không hợp lệ.' };
        (x.paid ||= []).push({ ts: nowMs(), amount: v });
        delete x.note;
        return { log: `Thu ${vnd(v)} cho ${x.id}`, msg: { to: units.get(x.unit)?.tenant, text: `Đã nhận ${vnd(v)} cho hóa đơn ${x.id}.${x.total > paidOf(x) ? ` Còn ${vnd(x.total - paidOf(x))}.` : ' Cảm ơn anh/chị.'}` } };
      });
    },
    // the tenant says the transfer was made; accounts still have to confirm it
    notePaid(key) {
      const x = api.invoice(key);
      return act('pay-note', x?.unit, () => {
        if (!x || paidOf(x) >= x.total) return { ok: false };
        x.note = nowMs();
        return { log: `Khách báo đã chuyển khoản ${x.id}` };
      });
    },
    remind(keys) {
      return act('invoice', null, (d) => {
        const late = keys.map((k) => find(d.invoices, k)).filter((x) => x && invoiceState(x, today()) === 'overdue');
        for (const x of late) {
          x.reminded = nowMs();
          d.outbox.unshift({ id: id('M'), ts: nowMs(), channel: 'Zalo OA', to: units.get(x.unit)?.tenant || x.unit, text: `Hóa đơn ${x.id} (${vnd(x.total - paidOf(x))}) quá hạn từ ${dayText(x.due)}. Anh/chị kiểm tra giúp.` });
        }
        return late.length ? { n: late.length, log: `Nhắc nợ ${late.length} hóa đơn` } : { ok: false, text: 'Không có hóa đơn quá hạn.' };
      });
    },
    aging() {
      const out = { due: 0, d30: 0, d60: 0, more: 0, n: 0 };
      for (const x of db().invoices) {
        const left = x.total - paidOf(x);
        if (left <= 0) continue;
        const late = Math.round((new Date(`${today()}T12:00:00`) - new Date(`${x.due}T12:00:00`)) / DAY);
        out[late <= 0 ? 'due' : late <= 30 ? 'd30' : late <= 60 ? 'd60' : 'more'] += left;
        if (late > 0) out.n++;
      }
      return out;
    },

    // ---- repairs
    tickets: ({ unit, open } = {}) => db().tickets.filter((t) => (!unit || t.unit === unit) && (!open || t.status !== 'done')).sort((a, b) => (a.status === 'done') - (b.status === 'done') || a.due - b.due),
    late: (t) => t.status !== 'done' && t.due < nowMs(),
    addTicket({ unit, kind, level, text }) {
      return act(STAFF.some((s) => s.id === actor) ? 'ticket' : 'ticket-new', unit, (d) => {
        if (!clean(text)) return { ok: false, text: 'Mô tả ngắn sự cố giúp đội kỹ thuật.' };
        const t = newTicket({ unit, kind, level, text });
        d.tickets.unshift(t);
        return { ticket: t, log: `Báo sự cố: ${t.text}`, msg: { to: 'Kỹ thuật trực', text: `Sự cố ${TICKET.level[t.level].name.toLowerCase()} tại ô ${unit}: ${t.text}` } };
      });
    },
    moveTicket(key, status, by = '') {
      const t = find(db().tickets, key);
      return act('ticket', t?.unit, () => {
        if (!t || t.status === 'done') return { ok: false };
        Object.assign(t, { status, ...(by && { by: clean(by, 60) }), ...(status === 'done' && { closed: nowMs() }) });
        return { log: `Phiếu “${t.text}”: ${TICKET.status[status].toLowerCase()}`, msg: { to: units.get(t.unit)?.tenant || t.unit, text: status === 'done' ? `Đã xử lý xong: ${t.text}. Mời anh/chị đánh giá.` : `Đội kỹ thuật đang xử lý: ${t.text}.` } };
      });
    },
    rateTicket(key, stars) {
      const t = find(db().tickets, key);
      return act('ticket-rate', t?.unit, () => {
        if (t?.status !== 'done' || !(stars >= 1 && stars <= 5)) return { ok: false };
        t.stars = Math.round(stars);
        return { log: `Khách chấm ${t.stars}/5 cho “${t.text}”` };
      });
    },
    ticketStats() {
      const T = db().tickets;
      const done = T.filter((t) => t.status === 'done');
      const rated = done.filter((t) => t.stars);
      return { open: T.length - done.length, late: T.filter(api.late).length, onTime: done.length ? done.filter((t) => t.closed <= t.due).length / done.length : null, stars: rated.length ? rated.reduce((s, t) => s + t.stars, 0) / rated.length : null };
    },

    // ---- services
    subs: (unit) => db().subs.filter((s) => !unit || s.unit === unit),
    subscribe(unit, service, qty = 1) {
      return act('service', unit, (d) => {
        const u = units.get(unit);
        const s = serviceById(service);
        if (!u || !s || !s.uses.includes(useOf(u))) return { ok: false, text: 'Dịch vụ này không áp dụng cho loại mặt bằng này.' };
        qty = Math.max(1, Math.min(200, Math.round(Number(qty) || 1)));
        const cur = d.subs.find((x) => x.unit === unit && x.service === service);
        if (cur) Object.assign(cur, { qty });
        else d.subs.push({ id: id('S'), unit, service, qty, from: month(), sim: false });
        return { log: `${cur ? 'Đổi' : 'Đăng ký'} dịch vụ ${s.name}${qty > 1 ? ` × ${qty}` : ''}`, msg: { to: u.tenant, text: `${cur ? 'Đã đổi' : 'Đã đăng ký'} ${s.name}, tính vào hóa đơn kỳ tới: ${vnd(servicePrice(service, u, qty))}/tháng.` } };
      });
    },
    unsubscribe(key) {
      const s = find(db().subs, key);
      return act('service', s?.unit, (d) => {
        if (!s) return { ok: false };
        d.subs = d.subs.filter((x) => x !== s);
        return { log: `Ngừng dịch vụ ${serviceById(s.service)?.name}` };
      });
    },
    serviceIncome() {
      const by = {};
      for (const s of db().subs) {
        const u = units.get(s.unit);
        if (u?.status === 'leased') by[s.service] = (by[s.service] || 0) + servicePrice(s.service, u, s.qty);
      }
      const clients = new Set(db().subs.filter((s) => units.get(s.unit)?.status === 'leased').map((s) => s.unit)).size;
      return { by, total: Object.values(by).reduce((a, b) => a + b, 0), clients, of: list().filter((u) => u.status === 'leased').length };
    },

    // ---- rooms by the hour
    bookings: (res, day) => db().bookings.filter((b) => (!res || b.res === res) && (!day || b.day === day)).sort((a, b) => a.day.localeCompare(b.day) || a.from - b.from),
    book({ res, day, from, to, name, unit = null }) {
      return act('booking', unit, (d) => {
        const r = resources.rooms.find((x) => x.id === res);
        [from, to] = [Number(from), Number(to)];
        if (!r || !(to > from) || from < r.open || to > r.close) return { ok: false, text: 'Giờ không hợp lệ.' };
        if (day < today()) return { ok: false, text: 'Ngày đã qua.' };
        const hit = d.bookings.find((b) => b.res === res && b.day === day && b.from < to && b.to > from);
        if (hit) return { ok: false, reason: 'busy', text: `Đã có người đặt ${hit.from}:00 đến ${hit.to}:00.` };
        const b = { id: id('B'), res, day, from, to, name: clean(name, 80) || 'Khách lẻ', unit, cost: (to - from) * r.hour, sim: false };
        d.bookings.push(b);
        return { booking: b, log: `Đặt ${r.name}, ${from}:00 đến ${to}:00 ngày ${dayText(day)}`, msg: { to: b.name, text: `Đã đặt ${r.name}, ${from}:00 đến ${to}:00 ngày ${dayText(day)}, ${vnd(b.cost)}.` } };
      });
    },
    unbook(key) {
      const b = find(db().bookings, key);
      return act('booking', b?.unit, (d) => {
        if (!b) return { ok: false };
        d.bookings = d.bookings.filter((x) => x !== b);
        return { log: `Hủy đặt phòng ${dayText(b.day)}` };
      });
    },

    // ---- seats by the day or the month
    seatsFree(zone, day) {
      const z = resources.zones.find((x) => x.id === zone);
      const used = db().seats.filter((s) => s.zone === zone && (s.kind === 'day' ? s.day === day : s.day <= day)).reduce((n, s) => n + s.n, 0);
      return z ? Math.max(0, z.total - used) : 0;
    },
    rentSeats({ zone, kind, day, n, name }) {
      return act('booking', null, (d) => {
        const z = resources.zones.find((x) => x.id === zone);
        n = Math.round(Number(n) || 0);
        if (!z || n < 1 || !['day', 'month'].includes(kind) || day < today()) return { ok: false, text: 'Thông tin chưa hợp lệ.' };
        // a monthly seat is taken on every later day too, so the fullest of those days decides
        const days = kind === 'day' ? [day] : [day, ...db().seats.filter((s) => s.zone === zone && s.day > day).map((s) => s.day)];
        const free = Math.min(...days.map((x) => api.seatsFree(zone, x)));
        if (n > free) return { ok: false, reason: 'full', text: `Chỉ còn ${free} chỗ.` };
        const s = { id: id('C'), zone, kind, day, n, name: clean(name, 80) || 'Khách lẻ', sim: false };
        d.seats.push(s);
        return { seat: s, cost: n * z[kind], log: `Thuê ${n} chỗ ngồi theo ${kind === 'day' ? 'ngày' : 'tháng'} (${s.name})`, msg: { to: s.name, text: `Đã giữ ${n} chỗ tại ${z.name} từ ${dayText(day)}: ${vnd(n * z[kind])}/${kind === 'day' ? 'ngày' : 'tháng'}.` } };
      });
    },
    endSeat(key) {
      return act('booking', null, (d) => {
        d.seats = d.seats.filter((x) => x.id !== key);
        return { log: 'Kết thúc thuê chỗ ngồi' };
      });
    },
    seats: () => db().seats,
    flexIncome() {
      const day = today();
      const seats = db().seats.filter((s) => s.kind === 'month' && s.day <= day).reduce((n, s) => n + s.n * (resources.zones.find((z) => z.id === s.zone)?.month || 0), 0);
      const m = day.slice(0, 7);
      return { seats, rooms: db().bookings.filter((b) => b.day.startsWith(m)).reduce((n, b) => n + b.cost, 0) };
    },

    // ---- commission owed to brokers, from signed deals and approved holds
    commissions() {
      const paid = db().commissions;
      const rate = store.settings().commission;
      const out = [];
      const seen = new Set();
      const put = (partner, unit, ts, value, sim) => {
        const key = `${partner}|${unit}`;
        if (!partner || seen.has(key)) return;
        seen.add(key);
        out.push({ key, partner, unit, ts, amount: Math.round(value * rate), paid: paid[key] || null, sim });
      };
      for (const x of store.deals()) if (x.status === 'signed' && units.get(x.unit)) put(x.partner, x.unit, x.closed, termsOf(x).price * units.get(x.unit).area, x.sim);
      for (const h of store.holds({ status: 'won' })) if (units.get(h.unit)) put(h.partner, h.unit, h.wonAt || h.ts, units.get(h.unit).price * units.get(h.unit).area, h.sim);
      for (const s of db().simCommissions || []) if (units.get(s.unit)) put(s.partner, s.unit, s.ts, units.get(s.unit).price * units.get(s.unit).area, true);
      return out.sort((a, b) => b.ts - a.ts);
    },
    payCommission(key) {
      return act('commission', key.split('|')[1], (d) => {
        if (d.commissions[key]) return { ok: false };
        d.commissions[key] = nowMs();
        return { log: `Đã chi hoa hồng cho ${key.split('|')[0]}` };
      });
    },

    // ---- what needs doing today
    agenda() {
      const T = api.today();
      const visits = api.visits(T).filter((v) => ['ask', 'ok'].includes(v.status));
      const overdue = api.invoices({ state: 'overdue' });
      return {
        visits,
        asks: db().visits.filter((v) => v.status === 'ask' && v.day >= T),
        tickets: api.tickets({ open: true }),
        late: api.tickets({ open: true }).filter(api.late),
        overdue,
        debt: overdue.reduce((s, x) => s + x.total - paidOf(x), 0),
        notes: db().invoices.filter((x) => x.note && paidOf(x) < x.total),
        handovers: db().handovers.filter((h) => h.status !== 'done'),
        packs: db().packages.filter((p) => p.status === 'ask'),
        unread: api.unread(),
        deposits: api.contracts().filter((c) => c.paid < c.due),
      };
    },
    log: () => db().log,
    outbox: () => db().outbox,
    parking() {
      const cars = resources.parking.reduce((s, p) => s + p.cars, 0) || profile.cars || 0;
      const bikes = resources.parking.reduce((s, p) => s + p.bikes, 0) || profile.bikes || 0;
      let used = 0;
      for (const u of list()) if (u.status === 'leased') used += leaseCost(u, { people: 0 }).nCars;
      used += db().subs.filter((s) => s.service === 'car').reduce((n, s) => n + s.qty, 0);
      return { cars, bikes, used, free: Math.max(0, cars - used) };
    },
    revenueByUse() {
      const out = {};
      for (const u of list()) {
        const k = useOf(u);
        const r = (out[k] ||= { use: k, name: USES[k].vi, units: 0, leased: 0, area: 0, leasedArea: 0, rent: 0 });
        r.units++;
        r.area += u.area;
        if (u.status === 'leased' && u.lease) {
          r.leased++;
          r.leasedArea += u.area;
          r.rent += rentOf(u.lease, month()) * u.area;
        }
      }
      return Object.values(out).sort((a, b) => b.rent - a.rent);
    },
  };

  const fresh = (u) => db().known[u.id] !== u.lease.start;

  // ---------------------------------------------------------------- helpers that change data
  function newTicket({ unit, kind, level, text }) {
    level = TICKET.level[level] ? level : 'mid';
    return { id: id('T'), ts: nowMs(), unit, kind: TICKET.kinds[kind] ? kind : 'other', level, text: clean(text), status: 'new', due: nowMs() + TICKET.level[level].hours * 3600000, sim: false };
  }
  const newHandover = (unit) => ({ id: id('H'), ts: nowMs(), unit, items: CHECKLIST.map(() => null), status: 'open', sim: false });
  // leases for the parts of a signed package that are empty (or held for it)
  function signPart(x) {
    const patches = [];
    for (const i of x.units) {
      const u = units.get(i.unit);
      const held = store.unitPatch(i.unit)?.heldBy === x.id;
      if (!u || x.signed.includes(i.unit) || !(u.status === 'vacant' || (u.status === 'hold' && held))) continue;
      const from = Math.max(i.from, x.start);
      patches.push([i.unit, { status: 'leased', heldBy: null, ready: null, tenant: x.client, lease: asLease({ start: from, months: Math.max(1, x.start + x.months - from), price: i.price, esc: x.esc, free: 0, deposit: 3 }) }]);
      x.signed.push(i.unit);
      db().handovers.unshift(newHandover(i.unit));
    }
    patches.forEach(([u, p]) => store.setUnit(u, p));
    return patches;
  }
  // due on the 10th, but never sooner than `soonest` for bills made late in the month
  function bill(d, m, soonest = '') {
    const have = new Set(d.invoices.filter((x) => x.m === m).map((x) => x.unit));
    const ym = `${Math.floor(m / 12)}-${pad((m % 12) + 1)}`;
    let n = 0;
    for (const u of units.values()) {
      if (u.status !== 'leased' || !u.lease || have.has(u.id) || m < u.lease.start || m > lastEnd(u.lease)) continue;
      const meter = d.meters[u.id]?.m === m ? d.meters[u.id] : null;
      const usage = d.bookings.filter((b) => b.unit === u.id && b.day.startsWith(ym)).reduce((s, b) => s + b.cost, 0);
      const x = invoiceLines(u, m, { tariff, power: profile.power, water: profile.water, meter, subs: d.subs.filter((s) => s.unit === u.id && s.from <= m), usage });
      if (!x.total) continue;
      d.invoices.push({ id: `HD${ym.replace('-', '').slice(2)}-${u.id.replace(/[^\w]+/g, '')}`, unit: u.id, m, ...x, due: soonest > `${ym}-10` ? soonest : `${ym}-10`, paid: [], ts: nowMs(), sim: false });
      n++;
    }
    return n;
  }

  // ---------------------------------------------------------------- simulated history
  function seed() {
    const r = rng(`${building.id || building.name}/desk`);
    const t = nowMs();
    const D = { v: 1, visits: [], packages: [], deposits: {}, handovers: [], meters: {}, known: {}, invoices: [], tickets: [], subs: [], bookings: [], seats: [], commissions: {}, simCommissions: [], log: [], outbox: [] };
    const m = month();
    const leased = list().filter((u) => u.status === 'leased' && u.lease);
    const free = list().filter((u) => u.status !== 'leased');
    const some = (a) => a[Math.floor(r() * a.length)];
    for (const u of leased) D.known[u.id] = u.lease.start;
    // meters: read up to last month; this month is still to do
    for (const u of leased) {
      const use = useOf(u);
      const kwh = Math.round(u.area * ({ apartment: 3.2, retail: 14, room: 7 }[use] || 9) * (0.8 + r() * 0.4));
      const m3 = Math.max(2, Math.round((u.area / 10) * ({ apartment: 1.6, retail: 1.2 }[use] || 0.7)));
      const [p, w] = [Math.round(2000 + r() * 60000), Math.round(50 + r() * 2000)];
      D.meters[u.id] = { m: m - 1, p: [p, p + kwh], w: [w, w + m3], avg: kwh };
      const S = SERVICES.filter((s) => s.uses.includes(use));
      if (r() < 0.3) D.subs.push({ id: `S${D.subs.length}`, unit: u.id, service: some(S).id, qty: 1 + Math.floor(r() * 2), from: m - 1, sim: true });
    }
    bill(D, m - 1);
    D.invoices.forEach((x) => {
      const q = r();
      const [y, mm] = [Math.floor(x.m / 12), x.m % 12];
      const at = Math.min(t, new Date(y, mm, 3 + Math.floor(r() * 7)).getTime());
      if (q < 0.9) x.paid.push({ ts: at, amount: x.total });
      else if (q < 0.94) x.paid.push({ ts: at, amount: Math.round(x.total / 2) });
      x.sim = true;
    });
    // viewings around today
    const T = today();
    const names = ['A', 'B', 'C', 'D', 'E', 'F'];
    [[0, '10:00', 'ok'], [0, '14:30', 'ask'], [1, '09:15', 'ask'], [2, '15:15', 'ok'], [-1, '10:45', 'done'], [-2, '14:30', 'done']].forEach(([d, time, status], i) => free.length && D.visits.push({ id: `V${i}`, unit: some(free).id, day: addDays(T, d), time, name: `Khách hẹn ${names[i]} (mô phỏng)`, phone: '09xx xxx 4' + pad(i), people: 8 + i * 4, status, sim: true }));
    const texts = [['ac', 'mid', 'Điều hòa phòng họp không mát'], ['power', 'high', 'Mất điện một dãy ổ cắm'], ['water', 'mid', 'Vòi nước khu pantry rò'], ['lock', 'low', 'Xin cấp thêm 2 thẻ ra vào'], ['net', 'mid', 'Wi-Fi chập chờn buổi chiều'], ['ac', 'low', 'Vệ sinh lưới lọc điều hòa'], ['lift', 'high', 'Thang số 2 dừng lệch sàn']];
    if (leased.length)
      texts.forEach(([kind, level, text], i) => {
        const ts = t - (i < 4 ? [2, 1, 30, 20][i] : 50 + i * 30) * 3600000;
        const done = i >= 4;
        const due = ts + TICKET.level[level].hours * 3600000;
        D.tickets.push({ id: `T${i}`, ts, unit: some(leased).id, kind, level, text, status: done ? 'done' : i === 2 ? 'doing' : 'new', due, ...(i >= 2 && { by: 'Kỹ thuật ca sáng' }), ...(done && { closed: ts + (i === 6 ? 6 : 3) * 3600000, stars: 5 - (i % 3 === 0) }), sim: true });
      });
    // two handovers and a deposit still open
    leased.slice().sort((a, b) => b.lease.start - a.lease.start).slice(0, 2).forEach((u, i) => D.handovers.push({ id: `H${i}`, ts: t - (i + 1) * DAY, unit: u.id, items: CHECKLIST.map((_, k) => (i ? true : k < 4 ? k !== 2 : null)), status: i ? 'done' : 'open', ...(i && { owner: t - DAY, tenant: t - DAY }), sim: true }));
    leased.slice().sort((a, b) => b.lease.start - a.lease.start).slice(0, 3).forEach((u) => (D.deposits[u.id] = { start: u.lease.start, paid: Math.round(u.lease.deposit * u.lease.rent * u.area * 0.33) }));
    for (const x of resources.rooms) for (const [d, a, b] of [[0, 9, 11], [0, 14, 15], [1, 10, 12]]) if (r() < 0.7) D.bookings.push({ id: `B${D.bookings.length}`, res: x.id, day: addDays(T, d), from: a, to: b, name: `Khách thuê ${some(names)} (mô phỏng)`, unit: null, cost: (b - a) * x.hour, sim: true });
    for (const z of resources.zones) D.seats.push({ id: `C${D.seats.length}`, zone: z.id, kind: 'month', day: addDays(T, -20), n: Math.round(z.total * (0.4 + r() * 0.3)), name: 'Nhóm khách tháng (mô phỏng)', sim: true });
    leased.slice(0, 2).forEach((u, i) => D.simCommissions.push({ partner: i ? 'MG02' : 'MG01', unit: u.id, ts: t - (10 + i * 12) * DAY }));
    D.log.push({ ts: t, who: 'Hệ thống', unit: null, text: 'Tạo dữ liệu vận hành mô phỏng' });
    return D;
  }
  return api;
}

// ---------------------------------------------------------------- files
const icsText = (s) => String(s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
// a calendar entry any phone can open; times are Vietnam time (UTC+7)
export function visitIcs(v, building, now = Date.now()) {
  const [y, mo, d] = v.day.split('-').map(Number);
  const [h, mi] = v.time.split(':').map(Number);
  const z = (ts) => new Date(ts).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const t0 = Date.UTC(y, mo - 1, d, h - 7, mi);
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Leasing Twin//demo//VI', 'BEGIN:VEVENT', `UID:${v.id}@leasing-twin.demo`, `DTSTAMP:${z(now)}`, `DTSTART:${z(t0)}`, `DTEND:${z(t0 + 45 * 60000)}`, `SUMMARY:${icsText(`Xem ô ${v.unit}, ${building}`)}`, `DESCRIPTION:${icsText('Lịch tạo từ bản demo Leasing Twin (mô phỏng).')}`, 'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', 'DESCRIPTION:Lịch xem mặt bằng', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
const cell = (v) => {
  const t = String(v ?? '');
  return `"${(/^[=+\-@\t\r]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`;
};
export const csv = (rows) => `\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}`;
export function invoicesCsv(list, units, today) {
  return csv([['Số', 'Ô', 'Khách', 'Tháng', 'Trước thuế', 'VAT', 'Tổng', 'Đã thu', 'Còn lại', 'Hạn', 'Trạng thái'], ...list.map((x) => [x.id, x.unit, units.get(x.unit)?.tenant || '', monthText(x.m), x.sum, x.vat, x.total, paidOf(x), x.total - paidOf(x), dayText(x.due), INV_STATE[invoiceState(x, today)]])]);
}

const h = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const PAGE = 'body{font:14px/1.55 "Be Vietnam Pro",Arial,sans-serif;max-width:760px;margin:32px auto;padding:0 20px;color:#1c2430}h1{font-size:20px;text-align:center;margin:18px 0 4px}h2{font-size:15px;margin:18px 0 4px}table{width:100%;border-collapse:collapse;margin:8px 0}td,th{border:1px solid #c9d0da;padding:6px 8px;text-align:left;vertical-align:top}.n{text-align:right}.w{background:#fff4d6;border:1px solid #e6c667;padding:8px 12px;border-radius:6px}.s{display:flex;justify-content:space-between;margin-top:36px;text-align:center}.s div{width:45%}@media print{.w{border-style:dashed}}';
const page = (title, body) => `<!doctype html><html lang="vi"><meta charset="utf-8"><title>${h(title)}</title><style>${PAGE}</style><body><p class="w"><b>Bản mẫu mô phỏng.</b> Tạo từ demo Leasing Twin, không có giá trị pháp lý. Mẫu thật do luật sư của tòa nhà soạn.</p>${body}</body></html>`;

export function contractHtml({ building, contract: c, unit: u, brand, rules = [] }) {
  const cost = costOf(u);
  const purpose = { apartment: 'để ở', retail: 'kinh doanh bán lẻ, dịch vụ', room: 'làm văn phòng trọn gói' }[u.use] || 'làm văn phòng';
  const n = (v) => Math.round(v).toLocaleString('vi-VN');
  return page(
    c.no,
    `<h1>HỢP ĐỒNG THUÊ MẶT BẰNG</h1><p style="text-align:center">Số: ${h(c.no)}</p>
<h2>1. Các bên</h2><table><tr><td>Bên cho thuê</td><td>${h(brand)}</td></tr><tr><td>Bên thuê</td><td>${h(c.tenant)}</td></tr></table>
<h2>2. Mặt bằng</h2><p>Ô ${h(u.id)}, tầng ${h(u.floor)}, ${h(building)}. Diện tích ${n(u.area)} m² (theo tim tường), dùng ${purpose}. Sơ đồ mặt bằng là Phụ lục 1.</p>
<h2>3. Thời hạn</h2><p>${c.lease.months} tháng, từ ${monthText(c.lease.start)} đến hết ${monthText(leaseEnd(c.lease))}${c.lease.free ? `, miễn tiền thuê ${c.lease.free} tháng đầu` : ''}.</p>
<h2>4. Tiền thuê và phí</h2><table><tr><td>Tiền thuê</td><td class="n">${n(c.lease.rent)} đ/m²/tháng</td></tr><tr><td>Tiền thuê mỗi tháng</td><td class="n">${n(c.lease.rent * u.area)} đ</td></tr><tr><td>Phí dịch vụ</td><td class="n">${cost.service ? `${n(cost.service)} đ/m²/tháng` : 'đã gồm trong giá'}</td></tr><tr><td>VAT</td><td class="n">${cost.vat ? `${cost.vat * 100}%` : 'đã gồm trong giá'}</td></tr><tr><td>Tăng giá</td><td class="n">${c.lease.esc || 0}% mỗi năm</td></tr><tr><td>Tiền cọc</td><td class="n">${n(c.due)} đ</td></tr></table>
<h2>5. Thanh toán</h2><p>Trước ngày 10 hằng tháng, theo hóa đơn của ban quản lý. Điện, nước tính theo chỉ số thực tế.</p>
<h2>6. Quy định sử dụng</h2><ul>${rules.map((x) => `<li>${h(x)}</li>`).join('')}</ul>
<h2>7. Bàn giao và trả mặt bằng</h2><p>Theo biên bản bàn giao có chữ ký hai bên. Bên thuê báo trước 3 tháng nếu không gia hạn.</p>
<div class="s"><div><b>BÊN CHO THUÊ</b><br><br><br>(ký, ghi rõ họ tên)</div><div><b>BÊN THUÊ</b><br><br><br>(ký, ghi rõ họ tên)</div></div>`,
  );
}
export function invoiceHtml({ inv, unit, building, brand }) {
  const n = (v) => Math.round(v).toLocaleString('vi-VN');
  return page(
    inv.id,
    `<h1>THÔNG BÁO THU PHÍ</h1><p style="text-align:center">${h(inv.id)} · tháng ${monthText(inv.m)}</p><p>${h(brand)} · ${h(building)}<br>Khách: <b>${h(unit?.tenant)}</b> · ô ${h(inv.unit)}</p>
<table><tr><th>Khoản</th><th class="n">Số tiền (đ)</th></tr>${inv.lines.map((l) => `<tr><td>${h(l[1])}</td><td class="n">${n(l[2])}</td></tr>`).join('')}<tr><td>VAT</td><td class="n">${n(inv.vat)}</td></tr><tr><th>Tổng</th><th class="n">${n(inv.total)}</th></tr><tr><td>Đã thu</td><td class="n">${n(paidOf(inv))}</td></tr></table><p>Hạn thanh toán: ${dayText(inv.due)}. Đây không phải hóa đơn điện tử.</p>`,
  );
}
