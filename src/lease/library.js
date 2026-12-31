// Leasing Twin: buildings made from the visitor's own drawings. They are kept in this browser (IndexedDB, the
// straightened photos are too big for localStorage) and can be written to one file for another computer.
// The part above "browser storage" has no DOM and runs in Node.
import { finalizePlan } from './plan.js';

export const FLOOR_H = 3.8;
export const MAX_FLOORS = 40;
const APP = 'leasing-twin';

const add = (p, d) => [p[0] + d[0], p[1] + d[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mid = (poly) => {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
};

// ---------------------------------------------------------------- record <-> building
// A file can come from anyone: text loses the characters that could become markup, numbers must be numbers.
function clean(v, depth = 0) {
  if (typeof v === 'string') return v.replace(/[<>"`]/g, '').slice(0, 400);
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'boolean' || v == null) return v ?? null;
  if (depth > 9 || typeof v !== 'object') return null;
  if (Array.isArray(v)) return v.slice(0, 80000).map((x) => clean(x, depth + 1));
  const out = {};
  for (const [k, x] of Object.entries(v).slice(0, 5000)) if (!['__proto__', 'constructor', 'prototype'].includes(k)) out[clean(k).slice(0, 80)] = clean(x, depth + 1);
  return out;
}
// drawings may sit in national coordinates, millions of metres from the origin
const isPt = (p) => Array.isArray(p) && p.length >= 2 && p.slice(0, 2).every((x) => typeof x === 'number' && Math.abs(x) < 1e8);
const isPoly = (p) => Array.isArray(p) && p.length >= 3 && p.every(isPt);
const PICTURE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const mm = (x) => Math.round(x * 1e4) / 1e4;

// the footprint holds a function and is worked out again on the way back
export function packPlan(plan) {
  const { footprint, ...rest } = plan;
  return { ...rest, lines2d: plan.lines2d.map(([p, q]) => [p.map(mm), q.map(mm)]) };
}
export function unpackPlan(data) {
  const { picture, ...rest } = data || {};
  const p = clean(rest);
  const list = (k) => (Array.isArray(p[k]) ? p[k] : []);
  const plan = {
    ...p,
    walls: list('walls').filter((w) => w && isPt(w.a) && isPt(w.b) && w.t > 0),
    openings: list('openings').filter((o) => o && ['door', 'window'].includes(o.kind) && isPt(o.c) && isPt(o.u) && o.w > 0 && o.t > 0 && (!o.swing || isPt(o.swing)) && (!o.out || isPt(o.out))),
    columns: list('columns').filter(isPoly),
    cores: list('cores').filter(isPoly),
    balconies: list('balconies').filter((b) => b && isPoly(b.poly)).map((b) => ({ poly: b.poly, area: Number(b.area) || 0 })),
    areas: list('areas').filter((a) => a && isPoly(a.poly) && a.name != null).map((a) => ({ ...a, name: String(a.name) })),
    texts: list('texts').filter((t) => t && isPt(t.p)),
    lines2d: list('lines2d').filter((l) => Array.isArray(l) && isPt(l[0]) && isPt(l[1])),
    warnings: list('warnings').map(String),
    north: Number(p.north) || 0,
    scale: Number(p.scale) || 1,
    stats: p.stats || {},
  };
  if (!plan.walls.length) throw new Error('Bản vẽ trong file không có tường nào.');
  if (picture && PICTURE.test(picture.url || '') && ['x0', 'y0', 'x1', 'y1'].every((k) => Number.isFinite(picture[k]))) plan.picture = { url: picture.url, x0: picture.x0, y0: picture.y0, x1: picture.x1, y1: picture.y1 };
  return { ...finalizePlan(plan), edited: !!p.edited };
}

// b: { name, plans, floors } ; data: what the landlord has set (shareData)
export function packBuilding({ id, b, data = null, saved = Date.now() }) {
  return {
    app: APP,
    v: 1,
    id,
    name: b.name,
    saved,
    floors: b.floors.map((f) => ({ n: f.n, elev: f.elev, h: f.h, key: f.base ?? f.key })),
    plans: Object.fromEntries(Object.entries(b.plans).filter(([k]) => !k.includes('@')).map(([k, p]) => [k, packPlan(p)])),
    ...(data && { data }),
  };
}
export function unpackBuilding(rec) {
  if (rec?.app !== APP || !rec.plans || !Array.isArray(rec.floors)) throw new Error('Đây không phải file tòa nhà của Leasing Twin.');
  if (rec.v > 1) throw new Error('File này do bản mới hơn tạo ra. Hãy tải lại trang rồi mở lại.');
  const plans = {};
  for (const [k, p] of Object.entries(rec.plans).slice(0, 20)) if (/^[A-Z]\d{0,2}$/.test(k)) plans[k] = unpackPlan(p);
  const floors = stack(rec.floors.slice(0, MAX_FLOORS).map((f) => ({ key: String(f?.key), h: f?.h >= 2.5 && f.h <= 12 ? f.h : FLOOR_H })).filter((f) => plans[f.key]));
  if (!floors.length) throw new Error('File tòa nhà không có tầng nào dùng được.');
  return { id: `up:${clean(String(rec.id || '')).replace(/^up:/, '').slice(0, 110) || 'Tòa nhà'}`, name: clean(String(rec.name || 'Tòa nhà')).slice(0, 80), plans, floors, saved: Number(rec.saved) || 0, data: rec.data ? shareData(clean(rec.data)) : null };
}

// What goes with a building to another computer: units, contracts, splits and layouts.
// Leads, registered clients, holds and deals hold other people's contact details and stay where they are.
export function shareData(db) {
  const units = {};
  for (const [id, u] of Object.entries(db?.units || {})) {
    if (!u || typeof u !== 'object') continue;
    const { heldBy, ...rest } = u;
    if (rest.status && !['vacant', 'hold', 'leased'].includes(rest.status)) delete rest.status;
    if ('price' in rest && !(rest.price > 0)) delete rest.price;
    if (rest.tour && !/^https:\/\//i.test(rest.tour)) delete rest.tour;
    units[id] = rest;
  }
  const fine = (o) => (o?.op === 'split' ? typeof o.unit === 'string' && [0, 1].includes(o.axis) && Number.isFinite(o.at) : o?.op === 'merge' && Array.isArray(o.units) && o.units.every((x) => typeof x === 'string'));
  return {
    units,
    ops: Object.fromEntries(Object.entries(db?.ops || {}).filter(([n, l]) => Number(n) > 0 && Array.isArray(l) && l.every(fine))),
    layouts: (Array.isArray(db?.layouts) ? db.layouts : []).filter((l) => l && l.unit && l.code).map(({ by, ...l }) => l),
  };
}

// ---------------------------------------------------------------- floors
// floors from bottom to top; each stands on the one below
export const stack = (list) => {
  let elev = 0;
  return list.map(({ key, h = FLOOR_H }, i) => {
    const f = { n: i + 1, elev: Math.round(elev * 100) / 100, h, key };
    elev += h;
    return f;
  });
};
const spec = (floors) => floors.map((f) => ({ key: f.base ?? f.key, h: f.h }));
export function resizeFloors(floors, n) {
  const list = spec(floors);
  n = Math.max(1, Math.min(MAX_FLOORS, Math.round(n) || 1));
  while (list.length < n) list.push({ ...list.at(-1) });
  return stack(list.slice(0, n));
}
// floors from..to get plan `key`; a range above the roof adds floors
export function assignFloors(floors, from, to, key) {
  [from, to] = [Math.min(from, to), Math.max(from, to)].map((x) => Math.max(1, Math.min(MAX_FLOORS, Math.round(x) || 1)));
  const list = spec(to > floors.length ? resizeFloors(floors, to) : floors);
  for (let i = from - 1; i < to; i++) list[i] = { ...list[i], key };
  return stack(list);
}
// "1–2, 5" for the floors with this plan
export function floorRange(floors, key) {
  const ns = floors.filter((f) => !f.podium && (f.base ?? f.key) === key).map((f) => f.n);
  const runs = [];
  for (const n of ns) runs.at(-1)?.[1] === n - 1 ? (runs.at(-1)[1] = n) : runs.push([n, n]);
  return runs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
}
export const nextKey = (plans) => {
  for (let i = 0; ; i++) {
    const k = 'UVWXYZABCDEFGHIJKLMNOPQRST'[i % 26] + (i < 26 ? '' : Math.floor(i / 26));
    if (!plans[k]) return k;
  }
};

export function movePlan(plan, d) {
  const go = (p) => add(p, d);
  const pic = plan.picture;
  return {
    ...finalizePlan({
      ...plan,
      walls: plan.walls.map((w) => ({ ...w, a: go(w.a), b: go(w.b) })),
      openings: plan.openings.map((o) => ({ ...o, c: go(o.c) })),
      columns: plan.columns.map((c) => c.map(go)),
      cores: plan.cores.map((c) => c.map(go)),
      balconies: (plan.balconies || []).map((b) => ({ ...b, poly: b.poly.map(go) })),
      areas: plan.areas.map((a) => ({ ...a, poly: a.poly.map(go) })),
      texts: plan.texts.map((t) => ({ ...t, p: go(t.p) })),
      lines2d: plan.lines2d.map(([p, q]) => [go(p), go(q)]),
      ...(pic && { picture: { ...pic, x0: pic.x0 + d[0], x1: pic.x1 + d[0], y0: pic.y0 + d[1], y1: pic.y1 + d[1] } }),
    }),
    edited: plan.edited,
  };
}

// Two drawings of the same building rarely share an origin. Columns stand on top of each other from floor to floor,
// so the shift that puts most of them in place wins; without enough columns the middles of the floors are matched.
export function alignPlan(plan, ref) {
  const centre = sub([ref.bbox.cx, ref.bbox.cy], [plan.bbox.cx, plan.bbox.cy]);
  const A = plan.columns.map(mid);
  const B = ref.columns.map(mid);
  const cell = (p) => `${Math.round(p[0])},${Math.round(p[1])}`;
  const grid = new Map();
  for (const b of B) grid.set(cell(b), [...(grid.get(cell(b)) || []), b]);
  const near = (p) => {
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        const hit = grid.get(cell([p[0] + i, p[1] + j]))?.find((b) => Math.hypot(...sub(b, p)) < 0.3);
        if (hit) return hit;
      }
    return null;
  };
  let best = { n: 0, off: Infinity, d: centre };
  const tried = new Set();
  for (const a of A)
    for (const b of B) {
      const d = sub(b, a);
      const k = `${Math.round(d[0] * 5)},${Math.round(d[1] * 5)}`;
      if (tried.has(k)) continue;
      tried.add(k);
      const pairs = A.map((p) => [p, near(add(p, d))]).filter(([, q]) => q);
      const off = Math.hypot(...sub(d, centre));
      if (pairs.length < best.n || (pairs.length === best.n && off >= best.off)) continue;
      const sum = pairs.reduce((s, [p, q]) => add(s, sub(q, p)), [0, 0]);
      best = { n: pairs.length, off, d: [sum[0] / pairs.length, sum[1] / pairs.length] };
    }
  const ok = best.n >= 4 && best.n >= 0.6 * Math.min(A.length, B.length);
  const moved = movePlan(plan, ok ? best.d : centre);
  // a drawing without a north arrow takes the direction of the building it belongs to
  if (!plan.northFound && !plan.northManual) Object.assign(moved, { north: ref.north, northFound: ref.northFound, northManual: ref.northManual });
  return { plan: moved, columns: ok ? best.n : 0 };
}

// ---------------------------------------------------------------- browser storage
const memory = new Map(); // also the fallback when storage is blocked (private window, sandboxed frame)
let opening = null;
const database = () =>
  (opening ??= new Promise((ok, no) => {
    const r = indexedDB.open('leasetwin', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('info', { keyPath: 'id' });
      r.result.createObjectStore('building', { keyPath: 'id' });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = r.onblocked = () => no(r.error || new Error('blocked'));
  }));
const work = async (mode, fn) => {
  const db = await database();
  return new Promise((ok, no) => {
    const t = db.transaction(['info', 'building'], mode);
    const req = fn((s) => t.objectStore(s));
    t.oncomplete = () => ok(req?.result);
    t.onerror = t.onabort = () => no(t.error);
  });
};
export const library = {
  async list() {
    const rows = await work('readonly', (s) => s('info').getAll());
    return rows.sort((a, b) => b.saved - a.saved);
  },
  async get(id) {
    return memory.get(id) || (await work('readonly', (s) => s('building').get(id)));
  },
  async put(rec, info) {
    memory.set(rec.id, rec);
    await work('readwrite', (s) => {
      s('info').put({ id: rec.id, name: rec.name, saved: rec.saved, floors: rec.floors.length, ...info });
      s('building').put(rec);
    });
  },
  async remove(id) {
    memory.delete(id);
    await work('readwrite', (s) => {
      s('info').delete(id);
      s('building').delete(id);
    });
  },
};
