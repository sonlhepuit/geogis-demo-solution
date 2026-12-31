// Leasing Twin: simulated back end. Everything is kept in this browser (localStorage) so the demo can show
// the whole flow (landlord edits availability, tenant leaves a request, landlord sees views and leads)
// without a server. A real deployment replaces this module with an API + database + login.
// Seeded history is flagged `sim: true` and labelled "mô phỏng" in the UI.
import { ASSUME, asLease, effective, monthOf, settle, termsOf } from './finance.js';

const NS = 'leasetwin.v1';
const DAY = 86400000;
const memory = new Map(); // fallback when storage is blocked (private mode, sandboxed iframe)

// During a guided tour every change goes to a draft that is thrown away afterwards.
let draft = null;
export function beginDraft() {
  draft = { data: new Map(), memory: new Map([...memory].map(([k, v]) => [k, JSON.stringify(v)])) };
}
export function endDraft() {
  if (!draft) return;
  memory.clear();
  for (const [k, v] of draft.memory) memory.set(k, JSON.parse(v));
  draft = null;
}

function load(key, def) {
  if (draft?.data.has(key)) return JSON.parse(draft.data.get(key));
  try {
    const v = localStorage.getItem(`${NS}.${key}`);
    return v ? JSON.parse(v) : def;
  } catch {
    return memory.has(key) ? memory.get(key) : def;
  }
}
function save(key, v) {
  if (draft) return void draft.data.set(key, JSON.stringify(v));
  memory.set(key, v);
  try {
    localStorage.setItem(`${NS}.${key}`, JSON.stringify(v));
  } catch {
    /* storage full or blocked: keep the in-memory copy */
  }
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

export const LEAD_STATUS = {
  new: 'Mới',
  called: 'Đã gọi',
  visit: 'Hẹn xem',
  nego: 'Đàm phán',
  won: 'Chốt thuê',
  lost: 'Không phù hợp',
};
export const SOURCES = { web: 'Trang web', link: 'Link chia sẻ', embed: 'Website chủ tòa (nhúng)', brochure: 'Brochure PDF', broker: 'Link môi giới', channel: 'Kênh phân phối' };
export const DEAL_STATUS = { approval: 'Chờ duyệt giá', sent: 'Đã gửi khách', counter: 'Khách trả giá', agreed: 'Đã thống nhất', signed: 'Đã ký', lost: 'Dừng' };
export const OPEN_DEALS = ['approval', 'sent', 'counter', 'agreed'];
export const HOLD_STATUS = { pending: 'Chờ duyệt', approved: 'Đang giữ', rejected: 'Từ chối', released: 'Đã nhả', expired: 'Hết hạn', won: 'Đã chốt thuê' };

// ---------------------------------------------------------------- brokers and distribution channels
// Shared by all buildings. The first ones are seeded (simulated) and known in every browser, so links
// carrying their codes show the right contact on another machine too.
const SEED_PARTNERS = [
  { id: 'MG01', type: 'broker', name: 'Môi giới A (mô phỏng)', phone: '09xx xxx 101', active: true, sim: true },
  { id: 'MG02', type: 'broker', name: 'Môi giới B (mô phỏng)', phone: '09xx xxx 202', active: true, sim: true },
  { id: 'KENH01', type: 'channel', name: 'Sàn tin đăng X (mô phỏng)', phone: '', active: true, sim: true },
  { id: 'KENH02', type: 'channel', name: 'Cổng thông tin KCN Y (mô phỏng)', phone: '', active: true, sim: true },
];
export const partners = () => load('partners', null) || SEED_PARTNERS.map((p) => ({ ...p }));
export const partnerById = (id) => (id && partners().find((p) => p.id === id)) || null;
export function addPartner({ type = 'broker', name, phone = '' }) {
  const list = partners();
  const pre = type === 'channel' ? 'KENH' : 'MG';
  const max = Math.max(0, ...list.filter((p) => p.id.startsWith(pre)).map((p) => Number(p.id.slice(pre.length)) || 0));
  const p = { id: `${pre}${String(max + 1).padStart(2, '0')}`, type: type === 'channel' ? 'channel' : 'broker', name: String(name).trim().slice(0, 60), phone: String(phone).trim().slice(0, 30), active: true, sim: false };
  save('partners', [...list, p]);
  return p;
}
export function setPartner(id, patch) {
  save('partners', partners().map((p) => (p.id === id ? { ...p, ...patch } : p)));
}

// The same client registered twice must be recognised even when typed differently.
export const phoneKey = (s) => {
  const d = String(s || '').replace(/\D/g, '');
  return d.length >= 9 ? d.slice(-9) : '';
};
export const companyKey = (s) => {
  const t = String(s || '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(mo phong\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(cong ty|cty|tnhh|co phan|cp|mtv|mot thanh vien|company|co|ltd|jsc|doanh nghiep)\b/g, ' ')
    .replace(/\s+/g, '');
  return t.length >= 3 ? t : '';
};

export const DEFAULT_SETTINGS = { hideTenants: true, brandName: 'Ban quản lý tòa nhà (mô phỏng)', brandColor: '#2e7dd1', lang: 'vi', hotline: '1900 xxxx (mô phỏng)', protectDays: 60, holdDays: 7, commission: 1 };

export function dropStore(buildingId) {
  memory.delete(`b.${buildingId}`);
  try {
    localStorage.removeItem(`${NS}.b.${buildingId}`);
  } catch {
    /* storage blocked: nothing was kept */
  }
}

// One store per building (id is stable across reloads: sample ids or the uploaded file name).
export function createStore(buildingId) {
  const key = `b.${buildingId}`;
  const blank = () => ({ units: {}, leads: [], views: [], layouts: [], clients: [], holds: [], ops: {}, deals: [], seeded: false, seededLayouts: false, seededPartners: false, seededDeals: false });
  let db = { ...blank(), ...(load(key, null) || {}) };
  const persist = () => save(key, db);
  const settings = () => ({ ...DEFAULT_SETTINGS, ...load('settings', {}) });

  const api = {
    id: buildingId,
    key: `${NS}.${key}`,
    settings,
    // another tab (e.g. the landlord's) changed the data
    reload() {
      db = { ...blank(), ...(load(key, null) || {}) };
    },
    setSettings(patch) {
      save('settings', { ...load('settings', {}), ...patch });
    },

    // ---- availability (landlord edits)
    unitPatch: (id) => db.units[id] || null,
    setUnit(id, patch) {
      const cur = { ...(db.units[id] || {}) };
      // a new status without a contract: the old contract no longer applies
      if (patch.status && patch.status !== cur.status) {
        cur.changed = Date.now();
        if (!('lease' in patch)) delete cur.lease;
        delete cur.was; // the tenant who left: only until something else happens to the space
      }
      db.units[id] = { ...cur, ...patch, updated: Date.now() };
      persist();
    },
    applyTo(units, now = Date.now()) {
      for (const u of units.values()) {
        const p = db.units[u.id];
        if (p) {
          const { updated, changed, ...patch } = p;
          if (patch.status && patch.status !== u.status && !patch.lease) u.lease = null;
          Object.assign(u, patch);
          if (patch.status && changed && !patch.lease) u.vacantSince = u.status === 'leased' ? null : monthOf(changed);
        }
        settle(u, monthOf(now), p?.changed ? monthOf(p.changed) : null);
      }
    },

    // ---- floors changed by splitting / joining units: { floor: [operation] } (see space.js)
    ops: (floor) => db.ops[floor] || [],
    allOps: () => db.ops,
    setOps(floor, ops, gone = []) {
      if (ops.length) db.ops[floor] = ops;
      else delete db.ops[floor];
      gone.forEach((id) => delete db.units[id]);
      persist();
    },

    // ---- running the building (desk.js): viewings, invoices, repairs, services…; null until first used
    svc: () => db.svc || null,
    setSvc(d) {
      db.svc = d;
      persist();
    },

    // ---- deals: offer -> counter-offers -> agreed -> signed. One round per message, newest last.
    assume: () => ({ ...ASSUME, ...(api.settings().assume || {}) }),
    deals: ({ unit, partner, open } = {}) => db.deals.filter((d) => (!unit || d.unit === unit) && (!partner || d.partner === partner) && (!open || OPEN_DEALS.includes(d.status))).sort((a, b) => b.ts - a.ts),
    deal: (id) => db.deals.find((d) => d.id === id) || null,
    belowFloor: (terms, asking) => effective(terms) < (asking * api.assume().floor) / 100 - 1,
    createDeal({ terms, asking, note = '', ...d }, now = Date.now()) {
      if (db.deals.some((x) => x.unit === d.unit && x.status === 'agreed')) return { ok: false, reason: 'agreed' };
      const low = api.belowFloor(terms, asking);
      const deal = { kind: 'new', sim: false, ...d, asking, id: `D${now.toString(36)}${Math.floor(Math.random() * 1e4)}`, ts: now, status: low ? 'approval' : 'sent', ...(low ? { pending: 'offer' } : {}), rounds: [{ by: 'owner', ts: now, terms, note }] };
      db.deals.push(deal);
      if (deal.leadId) api.updateLead(deal.leadId, { status: 'nego' });
      persist();
      return { ok: true, deal };
    },
    // by: owner | tenant; action: accept | counter | stop. Only the side whose turn it is can answer.
    // Returns { ok, deal, patch } where patch is what changes on the unit.
    answerDeal(id, { by, action, terms, note = '' }, now = Date.now()) {
      const d = api.deal(id);
      if (!d || !OPEN_DEALS.includes(d.status)) return { ok: false };
      let patch = null;
      if (action === 'stop') {
        patch = db.units[d.unit]?.heldBy === d.id ? { status: 'vacant', heldBy: null } : null;
        Object.assign(d, { status: 'lost', reason: note || (by === 'tenant' ? 'Khách dừng' : 'Chủ tòa dừng'), closed: now, pending: undefined });
      } else {
        if (d.status !== (by === 'tenant' ? 'sent' : 'counter')) return { ok: false };
        if (action === 'counter') {
          d.rounds.push({ by, ts: now, terms, note });
          const low = by === 'owner' && api.belowFloor(terms, d.asking);
          d.status = by === 'tenant' ? 'counter' : low ? 'approval' : 'sent';
          d.pending = low ? 'offer' : undefined;
        } else if (action === 'accept') {
          if (by === 'owner' && api.belowFloor(termsOf(d), d.asking)) Object.assign(d, { status: 'approval', pending: 'accept' });
          else patch = agree(d, now);
        } else return { ok: false };
      }
      d.updated = now;
      if (patch) api.setUnit(d.unit, patch);
      else persist();
      return { ok: true, deal: d, patch };
    },
    // the owner of the building allows terms below the floor
    approveDeal(id, yes, now = Date.now()) {
      const d = api.deal(id);
      if (!d || d.status !== 'approval') return { ok: false };
      let patch = null;
      d.approvals = [...(d.approvals || []), { ts: now, yes, round: d.rounds.length - 1 }];
      if (!yes) {
        // back to where the leasing team can answer with better terms
        const theirs = d.rounds[d.rounds.length - 1].by === 'tenant' || d.rounds.length > 1;
        if (d.pending === 'offer' && d.rounds.length > 1) d.rounds.pop();
        if (theirs) d.status = 'counter';
        else Object.assign(d, { status: 'lost', reason: 'Không được duyệt giá', closed: now });
      } else if (d.pending === 'accept') patch = agree(d, now);
      else d.status = 'sent';
      d.pending = undefined;
      if (patch) api.setUnit(d.unit, patch);
      else persist();
      return { ok: true, deal: d, patch };
    },
    // current: the running contract of the unit (kept until the renewal starts)
    signDeal(id, { current = null, now = Date.now() } = {}) {
      const d = api.deal(id);
      if (!d || d.status !== 'agreed') return { ok: false };
      const t = termsOf(d);
      Object.assign(d, { status: 'signed', closed: now });
      const patch = d.kind === 'renew' && current ? { status: 'leased', lease: { ...current, next: asLease(t) } } : { status: 'leased', tenant: d.client?.company || d.client?.name || '', ready: null, heldBy: null, lease: asLease(t) };
      for (const x of db.deals) if (x !== d && x.unit === d.unit && OPEN_DEALS.includes(x.status)) Object.assign(x, { status: 'lost', reason: 'Ô đã cho khách khác thuê', closed: now });
      for (const h of db.holds)
        if (h.unit === d.unit && ['pending', 'approved'].includes(h.status)) {
          const same = h.partner === d.partner;
          Object.assign(h, { status: same ? 'won' : h.status === 'approved' ? 'released' : 'rejected', ...(same ? { wonAt: now } : {}) });
        }
      if (d.leadId) api.updateLead(d.leadId, { status: 'won' });
      api.setUnit(d.unit, patch);
      return { ok: true, deal: d, patch };
    },

    // ---- furniture layouts saved for a unit: { id, unit, name, code, seats, text, by, ts }
    layouts: (unit) => db.layouts.filter((l) => !unit || l.unit === unit).sort((a, b) => a.ts - b.ts),
    saveLayout({ prefix = 'Phương án', ...l }) {
      const old = l.id && db.layouts.find((x) => x.id === l.id);
      if (old) Object.assign(old, l, { ts: old.ts });
      else {
        const used = new Set(db.layouts.filter((x) => x.unit === l.unit).map((x) => x.name));
        const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
        const name = l.name || letters.map((c) => `${prefix} ${c}`).find((n) => !used.has(n)) || `${prefix} ${used.size + 1}`;
        l = { ...l, id: `P${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, name, ts: Date.now() };
        db.layouts.push(l);
      }
      persist();
      return old || l;
    },
    // layouts that come with the sample building; deleting one keeps it deleted
    seedLayouts(list) {
      if (db.seededLayouts || !list.length) return;
      db.seededLayouts = true;
      db.layouts.push(...list.map((l) => ({ ...l, sim: true, ts: Date.now() })));
      persist();
    },
    deleteLayout(id) {
      db.layouts = db.layouts.filter((l) => l.id !== id);
      persist();
    },

    // ---- clients registered by brokers: first to register is protected for `protectDays`
    clients: (partner, now = Date.now()) =>
      db.clients
        .filter((c) => !partner || c.partner === partner)
        .map((c) => ({ ...c, live: c.until > now }))
        .sort((a, b) => b.ts - a.ts),
    protectedBy({ phone, company }, now = Date.now()) {
      const pk = phoneKey(phone);
      const ck = companyKey(company);
      return db.clients.find((c) => c.until > now && ((pk && pk === phoneKey(c.phone)) || (ck && ck === companyKey(c.company)))) || null;
    },
    registerClient(c, now = Date.now()) {
      const cur = api.protectedBy(c, now);
      if (cur && cur.partner !== c.partner) return { ok: false, until: cur.until, by: cur.partner };
      if (cur) {
        Object.assign(cur, Object.fromEntries(Object.entries(c).filter(([, v]) => v)), { units: [...new Set([...(cur.units || []), ...(c.units || [])])] });
        persist();
        return { ok: true, client: cur, again: true };
      }
      const client = { sim: false, units: [], ...c, id: `C${now.toString(36)}${Math.floor(Math.random() * 1e4)}`, ts: now, until: now + api.settings().protectDays * DAY };
      db.clients.push(client);
      persist();
      return { ok: true, client };
    },

    // ---- hold requests: a broker asks, the landlord decides; an approved hold blocks the unit until it expires
    holds: ({ partner, unit, status } = {}) => db.holds.filter((h) => (!partner || h.partner === partner) && (!unit || h.unit === unit) && (!status || h.status === status)).sort((a, b) => b.ts - a.ts),
    requestHold(h, now = Date.now()) {
      if (db.holds.some((x) => x.unit === h.unit && x.partner === h.partner && ['pending', 'approved'].includes(x.status))) return { ok: false, reason: 'dup' };
      const st = db.units[h.unit]?.status ?? h.unitStatus;
      if (st && st !== 'vacant') return { ok: false, reason: 'busy' };
      const { unitStatus, ...rest } = h;
      const hold = { sim: false, ...rest, id: `H${now.toString(36)}${Math.floor(Math.random() * 1e4)}`, ts: now, status: 'pending', until: null };
      db.holds.push(hold);
      persist();
      return { ok: true, hold };
    },
    // action: approve | reject | release | win. Returns the patch applied to the unit (or null).
    decideHold(id, action, { unitStatus, now = Date.now() } = {}) {
      const h = db.holds.find((x) => x.id === id);
      if (!h) return null;
      let patch = null;
      if (action === 'approve') {
        const st = db.units[h.unit]?.status ?? unitStatus;
        if (h.status !== 'pending' || (st && st !== 'vacant')) return null;
        h.status = 'approved';
        h.until = now + (h.days || api.settings().holdDays) * DAY;
        patch = { status: 'hold', heldBy: h.id };
      } else if (action === 'reject' && h.status === 'pending') h.status = 'rejected';
      else if (action === 'release' && h.status === 'approved') {
        h.status = 'released';
        patch = { status: 'vacant', heldBy: null };
      } else if (action === 'win' && h.status === 'approved') {
        h.status = 'won';
        h.wonAt = now;
        patch = { status: 'leased', heldBy: null, ready: null };
      } else return null;
      if (patch) api.setUnit(h.unit, patch);
      else persist();
      return patch;
    },
    // the landlord changed the status by hand: close the hold that no longer matches
    closeHoldFor(unit, status) {
      const h = db.holds.find((x) => x.unit === unit && x.status === 'approved');
      if (!h || status === 'hold') return;
      h.status = status === 'leased' ? 'won' : 'released';
      persist();
    },
    // holds past their date free the unit again
    sweep(now = Date.now()) {
      let n = 0;
      for (const h of db.holds) {
        if (h.status !== 'approved' || h.until > now) continue;
        h.status = 'expired';
        n++;
        if (db.units[h.unit]?.heldBy === h.id) db.units[h.unit] = { ...db.units[h.unit], status: 'vacant', heldBy: null, updated: now };
      }
      if (n) persist();
      return n;
    },
    partnerReport(days = 30, now = Date.now()) {
      const from = now - days * DAY;
      const m = new Map(partners().map((p) => [p.id, { partner: p, views: 0, leads: 0, clients: 0, pending: 0, held: 0, won: 0 }]));
      db.views.forEach((v) => v.ts >= from && m.get(v.partner) && m.get(v.partner).views++);
      db.leads.forEach((l) => l.ts >= from && m.get(l.partner) && m.get(l.partner).leads++);
      db.clients.forEach((c) => c.until > now && m.get(c.partner) && m.get(c.partner).clients++);
      db.holds.forEach((h) => {
        const r = m.get(h.partner);
        if (!r) return;
        if (h.status === 'pending') r.pending++;
        if (h.status === 'approved') r.held++;
        if (h.status === 'won') r.won++;
      });
      db.deals.forEach((d) => {
        const r = d.status === 'signed' && m.get(d.partner);
        if (r && !db.holds.some((h) => h.unit === d.unit && h.partner === d.partner && h.status === 'won')) r.won++;
      });
      return [...m.values()];
    },

    // ---- leads (tenant requests)
    leads: () => db.leads.slice().sort((a, b) => b.ts - a.ts),
    addLead(lead) {
      const l = { id: `L${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, ts: Date.now(), status: lead.date ? 'visit' : 'new', sim: false, ...lead };
      // whose client is it? An earlier registration wins over the link the visitor used today.
      const cur = api.protectedBy(l);
      if (cur && cur.partner !== l.partner) l.protectedBy = cur.partner;
      else if (partnerById(l.partner)?.type === 'broker') api.registerClient({ partner: l.partner, company: l.company, name: l.name, phone: l.phone, people: l.people, need: l.need, units: [l.unit], source: 'link' });
      db.leads.push(l);
      persist();
      return l;
    },
    updateLead(id, patch) {
      const l = db.leads.find((x) => x.id === id);
      if (l) Object.assign(l, patch);
      persist();
    },

    // ---- views (who looked at which unit, for how long)
    trackView(unit, source = 'web', partner = null) {
      db.views.push({ ts: Date.now(), unit, source, secs: 0, sim: false, ...(partner ? { partner } : {}) });
      if (db.views.length > 20000) db.views.splice(0, db.views.length - 20000);
      persist();
      return db.views.length - 1;
    },
    addDwell(index, secs) {
      const v = db.views[index];
      if (v && secs > 0) {
        v.secs = Math.min(1800, v.secs + secs);
        persist();
      }
    },

    // ---- reporting
    report(days = 30, now = Date.now()) {
      const from = now - days * DAY;
      const views = db.views.filter((v) => v.ts >= from);
      const leads = db.leads.filter((l) => l.ts >= from);
      const perDay = Array.from({ length: days }, (_, i) => {
        const d0 = startOfDay(now) - (days - 1 - i) * DAY;
        return { day: d0, views: 0, leads: 0 };
      });
      const slot = (ts) => perDay[Math.floor((ts - perDay[0].day) / DAY)];
      views.forEach((v) => slot(v.ts) && slot(v.ts).views++);
      leads.forEach((l) => slot(l.ts) && slot(l.ts).leads++);
      const byUnit = new Map();
      for (const v of views) {
        const r = byUnit.get(v.unit) || { unit: v.unit, views: 0, secs: 0, leads: 0 };
        r.views++;
        r.secs += v.secs;
        byUnit.set(v.unit, r);
      }
      for (const l of leads) {
        const r = byUnit.get(l.unit) || { unit: l.unit, views: 0, secs: 0, leads: 0 };
        r.leads++;
        byUnit.set(l.unit, r);
      }
      const bySource = {};
      views.forEach((v) => (bySource[v.source] = (bySource[v.source] || 0) + 1));
      const visits = leads.filter((l) => ['visit', 'nego', 'won'].includes(l.status)).length;
      const won = leads.filter((l) => l.status === 'won').length;
      return {
        days,
        views: views.length,
        visitors: Math.round(views.length * 0.62),
        leads: leads.length,
        visits,
        won,
        perDay,
        top: [...byUnit.values()].sort((a, b) => b.views - a.views),
        bySource,
        hasSim: db.views.some((v) => v.sim) || db.leads.some((l) => l.sim),
      };
    },

    // ---- simulated history so the dashboard is not empty on first open
    seed(units, { days = 30, now = Date.now() } = {}) {
      if (db.seeded) return api.seedPartners(units, now);
      const r = rng(hash(buildingId));
      const list = [...units.values()];
      const weight = list.map((u) => (u.sign ? 0 : u.status === 'vacant' ? 3 : u.status === 'hold' ? 2 : 0.4) * (0.6 + r()));
      const sum = weight.reduce((a, b) => a + b, 0);
      const pick = () => {
        let x = r() * sum;
        for (let i = 0; i < list.length; i++) if ((x -= weight[i]) <= 0) return list[i];
        return list[list.length - 1];
      };
      const srcs = ['link', 'link', 'web', 'embed', 'embed', 'brochure'];
      for (let d = days - 1; d >= 0; d--) {
        const day0 = startOfDay(now) - d * DAY;
        const dow = new Date(day0).getDay();
        const n = Math.round((dow === 0 || dow === 6 ? 8 : 22) * (0.6 + r() * 0.8) * (1 + (days - d) / days));
        for (let k = 0; k < n; k++) db.views.push({ ts: day0 + (8 + r() * 12) * 3600000, unit: pick().id, source: srcs[Math.floor(r() * srcs.length)], secs: Math.round(20 + r() * r() * 400), sim: true });
      }
      const needs = ['cần 1 phòng họp', 'văn phòng đại diện', 'cần pantry', 'cần 2 phòng họp', 'mở chi nhánh'];
      const statuses = ['new', 'new', 'called', 'called', 'visit', 'visit', 'nego', 'won', 'lost'];
      const nLeads = 10 + Math.floor(r() * 6);
      for (let i = 0; i < nLeads; i++) {
        const u = pick();
        db.leads.push({
          id: `S${i}`,
          ts: now - Math.floor(r() * days) * DAY - Math.floor(r() * 9) * 3600000,
          unit: u.id,
          name: `Khách ${String.fromCharCode(65 + (i % 26))}${i >= 26 ? i : ''} (mô phỏng)`,
          company: `Doanh nghiệp DN-${10 + i} (mô phỏng)`,
          phone: `09xx xxx ${String(100 + Math.floor(r() * 899))}`,
          email: '',
          people: [8, 10, 12, 15, 18, 20, 20, 25, 25, 30, 30, 45, 60][Math.floor(r() * 13)], // most enquiries are for small offices
          need: needs[Math.floor(r() * needs.length)],
          source: srcs[Math.floor(r() * srcs.length)],
          status: statuses[Math.floor(r() * statuses.length)],
          sim: true,
        });
      }
      db.seeded = true;
      persist();
      api.seedPartners(units, now);
      return true;
    },
    // partner activity on top of the simulated history (also for data seeded by an earlier version)
    seedPartners(units, now = Date.now()) {
      if (db.seededPartners) return false;
      db.seededPartners = true;
      if (db.views.some((v) => v.sim)) {
        const r = rng(hash(`${buildingId}/partners`));
        const assign = (x) => {
          if (!x.sim) return;
          if (x.source === 'link' && r() < 0.6) Object.assign(x, { source: 'broker', partner: r() < 0.62 ? 'MG01' : 'MG02' });
          else if (x.source === 'embed' && r() < 0.4) Object.assign(x, { source: 'channel', partner: r() < 0.7 ? 'KENH01' : 'KENH02' });
        };
        db.views.forEach(assign);
        db.leads.forEach(assign);
        const pd = api.settings().protectDays * DAY;
        for (const l of db.leads)
          if (l.sim && l.source === 'broker') db.clients.push({ id: `C${l.id}`, partner: l.partner, company: l.company, name: l.name, phone: l.phone, people: l.people, need: l.need, units: [l.unit], ts: l.ts, until: l.ts + pd, source: 'link', sim: true });
        const list = [...units.values()];
        const held = list.find((u) => u.status === 'hold' && !db.units[u.id]);
        const free = list.filter((u) => u.status === 'vacant' && !db.units[u.id]);
        if (held) {
          const h = { id: 'HS1', partner: 'MG01', unit: held.id, client: 'Doanh nghiệp DN-31 (mô phỏng)', people: 24, days: 7, note: '', ts: now - 3 * DAY, status: 'approved', until: now + 4 * DAY, sim: true };
          db.holds.push(h);
          db.units[held.id] = { status: 'hold', heldBy: h.id, updated: now };
        }
        if (free.length) db.holds.push({ id: 'HS2', partner: 'MG02', unit: free[Math.floor(r() * free.length)].id, client: 'Doanh nghiệp DN-47 (mô phỏng)', people: 18, days: 5, note: 'Khách xem thực tế lần 2 vào cuối tuần', ts: now - 6 * 3600000, status: 'pending', until: null, sim: true });
      }
      persist();
      return true;
    },
    // two deals under way, so the deal desk shows what each stage looks like
    seedDeals(units, now = Date.now()) {
      if (db.seededDeals) return false;
      db.seededDeals = true;
      const m = monthOf(now);
      const H = db.holds.find((h) => h.sim && h.status === 'approved');
      const u = H && units.get(H.unit);
      if (u) {
        const offer = { price: u.price, free: 1, months: 36, start: m + 2, esc: 3, deposit: 3 };
        db.deals.push({ id: 'DS1', kind: 'new', sim: true, unit: u.id, asking: u.price, partner: H.partner, client: { company: H.client, name: '', phone: '09xx xxx 331' }, ts: now - 5 * DAY, updated: now - DAY, status: 'counter', rounds: [{ by: 'owner', ts: now - 5 * DAY, terms: offer, note: '' }, { by: 'tenant', ts: now - DAY, terms: { ...offer, price: Math.round((u.price * 0.9) / 5000) * 5000, free: 2, esc: 0 }, note: 'Ngân sách năm đầu có hạn, cần thêm thời gian lắp đặt nội thất' }] });
      }
      const l = db.leads.filter((x) => x.sim && ['nego', 'visit'].includes(x.status) && x.unit !== u?.id && units.get(x.unit)?.status === 'vacant').sort((a, b) => b.ts - a.ts)[0];
      const v = l && units.get(l.unit);
      if (v) {
        l.status = 'nego';
        db.deals.push({ id: 'DS2', kind: 'new', sim: true, unit: v.id, asking: v.price, partner: l.partner, leadId: l.id, client: { company: l.company, name: l.name, phone: l.phone }, ts: now - 2 * DAY, updated: now - 2 * DAY, status: 'sent', rounds: [{ by: 'owner', ts: now - 2 * DAY, terms: { price: v.price, free: 1, months: 36, start: m + 2, esc: 3, deposit: 3 }, note: '' }] });
      }
      persist();
      return true;
    },
    clearSim() {
      db.deals = db.deals.filter((d) => !d.sim);
      db.seededDeals = true;
      db.views = db.views.filter((v) => !v.sim);
      db.leads = db.leads.filter((l) => !l.sim);
      db.clients = db.clients.filter((c) => !c.sim);
      db.holds = db.holds.filter((h) => !h.sim);
      if (db.svc) {
        for (const [k, v] of Object.entries(db.svc)) if (Array.isArray(v)) db.svc[k] = v.filter((x) => !x.sim);
        db.svc.simCommissions = [];
      }
      persist();
    },
    reset() {
      db = blank();
      persist();
    },
    // a floor got another drawing: what was set for its old units no longer applies
    // what someone has entered for a floor (sample entries do not count)
    floorData(floor, ids) {
      const on = new Set(ids);
      const real = (l) => on.has(l.unit) && !l.sim;
      return {
        units: ids.filter((id) => Object.keys(db.units[id] || {}).length).length,
        layouts: db.layouts.filter(real).length,
        split: (db.ops[floor] || []).length > 0,
      };
    },
    forgetFloor(floor, ids) {
      delete db.ops[floor];
      const gone = new Set(ids);
      for (const id of gone) delete db.units[id];
      db.layouts = db.layouts.filter((l) => !gone.has(l.unit));
      persist();
    },
    // units, splits and layouts, for a building file (library.js)
    dump: () => ({ units: db.units, ops: db.ops, layouts: db.layouts }),
    load(data) {
      db = { ...blank(), ...data };
      persist();
    },
  };
  // agreed: nobody else can be offered the space while the contract is drawn up
  function agree(d, now) {
    Object.assign(d, { status: 'agreed', agreedAt: now });
    return d.kind === 'renew' || db.units[d.unit]?.status === 'hold' ? null : { status: 'hold', heldBy: d.id };
  }
  return api;
}

function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function leadsCsv(leads) {
  const head = ['Thời gian', 'Ô', 'Họ tên', 'Công ty', 'Điện thoại', 'Email', 'Số người', 'Nhu cầu', 'Ngày muốn xem', 'Nguồn', 'Mã môi giới / kênh', 'Khách đang được bảo vệ cho', 'Phương án nội thất', 'Trạng thái', 'Mô phỏng'];
  const q = csvCell;
  const rows = leads.map((l) =>
    [new Date(l.ts).toLocaleString('vi-VN'), l.unit, l.name, l.company, l.phone, l.email, l.people, l.need, l.date, SOURCES[l.source] || l.source, l.partner, l.protectedBy, l.layoutText, LEAD_STATUS[l.status] || l.status, l.sim ? 'có' : ''].map(q).join(','),
  );
  return `﻿${[head.map(q).join(','), ...rows].join('\r\n')}`;
}

// Text typed by strangers ends up in Excel: neutralise cells that would be read as formulas.
function csvCell(v) {
  const t = String(v ?? '');
  return `"${(/^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`;
}

// Availability list a listing site can import: only units still on offer, never tenant names.
export function feedRows(units, linkFor) {
  return [...units]
    .filter((u) => u.status === 'vacant')
    .map((u) => ({ id: u.id, floor: u.floor, area_m2: Math.round(u.area * 10) / 10, price_vnd_m2_month: u.price, available_from: u.ready || '', url: linkFor(u) }));
}
export function feedCsv(rows) {
  const head = ['id', 'floor', 'area_m2', 'price_vnd_m2_month', 'available_from', 'url'];
  return `\ufeff${[head.join(','), ...rows.map((r) => head.map((k) => csvCell(r[k])).join(','))].join('\r\n')}`;
}
