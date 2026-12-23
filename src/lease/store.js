// Leasing Twin: simulated back end. Everything is kept in this browser (localStorage) so the demo can show
// the whole flow (landlord edits availability, tenant leaves a request, landlord sees views and leads)
// without a server. A real deployment replaces this module with an API + database + login.
// Seeded history is flagged `sim: true` and labelled "mô phỏng" in the UI.

const NS = 'leasetwin.v1';
const DAY = 86400000;
const memory = new Map(); // fallback when storage is blocked (private mode, sandboxed iframe)

function load(key, def) {
  try {
    const v = localStorage.getItem(`${NS}.${key}`);
    return v ? JSON.parse(v) : def;
  } catch {
    return memory.has(key) ? memory.get(key) : def;
  }
}
function save(key, v) {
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
export const SOURCES = { web: 'Trang web', link: 'Link chia sẻ', embed: 'Website chủ tòa (nhúng)', brochure: 'Brochure PDF' };

export const DEFAULT_SETTINGS = { hideTenants: true, brandName: 'Ban quản lý tòa nhà (mô phỏng)', brandColor: '#2e7dd1', lang: 'vi', hotline: '1900 xxxx (mô phỏng)' };

// One store per building (id is stable across reloads: sample ids or the uploaded file name).
export function createStore(buildingId) {
  const key = `b.${buildingId}`;
  const db = load(key, null) || { units: {}, leads: [], views: [], seeded: false };
  const persist = () => save(key, db);
  const settings = () => ({ ...DEFAULT_SETTINGS, ...load('settings', {}) });

  const api = {
    id: buildingId,
    settings,
    setSettings(patch) {
      save('settings', { ...load('settings', {}), ...patch });
    },

    // ---- availability (landlord edits)
    unitPatch: (id) => db.units[id] || null,
    setUnit(id, patch) {
      db.units[id] = { ...(db.units[id] || {}), ...patch, updated: Date.now() };
      persist();
    },
    applyTo(units) {
      for (const u of units.values()) {
        const p = db.units[u.id];
        if (p) Object.assign(u, Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'updated')));
      }
    },

    // ---- leads (tenant requests)
    leads: () => db.leads.slice().sort((a, b) => b.ts - a.ts),
    addLead(lead) {
      const l = { id: `L${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, ts: Date.now(), status: lead.date ? 'visit' : 'new', sim: false, ...lead };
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
    trackView(unit, source = 'web') {
      db.views.push({ ts: Date.now(), unit, source, secs: 0, sim: false });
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
      if (db.seeded) return false;
      const r = rng(hash(buildingId));
      const list = [...units.values()];
      const weight = list.map((u) => (u.status === 'vacant' ? 3 : u.status === 'hold' ? 2 : 0.4) * (0.6 + r()));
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
      const needs = ['20–30 người, 1 phòng họp', 'Văn phòng đại diện 10 người', '45 người, cần pantry', '60 người, 2 phòng họp', 'Chi nhánh 25 người'];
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
          people: [10, 20, 25, 30, 45, 60][Math.floor(r() * 6)],
          need: needs[Math.floor(r() * needs.length)],
          source: srcs[Math.floor(r() * srcs.length)],
          status: statuses[Math.floor(r() * statuses.length)],
          sim: true,
        });
      }
      db.seeded = true;
      persist();
      return true;
    },
    clearSim() {
      db.views = db.views.filter((v) => !v.sim);
      db.leads = db.leads.filter((l) => !l.sim);
      persist();
    },
    reset() {
      db.units = {};
      db.leads = [];
      db.views = [];
      db.seeded = false;
      persist();
    },
  };
  return api;
}

function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function leadsCsv(leads) {
  const head = ['Thời gian', 'Ô', 'Họ tên', 'Công ty', 'Điện thoại', 'Email', 'Số người', 'Nhu cầu', 'Ngày muốn xem', 'Nguồn', 'Trạng thái', 'Mô phỏng'];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = leads.map((l) =>
    [new Date(l.ts).toLocaleString('vi-VN'), l.unit, l.name, l.company, l.phone, l.email, l.people, l.need, l.date, SOURCES[l.source] || l.source, LEAD_STATUS[l.status] || l.status, l.sim ? 'có' : ''].map(q).join(','),
  );
  return `﻿${[head.map(q).join(','), ...rows].join('\r\n')}`;
}
