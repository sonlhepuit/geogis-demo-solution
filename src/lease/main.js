import '../shared/styles.css';
import '../lighting/lighting.css';
import './lease.css';
import './money.css';
import './service.css';
import { mountChrome, packagePanelHTML, wireTabs, toast, downloadBlob, esc, fmt, lockedButton } from '../shared/layout.js';
import { sampleDxf, parseDxf, layerSummary, recognizePlan, analyzeUnit, compass8, KINDS, SITE, fitOut, fitForNeed, leaseCost, costOf, COST, sunMap, sunRaysInSteps, sunStats, viewSpot, DENSITY } from './plan.js';
import { LeaseScene, STATUS } from './scene.js';
import { createStore, LEAD_STATUS, SOURCES, leadsCsv, partnerById } from './store.js';
import { createSpace, decodeLayout, encodeLayout, itemsFromFit, layoutSvg, summary, sunAtDesks, toFit } from './furnish-core.js';
import { buildHash, parseHash, cleanRef, canShare, DEFAULT_BUILDING } from './links.js';
import { DEMO, signOf } from './demo.js';
import { createPartnerUI } from './broker.js';
import { loadContext } from './osm.js';
import { EXPIRY, monthOf, seedLease, settle } from './finance.js';
import { applyOps, encodeOps, decodeOps, undoable } from './space.js';
import { createMoneyUI } from './money.js';
import { createDealUI } from './deals.js';
import { createBuildings, isBuildingFile } from './buildings.js';
import { createWalkUI } from './walkui.js';
import { createDesk } from './desk.js';
import { createExploreUI } from './explore.js';
import { createServiceUI } from './service.js';
import { BUILDINGS, USES, askingRent, floorCode, floorText, floorsOf, hasDesks, infoOf, planOfType, resourcesOf, tenantName, useLabel } from './towers.js';

// ---------------------------------------------------------------- page mode
// ?embed=1&lang=en&brand=Name&color=%23hex : white-label viewer for the landlord's own website
const params = new URLSearchParams(location.search);
const EMBED = params.has('embed');
const ARRIVAL = parseHash(location.hash);
const session = {
  get(k) {
    try {
      return sessionStorage.getItem(`leasetwin.${k}`);
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      sessionStorage.setItem(`leasetwin.${k}`, v);
    } catch {
      /* storage blocked: the choice lasts until the page is closed */
    }
  },
};
mountChrome({ active: 'lease' });
const $ = (id) => document.getElementById(id);
const showTabRaw = wireTabs(document.querySelector('.side'));
$('collapse').addEventListener('click', () => $('app').classList.toggle('side-collapsed'));

const pad = (n) => String(n).padStart(2, '0');
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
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

// ---------------------------------------------------------------- language (tenant-facing parts are bilingual)
const COMPASS_EN = { Bắc: 'North', 'Đông Bắc': 'North-east', Đông: 'East', 'Đông Nam': 'South-east', Nam: 'South', 'Tây Nam': 'South-west', Tây: 'West', 'Tây Bắc': 'North-west' };
const STATUS_EN = { vacant: 'Vacant', hold: 'Under offer', leased: 'Leased' };
const L = (vi, en) => (state.lang === 'en' ? en : vi);
const cmp = (d) => L(d, COMPASS_EN[d] || d);
const stLabel = (k) => L(STATUS[k].label, STATUS_EN[k]);
const fmtMoney = (v) => (state.lang === 'en' ? `${fmt(v / 1e6, 1)}M VND` : `${fmt(v / 1e6, 1)} triệu đ`);

const state = {
  building: null,
  units: new Map(), // id -> unit
  floor: null,
  unit: null,
  planKey: 'A',
  day: todayIso(),
  hour: 15,
  overlay: false,
  onlyVacant: false,
  minArea: 0,
  upload: null, // { name, doc, layers, pdf?, info? }
  density: 'std',
  showDesks: true,
  sunMapOn: false,
  playing: false,
  tour: null,
  lang: 'vi',
  need: { people: 30, meeting: 1, pantry: true, budget: 0, facing: '', density: 'std' },
  needOn: false,
  needResults: null,
  bid: null,
  store: null,
  ctx: new Map(), // building id -> { buildings, roads } from OSM
  ctxStatus: new Map(), // building id -> 'loading' | 'ok' | 'fail'
  view: null, // { index, t0 } of the unit view being timed
  arrival: ARRIVAL.src,
  // who is looking: owner (landlord) | broker | tenant. A shared link or an embed opens as a tenant.
  role: EMBED || ARRIVAL.src || ARRIVAL.ref ? 'tenant' : session.get('role') || 'owner',
  me: session.get('me') || 'MG01', // partner played in the broker role
  ref: ARRIVAL.ref || cleanRef(params.get('ref')), // partner whose link brought the visitor
  custom: new Map(), // unit id -> { id?, name, items } furniture layout in use instead of the automatic one
  shortlist: [], // broker's proposal being prepared: [{ unit }]
  proposal: null, // proposal received through a link: [{ unit, layout }]
  linkOps: null, // floors split / joined as described by the link: { floor: [operation] }
  offer: null, // offer the tenant came to see: { id, unit, code }
  spaces: null, // units that could be made for the need being searched
  paint: false, // 3D and stacking plan coloured by contract expiry
  paintPinned: true, // …also outside the cash-flow tab, until the user picks the status view
};
let furnish = null; // open furniture editor

const fitCache = new Map();
const sunCache = new Map();
const anaCache = new Map();
const clearCaches = () => {
  warmRun++; // units may have changed: stop preparing the old ones
  fitCache.clear();
  sunCache.clear();
  anaCache.clear();
};
const ctxNow = () => state.ctx.get(state.bid) || null;
const floorOf = (n) => state.building.floors.find((f) => f.n === n);
const needKey = () => JSON.stringify([state.need.people, state.need.meeting, state.need.pantry, state.need.density]);
// what stands on a floor that is not furnished by its tenant: cars, shop fittings, gym… (towers.js)
const NO_FIT = { pairs: [], seats: 0, rooms: [], props: [], density: 'decor' };
const joinFits = (list) => list.reduce((a, f) => ({ ...a, pairs: [...a.pairs, ...f.pairs], rooms: [...a.rooms, ...f.rooms], props: [...a.props, ...(f.props || [])] }), NO_FIT);
const floorDecor = (n) => {
  const d = state.building.plans[floorOf(n).key].decor;
  return d ? joinFits(Object.values(d)) : null;
};
const customFit = (items) => toFit(items, { lang: state.lang, need: state.needOn ? state.need : null });
const getFit = (u, { need } = {}) => {
  if (!hasDesks(u)) return state.building.plans[u.key].decor?.[u.label] || NO_FIT;
  if (need === undefined && state.custom.has(u.id)) return customFit(state.custom.get(u.id).items);
  need ??= state.needOn;
  const k = `${state.bid}|${u.key}|${u.label}|${need ? needKey() : state.density}`;
  if (!fitCache.has(k)) fitCache.set(k, need ? fitForNeed(state.building.plans[u.key], u, state.need) : { rooms: [], ...fitOut(state.building.plans[u.key], u, state.density) });
  return fitCache.get(k);
};
// sun map per floor when real neighbours are known (their shade depends on height), else per plan type
const getSunMap = (n) => {
  const f = floorOf(n);
  const ctx = ctxNow();
  const k = `${state.bid}|${ctx ? n : f.key}|${state.day}|${ctx ? 'c' : '-'}`;
  if (!sunCache.has(k)) {
    const plan = state.building.plans[f.key];
    sunCache.set(k, sunMap(plan, state.day, { rays: raysOf(plan), ...(ctx && { obstacles: ctx.buildings, elev: f.elev }) }));
  }
  return sunCache.get(k);
};
// the slow half of a sun map is the same for every floor with this plan
const rayCache = new WeakMap();
const rayWork = (plan) => {
  const k = [state.day, plan.north, plan.walls.length, plan.openings.length].join('|');
  if (rayCache.get(plan)?.k !== k) rayCache.set(plan, { k, work: sunRaysInSteps(plan, state.day), rays: null });
  return rayCache.get(plan);
};
const rayStep = (w) => {
  const r = w.rays ? null : w.work.next();
  if (r?.done) w.rays = r.value;
  return !!w.rays;
};
const raysOf = (plan) => {
  const w = rayWork(plan);
  while (!rayStep(w)); // whatever the quiet moments have not finished yet
  return w.rays;
};
// What the next click will need is worked out while the browser has nothing else to do, one small piece at a time.
const whenIdle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn) : setTimeout(fn, 250));
let warmRun = 0;
function prepareClicks() {
  const run = ++warmRun;
  const b = state.building;
  const office = b.floors.filter((f) => !f.podium && b.plans[f.key].areas.length);
  const first = [...new Map(office.map((f) => [f.key, f])).values()];
  const floors = state.floor != null ? [floorOf(state.floor)] : [...new Set([floorOf(b.demoFloor ?? office[0].n), ...first])];
  // a job that answers false is not finished and gets another turn
  const jobs = floors.flatMap((f) => [() => rayStep(rayWork(b.plans[f.key])), () => getSunMap(f.n), ...floorUnits(f.n).flatMap((u) => [() => getFit(u), () => analysis(u)])]);
  const next = () => {
    if (run !== warmRun || state.building !== b || !jobs.length) return;
    if (jobs[0]() !== false) jobs.shift();
    whenIdle(next);
  };
  whenIdle(next);
}
const analysis = (u) => {
  const ctx = ctxNow();
  const k = `${state.bid}|${u.id}|${state.day}|${ctx ? 'c' : '-'}`;
  if (!anaCache.has(k)) anaCache.set(k, analyzeUnit(state.building.plans[u.key], u, { day: state.day, obstacles: ctx?.buildings, elev: floorOf(u.floor).elev }));
  return anaCache.get(k);
};

// Without WebGL (some embedded/sandboxed browsers, GPU disabled) three.js cannot start: say so instead of spinning forever.
let scene;
try {
  scene = new LeaseScene($('viewer'));
} catch (err) {
  if (!/webgl/i.test(err.message)) throw err;
  $('loading').innerHTML = `<div class="no-webgl"><b>Trình duyệt này chưa bật WebGL nên không hiển thị được 3D.</b><span>Hãy mở trang bằng Chrome, Edge hoặc Firefox trên máy tính hoặc điện thoại, và bật “Use graphics acceleration when available” nếu đang tắt.</span><code>${location.href}</code></div>`;
  $('model-info').textContent = 'Không khởi tạo được WebGL.';
  throw new Error('WebGL unavailable');
}

// ---------------------------------------------------------------- building data
function planFromDxf(text, mapping, opts) {
  const doc = parseDxf(text);
  const layers = layerSummary(doc);
  const map = mapping || Object.fromEntries(layers.map((l) => [l.name, l.kind]));
  return recognizePlan(doc, map, opts);
}

// `fixed` replaces the random fields of some units, `demoFloor` is the floor opened first
function makeBuilding({ name, plans, floors, sample, keep, fixed = {}, demoFloor = null, layouts = [], site = SITE }) {
  // `base` is the plan type from the drawing; `key` changes when units of this floor are split or joined
  floors = floors.map((f) => ({ ...f, key: f.base ?? f.key, base: f.base ?? f.key, opsKey: '[]', done: [] }));
  const b = { name, plans, floors, units: new Map(), sample, keep: keep && new Map(keep), gone: new Map(), fixed, demoFloor, layouts, site };
  for (const f of floors) if (!f.podium) for (const u of baseUnits(b, f)) b.units.set(u.id, u);
  return b;
}

const unitId = (n, name) => (/^\d[\w-]*$/.test(name) ? `${floorCode(n)}.${name}` : `T${n} ${name}`);
const idSeed = (s) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 5);

// the units of one floor as drawn, with simulated status, price and contract
function baseUnits(b, f) {
  const { sample, keep } = b;
  const units = new Map();
  {
    const plan = b.plans[f.base];
    const r = rng(f.n * 977 + (sample ? 3 : 11));
    for (const a of plan.areas) {
      const id = unitId(f.n, a.name);
      const x = r();
      const use = f.use || 'office';
      const [free, held] = { apartment: [0.16, 0.22], retail: [0.2, 0.3], room: [0.3, 0.38] }[use] || [0.36, 0.5];
      const status = x < free ? 'vacant' : x < held ? 'hold' : 'leased';
      const price = f.use ? askingRent(use, f, r, b.floors.at(-1).n) : Math.round((420 + f.n * 5 + r() * 40) / 5) * 5 * 1000;
      const month = 1 + Math.floor(r() * 6);
      const prev = keep?.get(id);
      units.set(id, {
        id,
        floor: f.n,
        key: f.key,
        ...(f.use && { use }),
        name: id,
        label: a.name,
        poly: a.poly,
        area: a.area,
        status: prev?.status ?? status,
        price: prev?.price ?? price,
        ready: prev ? prev.ready : status === 'leased' ? null : `${pad(month)}/2027`,
        tenant: prev?.tenant ?? (status === 'leased' ? `${tenantName(use, id)} (mô phỏng)` : ''),
        tour: prev?.tour ?? '',
      });
      const u = units.get(id);
      if (prev) Object.assign(u, { lease: prev.lease, vacantSince: prev.vacantSince });
      else {
        const q = rng(idSeed(id));
        if (status === 'leased') u.lease = seedLease(price, q, monthOf());
        else u.vacantSince = monthOf() - 1 - Math.floor(q() * 9);
        Object.assign(u, b.fixed[id]);
      }
      if (prev?.sign) u.sign = prev.sign;
    }
  }
  return [...units.values()];
}

// ---------------------------------------------------------------- floors whose units were split or joined
const opsFor = (n, store) => (store === state.store && state.linkOps?.[n]) || store.ops(n);
// Bring every floor in line with the stored operations. Returns the floors that changed.
function syncFloors(b = state.building, draw = true, store = state.store) {
  const changed = [];
  for (const f of b.floors) {
    if (f.podium) continue;
    const ops = opsFor(f.n, store);
    const key = JSON.stringify(ops);
    if (f.opsKey === key) continue;
    const old = f.key !== f.base ? f.key : null;
    const r = ops.length ? applyOps(b.plans[f.base], ops) : null;
    if (r?.failed.length) toast(L(`Tầng ${f.n}: có thay đổi chia/gộp ô không còn khớp với bản vẽ nên bị bỏ qua.`, `Floor ${f.n}: a unit change no longer fits the drawing and was skipped.`), 'warn', 6000);
    if (old) delete b.plans[old];
    f.opsKey = key;
    f.done = r?.done || [];
    f.key = f.done.length ? `${f.base}@${f.n}` : f.base;
    if (f.done.length) b.plans[f.key] = r.plan;
    changed.push(f.n);

    const base = baseUnits(b, f);
    const byName = new Map(base.map((u) => [u.label, u]));
    const now = base.map((u) => ({ ...u, ...(store.unitPatch(u.id) || {}) }));
    const fresh = f.done.length
      ? r.plan.areas.map((a) => {
          const same = byName.get(a.name);
          if (same) return { ...same, key: f.key, poly: a.poly, area: a.area };
          const from = now.filter((u) => (a.from || []).includes(u.label));
          const sum = from.reduce((s, u) => s + u.area, 0) || 1;
          const id = unitId(f.n, a.name);
          return { id, floor: f.n, key: f.key, name: id, label: a.name, poly: a.poly, area: a.area, status: 'vacant', price: Math.round(from.reduce((s, u) => s + u.price * u.area, 0) / sum / 5000) * 5000, ready: from.map((u) => u.ready).filter(Boolean).pop() || null, tenant: '', tour: '', vacantSince: Math.min(...from.map((u) => u.vacantSince ?? monthOf())), parents: from.map((u) => u.id) };
        })
      : base;
    // keep the order of floors in the list of units
    const all = b.floors.flatMap((g) => (g === f ? fresh : [...b.units.values()].filter((u) => u.floor === g.n)));
    b.units.clear();
    all.forEach((u) => b.units.set(u.id, u));
    for (const [k, v] of b.gone) if (v.floor === f.n) b.gone.delete(k);
    for (const op of f.done) for (const n of op.op === 'split' ? [op.unit] : op.units) b.gone.set(unitId(f.n, n), { floor: f.n, op: op.op, to: op.names.map((x) => unitId(f.n, x)) });
    if (draw) scene.setFloorPlan(f.n, f.key, f.done.length ? r.plan : null, old);
  }
  if (changed.length) {
    store.applyTo(b.units);
    if (store === state.store) clearCaches();
  }
  return changed;
}
// where a unit that no longer exists went: ["19.01"] -> ["19.01A", "19.01B"]
const successors = (id) => {
  const g = state.building.gone.get(id);
  return g ? g.to.flatMap((x) => (state.units.has(x) ? [x] : successors(x))) : [];
};
const busyReason = (u) => {
  if (u.status !== 'vacant') return `Ô ${u.id} không còn trống.`;
  if (state.store.deals({ unit: u.id, open: true }).length) return `Ô ${u.id} đang có thương vụ, hãy kết thúc trước.`;
  if (state.store.holds({ unit: u.id }).some((h) => ['pending', 'approved'].includes(h.status))) return `Ô ${u.id} đang có yêu cầu giữ chỗ, hãy xử lý trước.`;
  return null;
};
function redrawFloors(changed, select) {
  dropPreview();
  applyPaint();
  if (state.floor != null && changed.includes(state.floor)) {
    const n = state.floor;
    state.unit = null;
    goFloor(n, { fly: false });
  }
  if (select && state.units.has(select)) {
    selectUnit(select, { fly: true });
    reveal($('p-unit').firstElementChild);
  }
  else renderAll();
}
// `ops`: one operation, or several that belong together
function changeFloor(u, ops, more = []) {
  ops = [ops].flat();
  const why = [u, ...more].map(busyReason).find(Boolean);
  if (why) return toast(why, 'warn', 5000);
  state.linkOps = null;
  furnish?.close();
  const f = floorOf(u.floor);
  state.store.setOps(f.n, [...state.store.ops(f.n), ...ops]);
  const changed = syncFloors();
  // units made on the way and cut again are not there any more
  const made = f.done.slice(-ops.length).flatMap((o) => o.names).map((x) => unitId(f.n, x)).filter((x) => state.units.has(x)).sort();
  money.forget();
  redrawFloors(changed, made[0]);
  toast(ops[0].op === 'split' ? `Đã chia ô ${u.id} thành ${made.length > 2 ? `${made.length} ô: ${made.join(', ')}` : made.join(' và ')}. Stacking plan, link và brochure dùng ngay ô mới.` : `Đã gộp thành ô ${made[0]}.`, 'ok', 6000);
}
function undoFloor(u) {
  const f = floorOf(u.floor);
  const r = undoable(f.done, u.label);
  if (!r) return;
  if (r.blockedBy) return toast(`Cần trả lại ô ${r.blockedBy.map((x) => unitId(f.n, x)).join(', ')} trước.`, 'warn', 5000);
  const made = r.set.flatMap((i) => f.done[i].names).map((x) => state.units.get(unitId(f.n, x))).filter(Boolean);
  const why = made.map(busyReason).find(Boolean);
  if (why) return toast(why, 'warn', 5000);
  furnish?.close();
  state.linkOps = null;
  state.store.setOps(f.n, f.done.filter((_, i) => !r.set.includes(i)).map(({ names, ...op }) => op), made.map((x) => x.id));
  const changed = syncFloors();
  money.forget();
  redrawFloors(changed, unitId(f.n, r.root));
  toast('Đã trả lại như cũ.', 'ok');
}

// colours by contract expiry instead of status (landlord only); search results need the status view
const paintOn = () => state.role === 'owner' && !EMBED && (activeTab === 'money' || (state.paintPinned && !state.needResults));
function applyPaint() {
  const on = paintOn();
  state.paint = on;
  scene.setPaint(on ? money.color : null, on ? [...state.units.values()] : []);
  if (state.floor != null && !furnish && scene.current) scene.setTiles(scene.current, floorUnits(state.floor), state.unit);
  renderLegend();
}

function sampleBuilding() {
  const plans = Object.fromEntries(['A', 'B', 'C'].map((k) => [k, planFromDxf(sampleDxf(k))]));
  const floors = [{ n: 1, podium: true, elev: 0, h: 9, key: 'A' }];
  for (let n = 3; n <= 20; n++) floors.push({ n, elev: 9 + (n - 3) * 3.8, h: 3.8, key: DEMO.planOf(n) });
  return makeBuilding({ name: DEMO.name, plans, floors, sample: true, fixed: DEMO.fixed(monthOf()), demoFloor: DEMO.floor, layouts: DEMO.layouts });
}

// parking, shops, offices, apartments in one tower (towers.js)
function mixedBuilding(id) {
  const info = infoOf(id);
  const floors = floorsOf(info.levels);
  // the plan of the tower comes first: the 3D scene is centred on it
  const keys = [...new Set(floors.map((f) => f.key))].sort((a, b) => planOfType(a).bbox.maxX - planOfType(b).bbox.maxX);
  return makeBuilding({ name: info.name, plans: Object.fromEntries(keys.map((k) => [k, planOfType(k)])), floors, sample: true, demoFloor: info.demoFloor, site: info.site });
}

const MESSY_URL = new URL('../../samples/mat-bang-tang-7-mo-phong.dxf', location.href).href;
const PHOTO_URL = new URL('../../samples/anh-chup-mat-bang-mo-phong.jpg', location.href).href;
const MESSY_PDF_URL = new URL('../../samples/mat-bang-tang-7-mo-phong.pdf', location.href).href;

async function messyBuilding() {
  const text = await (await fetch(MESSY_URL)).text();
  const plan = planFromDxf(text);
  const floors = Array.from({ length: 12 }, (_, i) => ({ n: i + 1, elev: i * 3.8, h: 3.8, key: 'U' }));
  return makeBuilding({ name: 'Tòa T7 dựng từ bản vẽ “thực tế” mẫu (mô phỏng)', plans: { U: plan }, floors, sample: false });
}

// buildings the landlord manages (admin tab); uploads are added for this session
const registry = [
  { id: DEFAULT_BUILDING, name: DEMO.name, make: async () => sampleBuilding() },
  ...BUILDINGS.filter((b) => b.levels).map((b) => ({ id: b.id, name: b.name, make: async () => mixedBuilding(b.id) })),
  { id: 't7', name: 'Tòa T7 dựng từ bản vẽ “thực tế” mẫu (mô phỏng)', make: messyBuilding },
];

function setBuilding(b, id) {
  furnish?.close();
  flushView();
  if (state.bid !== id) {
    state.shortlist = [];
    state.proposal = null;
  }
  state.bid = id;
  state.custom.clear();
  state.store = createStore(id);
  state.store.seed(b.units);
  state.store.sweep();
  state.building = b;
  state.units = b.units;
  syncFloors(b, false);
  state.store.applyTo(b.units);
  state.store.seedDeals(b.units);
  state.desk = deskFor(id, b, state.store);
  state.store.seedLayouts(
    b.layouts.filter((l) => b.units.has(l.unit)).map((l) => {
      const { seats, text } = summary(decodeLayout(l.code, b.units.get(l.unit)), 'vi');
      return { ...l, seats, text };
    }),
  );
  showOwnLayouts();
  state.spaces = null;
  money.forget();
  state.floor = null;
  state.unit = null;
  state.needResults = null;
  clearCaches();
  scene.setBuilding(b);
  scene.setContext(state.ctx.get(id) || null);
  scene.showBuilding();
  applyPaint();
  state.planKey = Object.keys(b.plans)[0];
  const office = b.floors.filter((f) => !f.podium);
  $('floor-sel').innerHTML = `<option value="">${L('Toàn tòa', 'Whole building')}</option>${office
    .slice()
    .reverse()
    .map((f) => `<option value="${f.n}">${floorText(f.n, state.lang)}${f.use ? ` · ${useLabel(f.use, state.lang)}` : ''}</option>`)
    .join('')}`;
  renderInfo();
  renderAll();
  applySun();
  prepareClicks();
  loadCtx(id);
}

const deskFor = (id, b, store) => createDesk({ store, building: { id, name: b.name }, units: b.units, profile: infoOf(id)?.profile, resources: resourcesOf(b) });
// the desk of the open building, used by whoever is looking
const deskNow = () => state.desk.as(state.role === 'owner' ? service.staff() : state.role);
const siteNow = () => ({ id: state.bid, b: state.building, units: state.units, store: state.store, desk: state.desk });
// another building, with its stored prices and contracts, without opening it
async function peekBuilding(id) {
  if (id === state.bid) return siteNow();
  const r = registry.find((x) => x.id === id);
  const b = r.building || (r.building = await r.make());
  const store = createStore(id);
  store.seed(b.units);
  store.sweep();
  syncFloors(b, false, store);
  store.applyTo(b.units);
  return { id, b, units: b.units, store, desk: null };
}

// The furniture that comes with the building belongs to its tenant: on show while they are there, gone when they leave.
function showOwnLayouts() {
  for (const l of state.store.layouts().filter((x) => x.sim)) {
    const u = state.units.get(l.unit);
    const items = u && signOf(u) && decodeLayout(l.code, u);
    if (items && !state.custom.has(l.unit)) state.custom.set(l.unit, { id: l.id, name: l.name, items });
    if (!items && state.custom.get(l.unit)?.id === l.id) state.custom.delete(l.unit);
  }
}

async function openBuilding(id) {
  const r = registry.find((x) => x.id === id);
  if (!r) return;
  $('loading').hidden = false;
  try {
    const b = r.building || (r.building = await r.make());
    setBuilding(b, id);
    setHash(); // a reload comes back to the same building
  } catch (err) {
    console.error(err);
    toast('Không mở được tòa nhà này.', 'error');
  } finally {
    $('loading').hidden = true;
  }
}

function renderInfo() {
  const b = state.building;
  const office = b.floors.filter((f) => !f.podium);
  const total = [...b.units.values()].reduce((s, u) => s + u.area, 0);
  const mix = [...new Set(b.floors.map((f) => f.use).filter(Boolean))];
  if (mix.length && !EMBED) {
    const down = b.floors.filter((f) => f.n < 0).length;
    return ($('model-info').innerHTML = `<b>${esc(b.name)}</b> · ${b.floors.length - down} ${L('tầng nổi', 'storeys')}, ${down} ${L('hầm', down > 1 ? 'basements' : 'basement')} · ${fmt(total)} m² ${L('cho thuê', 'leasable')}. ${L('Công năng', 'Uses')}: ${mix.map((k) => useLabel(k, state.lang).toLowerCase()).join(', ')}. ${L('Mặt bằng dựng từ bản vẽ; số liệu là <b>mô phỏng</b>.', 'Floors are built from drawings; data are <b>simulated</b>.')}`);
  }
  $('model-info').innerHTML = EMBED
    ? `<b>${esc(b.name)}</b> · ${office.length} ${L('tầng', 'floors')} · ${fmt(total)} m² ${L('cho thuê', 'leasable')}`
    : `<b>${esc(b.name)}</b> · ${office.length} tầng văn phòng${b.sample ? '' : ' (số tầng nhập tay)'} · ${fmt(total)} m² cho thuê. Mặt bằng dựng tự động từ bản vẽ; trạng thái, giá và khách là <b>mô phỏng</b>.`;
}

// real surroundings from OpenStreetMap: shade on the facade, context in 3D
async function loadCtx(id) {
  if (state.ctxStatus.has(id)) return updateSiteLine();
  state.ctxStatus.set(id, 'loading');
  updateSiteLine();
  try {
    const b = state.building;
    const ctx = await loadContext(b.site || SITE, Object.values(b.plans).reduce((p, q) => (q.bbox.maxX - q.bbox.minX > p.bbox.maxX - p.bbox.minX ? q : p)));
    state.ctx.set(id, ctx);
    state.ctxStatus.set(id, 'ok');
    if (state.bid !== id) return;
    scene.setContext(ctx);
    clearCaches();
    refreshExtras();
    renderUnit();
    prepareClicks();
  } catch (err) {
    console.warn('OSM context unavailable', err);
    state.ctxStatus.set(id, 'fail');
  }
  updateSiteLine();
}
function updateSiteLine() {
  const st = state.ctxStatus.get(state.bid);
  const ctx = ctxNow();
  const SITE_NOW = state.building.site || SITE;
  $('site').textContent =
    st === 'ok' && ctx
      ? L(`${SITE_NOW.label} · ${ctx.buildings.length} nhà lân cận từ OSM`, `Hanoi (simulated site) · ${ctx.buildings.length} neighbouring buildings from OSM`)
      : st === 'loading'
        ? L('Đang tải bối cảnh OSM…', 'Loading OSM context…')
        : L(`${SITE_NOW.label} · bối cảnh giả lập`, 'Hanoi (simulated site) · placeholder context');
}

// ---------------------------------------------------------------- navigation
function goBuilding() {
  furnish?.close();
  dropPreview();
  state.floor = null;
  state.overlay = false;
  scene.showBuilding();
  $('sun-legend').hidden = true;
  $('floor-sel').value = '';
  renderAll();
  applySun();
  prepareClicks();
}

// `more`: the caller goes on to pick a unit and draws the panels itself, once
function goFloor(n, { fly = true, more = false } = {}) {
  furnish?.close();
  dropPreview();
  state.floor = n;
  state.overlay = false;
  const units = floorUnits(n);
  scene.showFloor(n, units, { fly });
  if (state.unit && state.units.get(state.unit)?.floor !== n) state.unit = null;
  scene.setTiles(scene.current, units, state.unit);
  $('floor-sel').value = String(n);
  state.planKey = scene.current.base;
  if (!more) {
    refreshExtras();
    renderAll();
  }
  applySun();
  prepareClicks();
}

// desks / rooms for the selected unit and the sun map, both drawn on the open floor
function refreshExtras() {
  if (state.floor == null || !scene.current) return;
  scene.setSunMap(state.sunMapOn ? getSunMap(state.floor) : null);
  // a floor with a single tenant shows its furniture without having to pick the unit first
  const u = state.units.get(state.unit) || (floorUnits(state.floor).length === 1 ? floorUnits(state.floor)[0] : null);
  if (!furnish && !preview) {
    const own = u && u.floor === state.floor && state.showDesks ? getFit(u) : null;
    const decor = floorDecor(state.floor);
    scene.setDesks(decor ? (own && hasDesks(u) ? joinFits([decor, own]) : decor) : own);
  }
  $('sun-legend').hidden = !state.sunMapOn;
}

// a split or join being considered is drawn over the unit, with desks for the result
let preview = null;
const dropPreview = () => {
  preview = null;
  scene.clearPreview();
};
function showPreview(p) {
  if (!p && !preview) return;
  const u = state.units.get(state.unit);
  if (furnish || !u || state.floor !== u.floor) p = null;
  preview = p;
  if (p) {
    scene.setPreview(p);
    scene.setDesks(state.showDesks ? p.fit : null);
  } else {
    scene.clearPreview();
    refreshExtras();
  }
}

// time spent on a unit (for the landlord's dashboard)
function flushView() {
  if (!state.view || !state.store) return;
  state.store.addDwell(state.view.index, Math.round((Date.now() - state.view.t0) / 1000));
  state.view = null;
}
// Only visitors count: the landlord's and brokers' own clicks would spoil the figures.
const activeRef = () => (partnerById(state.ref)?.active === false ? null : state.ref);
function visitSource() {
  const p = partnerById(activeRef());
  if (p) return p.type === 'channel' ? 'channel' : 'broker';
  return EMBED ? 'embed' : state.arrival === 'link' ? 'link' : state.arrival === 'pdf' ? 'brochure' : 'web';
}
function startView(id) {
  if (state.role !== 'tenant') return;
  state.view = { index: state.store.trackView(id, visitSource(), partnerById(activeRef()) ? activeRef() : null), t0: Date.now() };
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) flushView();
  else if (state.unit && state.store && !state.view) startView(state.unit);
});
window.addEventListener('pagehide', flushView);

function selectUnit(id, { tab = true, fly = false } = {}) {
  const u = state.units.get(id);
  if (!u) {
    const next = successors(id);
    if (!next.length) return;
    toast(L(`Ô ${id} đã được chia hoặc gộp thành ${next.join(', ')}.`, `Unit ${id} is now ${next.join(', ')}.`), 'info', 5000);
    return selectUnit(next[0], { tab, fly });
  }
  if (state.unit !== id) {
    money.closePreview();
    furnish?.close();
    flushView();
    startView(id);
    state.arrival = null;
  }
  state.unit = id;
  if (state.floor !== u.floor) goFloor(u.floor, { more: true });
  else scene.setTiles(scene.current, floorUnits(u.floor), id);
  refreshExtras();
  if (fly !== null) scene.focusUnit(u);
  setHash();
  renderAll();
  if (tab) showTab('unit');
}

// keep the address bar pointing at what is open (and at the broker who sent the visitor)
function setHash() {
  const u = state.units.get(state.unit);
  const offer = state.role === 'tenant' && u && state.offer?.unit === u.id ? { deal: state.offer.id, offer: state.offer.code } : {};
  const h = buildHash({ building: state.bid, unit: u?.id, ref: state.role === 'tenant' ? state.ref : null, floors: floorsParam([u]), ...offer, ...(u ? linkFields(u, state.custom.get(u.id)) : {}) });
  history.replaceState(null, '', h || location.pathname + location.search);
}

// ---------------------------------------------------------------- furniture layouts and share links
const layoutFields = (u, lay) => (lay ? { layout: encodeLayout(lay.items, u), layoutName: lay.name, layoutText: summary(lay.items, 'vi').text } : {});
const linkFields = (u, lay) => (lay ? { layout: encodeLayout(lay.items, u), name: lay.name } : {});
const fitFor = (u, code) => {
  const items = code && decodeLayout(code, u);
  return items ? customFit(items) : getFit(u, { need: state.needOn });
};
// links made by a broker carry the broker's code; a tenant passing a link on keeps the code it came with
const myRef = () => (state.role === 'broker' ? state.me : state.role === 'tenant' ? state.ref : null);
// split or joined units exist only on this floor of this browser: the link says how to make them again
function floorsParam(units) {
  const by = {};
  for (const u of units) if (u && opsFor(u.floor, state.store).length) by[u.floor] = opsFor(u.floor, state.store);
  return encodeOps(by) || null;
}
function linkFor({ unit, layout, name, set, deal, offer, ref = myRef(), src = 'link' } = {}) {
  const floors = floorsParam([unit, ...(set || []).map((x) => x.unit)].map((id) => state.units.get(id)));
  return `${location.origin}${location.pathname}${EMBED ? location.search : ''}${buildHash({ building: state.bid, unit, layout, name, set, floors, deal, offer, ref, src })}`;
}
async function copyText(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg, 'ok');
  } catch {
    toast(text, 'info', 8000);
  }
}
const copyUnitLink = (u, lay) => {
  if (!canShare(state.bid)) return toast(L('Tòa này dựng từ bản vẽ tải lên, chỉ có trên trình duyệt này nên chưa gửi link được. Bản có máy chủ thì gửi được.', 'This building comes from an uploaded drawing and exists only in this browser, so it cannot be shared by link yet.'), 'warn', 6000);
  return copyText(linkFor({ unit: u.id, ...linkFields(u, lay) }), lay ? L(`Đã sao chép link kèm ${lay.name || 'phương án'}.`, 'Link with this layout copied.') : L('Đã sao chép link tới ô này.', 'Link copied.'));
};

function openUnit(id, code = null, name = null) {
  const u = state.units.get(id);
  if (!u && successors(id).length) return selectUnit(id, { fly: true });
  if (!u) return toast(L('Không tìm thấy ô này trong tòa nhà.', 'This unit does not exist in the building.'), 'warn');
  const items = code && decodeLayout(code, u);
  if (items?.length) state.custom.set(id, { name: name || L('Phương án được gửi', 'Shared layout'), items });
  selectUnit(id, { fly: true });
}

async function openFurniture() {
  const u = state.units.get(state.unit);
  if (!u || furnish) return;
  const { openFurnish } = await import('./furnish.js');
  if (furnish || state.unit !== u.id) return;
  if (state.floor !== u.floor) goFloor(u.floor);
  money.closePreview();
  showPreview(null);
  state.showDesks = true;
  if (state.sunMapOn) {
    state.sunMapOn = false;
    refreshExtras();
    renderToolbar();
  }
  const plan = state.building.plans[u.key];
  const prev = state.custom.get(u.id) || null;
  const items = prev ? prev.items : createSpace(plan, u).fromFit(getFit(u));
  furnish = openFurnish({
    scene,
    host: document.querySelector('.stage'),
    plan,
    unit: u,
    items,
    lang: state.lang,
    need: state.needOn ? state.need : null,
    density: state.density,
    notify: (t, k) => toast(t, k, 4200),
    onChange(list) {
      state.custom.set(u.id, { ...(prev || {}), name: prev?.name || L('Phương án nháp', 'Draft layout'), items: list, dirty: true });
      renderUnit();
    },
    onSave(list, conflicts) {
      const f = layoutFields(u, { items: list });
      // saving over someone else's layout (opened from a link) creates a new one
      const l = state.store.saveLayout({ id: prev?.id, unit: u.id, name: prev?.id ? prev.name : undefined, prefix: L('Phương án', 'Option'), code: f.layout, text: f.layoutText, seats: toFit(list).seats, conflicts, by: state.role, partner: state.role === 'broker' ? state.me : state.ref || undefined });
      state.custom.set(u.id, { id: l.id, name: l.name, items: list });
      toast(L(`Đã lưu ${l.name}. Có thể gửi link, so sánh hoặc đính vào yêu cầu đặt lịch.`, `${l.name} saved. You can share, compare or attach it to a request.`), 'ok', 4500);
    },
    onClose(reason) {
      furnish = null;
      if (reason === 'cancel') prev ? state.custom.set(u.id, prev) : state.custom.delete(u.id);
      if (state.unit === u.id && state.floor === u.floor) {
        refreshExtras();
        if (reason !== 'keep') scene.focusUnit(u);
      }
      setHash();
      renderUnit();
    },
  });
}

function useLayout(u, l) {
  furnish?.close();
  if (!l) state.custom.delete(u.id);
  else {
    const items = decodeLayout(l.code, u);
    if (items) state.custom.set(u.id, { id: l.id, name: l.name, items });
  }
  refreshExtras();
  setHash();
  renderUnit();
}

// side by side: automatic layout, saved ones and the one being viewed
function openCompare(u) {
  const plan = state.building.plans[u.key];
  const cur = state.custom.get(u.id);
  const auto = getFit(u, { need: state.needOn });
  const map = getSunMap(u.floor);
  const rows = [{ name: state.needOn ? L('Máy xếp theo nhu cầu', 'Automatic, your brief') : L(`Máy xếp (${DENSITY[state.density].label.toLowerCase()})`, 'Automatic'), fit: auto, l: null }];
  for (const l of state.store.layouts(u.id).slice(-4)) rows.push({ name: l.name, fit: fitFor(u, l.code), l });
  if (cur && !cur.id) rows.push({ name: cur.name, fit: getFit(u), draft: true });
  const best = Math.max(...rows.map((r) => r.fit.seats));
  const dlg = document.createElement('dialog');
  dlg.className = 'contact-dialog cmp-dialog';
  dlg.innerHTML = `<div class="contact-form"><div class="dialog-head"><div><h3>${L('So sánh phương án ô', 'Compare layouts:')} ${esc(u.id)}</h3><p class="muted small">${fmt(u.area)} m² · ${L('nắng tính cho ngày', 'sun on')} ${esc(state.day.split('-').reverse().join('/'))}</p></div><button type="button" class="icon-btn" data-close aria-label="${L('Đóng', 'Close')}">✕</button></div>
    <div class="cmp-grid">${rows
      .map((r, i) => {
        const f = r.fit;
        const sun = sunAtDesks(map, f);
        const c = f.seats ? leaseCost(u, { people: f.seats }) : null;
        const meets = f.meets ?? f.rooms.filter((x) => x.kind === 'meeting').length;
        const active = r.l ? cur?.id === r.l.id : r.draft ? true : !cur;
        return `<div class="cmp-item${active ? ' on' : ''}"><b>${esc(r.name)}</b>${layoutSvg(plan, u, f)}
          <table class="kv"><tr><td>${L('Chỗ ngồi', 'Seats')}</td><td><b>${f.seats}</b>${f.seats === best && rows.length > 1 ? ' 🏆' : ''}</td></tr>
          <tr><td>m²/${L('người', 'person')}</td><td>${f.seats ? fmt(u.area / f.seats, 1) : '–'}</td></tr>
          <tr><td>${L('Phòng họp', 'Meeting rooms')}</td><td>${meets}${f.meetSeats ? ` (${f.meetSeats} ${L('chỗ', 'seats')})` : ''}</td></tr>
          <tr><td>Pantry</td><td>${f.rooms.some((x) => x.kind === 'pantry') ? L('Có', 'Yes') : L('Không', 'No')}</td></tr>
          <tr><td>${L('Nắng tại bàn', 'Sun at desks')}</td><td>${sun ? `${fmt(sun.avg, 1)} h${sun.hot ? ` · ${fmt(sun.hot * 100)}% > 2 h` : ''}` : '–'}</td></tr>
          <tr><td>${L('Chi phí / người', 'Cost / person')}</td><td>${c ? fmtMoney(c.perPerson) : '–'}</td></tr></table>
          <div class="row gap-s wrap">${active ? `<span class="small muted">${L('Đang xem', 'In use')}</span>` : `<button class="btn btn-ghost btn-sm" data-use="${i}">${L('Dùng', 'Use')}</button>`}${r.l ? `<button class="btn btn-ghost btn-sm" data-link="${i}">🔗 Link</button>` : ''}</div></div>`;
      })
      .join('')}</div></div>`;
  document.body.append(dlg);
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) return dlg.close();
    const use = e.target.closest('[data-use]')?.dataset.use;
    const lk = e.target.closest('[data-link]')?.dataset.link;
    if (use != null) {
      dlg.close();
      useLayout(u, rows[use].l);
    }
    if (lk != null) copyUnitLink(u, { name: rows[lk].name, items: decodeLayout(rows[lk].l.code, u) });
  });
  dlg.showModal();
}

const floorUnits = (n) => [...state.units.values()].filter((u) => u.floor === n);

scene.onPickFloor = (n) => goFloor(n);
scene.onPickUnit = (id) => selectUnit(id);
scene.onHover = (n, e, id) => {
  const tip = $('tip');
  if (n == null) return (tip.hidden = true);
  const r0 = $('viewer').getBoundingClientRect();
  const v = id && state.units.get(id);
  if (v) {
    tip.hidden = false;
    tip.innerHTML = money.tip(v);
    tip.style.left = `${e.clientX - r0.left + 14}px`;
    tip.style.top = `${e.clientY - r0.top + 14}px`;
    return;
  }
  const us = floorUnits(n);
  const vac = us.filter((u) => u.status === 'vacant');
  const bays = state.building.plans[floorOf(n).key].bays;
  tip.hidden = false;
  tip.innerHTML = `<b>${floorText(n, state.lang)}</b>${floorOf(n).use ? ` · ${useLabel(floorOf(n).use, state.lang)}` : ''}${bays ? ` · ${bays.cars} ${L('ô tô', 'cars')}, ${bays.bikes} ${L('xe máy', 'motorbikes')}` : us.length ? ` · ${vac.length}/${us.length} ${L('ô trống', 'vacant')}` : ''}${vac.length ? ` · ${fmt(vac.reduce((s, u) => s + u.area, 0))} m²` : ''}<br><span class="muted">${L('Bấm để xem mặt bằng', 'Click to open the floor')}</span>`;
  const r = $('viewer').getBoundingClientRect();
  tip.style.left = `${e.clientX - r.left + 14}px`;
  tip.style.top = `${e.clientY - r.top + 14}px`;
};

// ---------------------------------------------------------------- sun & compass
function applySun() {
  const plan = currentPlan();
  const s = scene.setSun(state.day, state.hour, plan.north);
  const hh = Math.floor(state.hour);
  $('hour-label').textContent = `${pad(hh)}:${pad(Math.round((state.hour - hh) * 60))}`;
  $('sun-info').textContent = s.el > 0 ? L(`Mặt trời: hướng ${compass8(s.az)} (${Math.round(s.az)}°), cao ${Math.round(s.el)}°`, `Sun: ${cmp(compass8(s.az))} (${Math.round(s.az)}°), ${Math.round(s.el)}° high`) : L('Mặt trời đã lặn', 'After sunset');
  updateCompass();
}

function updateCompass() {
  const plan = currentPlan();
  const h = scene.headingTrue(plan.north);
  $('needle').style.transform = `rotate(${-h}deg)`;
  const text = L(`Đang nhìn về ${compass8(h)}`, `Looking ${cmp(compass8(h))}`);
  if ($('heading').textContent !== text) $('heading').textContent = text; // runs on every frame of a flight
}
scene.controls.addEventListener('change', updateCompass);
createWalkUI({
  scene,
  host: document.querySelector('.stage'),
  app: {
    L,
    esc,
    toast,
    plan: () => currentPlan(),
    units: () => floorUnits(state.floor),
    unit: () => state.units.get(state.unit) || null,
    onKey: () => stopTour(),
    exit() {
      const u = state.units.get(state.unit);
      u && u.floor === state.floor ? scene.focusUnit(u) : scene.fitFloor();
    },
  },
});

const currentPlan = () => state.building.plans[scene.current?.key ?? state.planKey] || Object.values(state.building.plans)[0];

// ---------------------------------------------------------------- panels
let activeTab = 'overview';
function showTab(id) {
  if (!tabAllowed(id)) id = 'overview';
  activeTab = id;
  showTabRaw(id);
  tabShown(id);
}
function tabShown(id) {
  if (id === 'admin') renderAdmin();
  if (id === 'broker') renderBroker();
  renderNew(id);
  if (id === 'money') money.renderMoney($('p-money'));
  if (id === 'deals') deals.renderDeals($('p-deals'));
  if (paintOn() !== state.paint) {
    applyPaint();
    renderOverview();
  }
}
document.querySelector('.tabs').addEventListener('click', (e) => {
  const t = e.target.closest('[data-tab]')?.dataset.tab;
  if (!t) return;
  activeTab = t;
  tabShown(t);
});

// ---------------------------------------------------------------- roles (simulated: the real product has logins)
const ROLE_TABS = { owner: ['overview', 'city', 'unit', 'money', 'deals', 'ops', 'admin', 'pipe', 'pkg'], broker: ['overview', 'city', 'unit', 'broker', 'pkg'], tenant: ['overview', 'city', 'unit', 'home', 'pkg'] };
// the viewer on the landlord's own website shows that building only
const tabAllowed = (id) => ROLE_TABS[state.role].includes(id) && !(EMBED && ['city', 'home'].includes(id));
function applyRole() {
  document.body.dataset.role = state.role;
  document.querySelectorAll('.side .tabs [data-tab]').forEach((b) => (b.hidden = !tabAllowed(b.dataset.tab)));
  document.querySelectorAll('#role [data-role]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.role === state.role)));
}
function setRole(role) {
  if (!ROLE_TABS[role] || role === state.role) return;
  furnish?.close();
  flushView();
  state.role = role;
  session.set('role', role);
  applyRole();
  if (role !== 'tenant') leaveLink();
  if (state.unit && role !== 'owner') money.closePreview();
  applyPaint();
  if (role === 'tenant' && state.unit) startView(state.unit);
  setHash();
  renderAll();
  showTab(role === 'broker' ? 'broker' : role === 'owner' ? (state.offer ? 'deals' : 'money') : state.unit ? 'unit' : 'overview');
}
// back from a link to one's own building: the floors as they are stored here
function leaveLink() {
  if (!state.linkOps) return;
  state.linkOps = null;
  const changed = syncFloors();
  if (changed.length) redrawFloors(changed);
}
$('role').addEventListener('click', (e) => {
  const r = e.target.closest('[data-role]')?.dataset.role;
  if (r) setRole(r);
});
const ui = createPartnerUI({
  state,
  L: (vi, en) => L(vi, en),
  money: (v) => fmtMoney(v),
  linkFor,
  layoutFields,
  fitFor,
  copy: copyText,
  openUnit,
  embedCode: (ref) => embedCode(ref),
  setMe(id) {
    state.me = id;
    state.shortlist = [];
    session.set('me', id);
    renderAll();
  },
  unitChanged(id, patch) {
    const u = state.units.get(id);
    if (!u) return;
    state.store.applyTo(state.units);
    applyPaint();
    clearCaches();
    if (state.floor === u.floor && !furnish) scene.setTiles(scene.current, floorUnits(u.floor), state.unit);
  },
  refresh: () => renderAll(),
  brokerDeals: () => deals.brokerList(),
});
const money = createMoneyUI({
  state,
  L: (vi, en) => L(vi, en),
  selectUnit,
  showTab: (t) => showTab(t),
  refresh: () => renderAll(),
  refreshUnit: () => renderUnit(),
  floorOf,
  changeFloor,
  undoFloor,
  unitsChanged,
  reveal,
  showPreview,
  openQuote: (o) => deals.openQuote(o),
  openDeal: (id) => deals.openDeal(id),
  leadForm: (u, s) => {
    selectUnit(u.id, { fly: true });
    openLeadForm(u, L(`Cần khoảng ${fmt(s.area)} m² cho ${state.need.people} người, đề nghị ${s.kind === 'split' ? 'chia ô' : `gộp với ô ${s.other}`}`, `Need about ${fmt(s.area)} m² for ${state.need.people} people; please ${s.kind === 'split' ? 'split this unit' : `join with ${s.other}`}`));
  },
});
const deals = createDealUI({
  state,
  L: (vi, en) => L(vi, en),
  money: (v) => fmtMoney(v),
  linkFor,
  copy: (link, msg) => (canShare(state.bid) ? copyText(link, msg) : toast('Tòa này dựng từ bản vẽ tải lên nên chưa gửi link được.', 'warn')),
  unitsChanged,
  reveal,
  refresh: () => renderAll(),
  showTab: (t) => showTab(t),
  selectUnit,
  setRole: (r) => setRole(r),
});
// scroll inside the side panel only; scrollIntoView would also move the page behind it
function reveal(el) {
  if (!el) return;
  let box = el.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  const head = document.querySelector('.tabs').getBoundingClientRect();
  const top = box?.contains(document.querySelector('.tabs')) ? head.height : 0;
  if (box) box.scrollBy({ top: el.getBoundingClientRect().top - Math.max(0, box.getBoundingClientRect().top) - top - 10, behavior: 'smooth' });
}
// contracts, prices or statuses changed in the store: redraw everything that depends on them
function unitsChanged() {
  state.store.applyTo(state.units);
  showOwnLayouts();
  clearCaches();
  applyPaint();
  refreshExtras();
  renderAll();
}
const newApp = {
  state,
  L: (vi, en) => L(vi, en),
  cmp: (d) => cmp(d),
  money: (v) => (v >= 1e9 ? (state.lang === 'en' ? `${fmt(v / 1e9, 2)}B VND` : `${fmt(v / 1e9, 2)} tỷ đ`) : fmtMoney(v)),
  session,
  desk: () => deskNow(),
  now: siteNow,
  peek: peekBuilding,
  nameOf: (id) => registry.find((r) => r.id === id)?.name || id,
  async open(id, unit) {
    if (id !== state.bid) await openBuilding(id);
    if (unit) selectUnit(unit, { fly: true });
    else showTab('overview');
  },
  refresh: () => renderAll(),
  unitsChanged,
  floorsBy: (ids) => {
    const n = [...new Set(ids.map((x) => state.units.get(x)?.floor).filter((x) => x != null))].sort((a, b) => a - b);
    return n.length > 3 ? `${n.length} tầng, từ ${floorText(n[0]).toLowerCase()} đến ${floorText(n.at(-1)).toLowerCase()}` : n.map((x) => floorText(x).toLowerCase()).join(', ');
  },
};
const explore = createExploreUI(newApp);
const service = createServiceUI(newApp);
function renderNew(tab) {
  if (!state.desk) return;
  if (tab === 'city') explore.renderCity($('p-city'));
  if (tab === 'ops') service.renderOps($('p-ops'));
  if (tab === 'home') service.renderHome($('p-home'));
}
function renderBroker() {
  if (state.store) ui.renderBroker($('p-broker'));
}

// Two windows side by side (tenant and landlord) stay in step: localStorage tells the other tabs.
window.addEventListener('storage', (e) => {
  if (!state.store || (e.key && !e.key.startsWith('leasetwin.'))) return;
  if (e.key === null || e.key === state.store.key) {
    const before = [state.store.leads().length, state.store.holds({ status: 'pending' }).length];
    const seen = Object.fromEntries(state.store.deals().map((d) => [d.id, d.rounds.length + d.status]));
    state.store.reload();
    const changed = syncFloors();
    state.store.applyTo(state.units);
    for (const d of state.store.deals({ open: true })) {
      if (seen[d.id] === d.rounds.length + d.status) continue;
      if (state.role === 'owner' && ['counter', 'agreed'].includes(d.status)) toast(d.status === 'counter' ? `Khách ô ${d.unit} vừa trả giá.` : `Khách ô ${d.unit} đã đồng ý.`, 'info', 5000);
      if (state.role === 'tenant' && state.offer?.id === d.id) toast(L('Chủ tòa vừa cập nhật báo giá của bạn.', 'The landlord has updated your offer.'), 'info', 5000);
    }
    if (changed.length) redrawFloors(changed);
    applyPaint();
    if (state.role === 'owner') {
      if (state.store.leads().length > before[0]) toast(`Có khách mới: ô ${state.store.leads()[0].unit}.`, 'info', 5000);
      if (state.store.holds({ status: 'pending' }).length > before[1]) toast(`Có yêu cầu giữ chỗ mới: ô ${state.store.holds({ status: 'pending' })[0].unit}.`, 'info', 5000);
    }
    clearCaches();
    if (state.floor != null && !furnish) scene.setTiles(scene.current, floorUnits(state.floor), state.unit);
  }
  // do not redraw under someone who is typing
  if (!document.querySelector('dialog[open]') && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) renderAll();
});

function renderAll() {
  renderToolbar();
  renderOverview();
  renderUnit();
  renderPipeline();
  if (activeTab === 'admin') renderAdmin();
  if (activeTab === 'broker') renderBroker();
  renderNew(activeTab);
  if (activeTab === 'money') money.renderMoney($('p-money'));
  if (activeTab === 'deals') deals.renderDeals($('p-deals'));
}

function renderToolbar() {
  const inFloor = state.floor != null;
  document.querySelectorAll('#mode button').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.mode === 'floor') === inFloor)));
  $('btn-2d').disabled = !inFloor;
  $('btn-extrude').disabled = !inFloor;
  $('btn-2d').setAttribute('aria-pressed', String(state.overlay));
  $('btn-sunmap').disabled = !inFloor;
  $('btn-sunmap').setAttribute('aria-pressed', String(state.sunMapOn && inFloor));
  $('play-day').textContent = state.playing ? '⏸' : '▶';
  $('btn-tour').setAttribute('aria-pressed', String(!!state.tour));
  $('btn-tour').textContent = state.tour ? L('■ Dừng trình diễn', '■ Stop tour') : L('🎬 Trình diễn', '🎬 Guided tour');
  $('floor-up').disabled = $('floor-down').disabled = !state.building;
}

function stats(units) {
  const total = units.reduce((s, u) => s + u.area, 0);
  const vac = units.filter((u) => u.status === 'vacant');
  const hold = units.filter((u) => u.status === 'hold');
  const vacA = vac.reduce((s, u) => s + u.area, 0);
  return { total, vac, hold, vacA, occ: total ? 1 - (vacA + hold.reduce((s, u) => s + u.area, 0)) / total : 0 };
}

function renderOverview() {
  const all = [...state.units.values()];
  const s = stats(all);
  const floors = state.building.floors.filter((f) => !f.podium).slice().reverse();
  const match = (u) => (!state.onlyVacant || u.status === 'vacant') && u.area >= state.minArea;
  const needIds = new Set((state.needResults || []).slice(0, 6).map((r) => r.u.id));
  const rows = floors
    .map((f) => {
      const us = floorUnits(f.n).sort((a, b) => a.label.localeCompare(b.label));
      const cells = us
        .map(
          (u) =>
            `<button class="stk-cell st-${u.status}${match(u) ? '' : ' dim'}${u.id === state.unit ? ' sel' : ''}${needIds.has(u.id) ? ' need' : ''}" style="flex-grow:${Math.round(u.area)}${state.paint ? `;background:${money.color(u)}` : ''}" data-unit="${esc(u.id)}" title="${esc(u.id)} · ${fmt(u.area)} m² · ${stLabel(u.status)}">${esc(signOf(u) || u.label)}</button>`,
        )
        .join('');
      const bays = state.building.plans[f.key].bays;
      const shared = us.length ? '' : `<button class="stk-cell shared" data-floor="${f.n}">${useLabel(f.use, state.lang)}${bays ? ` · ${bays.cars} ${L('ô tô', 'cars')}, ${bays.bikes} ${L('xe máy', 'motorbikes')}` : ''}</button>`;
      return `<div class="stk-row${f.n === state.floor ? ' cur' : ''}"${f.use ? ` style="--use:${USES[f.use].color}" title="${useLabel(f.use, state.lang)}"` : ''}><button class="stk-fl${f.use ? ' use' : ''}" data-floor="${f.n}">${f.n < 0 ? floorCode(f.n) : f.n}</button><div class="stk-cells">${cells}${shared}</div></div>`;
    })
    .join('');
  const podium = state.building.floors.find((f) => f.podium);
  const N = state.need;
  $('p-overview').innerHTML = `
    ${state.role === 'owner' && !EMBED ? money.hero() : ''}${ui.contactCard()}${ui.proposalCard()}
    <div class="block kpis">
      <div class="kpi"><b>${fmt(s.total)} m²</b><span>${L('Diện tích cho thuê (ước tính)', 'Leasable area (estimate)')}</span></div>
      <div class="kpi"><b style="color:var(--ok)">${fmt(s.vacA)} m²</b><span>${L('Còn trống', 'Vacant')} · ${s.vac.length} ${L('ô', 'units')}</span></div>
      <div class="kpi"><b>${fmt(s.occ * 100)}%</b><span>${L('Tỷ lệ lấp đầy', 'Occupancy')}</span></div>
      <div class="kpi"><b>${s.hold.length}</b><span>${L('Ô đang đàm phán', 'Units under offer')}</span></div>
    </div>
    ${state.desk ? `<button type="button" class="block own-cta" data-x="pack"><span>🏙</span><span><b>${L('Thuê nhiều tầng hoặc cả tòa', 'Several floors or the whole building')}</b><small>${L('Một hợp đồng, giá theo gói, bàn giao theo đợt', 'One contract, package price, phased handover')}</small></span><span aria-hidden="true">→</span></button>` : ''}
    ${
      state.role === 'owner' && !EMBED && !mine.mine()
        ? '<button type="button" class="block own-cta" id="own-cta"><span>📐</span><span><b>Thử với tòa nhà của bạn</b><small>Chụp tờ mặt bằng hoặc nạp bản vẽ, có 3D ngay trên máy này</small></span><span aria-hidden="true">→</span></button>'
        : ''
    }
    <div class="block card-s need-card">
      <b>🔎 ${L('Tìm ô theo nhu cầu', 'Find a space for your team')}</b>
      <div class="form-grid" style="margin-top:8px">
        <label class="small">${L('Số người', 'Headcount')}<input type="number" id="nd-people" min="2" max="400" value="${N.people}"></label>
        <label class="small">${L('Phòng họp', 'Meeting rooms')}<select id="nd-meet">${[0, 1, 2, 3].map((v) => `<option ${v === N.meeting ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="small">${L('Ngân sách tối đa / tháng', 'Max budget / month')}<select id="nd-budget">${[0, 50, 80, 120, 200, 400].map((v) => `<option value="${v}" ${v === N.budget ? 'selected' : ''}>${v ? `≤ ${v} ${L('triệu', 'M VND')}` : L('Không giới hạn', 'Any')}</option>`).join('')}</select></label>
        <label class="small">${L('Hướng nhìn', 'Outlook')}<select id="nd-facing">${['', 'Bắc', 'Đông', 'Nam', 'Tây'].map((v) => `<option value="${v}" ${v === N.facing ? 'selected' : ''}>${v ? cmp(v) : L('Bất kỳ', 'Any')}</option>`).join('')}</select></label>
      </div>
      <div class="row between wrap gap-s" style="margin-top:8px">
        <label class="small chk"><input type="checkbox" id="nd-pantry" ${N.pantry ? 'checked' : ''}> ${L('Cần pantry', 'Pantry')}</label>
        <button class="btn btn-primary btn-sm" id="nd-go">${L('Tìm ô phù hợp', 'Search')}</button>
      </div>
      <div id="nd-out">${renderNeedResults()}</div>
    </div>
    ${state.desk ? deskNow() && explore.flexCard() + explore.profileCard() : ''}
    <div class="block">
      <div class="row between wrap gap-s"><h3 style="margin:0">Stacking plan</h3>
        <div class="row gap-s">
          <label class="small chk"><input type="checkbox" id="only-vac" ${state.onlyVacant ? 'checked' : ''}> ${L('Chỉ ô trống', 'Vacant only')}</label>
          <select id="min-area" style="width:auto;padding:4px 6px;font-size:12px">
            ${[0, 100, 150, 300, 400].map((v) => `<option value="${v}" ${v === state.minArea ? 'selected' : ''}>${v ? `≥ ${v} m²` : L('Mọi diện tích', 'Any size')}</option>`).join('')}
          </select>
        </div>
      </div>
      <p class="small muted" style="margin:6px 0">${L('Mỗi hàng là một tầng, mỗi ô rộng theo diện tích. Bấm số tầng để xem mặt bằng 3D, bấm ô để xem chi tiết.', 'One row per floor, cell width follows area. Click a floor number for the 3D plan, a cell for details.')}</p>
      <div class="stacking">${rows}${podium ? `<div class="stk-row"><span class="stk-fl pod">1–2</span><div class="stk-cells"><span class="stk-cell pod">${L('Sảnh · thương mại', 'Lobby · retail')}</span></div></div>` : ''}</div>
    </div>`;
  $('only-vac').onchange = (e) => {
    state.onlyVacant = e.target.checked;
    highlightMatches();
    renderOverview();
  };
  $('min-area').onchange = (e) => {
    state.minArea = Number(e.target.value);
    highlightMatches();
    renderOverview();
  };
  $('nd-go').onclick = runNeedSearch;
  $('own-cta')?.addEventListener('click', () => {
    showTab('pipe');
    reveal($('p-pipe').firstElementChild);
  });
}

// ---------------------------------------------------------------- need-based search (test fit per vacant unit)
function readNeed() {
  state.need = {
    ...state.need,
    people: Math.max(2, Math.min(400, Number($('nd-people').value) || 20)),
    meeting: Number($('nd-meet').value) || 0,
    pantry: $('nd-pantry').checked,
    budget: Number($('nd-budget').value) || 0,
    facing: $('nd-facing').value,
  };
}
function runNeedSearch() {
  readNeed();
  $('nd-out').innerHTML = `<p class="small muted">${L('Đang xếp thử mặt bằng cho từng ô trống…', 'Test-fitting every available unit…')}</p>`;
  setTimeout(() => {
    const N = state.need;
    const cand = [...state.units.values()].filter((u) => u.status !== 'leased' && hasDesks(u));
    const res = [];
    for (const u of cand) {
      const fit = getFit(u, { need: true });
      const cost = leaseCost(u, { people: N.people, tariff: tariffNow() });
      const a = analysis(u);
      const dirs = a.facing.map(([d]) => d);
      const facingOk = !N.facing || dirs.some((d) => d.includes(N.facing));
      const budgetOk = !N.budget || cost.total <= N.budget * 1e6;
      const fits = fit.fits;
      const spare = fit.seats - N.people;
      const score = (fits ? 100 : 0) + (budgetOk ? 30 : 0) + (facingOk ? 15 : 0) - Math.abs(spare) * 0.8 - (u.status === 'hold' ? 6 : 0);
      res.push({ u, fit, cost, dirs, fits, budgetOk, facingOk, score });
    }
    res.sort((a, b) => b.score - a.score);
    state.needResults = res;
    // nothing fits well: could a unit of the right size be made?
    const tight = res.some((r) => r.fits && r.budgetOk && r.facingOk && r.fit.seats <= N.people * 1.4);
    state.spaces = tight ? null : money.findSpace(N);
    if (paintOn() !== state.paint) applyPaint();
    renderOverview();
    const ok = res.filter((r) => r.fits && r.budgetOk && r.facingOk);
    highlightFloors(new Set(ok.slice(0, 6).map((r) => r.u.floor)));
  }, 30);
}
function renderNeedResults() {
  const res = state.needResults;
  if (!res) return '';
  const N = state.need;
  const top = res.slice(0, 6);
  if (!top.length) return `<p class="small muted">${L('Không còn ô trống.', 'No available units.')}</p>`;
  const good = res.filter((r) => r.fits && r.budgetOk && r.facingOk).length;
  return `<p class="small" style="margin:8px 0 4px"><b>${good}</b> ${L(`ô đáp ứng đủ ${N.people} người${N.meeting ? `, ${N.meeting} phòng họp` : ''}${N.pantry ? ', pantry' : ''}`, `units fit ${N.people} people${N.meeting ? `, ${N.meeting} meeting room(s)` : ''}${N.pantry ? ', pantry' : ''}`)}</p>
    <ul class="list need-list">${top
      .map((r) => {
        const flags = [!r.fits && L(`thiếu ${Math.max(0, N.people - r.fit.seats)} chỗ`, `${Math.max(0, N.people - r.fit.seats)} seats short`), r.fit.missing && L('không đủ chỗ đặt phòng', 'rooms do not fit'), !r.budgetOk && L('vượt ngân sách', 'over budget'), !r.facingOk && L('khác hướng', 'other outlook')].filter(Boolean);
        return `<li class="clickable" data-need-unit="${esc(r.u.id)}"><span class="dot" style="background:${r.fits && r.budgetOk && r.facingOk ? STATUS.vacant.color : '#c9ced6'}"></span><span style="flex:1"><b>${esc(r.u.id)}</b> · ${fmt(r.u.area)} m² · <b>${r.fit.seats}</b> ${L('chỗ', 'seats')}${r.fit.rooms.length ? ` + ${r.fit.rooms.length} ${L('phòng', 'rooms')}` : ''}<br><span class="small muted">≈ ${fmtMoney(r.cost.total)}/${L('tháng', 'month')} · ${esc(r.dirs.map(cmp).join(', ') || '—')}${r.u.status === 'hold' ? ` · ${stLabel('hold')}` : ''}${flags.length ? ` · <span class="warn-t">${flags.join(', ')}</span>` : ''}</span></span></li>`;
      })
      .join('')}</ul>${money.spaceHTML(state.spaces)}`;
}

function highlightFloors(set) {
  if (state.floor != null) return;
  scene.setFloorHighlight(set);
}
function highlightMatches() {
  if (state.floor != null || (!state.onlyVacant && !state.minArea)) return scene.setFloorHighlight(new Set());
  const fl = new Set([...state.units.values()].filter((u) => u.status === 'vacant' && u.area >= state.minArea).map((u) => u.floor));
  scene.setFloorHighlight(fl);
}

// ---------------------------------------------------------------- unit panel
const tariffNow = (id = state.bid) => {
  const p = infoOf(id)?.profile;
  return p ? { car: p.carFee, bike: p.bikeFee } : {};
};
function costRows(u, people) {
  const c = leaseCost(u, { people, tariff: tariffNow() });
  const { service } = costOf(u);
  return {
    c,
    rows: [
      [L(`Tiền thuê (${fmt(u.price)} đ/m²)`, `Rent (${fmt(u.price)} VND/m²)`), c.rent],
      [service ? L(`Phí dịch vụ (${fmt(service)} đ/m²)`, `Service charge (${fmt(service)} VND/m²)`) : L('Phí dịch vụ (đã gồm trong giá)', 'Service charge (included)'), c.service],
      [L(`Gửi xe (${c.nCars} ô tô, ${c.nBikes} xe máy)`, `Parking (${c.nCars} cars, ${c.nBikes} motorbikes)`), c.parking],
      [c.vat ? L('VAT 10% (thuê + dịch vụ)', 'VAT 10% (rent + service)') : L('VAT (giá đã gồm thuế)', 'VAT (included in the rent)'), c.vat],
    ],
  };
}

// stand inside the unit, looking out of its main windows from a spot no column blocks
function lookOut(u) {
  const a = analysis(u);
  const plan = state.building.plans[u.key];
  const ways = a.facing.map(([d]) => a.windowList.find((x) => compass8(x.bearing) === d)?.n).filter(Boolean);
  for (const n of ways) {
    const spot = viewSpot(plan, u, n);
    if (spot) return scene.insideView(u, n, spot);
  }
  scene.insideView(u, ways[0] || [0, 1]);
}
function renderUnit() {
  const u = state.unit && state.units.get(state.unit);
  const host = $('p-unit');
  if (!u) {
    host.innerHTML = `<div class="notice">${L('Chọn một ô trên mô hình 3D hoặc trong stacking plan để xem diện tích, hướng, nắng và đặt lịch xem.', 'Pick a unit on the 3D model or in the stacking plan to see its area, outlook, sunlight and to book a viewing.')}</div>`;
    return;
  }
  const a = analysis(u);
  const fit = getFit(u);
  const sm = sunStats(getSunMap(u.floor), u.poly);
  const ctx = ctxNow();
  const settings = state.store.settings();
  const facing = a.facing.map(([d, n]) => `${cmp(d)} (${n})`).join(', ') || L('Không có cửa sổ', 'No windows');
  const sunTotal = a.sunHours.morning + a.sunHours.afternoon;
  const people = state.needOn && hasDesks(u) ? state.need.people : fit.seats || Math.max(1, Math.round(u.area / (hasDesks(u) ? 8 : 30)));
  const { c, rows } = costRows(u, people);
  const tips = [];
  if (a.sunHours.afternoon >= 2) tips.push(L('Có nắng chiều chiếu trực tiếp: nên tính rèm hoặc kính Low-E, máy lạnh công suất lớn hơn.', 'Direct afternoon sun: plan for blinds or low-E glass and more cooling.'));
  if (a.facing.some(([d]) => d === 'Bắc' || d === 'Đông Bắc' || d === 'Tây Bắc') && sunTotal < 1.5) tips.push(L('Ánh sáng tán xạ đều, hợp làm khu làm việc tập trung.', 'Even, diffuse daylight: good for focused work.'));
  if (a.facing.length >= 2) tips.push(L(`Ô góc, nhìn ${a.facing.length} hướng.`, `Corner unit with ${a.facing.length} outlooks.`));
  if (sm.hotShare > 0.12) tips.push(L(`${fmt(sm.hotShare * 100)}% diện tích có nắng trực tiếp trên 2 giờ: nên chừa khoảng sát kính, xoay màn hình vuông góc với cửa sổ.`, `${fmt(sm.hotShare * 100)}% of the floor gets over 2 h of direct sun: keep desks back from the glass, screens perpendicular to windows.`));
  if (a.shadedHours >= 1) tips.push(L(`Nhà lân cận che khoảng ${fmt(a.shadedHours, 1)} giờ nắng trong ngày này.`, `Neighbouring buildings block about ${fmt(a.shadedHours, 1)} h of sun on this day.`));
  const needTxt = `${state.need.people} ${L('người', 'people')}${state.need.meeting ? `, ${state.need.meeting} ${L('phòng họp', 'meeting room(s)')}` : ''}${state.need.pantry ? ', pantry' : ''}`;
  const showTenant = signOf(u) || (u.status === 'leased' && u.tenant && !settings.hideTenants && !EMBED);
  const lay = state.custom.get(u.id);
  const saved = state.store.layouts(u.id);
  host.innerHTML = `
    <div class="block row between"><div><h3 style="margin:0">${L('Ô', 'Unit')} ${esc(u.id)}</h3><span class="small muted">${u.use ? `<b style="color:${USES[u.use].color}">${useLabel(u.use, state.lang)}</b> · ` : ''}${L('Tầng', 'Floor')} ${u.floor} · ${L('mặt bằng kiểu', 'plan type')} ${esc(u.key.split('@')[0])}${u.parents ? L(', đã chia/gộp', ', reshaped') : ''}</span></div><span class="pill st-pill st-${u.status}">${stLabel(u.status)}</span></div>
    ${deals.offerCard(u)}${money.unitCard(u)}
    <table class="kv block">
      <tr><td>${L('Diện tích', 'Area')}</td><td><b>${fmt(u.area, 1)} m²</b> <span class="small muted">${L('(tính theo tim tường, ước tính)', '(wall centre lines, estimate)')}</span></td></tr>
      <tr><td>${L('Giá thuê', 'Rent')}</td><td>${fmt(u.price)} ${L('đ/m²/tháng', 'VND/m²/month')}<br><span class="small muted">${L('chưa gồm phí dịch vụ, VAT · mô phỏng', 'excl. service charge and VAT · simulated')}</span></td></tr>
      <tr><td>${L('Cửa sổ', 'Windows')}</td><td>${a.windows} ${L('ô kính', 'panes')} · ${fmt(a.glazing, 1)} ${L('m mặt kính', 'm of glazing')}</td></tr>
      <tr><td>${L('Hướng nhìn', 'Outlook')}</td><td><b>${esc(facing)}</b></td></tr>
      <tr><td>${L('Cửa vào', 'Entrance')}</td><td>${a.entrance ? L(`Mở ra hành lang, quay về hướng ${compass8(a.entrance.bearing)} (${Math.round(a.entrance.bearing)}°) · rộng ${fmt(a.entrance.w, 1)} m`, `Opens to the corridor, faces ${cmp(compass8(a.entrance.bearing))} (${Math.round(a.entrance.bearing)}°) · ${fmt(a.entrance.w, 1)} m wide`) : L('Không xác định', 'Unknown')}</td></tr>
      <tr><td>${L('Tới lõi thang máy', 'To lift core')}</td><td>≈ ${fmt(a.toCore)} m</td></tr>
      <tr><td>${L('Nắng ngày', 'Sun on')} ${esc(state.day.split('-').reverse().join('/'))}</td><td>${sunTotal ? L(`Có nắng vào ô: sáng ${fmt(a.sunHours.morning, 1)} h · chiều ${fmt(a.sunHours.afternoon, 1)} h`, `Direct sun: morning ${fmt(a.sunHours.morning, 1)} h · afternoon ${fmt(a.sunHours.afternoon, 1)} h`) : L('Không có nắng trực tiếp', 'No direct sun')}<br><span class="small muted">${sm.litShare ? L(`${fmt(sm.litShare * 100)}% sàn có lúc được nắng chiếu, trung bình ${fmt(sm.avg, 1)} h/chỗ`, `${fmt(sm.litShare * 100)}% of the floor gets some sun, ${fmt(sm.avg, 1)} h on average`) : L('Sàn không có nắng chiếu tới', 'No sun reaches the floor')} · ${ctx ? L('đã tính bóng nhà lân cận (OSM)', 'incl. shade from neighbours (OSM)') : L('chưa tính nhà xung quanh', 'neighbours not included')}</span></td></tr>
      <tr><td>${L('Bàn giao', 'Available')}</td><td>${u.ready ? `${L('Từ', 'From')} ${esc(u.ready)}` : L('Đang có khách thuê', 'Currently leased')}${showTenant ? `<br><span class="small muted">${L('Khách thuê', 'Tenant')}: ${esc(u.tenant)}</span>` : ''}</td></tr>
    </table>
    ${ui.contactCard()}${state.role === 'broker' ? ui.unitCard(u) : ''}
    ${hasDesks(u) ? `<div class="block card-s fit-card">
      <div class="row between wrap gap-s"><b>🪑 ${L('Bố trí thử', 'Test fit')}</b>
        <div class="seg" id="dens">${Object.entries(DENSITY)
          .map(([k, d]) => `<button data-dens="${k}" aria-pressed="${!lay && !state.needOn && k === state.density}">${L(d.label, { airy: 'Spacious', std: 'Standard', dense: 'Dense' }[k])}</button>`)
          .join('')}<button data-dens="need" aria-pressed="${!lay && state.needOn}">${L('Theo nhu cầu', 'Your brief')}</button></div></div>
      <div class="fit-num"><b>${fit.seats}</b><span>${L('chỗ ngồi', 'workstations')}<br>${fit.seats ? `${fmt(u.area / fit.seats, 1)} m²/${L('người', 'person')}` : ''}</span>${
        state.needOn
          ? `<span class="fit-need ${fit.fits ? 'ok' : 'bad'}">${fit.fits ? L('Đáp ứng', 'Fits') : L('Chưa đủ', 'Short')}: ${esc(needTxt)}</span>`
          : ''
      }</div>
      ${fit.rooms.length || fit.props?.length ? `<p class="small" style="margin:0 0 6px">${[...fit.rooms, ...(fit.props || [])].map((r) => esc(r.label || (r.kind === 'meeting' ? L(`Phòng họp ${r.cap} chỗ`, `Meeting room (${r.cap})`) : 'Pantry'))).join(' · ')}</p>` : ''}
      <div class="row gap-s wrap">
        <button class="btn btn-primary btn-sm" id="btn-furnish" ${furnish ? 'disabled' : ''}>✏️ ${lay ? L('Sửa bố trí này', 'Edit this layout') : L('Tự sắp xếp nội thất', 'Arrange it yourself')}</button>
        ${saved.length || lay ? `<button class="btn btn-ghost btn-sm" id="btn-compare">⚖ ${L('So sánh', 'Compare')} (${saved.length + 1 + (lay && !lay.id ? 1 : 0)})</button>` : ''}
        <label class="small chk"><input type="checkbox" id="show-desks" ${state.showDesks ? 'checked' : ''}> ${L('Hiện trên 3D', 'Show in 3D')}</label>
      </div>
      ${lay && !lay.id && !furnish ? `<div class="lay-draft small"><span>${L('Đang xem', 'Viewing')}: <b>${esc(lay.name)}</b> (${L('chưa lưu', 'not saved')})</span><button class="btn btn-ghost btn-sm" id="lay-save">💾 ${L('Lưu', 'Save')}</button></div>` : ''}
      ${saved.length ? `<div class="lay-list">${saved
        .map((l) => `<span class="lay-chip${lay?.id === l.id ? ' on' : ''}"><button data-lay="${esc(l.id)}">${esc(l.name)} · ${l.seats} ${L('chỗ', 'seats')}</button><button data-lay-del="${esc(l.id)}" aria-label="${L('Xóa', 'Delete')} ${esc(l.name)}" title="${L('Xóa', 'Delete')}">✕</button></span>`)
        .join('')}</div>` : ''}
      <p class="small muted" style="margin:6px 0 0">${lay ? L('Phương án riêng của khách hoặc môi giới, không đổi mặt bằng gốc của chủ tòa. Chỉ để tham khảo, chưa phải thiết kế thi công hay hồ sơ PCCC.', 'A private layout; the building plan itself is unchanged. Indicative only, not a construction or fire-safety design.') : state.needOn ? L(`Theo nhu cầu đã nhập ở tab Tòa nhà (${esc(needTxt)}). Phòng họp và pantry đặt phía trong, chừa mặt kính cho chỗ ngồi.`, `From the brief on the Building tab (${esc(needTxt)}). Rooms go on the inner side, keeping the glass for desks.`) : L(`Bàn đôi đối diện ${fmt(DENSITY[state.density].along, 1)} × 0,7 m, lối đi ${fmt(DENSITY[state.density].aisle, 1)} m, chừa cửa, cột, lõi và mặt kính. Phương án sơ bộ để ước sức chứa.`, `Facing desk pairs ${fmt(DENSITY[state.density].along, 1)} × 0.7 m, ${fmt(DENSITY[state.density].aisle, 1)} m aisles, clear of doors, columns, core and glazing. Indicative only.`)}</p>
    </div>` : ''}
    <div class="block card-s">
      <div class="row between"><b>💰 ${L('Chi phí ước tính / tháng', 'Estimated monthly cost')}</b><span class="small muted">${people} ${L('người', 'people')}</span></div>
      <table class="kv cost-t">${rows.map(([k, v]) => `<tr><td>${k}</td><td class="num">${fmtMoney(v)}</td></tr>`).join('')}
        <tr class="tot"><td>${L('Tổng / tháng', 'Total / month')}</td><td class="num"><b>${fmtMoney(c.total)}</b></td></tr>
        <tr><td>${L('Bình quân / người', 'Per person')}</td><td class="num">${fmtMoney(c.perPerson)}</td></tr>
        <tr><td>${L(`Đặt cọc (${COST.deposit} tháng thuê + phí)`, `Deposit (${COST.deposit} months rent + service)`)}</td><td class="num">${fmtMoney(c.deposit)}</td></tr>
      </table>
      <p class="small muted" style="margin:4px 0 0">${L('Biểu phí mô phỏng; bản thật lấy theo chính sách của tòa nhà.', 'Simulated tariff; the real one comes from the building policy.')}</p>
    </div>
    ${tips.length ? `<div class="block card-s small">${tips.map((t) => `• ${esc(t)}`).join('<br>')}</div>` : ''}
    <div class="block row gap-s wrap">
      <button class="btn btn-primary btn-sm" id="btn-lead">📅 ${L('Đặt lịch xem / nhận báo giá', 'Book a viewing / get a quote')}</button>
      <button class="btn btn-ghost btn-sm" data-x="cmp" data-bid="${esc(state.bid)}" data-u="${esc(u.id)}" aria-pressed="${explore.picked(state.bid, u.id)}">⚖ ${explore.picked(state.bid, u.id) ? L('Đang so sánh', 'In comparison') : L('Thêm vào so sánh', 'Add to compare')}</button>
      <button class="btn btn-ghost btn-sm" id="btn-inside">🚶 ${L('Vào trong ô', 'Walk inside')}</button>
      <button class="btn btn-ghost btn-sm" id="btn-link">🔗 ${lay ? L('Gửi link kèm bố trí', 'Copy link with layout') : L('Sao chép link ô', 'Copy link')}</button>
      <button class="btn btn-ghost btn-sm" id="btn-pdf">📄 Brochure PDF</button>
      <button class="btn btn-ghost btn-sm" id="btn-share">🖼 ${L('Ảnh chia sẻ Zalo/Facebook', 'Share image')}</button>
      ${u.tour ? `<a class="btn btn-ghost btn-sm" href="${esc(u.tour)}" target="_blank" rel="noopener">🔭 ${L('Tour 360° thực tế', '360° tour')}</a>` : ''}
    </div>
    ${state.role === 'tenant' ? '' : '<div class="block locked-stack" id="unit-locked"><h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3></div>'}`;
  if (state.role !== 'tenant')
    $('unit-locked').append(
      lockedButton('Phương án fit-out chi tiết, xuất DWG cho nhà thầu', { solution: 'lease' }),
      lockedButton('Quét LiDAR / ảnh 360° thực tế từng ô (tích hợp Matterport, Panoee)', { solution: 'lease' }),
      lockedButton('Đồng bộ trạng thái ô với CRM / phần mềm quản lý tòa nhà', { solution: 'lease', tier: 'enterprise' }),
    );
  $('btn-inside').onclick = () => {
    lookOut(u);
    toast(matchMedia('(pointer: coarse)').matches ? L('Chạm vào sàn để đi tới, vuốt để nhìn quanh.', 'Tap the floor to walk, swipe to look around.') : L('Bấm vào sàn để đi tới, kéo để nhìn quanh, lăn chuột để phóng gần.', 'Click the floor to walk, drag to look around, scroll to zoom.'), 'info', 3500);
  };
  $('dens')?.addEventListener('click', (e) => {
    const k = e.target.closest('[data-dens]')?.dataset.dens;
    if (!k) return;
    furnish?.close();
    state.custom.delete(u.id);
    if (k === 'need') state.needOn = true;
    else {
      state.needOn = false;
      state.density = k;
    }
    refreshExtras();
    setHash();
    renderUnit();
  });
  $('show-desks')?.addEventListener('change', (e) => {
    state.showDesks = e.target.checked;
    refreshExtras();
  });
  $('btn-link').onclick = () => copyUnitLink(u, state.custom.get(u.id));
  $('btn-furnish')?.addEventListener('click', openFurniture);
  $('btn-compare')?.addEventListener('click', () => {
    furnish?.close();
    openCompare(u);
  });
  $('lay-save')?.addEventListener('click', () => {
    const f = layoutFields(u, lay);
    const l = state.store.saveLayout({ unit: u.id, code: f.layout, text: f.layoutText, seats: fit.seats, by: state.role, partner: state.role === 'broker' ? state.me : state.ref || undefined });
    useLayout(u, l);
    toast(L(`Đã lưu ${l.name}.`, `${l.name} saved.`), 'ok');
  });
  host.querySelector('.lay-list')?.addEventListener('click', (e) => {
    const del = e.target.closest('[data-lay-del]')?.dataset.layDel;
    const use = e.target.closest('[data-lay]')?.dataset.lay;
    if (use) useLayout(u, saved.find((l) => l.id === use));
    if (del) {
      state.store.deleteLayout(del);
      if (state.custom.get(u.id)?.id === del) useLayout(u, null);
      else renderUnit();
    }
  });
  $('btn-lead').onclick = () => openLeadForm(u);
  $('btn-pdf').onclick = () => makeBrochure(u, 'pdf');
  $('btn-share').onclick = () => makeBrochure(u, 'image');
  money.wireUnit(host, u);
}

// ---------------------------------------------------------------- tenant lead form (stored by the simulated back end)
function openLeadForm(u, need = '') {
  const dlg = document.createElement('dialog');
  dlg.className = 'contact-dialog lead-dialog';
  const people = state.needOn ? state.need.people : '';
  const lay = state.custom.get(u.id);
  dlg.innerHTML = `
    <form class="contact-form">
      <div class="dialog-head">
        <div><h3>${L('Đặt lịch xem ô', 'Book a viewing:')} ${esc(u.id)}</h3>
        <p class="muted small">${fmt(u.area)} m² · ${L('tầng', 'floor')} ${u.floor} · ${esc(state.building.name)}</p></div>
        <button type="button" class="icon-btn" data-close aria-label="${L('Đóng', 'Close')}">✕</button>
      </div>
      <div class="grid-2">
        <label>${L('Họ tên', 'Name')}<input name="name" required autocomplete="name"></label>
        <label>${L('Công ty', 'Company')}<input name="company" autocomplete="organization"></label>
        <label>${L('Điện thoại', 'Phone')}<input name="phone" type="tel" required autocomplete="tel"></label>
        <label>Email<input name="email" type="email" autocomplete="email"></label>
        <label>${L('Số người', 'Headcount')}<input name="people" type="number" min="1" value="${people}"></label>
        <label>${L('Ngày muốn xem', 'Preferred date')}<input name="date" type="date" min="${todayIso()}"></label>
        <label>${L('Giờ xem', 'Time')}<select name="time"></select></label>
      </div>
      <label>${L('Nhu cầu khác', 'Notes')}<textarea name="need" rows="3" placeholder="${L('Phòng họp, thời gian dọn vào, ngân sách…', 'Meeting rooms, move-in date, budget…')}">${esc(need)}</textarea></label>
      ${lay ? `<label class="chk lay-attach"><input type="checkbox" name="lay" checked><span>${L('Gửi kèm bố trí', 'Attach layout')} <b>${esc(lay.name)}</b> (${getFit(u).seats} ${L('chỗ', 'seats')})</span></label>` : ''}
      <p class="muted small">${L('Bản demo: yêu cầu được lưu ngay trên trình duyệt này để mô phỏng việc gửi cho đội cho thuê (xem ở vai Chủ tòa). Bản thật gửi email / Zalo OA và lưu vào máy chủ của tòa nhà.', 'Demo: the request is stored in this browser to simulate delivery to the leasing team (see the landlord role). The real product sends e-mail / Zalo OA and stores it on the building’s server.')}</p>
      <div class="row gap-s end">
        <button type="button" class="btn btn-ghost" data-close>${L('Để sau', 'Later')}</button>
        <button type="submit" class="btn btn-primary">${L('Gửi yêu cầu', 'Send request')}</button>
      </div>
    </form>`;
  document.body.append(dlg);
  const close = () => {
    dlg.close();
    dlg.remove();
  };
  dlg.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  dlg.addEventListener('click', (e) => e.target === dlg && close());
  service.fillSlots(dlg, deskNow(), L('Chọn ngày trước, giờ để sau cũng được', 'Pick a date first; time is optional'));
  dlg.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const src = visitSource();
    if (f.date && f.time && !deskNow().slots(f.date).find((x) => x.time === f.time)?.free) return toast(L('Khung giờ này vừa hết chỗ, chọn giờ khác.', 'That time has just been taken.'), 'warn');
    const lead = state.store.addLead({
      unit: u.id,
      name: f.name,
      company: f.company,
      phone: f.phone,
      email: f.email,
      people: Number(f.people) || null,
      date: f.date,
      need: f.need || (state.needOn ? `${state.need.people} người, ${state.need.meeting} phòng họp${state.need.pantry ? ', pantry' : ''}` : ''),
      source: src,
      ...(partnerById(activeRef()) ? { partner: activeRef() } : {}),
      ...(f.lay && lay ? layoutFields(u, lay) : {}),
    });
    if (f.date && f.time) deskNow().addVisit({ unit: u.id, day: f.date, time: f.time, name: f.company || f.name, phone: f.phone, people: Number(f.people) || null, partner: partnerById(activeRef()) ? activeRef() : null, leadId: lead.id });
    close();
    toast(L('Đã gửi yêu cầu tới đội cho thuê (mô phỏng). Chuyển sang vai Chủ tòa để xem.', 'Request sent to the leasing team (simulated).'), 'ok', 4500);
    renderAll();
  });
  dlg.showModal();
}

// ---------------------------------------------------------------- brochure PDF and share image
async function makeBrochure(u, kind) {
  toast(L('Đang tạo…', 'Generating…'), 'info', 1500);
  try {
    const { brochurePdf, shareImage } = await import('./brochure.js');
    const settings = state.store.settings();
    const people = state.needOn && hasDesks(u) ? state.need.people : getFit(u).seats || Math.max(1, Math.round(u.area / (hasDesks(u) ? 8 : 30)));
    const { c, rows } = costRows(u, people);
    const p = partnerById(state.role === 'broker' ? state.me : activeRef());
    const contact = p?.type === 'broker' ? p : null;
    const data = {
      lang: state.lang,
      brand: { name: EMBED && params.get('brand') ? params.get('brand') : settings.brandName, color: EMBED && params.get('color') ? params.get('color') : settings.brandColor, hotline: contact ? [contact.name, contact.phone].filter(Boolean).join(' · ') : settings.hotline },
      building: { name: state.building.name },
      unit: u,
      plan: state.building.plans[u.key],
      units: floorUnits(u.floor),
      analysis: analysis(u),
      fit: hasDesks(u) ? getFit(u) : null,
      cost: { rows, total: c.total },
      snapshot: scene.snapshot(),
      link: canShare(state.bid) ? linkFor({ unit: u.id, src: 'pdf' }) : null, // printed, so kept short
      linkFull: canShare(state.bid) ? linkFor({ unit: u.id, ...linkFields(u, state.custom.get(u.id)), src: 'pdf' }) : null,
      statusLabels: Object.fromEntries(Object.keys(STATUS).map((k) => [k, stLabel(k)])),
      statusColors: Object.fromEntries(Object.entries(STATUS).map(([k, s]) => [k, s.color])),
      day: state.day,
    };
    const safe = u.id.replace(/[^\w.-]+/g, '-');
    if (kind === 'pdf') downloadBlob(await brochurePdf(data), `brochure-${safe}.pdf`);
    else downloadBlob(await shareImage(data), `chia-se-${safe}.jpg`);
  } catch (err) {
    console.error(err);
    toast(L('Không tạo được file.', 'Could not generate the file.'), 'error');
  }
}

// ---------------------------------------------------------------- landlord admin (simulated back end)
function embedLink(ref = null) {
  const s = state.store.settings();
  return `${location.origin}${location.pathname}?embed=1&lang=${s.lang}&brand=${encodeURIComponent(s.brandName)}&color=${encodeURIComponent(s.brandColor)}${ref ? `&ref=${ref}` : ''}${buildHash({ building: state.bid })}`;
}
const embedCode = (ref) => `<iframe src="${embedLink(ref)}" width="100%" height="680" style="border:0;border-radius:12px" allow="clipboard-write" loading="lazy" title="${esc(state.building.name)}"></iframe>`;
const ADMIN = { floor: '', leadFilter: '' };
function renderAdmin() {
  const host = $('p-admin');
  if (!host || !state.store) return;
  const st = state.store;
  const rep = st.report(30);
  const settings = st.settings();
  const units = [...state.units.values()].sort((a, b) => b.floor - a.floor || a.label.localeCompare(b.label));
  const floors = [...new Set(units.map((u) => u.floor))];
  const shown = ADMIN.floor ? units.filter((u) => u.floor === Number(ADMIN.floor)) : units.filter((u) => u.floor === floors[0]);
  const maxV = Math.max(1, ...rep.perDay.map((d) => d.views));
  const W = 300;
  const H = 90;
  const bw = W / rep.perDay.length;
  const bars = rep.perDay
    .map((d, i) => {
      const h = (d.views / maxV) * (H - 14);
      const dt = new Date(d.day);
      return `<rect x="${(i * bw + 1).toFixed(1)}" y="${(H - 12 - h).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" class="vbar"><title>${dt.getDate()}/${dt.getMonth() + 1}: ${d.views} lượt xem, ${d.leads} lead</title></rect>${d.leads ? `<circle cx="${(i * bw + bw / 2).toFixed(1)}" cy="${(H - 16 - h).toFixed(1)}" r="2.6" class="dot-lead"><title>${d.leads} lead</title></circle>` : ''}`;
    })
    .join('');
  const funnel = [
    ['Lượt xem ô', rep.views],
    ['Để lại thông tin', rep.leads],
    ['Hẹn / đã xem thực tế', rep.visits],
    ['Chốt thuê', rep.won],
  ];
  const fMax = Math.max(1, rep.views);
  const leads = st.leads();
  const embedUrl = embedLink();
  const code = embedCode();
  host.innerHTML = `
    <div class="notice small">Màn hình của <b>chủ tòa / đội cho thuê</b>. Bản demo lưu dữ liệu trên trình duyệt này để mô phỏng máy chủ; lịch sử 30 ngày ban đầu là <b>mô phỏng</b>. Bản thật có đăng nhập, phân quyền và nhiều người dùng.</div>
    <div class="block row gap-s wrap">
      <label class="small" style="flex:1;min-width:200px">Tòa nhà đang quản lý<select id="adm-bld">${registry.map((r) => `<option value="${r.id}" ${r.id === state.bid ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
    </div>
    <div class="block kpis">
      <div class="kpi"><b>${fmt(rep.views)}</b><span>Lượt xem ô · 30 ngày</span></div>
      <div class="kpi"><b>${fmt(rep.leads)}</b><span>Khách để lại thông tin</span></div>
      <div class="kpi"><b>${fmt(rep.visits)}</b><span>Hẹn / đã xem thực tế</span></div>
      <div class="kpi"><b>${fmt(rep.views ? (rep.leads / rep.views) * 100 : 0, 1)}%</b><span>Tỷ lệ xem → để lại thông tin</span></div>
    </div>
    ${ui.adminHTML()}
    <div class="block card-s">
      <div class="row between"><b>Lượt xem theo ngày</b><span class="small muted"><span class="lg-bar"></span> lượt xem <span class="lg-dot"></span> có lead</span></div>
      <svg viewBox="0 0 ${W} ${H}" class="adm-chart" role="img" aria-label="Lượt xem 30 ngày">${bars}<line x1="0" y1="${H - 12}" x2="${W}" y2="${H - 12}" class="axis"/><text x="0" y="${H - 1}" class="tick">${new Date(rep.perDay[0].day).toLocaleDateString('vi-VN')}</text><text x="${W}" y="${H - 1}" class="tick" text-anchor="end">hôm nay</text></svg>
      <div class="funnel">${funnel.map(([k, v]) => `<div class="fn-row"><span>${k}</span><div class="fn-bar"><i style="width:${Math.max(1.5, (v / fMax) * 100)}%"></i></div><b>${fmt(v)}</b></div>`).join('')}</div>
      <p class="small muted" style="margin:6px 0 0">Nguồn: ${Object.entries(rep.bySource)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${esc(SOURCES[k] || k)} ${fmt((v / Math.max(1, rep.views)) * 100)}%`)
        .join(' · ')}</p>
    </div>
    <div class="block">
      <h3>Ô được quan tâm nhiều nhất</h3>
      <div class="map-table"><table class="data-table"><thead><tr><th>Ô</th><th class="num">Lượt xem</th><th class="num">TB xem</th><th class="num">Lead</th><th>Trạng thái</th></tr></thead><tbody>
        ${rep.top
          .slice(0, 8)
          .map((r) => {
            const u = state.units.get(r.unit);
            return `<tr class="clickable" data-unit="${esc(r.unit)}"><td><b>${esc(r.unit)}</b></td><td class="num">${r.views}</td><td class="num">${r.views ? `${Math.round(r.secs / r.views)} s` : '–'}</td><td class="num">${r.leads}</td><td>${u ? `<span class="pill st-pill st-${u.status}">${STATUS[u.status].label}</span>` : ''}</td></tr>`;
          })
          .join('')}
      </tbody></table></div>
    </div>
    <div class="block">
      <div class="row between wrap gap-s"><h3 style="margin:0">Khách để lại thông tin (${leads.length})</h3><button class="btn btn-ghost btn-sm" id="adm-csv">⬇ Xuất CSV</button></div>
      <div class="adm-list" style="max-height:320px">
        ${leads
          .map((l) => [l, ui.leadExtra(l)])
          .map(
            ([l, x]) =>
              `<div class="adm-item"><div class="row between gap-s"><span><b>${esc(l.name)}</b>${l.sim ? '' : ' <span class="pill" style="--c:#2e7dd1">mới</span>'}</span><span class="small muted">${new Date(l.ts).toLocaleDateString('vi-VN')}</span></div>
              <div class="small muted">Ô <a href="#" data-unit="${esc(l.unit)}">${esc(l.unit)}</a> · ${esc([l.company, l.phone, l.people ? `${l.people} người` : '', l.need].filter(Boolean).join(' · '))}${l.date ? ` · muốn xem ${esc(l.date.split('-').reverse().join('/'))}` : ''}</div>
              ${x.lay}
              <div class="row between gap-s" style="margin-top:4px"><span class="small muted">${esc(SOURCES[l.source] || l.source)}${x.who ? ` · ${x.who}` : ''}</span>${['won', 'lost'].includes(l.status) || !state.units.has(l.unit) || state.units.get(l.unit).status === 'leased' ? '' : `<button class="btn btn-ghost btn-sm" data-quote="${esc(l.id)}">Báo giá</button>`}<select data-lead="${esc(l.id)}">${Object.entries(LEAD_STATUS)
                .map(([k, v]) => `<option value="${k}" ${k === l.status ? 'selected' : ''}>${v}</option>`)
                .join('')}</select></div></div>`,
          )
          .join('') || '<p class="muted small">Chưa có.</p>'}
      </div>
    </div>
    <div class="block">
      <div class="row between wrap gap-s"><h3 style="margin:0">Cập nhật trạng thái, giá</h3>
        <select id="adm-floor" style="width:auto">${floors.map((n) => `<option value="${n}" ${String(n) === String(ADMIN.floor || floors[0]) ? 'selected' : ''}>Tầng ${n}</option>`).join('')}</select></div>
      <p class="small muted" style="margin:6px 0">Sửa ở đây thì mô hình 3D, stacking plan và link chia sẻ đổi ngay.</p>
      <div class="adm-list adm-units" style="max-height:420px">
        ${shown
          .map(
            (u) => `<div class="adm-item" data-row="${esc(u.id)}">
            <div class="row between gap-s"><span><b>${esc(u.id)}</b> <span class="small muted">· ${fmt(u.area)} m²</span></span><select data-f="status" class="st-sel st-${u.status}">${Object.entries(STATUS)
              .map(([k, s]) => `<option value="${k}" ${k === u.status ? 'selected' : ''}>${s.label}</option>`)
              .join('')}</select></div>
            <div class="adm-grid">
              <label>Giá (nghìn đ/m²)<input data-f="price" type="number" step="5" min="0" value="${Math.round(u.price / 1000)}"></label>
              <label>Bàn giao<input data-f="ready" value="${esc(u.ready || '')}" placeholder="mm/yyyy"></label>
              <label class="full">Khách thuê<input data-f="tenant" value="${esc(u.tenant || '')}" placeholder="Tên khách thuê (ẩn khi chia sẻ)"></label>
              <label class="full">Link tour 360°<input data-f="tour" value="${esc(u.tour || '')}" placeholder="https://… (Matterport, Panoee)"></label>
            </div></div>`,
          )
          .join('')}
      </div>
    </div>
    <div class="block card-s">
      <b>Chia sẻ và nhúng vào website</b>
      <div class="form-grid" style="margin-top:8px">
        <label class="small full">Tên hiển thị<input id="adm-brand" value="${esc(settings.brandName)}"></label>
        <label class="small">Màu thương hiệu<input id="adm-color" type="color" value="${esc(settings.brandColor)}" style="height:34px;padding:2px"></label>
        <label class="small">Ngôn ngữ mặc định<select id="adm-lang"><option value="vi" ${settings.lang === 'vi' ? 'selected' : ''}>Tiếng Việt</option><option value="en" ${settings.lang === 'en' ? 'selected' : ''}>English</option></select></label>
        <label class="small full">Hotline<input id="adm-hot" value="${esc(settings.hotline)}"></label>
      </div>
      <label class="small chk" style="margin-top:8px"><input type="checkbox" id="adm-hide" ${settings.hideTenants ? 'checked' : ''}> Ẩn tên khách đang thuê khi chia sẻ ra ngoài</label>
      <label class="small" style="margin-top:8px">Mã nhúng (dán vào website của tòa nhà)<textarea id="adm-code" rows="3" readonly class="code-box">${esc(code)}</textarea></label>
      <div class="row gap-s wrap" style="margin-top:6px">
        <button class="btn btn-ghost btn-sm" id="adm-copy">📋 Sao chép mã nhúng</button>
        <a class="btn btn-ghost btn-sm" href="${esc(embedUrl)}" target="_blank" rel="noopener">↗ Xem thử bản nhúng</a>
        <a class="btn btn-ghost btn-sm" href="${esc(embedUrl.replace(/lang=\w+/, 'lang=en'))}" target="_blank" rel="noopener">↗ English</a>
      </div>
    </div>
    <div class="block row gap-s wrap">
      ${rep.hasSim ? '<button class="btn btn-ghost btn-sm" id="adm-clear">Xóa dữ liệu mô phỏng</button>' : ''}
      <button class="btn btn-ghost btn-sm" id="adm-reset">Đặt lại tòa này</button>
    </div>
    <div class="block locked-stack" id="adm-locked"><h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3></div>`;
  $('adm-locked').append(
    lockedButton('Máy chủ riêng, đăng nhập, phân quyền thật cho chủ tòa, môi giới, kênh', { solution: 'lease' }),
    lockedButton('Gửi lead tự động qua email, Zalo OA, báo cáo tuần', { solution: 'lease' }),
    lockedButton('Đồng bộ CRM / phần mềm quản lý tòa nhà, nhiều tòa', { solution: 'lease', tier: 'enterprise' }),
  );
  ui.wireAdmin(host);
  $('adm-bld').onchange = (e) => openBuilding(e.target.value);
  $('adm-floor').onchange = (e) => {
    ADMIN.floor = e.target.value;
    renderAdmin();
  };
  host.querySelectorAll('[data-quote]').forEach((b) => (b.onclick = () => {
    const l = leads.find((x) => x.id === b.dataset.quote);
    deals.openQuote({ unit: state.units.get(l.unit), lead: l });
  }));
  $('adm-csv').onclick = () => downloadBlob(leadsCsv(leads), `lead-${state.bid}.csv`, 'text/csv;charset=utf-8');
  host.querySelectorAll('select[data-lead]').forEach((s) =>
    s.addEventListener('change', () => {
      st.updateLead(s.dataset.lead, { status: s.value });
      renderAdmin();
    }),
  );
  host.querySelector('.adm-units').addEventListener('change', (e) => {
    const tr = e.target.closest('[data-row]');
    const f = e.target.dataset.f;
    if (!tr || !f) return;
    const u = state.units.get(tr.dataset.row);
    let v = e.target.value.trim();
    if (f === 'price') v = Math.max(0, Number(v) || 0) * 1000;
    if (f === 'tour' && v && !/^https:\/\//i.test(v)) {
      toast('Link tour cần bắt đầu bằng https://', 'warn');
      e.target.value = u.tour || '';
      return;
    }
    if (f === 'status' && v === 'leased' && u.ready) u.ready = null;
    st.setUnit(u.id, { [f]: f === 'ready' ? v || null : v, ...(f === 'status' ? { ready: u.ready } : {}) });
    st.applyTo(state.units);
    if (f === 'status') st.closeHoldFor(u.id, v);
    clearCaches();
    if (f === 'status') applyPaint();
    if (state.floor === u.floor) scene.setTiles(scene.current, floorUnits(u.floor), state.unit);
    renderOverview();
    renderUnit();
    if (f === 'status') renderAdmin();
    toast(`Đã lưu ô ${u.id}.`, 'ok', 1500);
  });
  const saveSettings = () => {
    st.setSettings({ brandName: $('adm-brand').value.trim() || 'Ban quản lý tòa nhà', brandColor: $('adm-color').value, lang: $('adm-lang').value, hotline: $('adm-hot').value.trim(), hideTenants: $('adm-hide').checked });
    renderAdmin();
    renderUnit();
  };
  ['adm-brand', 'adm-color', 'adm-lang', 'adm-hot', 'adm-hide'].forEach((id) => $(id).addEventListener('change', saveSettings));
  $('adm-copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast('Đã sao chép mã nhúng.', 'ok');
    } catch {
      $('adm-code').select();
    }
  };
  $('adm-clear')?.addEventListener('click', () => {
    st.clearSim();
    renderAdmin();
  });
  $('adm-reset').onclick = () => {
    if (!confirm('Xóa mọi chỉnh sửa, lead và lượt xem của tòa này trên trình duyệt?')) return;
    st.reset();
    const r = registry.find((x) => x.id === state.bid);
    if (r) r.building = null;
    openBuilding(state.bid);
  };
}

// ---------------------------------------------------------------- buildings made from the visitor's own drawings
const mine = createBuildings({
  state,
  registry,
  toast,
  esc,
  fmt,
  home: DEFAULT_BUILDING,
  make: makeBuilding,
  open: openBuilding,
  download: downloadBlob,
  render: () => renderAll(),
  show(b, id, floor) {
    const r = registry.find((x) => x.id === id);
    if (r) r.building = b;
    setBuilding(b, id);
    if (floor) goFloor(floor);
    setHash();
    showTab('pipe');
  },
});

// ---------------------------------------------------------------- drawing -> 3D pipeline
function renderPipeline() {
  const b = state.building;
  const keys = Object.keys(b.plans).filter((k) => !k.includes('@'));
  const plan = b.plans[state.planKey] || b.plans[keys[0]];
  const st = plan.stats;
  const floorsOf = (k) => b.floors.filter((f) => !f.podium && f.base === k).map((f) => f.n);
  const range = (k) => {
    const f = floorsOf(k);
    return f.length ? (f.length > 1 ? `tầng ${f[0]}–${f[f.length - 1]}` : `tầng ${f[0]}`) : '';
  };
  $('p-pipe').innerHTML = `
    ${mine.cards.banner()}
    <div class="block card-s">
      <b>Chỉ có ảnh chụp hay bản scan?</b>
      <p class="small muted" style="margin:4px 0 8px">Chụp tờ mặt bằng bằng điện thoại, hoặc dán ảnh chụp màn hình (Ctrl+V). Máy nắn thẳng ảnh, tìm tường, cửa, phòng rồi dựng 3D. Bạn chỉ cần biết chiều ngang thật của tòa nhà.</p>
      <div class="row gap-s wrap">
        <label class="btn btn-primary btn-sm" style="display:inline-flex">📷 Chụp hoặc chọn ảnh<input type="file" id="photo" accept="image/*" hidden></label>
        <button class="btn btn-ghost btn-sm" id="photo-demo">🧪 Thử ảnh chụp mẫu</button>
      </div>
      <p class="small muted" style="margin:6px 0 0">Đọc tốt khi tường ngang dọc vuông góc, tô đặc hoặc vẽ hai nét. Tường chéo, tường cong và vách vẽ một nét thì thêm bằng trình sửa 2D.</p>
    </div>
    <div class="block card-s pic-drop" id="drop">
      <b>Có file bản vẽ</b>
      <p class="small muted" style="margin:4px 0 8px">Nạp file <b>.dxf</b> hoặc <b>.pdf</b> mặt bằng một tầng (PDF scan sẽ được đọc như ảnh). File DWG thì mở AutoCAD và chọn Save As → DXF. File được đọc ngay trên trình duyệt, không gửi lên máy chủ.</p>
      <div class="row gap-s wrap">
        <label class="btn btn-ghost btn-sm" style="display:inline-flex">📂 Chọn file<input type="file" id="file" accept=".dxf,.pdf,image/*" hidden></label>
        <button class="btn btn-ghost btn-sm" id="messy">🧪 Thử DXF “thực tế” mẫu</button>
        <button class="btn btn-ghost btn-sm" id="messy-pdf">🧪 Thử PDF mẫu</button>
      </div>
      <p class="small muted" style="margin:6px 0 0">Bản vẽ mẫu tầng 7 (mô phỏng) vẽ kiểu hay gặp: mặt bằng chữ L gói trong block, xoay 12°, không khai báo đơn vị, tên lớp tiếng Việt, tường vẽ bằng hình chữ nhật lẫn nét đôi, vách kính một nét, cửa lật, cột tô hatch, có trục, kích thước, nội thất, khung tên. Bản PDF là cùng bản vẽ đó xuất ra PDF tỉ lệ 1:100, giữ lớp. <a href="${MESSY_URL}" download>Tải DXF</a> · <a href="${MESSY_PDF_URL}" download>Tải PDF</a></p>
      <div id="mapping"></div>
    </div>
    ${mine.cards.list()}
    ${mine.cards.floors()}
    <div class="block">
      <div class="row between wrap gap-s"><h3 style="margin:0">Kết quả nhận dạng</h3>
        ${keys.length > 1 ? `<div class="seg" id="plan-key">${keys.map((k) => `<button data-key="${k}" aria-pressed="${k === state.planKey}">Kiểu ${k}</button>`).join('')}</div>` : ''}
      </div>
      <p class="small muted" style="margin:6px 0">${b.sample ? `Bản vẽ mẫu kiểu ${esc(state.planKey)} (${range(state.planKey)}), file DXF tổng hợp, không phải bản vẽ của khách hàng.` : `Bản vẽ: ${esc(state.upload?.name || b.name)}`}${plan.edited ? ' · <b>đã sửa tay</b>' : ''}</p>
      <table class="kv">
        <tr><td>Đơn vị bản vẽ</td><td>${plan.scale === 0.001 ? 'mm' : plan.scale === 0.01 ? 'cm' : plan.scale === 1 ? 'm' : fmt(plan.scale, 4)} <span class="small muted">(${esc(plan.scaleSource)})</span></td></tr>
        <tr><td>Kích thước sàn</td><td>${fmt(plan.bbox.maxX - plan.bbox.minX, 1)} × ${fmt(plan.bbox.maxY - plan.bbox.minY, 1)} m${plan.footprint && !plan.footprint.leaked ? ` · đường bao ≈ ${fmt(plan.footprint.area)} m²` : ''}</td></tr>
        ${plan.deskew ? `<tr><td>Xoay thẳng</td><td>${fmt(plan.deskew, 1)}° (bản vẽ gốc bị xoay)</td></tr>` : ''}
        <tr><td>Nét tường → tường</td><td>${st.faces ? `${st.faces} nét → ` : ''}<b>${st.walls}</b> đoạn tường${st.singles ? ` + ${st.singles} tường 1 nét` : ''}</td></tr>
        <tr><td>Cửa đi / cửa sổ</td><td><b>${st.doors}</b> / <b>${st.windows}</b></td></tr>
        <tr><td>Cột / lõi</td><td>${st.columns} / ${st.cores}</td></tr>
        <tr><td>Ô cho thuê</td><td><b>${st.areas}</b> · ${plan.areas.map((a) => `${esc(a.name)}: ${fmt(a.area)} m²`).join(', ')}</td></tr>
        <tr><td>Hướng Bắc</td><td>${fmt(plan.north)}° so với trục dọc bản vẽ ${plan.northManual ? '(nhập tay)' : plan.northFound ? '(đọc từ mũi tên Bắc)' : '(không thấy mũi tên, tạm lấy 0°)'}</td></tr>
      </table>
      ${plan.warnings.length ? `<div class="notice warn small" style="margin-top:8px">${plan.warnings.map(esc).join('<br>')}</div>` : ''}
      <div class="row gap-s wrap" style="margin-top:10px">
        <button class="btn btn-primary btn-sm" id="btn-play">▶ Xem dựng 3D từ bản vẽ</button>
        <button class="btn btn-ghost btn-sm" id="btn-edit">✏️ Sửa nhận dạng (2D)</button>
        ${b.sample ? `<button class="btn btn-ghost btn-sm" id="dl-dxf">⬇ Tải DXF mẫu kiểu ${esc(state.planKey)}</button>` : ''}
      </div>
    </div>
    <details class="block pipe-how"><summary>Máy làm gì với bản vẽ?</summary>
    <ol class="pipe-steps">
      <li><b>Nạp bản vẽ</b><span>DXF từ AutoCAD (mm/cm/m), PDF, hoặc ảnh chụp, ảnh scan khi không còn file</span></li>
      <li><b>Gán lớp</b><span>Tự đoán theo tên lớp: tường, cửa, cửa sổ, cột, lõi, ranh giới ô. Ảnh không có lớp: máy nắn thẳng rồi hỏi một kích thước thật</span></li>
      <li><b>Nhận dạng</b><span>Ghép cặp nét song song thành tường, đặt cửa vào tường, đọc mũi tên Bắc</span></li>
      <li><b>Sửa tay nếu cần</b><span>Thêm, xóa tường, cửa, ô thuê; chỉnh hướng Bắc</span></li>
      <li><b>Dựng 3D và gắn dữ liệu</b><span>Đùn tường, khoét cửa; diện tích, hướng, nắng, trạng thái từng ô</span></li>
    </ol>
    </details>
    <div class="block locked-stack" id="pipe-locked"><h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3></div>`;
  $('pipe-locked').append(
    lockedButton('Đọc DWG trực tiếp, nhiều tầng trong một file', { solution: 'lease' }),
    lockedButton('Bản vẽ tay, tường cong, chữ trong ảnh: đọc bằng AI, có người kiểm tra', { solution: 'lease' }),
    lockedButton('Dựng hàng loạt cả danh mục tòa nhà (dịch vụ dựng dữ liệu)', { solution: 'lease', tier: 'enterprise' }),
  );
  $('plan-key')?.addEventListener('click', (e) => {
    const k = e.target.closest('[data-key]')?.dataset.key;
    if (!k) return;
    state.planKey = k;
    renderPipeline();
  });
  $('btn-play').onclick = () => {
    const f = b.floors.find((x) => !x.podium && x.base === state.planKey);
    if (state.floor == null || scene.current?.base !== state.planKey) goFloor(f.n);
    state.overlay = false;
    renderToolbar();
    toast('Bản vẽ 2D gốc → tường được đùn lên 3 m, cửa và kính được khoét theo ký hiệu.', 'info', 3500);
    scene.playExtrude();
  };
  $('btn-edit').onclick = () => editPlan(state.planKey in b.plans ? state.planKey : keys[0]);
  $('dl-dxf')?.addEventListener('click', () => downloadBlob(sampleDxf(state.planKey), `mat-bang-kieu-${state.planKey}-mo-phong.dxf`, 'application/dxf'));
  $('file').addEventListener('change', onFile);
  $('photo').addEventListener('change', onFile);
  $('photo-demo').addEventListener('click', loadPhotoSample);
  const drop = $('drop');
  for (const t of ['dragover', 'dragleave', 'drop'])
    drop.addEventListener(t, (e) => {
      e.preventDefault();
      drop.classList.toggle('on', t === 'dragover');
      if (t === 'drop' && e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
    });
  $('messy').addEventListener('click', () => openBuilding('t7').then(() => showTab('pipe')));
  $('messy-pdf').addEventListener('click', loadMessyPdf);
  mine.wire($('p-pipe'));
  if (state.upload) renderMapping();
}

// manual correction: the edited plan replaces the recognised one; units keep status / price by id
async function editPlan(key) {
  try {
    const { openEditor } = await import('./editor.js');
    const b = state.building;
    openEditor({
      host: document.querySelector('.stage'),
      plan: b.plans[key],
      title: `${b.name} · mặt bằng kiểu ${key}`,
      onApply: (plan) => {
        const plans = Object.fromEntries(Object.entries({ ...b.plans, [key]: plan }).filter(([k]) => !k.includes('@')));
        const nb = makeBuilding({ name: b.name, plans, floors: b.floors, sample: b.sample, keep: b.units, fixed: b.fixed, demoFloor: b.demoFloor, layouts: b.layouts });
        const r = registry.find((x) => x.id === state.bid);
        if (r) r.building = nb;
        if (mine.mine()) mine.save(nb, state.bid);
        const floor = state.floor;
        setBuilding(nb, state.bid);
        const f = nb.floors.find((x) => !x.podium && (x.n === floor || x.base === key));
        if (f) goFloor(f.n);
        showTab('pipe');
        toast(`Đã áp dụng: ${plan.stats.walls + plan.stats.singles} đoạn tường, ${plan.stats.doors} cửa, ${plan.stats.windows} cửa sổ, ${plan.areas.length} ô.`, 'ok', 4000);
      },
      onClose: () => {},
    });
  } catch (err) {
    console.error(err);
    toast('Không mở được trình sửa.', 'error');
  }
}

// ---------------------------------------------------------------- upload (DXF or vector PDF)
async function loadMessyPdf() {
  try {
    const buf = await (await fetch(MESSY_PDF_URL)).arrayBuffer();
    // PDF export loses the north-arrow block, so the sample's arrow angle (12°) is pre-filled as a user would type it
    if (!(await openPdf(buf, 'mat-bang-tang-7-mo-phong.pdf', { north: 12 }))) return;
    state.upload.sample = true;
    renderMapping();
    showTab('pipe');
    toast(`PDF có ${state.upload.layers.length} lớp (giữ từ AutoCAD). Kiểm tra bảng gán lớp, tỉ lệ 1:100, rồi bấm “Dựng 3D”.`, 'ok', 5000);
    document.getElementById('mapping')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    console.error(err);
    toast('Không đọc được PDF mẫu.', 'error');
  }
}

// PDF coordinates become real-world mm through the drawing ratio (1:100 by default); door/window symbol
// detection works in real units, so a different ratio re-reads the page
async function openPdf(buf, name, { ratio = 100, north = null } = {}) {
  const { loadPdfjs, pdfToDoc } = await import('./pdfimport.js');
  const pdfjs = await loadPdfjs();
  const bytes = new Uint8Array(buf);
  const { doc, info } = await pdfToDoc(pdfjs, bytes, { ratio });
  const layers = layerSummary(doc);
  // a scan: the page is one picture with next to no lines
  if (!layers.length || (info.images && doc.entities.length < 40)) {
    toast('PDF này là bản scan, đọc như ảnh.', 'info', 4000);
    await openPicture(await pdfPicture(pdfjs, bytes), name);
    return false;
  }
  state.upload = { name, doc, layers, pdf: true, info, bytes, ratio, north };
  return true;
}

function openDxfText(text, name) {
  const doc = parseDxf(text);
  const layers = layerSummary(doc);
  if (!layers.length) {
    toast('File không có đối tượng hình học nào ở phần ENTITIES.', 'warn');
    return false;
  }
  state.upload = { name, text, doc, layers };
  return true;
}

async function pdfPicture(pdfjs, bytes) {
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const page = await (await task.promise).getPage(1);
  const one = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: 3000 / Math.max(one.width, one.height) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport, background: '#fff' }).promise;
  task.destroy();
  return canvas;
}

// ---------------------------------------------------------------- photo or scan of a plan
let photo = null;
async function openPicture(src, name, preset = {}) {
  const { openPhoto, toCanvas } = await import('./photo.js');
  const canvas = await toCanvas(src);
  if (Math.min(canvas.width, canvas.height) < 200) return toast('Ảnh quá nhỏ để đọc.', 'warn');
  photo?.close();
  photo = openPhoto({
    host: document.querySelector('.stage'),
    canvas,
    name,
    ...preset,
    only: mine.targetText(),
    onClose: () => (photo = null),
    onBuild: async (plan, { floors, edit }) => {
      photo = null;
      state.upload = null;
      const key = buildPlan(plan, name, floors, { sample: !!preset.sample });
      if (edit) return editPlan(key);
      state.overlay = false;
      renderToolbar();
      setTimeout(() => scene.playExtrude(), 700);
    },
  });
}

async function loadPhotoSample() {
  try {
    const r = await fetch(PHOTO_URL);
    if (!r.ok) throw new Error(r.status);
    await openPicture(await r.blob(), 'Ảnh chụp mẫu tầng 3 (mô phỏng)', { width: 36, north: 20, floors: 9, sample: true });
  } catch (err) {
    console.error(err);
    toast('Không mở được ảnh mẫu.', 'error');
  }
}

document.addEventListener('paste', (e) => {
  if (EMBED || state.role !== 'owner' || photo || document.querySelector('.led, dialog[open]')) return;
  const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/'));
  if (f) openFile(new File([f], 'Ảnh dán.png', { type: f.type }));
});

function onFile(e) {
  const f = e.target.files[0];
  e.target.value = ''; // the same file can be chosen again
  if (f) openFile(f);
}

async function openFile(f) {
  if (isBuildingFile(f.name)) return mine.openFile(f);
  if (f.size > 40 * 1048576) return toast('File vượt 40 MB của bản demo.', 'warn');
  try {
    // by name first: some systems call a DXF "image/vnd.dxf"
    const drawing = /\.(dxf|dwg|pdf)$/i.test(f.name);
    if (!drawing && (f.type.startsWith('image/') || /\.(jpe?g|png|webp|bmp|gif|heic|heif)$/i.test(f.name))) return await openPicture(f, f.name);
    if (/\.pdf$/i.test(f.name)) {
      if (!(await openPdf(await f.arrayBuffer(), f.name))) return;
    } else if (/\.dxf$/i.test(f.name)) {
      const text = await f.text();
      if (!/SECTION/.test(text.slice(0, 2000)) && !/ENTITIES/.test(text)) return toast('Không phải file DXF dạng ASCII (DXF nhị phân chưa hỗ trợ).', 'error');
      if (!openDxfText(text, f.name)) return;
    } else return toast('Bản demo đọc DXF, PDF hoặc ảnh. Với DWG, hãy Save As → DXF trong AutoCAD.', 'warn', 5000);
    renderMapping();
    toast(`Đọc được ${state.upload.layers.length} lớp. Kiểm tra bảng gán lớp rồi bấm “Dựng 3D”.`, 'ok', 4000);
  } catch (err) {
    console.error(err);
    toast('Không đọc được file này.', 'error');
  }
}

function renderMapping() {
  const up = state.upload;
  const counts = (l) =>
    ['LINE', 'POLY', 'INSERT', 'TEXT', 'ARC', 'CIRCLE']
      .filter((k) => l[k])
      .map((k) => `${l[k]} ${{ LINE: 'nét', POLY: 'đa tuyến', INSERT: 'block', TEXT: 'chữ', ARC: 'cung', CIRCLE: 'tròn' }[k]}`)
      .join(', ');
  $('mapping').innerHTML = `
    <div style="margin-top:10px"><b class="small">${esc(up.name)}</b> · ${up.layers.length} lớp${up.pdf ? ` · PDF ${up.info?.ocg ? 'có lớp (OCG)' : 'không có lớp, nhóm theo nét'}${up.info?.paperMm ? ` · khổ ${fmt(up.info.paperMm[0])}×${fmt(up.info.paperMm[1])} mm` : ''}` : ''}</div>
    <div class="map-table"><table class="data-table"><thead><tr><th>Lớp</th><th>Nội dung</th><th>Vai trò</th></tr></thead><tbody>
      ${up.layers
        .map(
          (l, i) =>
            `<tr><td>${esc(l.name)}</td><td class="small muted">${esc(counts(l))}</td><td><select data-layer="${i}">${KINDS.map(([k, n]) => `<option value="${k}" ${k === l.kind ? 'selected' : ''}>${n}</option>`).join('')}</select></td></tr>`,
        )
        .join('')}
    </tbody></table></div>
    <div class="form-grid" style="margin-top:8px">
      ${mine.targetText() ? `<label class="small">Dùng cho<input value="${mine.targetText()}" disabled></label>` : `<label class="small">Số tầng<input type="number" id="up-floors" min="1" max="40" value="${up.again?.id === state.bid ? state.building.floors.length : 12}"></label>`}
      ${
        up.pdf
          ? '<label class="small">Tỉ lệ bản vẽ 1:<input type="number" id="up-ratio" min="1" max="2000" value="100"></label>'
          : '<label class="small">Đơn vị<select id="up-scale"><option value="">Tự nhận</option><option value="0.001">mm</option><option value="0.01">cm</option><option value="1">m</option></select></label>'
      }
      <label class="small">Hướng Bắc (°)<input type="number" id="up-north" min="-360" max="360" placeholder="tự đọc" value="${up.north ?? ''}"></label>
    </div>
    ${up.pdf ? `<p class="small muted" style="margin:6px 0 0">PDF không giữ được block mũi tên Bắc nên cần nhập góc lệch của mũi tên so với trục dọc bản vẽ${up.north != null ? ` (bản vẽ mẫu: ${up.north}°)` : ''}.</p>` : ''}
    <button class="btn btn-primary btn-sm" id="up-build" style="margin-top:8px">Dựng 3D từ bản vẽ này</button>`;
  $('mapping').querySelectorAll('select[data-layer]').forEach((s) => s.addEventListener('change', () => (up.layers[Number(s.dataset.layer)].kind = s.value)));
  $('up-build').onclick = () =>
    buildFromUpload({
      ratio: up.pdf ? Number($('up-ratio').value) || 100 : undefined,
      scale: up.pdf ? undefined : Number($('up-scale').value) || undefined,
      north: $('up-north').value === '' ? undefined : Number($('up-north').value),
      floors: Number($('up-floors')?.value) || 12,
    });
}

async function buildFromUpload({ scale, ratio, north, floors: nFloors = 12 }) {
  const up = state.upload;
  const mapping = Object.fromEntries(up.layers.map((l) => [l.name, l.kind]));
  let plan;
  try {
    if (up.pdf && ratio && ratio !== up.ratio) {
      const { loadPdfjs, pdfToDoc } = await import('./pdfimport.js');
      up.doc = (await pdfToDoc(await loadPdfjs(), up.bytes, { ratio })).doc;
      up.ratio = ratio;
    }
    let doc = up.doc;
    if (up.pdf) {
      const { symbolizeOpenings } = await import('./pdfimport.js');
      doc = symbolizeOpenings(doc, mapping);
    }
    plan = recognizePlan(doc, mapping, { scale, north });
  } catch (err) {
    console.error(err);
    return toast('Lỗi khi nhận dạng bản vẽ.', 'error');
  }
  if (!plan.walls.length) return toast('Không tìm thấy tường. Hãy gán đúng lớp tường rồi thử lại.', 'warn', 5000);
  const span = Math.max(plan.bbox.maxX - plan.bbox.minX, plan.bbox.maxY - plan.bbox.minY);
  if (span > 400 || span < 3) toast(`Sàn rộng ${fmt(span)} m, có thể sai đơn vị hoặc tỉ lệ. Thử chọn lại.`, 'warn', 5000);
  up.again = { key: buildPlan(plan, up.name, nFloors, { sample: up.sample, again: up.again }), id: state.bid };
}

// a plan from a file or a picture becomes a building, or the plan of some floors of the open one; returns its key
function buildPlan(plan, name, nFloors, how) {
  const key = mine.build(plan, name, nFloors, how);
  toast(`Đã dựng: ${plan.stats.walls + plan.stats.singles} đoạn tường, ${plan.stats.doors} cửa, ${plan.stats.windows} cửa sổ, ${plan.areas.length} ô.`, 'ok', 4500);
  return key;
}

// ---------------------------------------------------------------- toolbar
$('mode').addEventListener('click', (e) => {
  const m = e.target.closest('[data-mode]')?.dataset.mode;
  if (m === 'building') goBuilding();
  if (m === 'floor') goFloor(state.floor ?? (state.unit ? state.units.get(state.unit).floor : state.building.demoFloor ?? state.building.floors.find((f) => !f.podium).n));
});
$('floor-sel').addEventListener('change', (e) => (e.target.value ? goFloor(Number(e.target.value)) : goBuilding()));
const stepFloor = (d) => {
  const office = state.building.floors.filter((f) => !f.podium).map((f) => f.n);
  const i = state.floor == null ? (d > 0 ? -1 : office.length) : office.indexOf(state.floor);
  const n = office[Math.max(0, Math.min(office.length - 1, i + d))];
  goFloor(n, { fly: state.floor == null });
};
$('floor-up').addEventListener('click', () => stepFloor(1));
$('floor-down').addEventListener('click', () => stepFloor(-1));
$('btn-2d').addEventListener('click', () => {
  state.overlay = !state.overlay;
  scene.setOverlay2D(state.overlay);
  renderToolbar();
});
$('btn-extrude').addEventListener('click', () => {
  state.overlay = false;
  renderToolbar();
  scene.playExtrude();
});
$('btn-sunmap').addEventListener('click', () => {
  state.sunMapOn = !state.sunMapOn;
  refreshExtras();
  renderToolbar();
  if (state.sunMapOn) toast(L('Màu trên sàn: số giờ nắng chiếu trực tiếp trong ngày đang chọn, ở độ cao mặt bàn.', 'Floor colour: hours of direct sun on the chosen day, at desk height.'), 'info', 4000);
});

// animate the clock through a day; resolves when finished or stopped
function playDay({ from = 6, to = 18, ms = 11000 } = {}) {
  state.playing = true;
  renderToolbar();
  const t0 = performance.now();
  const h0 = state.hour < to - 0.5 ? Math.max(from, state.hour) : from;
  return new Promise((resolve) => {
    const tick = (t) => {
      if (!state.playing) return resolve(false);
      const k = Math.min(1, (t - t0) / (ms * ((to - h0) / (to - from))));
      state.hour = h0 + (to - h0) * k;
      $('hour').value = String(state.hour);
      applySun();
      if (k < 1) requestAnimationFrame(tick);
      else {
        state.playing = false;
        renderToolbar();
        resolve(true);
      }
    };
    requestAnimationFrame(tick);
  });
}
$('play-day').addEventListener('click', () => {
  if (state.playing) {
    state.playing = false;
    renderToolbar();
  } else playDay();
});

// ---------------------------------------------------------------- guided tour (for sales presentations)
const caption = (text) => {
  $('caption').hidden = !text;
  if (text) $('caption').innerHTML = text;
};
function stopTour() {
  if (!state.tour) return;
  state.tour.alive = false;
  state.playing = false;
  scene.controls.autoRotate = false;
  caption(null);
  document.body.classList.remove('touring');
  const back = state.tour.role;
  if (state.tour.furnishing) furnish?.close('cancel'); // the tour's layout is a demonstration, not saved
  state.tour = null;
  if (back && back !== state.role) tourRole(back);
  renderToolbar();
}
// show another role's screen during the tour; the visitor's own role comes back afterwards
function tourRole(role) {
  state.role = role;
  applyRole();
  applyPaint();
  renderAll();
  if (!tabAllowed(activeTab)) showTab(state.unit ? 'unit' : 'overview');
}
scene.onInteract = stopTour;
document.addEventListener('keydown', (e) => e.key === 'Escape' && stopTour());

async function runTour() {
  furnish?.close();
  const T = { alive: true, role: state.role, furnishing: false };
  state.tour = T;
  document.body.classList.add('touring');
  renderToolbar();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const step = async (text, ms) => {
    if (!T.alive) throw new Error('stop');
    caption(text);
    await wait(ms);
    if (!T.alive) throw new Error('stop');
  };
  try {
    state.sunMapOn = false;
    state.needOn = false;
    state.hour = 15;
    $('hour').value = '15';
    goBuilding();
    showTab('overview');
    scene.controls.autoRotate = true;
    await step(`<b>${esc(state.building.name)}</b><span>${L('Mặt bằng từng tầng được dựng tự động từ bản vẽ 2D (DXF/PDF), không cần mô hình BIM. Nhà xung quanh lấy từ OpenStreetMap.', 'Every floor is built automatically from 2D drawings (DXF/PDF), no BIM model needed. Surroundings come from OpenStreetMap.')}</span>`, 5000);
    scene.controls.autoRotate = false;
    const home = [...state.units.values()].find((u) => u.floor === state.building.demoFloor && signOf(u));
    if (home) {
      goFloor(home.floor);
      await step(`<b>${L(`Tầng ${home.floor}: ${esc(signOf(home))} thuê trọn tầng`, `Floor ${home.floor}: ${esc(signOf(home))} rents the whole floor`)}</b><span>${fmt(home.area)} m² · ${getFit(home).seats} ${L('chỗ ngồi. Hợp đồng và bố trí nội thất là mô phỏng.', 'seats. Contract and furniture are simulated.')}</span>`, 5500);
      goBuilding();
    }
    // tenant brief -> matching units
    state.need = { ...state.need, people: 30, meeting: 1, pantry: true, budget: 0, facing: '' };
    renderOverview();
    runNeedSearch();
    await step(`<b>${L('Khách cần chỗ cho 30 người, 1 phòng họp, pantry', 'A tenant needs 30 desks, a meeting room and a pantry')}</b><span>${L('Hệ thống xếp thử mặt bằng cho mọi ô trống; tầng có ô phù hợp sáng lên.', 'Every vacant unit is test-fitted; floors with a match light up.')}</span>`, 4200);
    const best = (state.needResults || []).find((r) => r.fits) || (state.needResults || [])[0];
    const target = best ? best.u : [...state.units.values()][0];
    goFloor(target.floor);
    await step(`<b>${L('Tầng', 'Floor')} ${target.floor}</b><span>${L('Các tầng phía trên được bóc ra; tường, cửa, cửa sổ, cột, lõi đúng như bản vẽ.', 'Upper floors peel away; walls, doors, windows, columns and core follow the drawing.')}</span>`, 4000);
    state.needOn = true;
    selectUnit(target.id);
    const fit = getFit(target);
    const a = analysis(target);
    const cost = leaseCost(target, { people: state.need.people, tariff: tariffNow() });
    await step(`<b>${L('Ô', 'Unit')} ${esc(target.id)} · ${fmt(target.area)} m²${hasDesks(target) ? ` · ${fit.seats} ${L('chỗ', 'desks')}` : ` · ${useLabel(target.use, state.lang)}`}${fit.rooms.length ? ` + ${fit.rooms.length} ${L('phòng', 'rooms')}` : ''}</b><span>${L('Nhìn về', 'Looks')} ${esc(a.facing.map(([d]) => cmp(d)).join(', ') || '—')} · ≈ ${fmtMoney(cost.total)}/${L('tháng gồm phí, VAT', 'month all-in')}.</span>`, 5000);
    // furniture: blocks find their own place, desks underneath make way
    await openFurniture();
    if (!T.alive) throw new Error('stop');
    if (furnish) {
      T.furnishing = true;
      await step(`<b>${L('Khách và môi giới tự kê thử nội thất', 'Tenants and brokers try their own layout')}</b><span>${L('Kéo thả bàn, phòng họp, pantry ngay trên mặt bằng; số chỗ và chỗ đặt sai được tính lại tức thì.', 'Drag desks, meeting rooms and a pantry onto the floor; seats and conflicts update at once.')}</span>`, 2600);
      for (const k of ['reception', 'sofa', 'phone']) {
        furnish?.add(k);
        await wait(1100);
        if (!T.alive) throw new Error('stop');
      }
      await wait(1200);
      if (!T.alive) throw new Error('stop');
      furnish?.close('cancel');
      T.furnishing = false;
    }
    state.sunMapOn = true;
    refreshExtras();
    renderToolbar();
    caption(`<b>${L('Nắng trong một ngày', 'Sunlight through the day')}</b><span>${L('Màu trên sàn là số giờ nắng trực tiếp tại từng chỗ ngồi, đã tính bóng của nhà lân cận.', 'Floor colour = hours of direct sun per desk, including shade from neighbouring buildings.')}</span>`);
    state.hour = 7;
    if (!(await playDay({ from: 7, to: 17.5, ms: 9000 })) || !T.alive) throw new Error('stop');
    state.sunMapOn = false;
    refreshExtras();
    renderToolbar();
    lookOut(target);
    await step(`<b>${L('Bước vào trong ô', 'Step inside')}</b><span>${L('Bấm vào sàn để đi, nhìn quanh như đang ở đó. Trần, đèn, mặt sàn là minh họa.', 'Click the floor to walk and look around as if you were there. Ceiling, lamps and finishes are illustrative.')}</span>`, 2600);
    scene.walkAhead(5);
    await step(`<b>${L('Đi tới cửa sổ', 'Walk up to the window')}</b><span>${L('Khách xem trước không gian, hướng nhìn và ánh sáng trước khi đi xem thực tế.', 'Tenants preview space, outlook and light before a site visit.')}</span>`, 4000);
    showTab('unit');
    await step(`<b>${L('Gửi brochure PDF qua Zalo, khách đặt lịch xem ngay trên trang', 'Send a PDF brochure, tenants book a viewing on the page')}</b><span>${L('Mỗi ô có link riêng, ảnh chia sẻ và chi phí đầy đủ.', 'Every unit has its own link, share image and full cost.')}</span>`, 4500);
    // visitors who came by a broker's link do not get to see the broker's or the landlord's side
    if (!EMBED && T.role !== 'tenant') {
      tourRole('broker');
      showTab('broker');
      await step(`<b>${L('Môi giới có bàn làm việc riêng', 'Brokers get their own desk')}</b><span>${L('Link mang mã của họ, đăng ký khách để được bảo vệ, xin giữ chỗ, gửi bộ đề xuất (mô phỏng).', 'Links carry their code, clients are registered and protected, units can be put on hold (simulated).')}</span>`, 5000);
      tourRole('owner');
      goBuilding();
      showTab('money');
      await step('<b>Chủ tòa thấy tiền ngay trên mô hình</b><span>Mỗi khối tô theo ngày hết hợp đồng, đỏ là ô đang trống. Hệ thống xếp sẵn việc nên làm trước (số liệu mô phỏng).</span>', 6000);
      const big = home && signOf(home) ? home : money.showcase();
      if (big) {
        money.openPlan(big.id, 'split');
        const { best } = money.compare(big);
        await step(`<b>${signOf(big) ? `Nếu ${esc(signOf(big))} trả lại cả tầng ${big.floor}, ${fmt(big.area)} m², thì sao?` : `Ô ${esc(big.id)} rộng ${fmt(big.area)} m²: chờ, giảm giá hay chia nhỏ?`}</b><span>Vách, cửa, chỗ ngồi của từng ô mới hiện ngay trên 3D. So bằng tiền sau 3 năm, máy đề xuất: <b>${esc(best.name.charAt(0).toLowerCase() + best.name.slice(1))}</b>.</span>`, 7000);
        money.closePreview();
      }
      showTab('deals');
      await step('<b>Báo giá, trả giá, duyệt và ký ở một chỗ</b><span>Hệ thống gợi ý cách trả lời khách có giá trị tương đương; ký xong thì dòng tiền và mô hình đổi theo.</span>', 5500);
      showTab('admin');
      await step('<b>Chủ tòa biết khách nào quan tâm ô nào</b><span>Lượt xem, thời gian xem, lead và tỷ lệ chuyển đổi; sửa giá, trạng thái là mô hình đổi ngay.</span>', 4500);
    }
    state.hour = 18.6;
    $('hour').value = String(state.hour);
    goBuilding();
    scene.controls.autoRotate = true;
    await step(`<b>${L('Nhúng vào website tòa nhà, tiếng Việt và tiếng Anh', 'Embed on the building website, in Vietnamese and English')}</b><span>${L('Từ bản vẽ có sẵn đến link 3D cho từng ô trong vài ngày.', 'From existing drawings to a 3D link per unit in days.')}</span>`, 5500);
  } catch {
    /* stopped by the user */
  } finally {
    if (state.tour === T) stopTour();
  }
}
$('btn-tour').addEventListener('click', () => (state.tour ? stopTour() : runTour()));

$('btn-fit').addEventListener('click', () => (state.floor == null ? scene.fitBuilding() : scene.fitFloor()));
$('day').value = state.day;
$('day').addEventListener('change', (e) => {
  state.day = e.target.value || todayIso();
  applySun();
  refreshExtras();
  renderUnit();
});
$('hour').value = String(state.hour);
$('hour').addEventListener('input', (e) => {
  state.playing = false;
  state.hour = Number(e.target.value);
  applySun();
});
function renderLegend() {
  const own = state.role === 'owner' && !EMBED;
  const seg = own ? `<div class="seg legend-seg"><button data-paint="0" aria-pressed="${!state.paint}">Trạng thái</button><button data-paint="1" aria-pressed="${state.paint}">Hợp đồng</button></div>` : '';
  if (state.paint)
    return ($('legend').innerHTML = `${seg}${EXPIRY.map((e) => `<div class="legend-row"><span class="dot" style="background:${e.color};margin:0"></span>${e.label}</div>`).join('')}<div class="small muted" style="margin-top:6px">Hợp đồng là mô phỏng</div>`);
  $('legend').innerHTML = seg + `<div class="small" style="font-weight:700;margin-bottom:4px">${L('Trạng thái ô', 'Unit status')}</div>${Object.keys(STATUS)
    .map((k) => `<div class="legend-row"><span class="dot" style="background:${STATUS[k].color};margin:0"></span>${stLabel(k)}</div>`)
    .join('')}<div class="small muted" style="margin-top:6px">${L('Dữ liệu cho thuê là mô phỏng', 'Leasing data are simulated')}</div>`;
}
$('legend').addEventListener('click', (e) => {
  const v = e.target.closest('[data-paint]')?.dataset.paint;
  if (v == null) return;
  state.paintPinned = v === '1';
  if (v === '1' && state.needResults) showTab('money');
  if (v === '0' && activeTab === 'money') showTab('overview');
  applyPaint();
  renderOverview();
});
$('pkg').innerHTML = packagePanelHTML('lease');
document.querySelector('.side').addEventListener('click', (e) => {
  if (ui.onClick(e) || money.onClick(e) || deals.onClick(e) || service.onClick(e) || explore.onClick(e)) return;
  const nu = e.target.closest('[data-need-unit]');
  if (nu) {
    state.needOn = true;
    state.custom.delete(nu.dataset.needUnit);
    return selectUnit(nu.dataset.needUnit, { fly: true });
  }
  const u = e.target.closest('[data-unit]');
  const fl = e.target.closest('[data-floor]');
  if (u) {
    e.preventDefault();
    selectUnit(u.dataset.unit, { fly: true });
  } else if (fl) goFloor(Number(fl.dataset.floor));
});

document.querySelector('.side').addEventListener('submit', (e) => service.onSubmit(e));
document.querySelector('.side').addEventListener('change', (e) => service.onChange(e));

// ---------------------------------------------------------------- language switch (static labels carry data-en)
function applyLang(lang) {
  state.lang = lang;
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-en]').forEach((el) => {
    if (!el.dataset.vi) el.dataset.vi = el.textContent;
    el.textContent = lang === 'en' ? el.dataset.en : el.dataset.vi;
  });
  $('lang').textContent = lang === 'en' ? 'VI' : 'EN';
  $('lang').title = lang === 'en' ? 'Tiếng Việt' : 'English';
  explore.drawTray();
  if (!state.building) return;
  renderLegend();
  renderInfo();
  $('floor-sel').querySelectorAll('option').forEach((o) => (o.textContent = o.value ? `${floorText(Number(o.value), lang)}${floorOf(Number(o.value))?.use ? ` · ${useLabel(floorOf(Number(o.value)).use, lang)}` : ''}` : L('Toàn tòa', 'Whole building')));
  renderAll();
  applySun();
  updateSiteLine();
}
$('lang').addEventListener('click', () => applyLang(state.lang === 'en' ? 'vi' : 'en'));

// ---------------------------------------------------------------- embed (white-label) mode
if (EMBED) {
  document.body.classList.add('embed');
  const st = createStore('settings-only').settings();
  const brand = params.get('brand') || st.brandName;
  const color = /^#[0-9a-f]{6}$/i.test(params.get('color') || '') ? params.get('color') : st.brandColor;
  document.documentElement.style.setProperty('--brand', color);
  document.documentElement.style.setProperty('--embed-brand', color);
  const bar = document.createElement('div');
  bar.className = 'brand-bar';
  bar.innerHTML = `<b>${esc(brand)}</b><span>${esc(st.hotline)}</span>`;
  document.querySelector('.side-head').prepend(bar);
  const foot = document.createElement('div');
  foot.className = 'embed-foot small muted';
  foot.innerHTML = `3D: GeoGIS Solution Lab · <a href="${location.pathname}" target="_blank" rel="noopener">${'Leasing Twin'}</a>`;
  document.querySelector('.side').append(foot);
}

// ---------------------------------------------------------------- opening a link
// A link names its building, unit, layout or proposal; anything unknown falls back to the sample building.
async function openFromHash(a) {
  const before = JSON.stringify(state.linkOps);
  state.linkOps = a.floors && state.role === 'tenant' ? decodeOps(a.floors) : null;
  state.offer = a.deal && a.unit && a.offer ? { id: a.deal, unit: a.unit, code: a.offer } : null;
  const known = registry.some((r) => r.id === a.building);
  if (state.bid !== (known ? a.building : DEFAULT_BUILDING)) {
    const r = registry.find((x) => x.id === (known ? a.building : DEFAULT_BUILDING));
    r.building ||= await r.make();
    setBuilding(r.building, r.id);
  } else if (before !== JSON.stringify(state.linkOps)) redrawFloors(syncFloors());
  const asked = a.unit || a.set.length;
  if (!known && a.building.startsWith('up:')) toast(L('Tòa nhà này chỉ có trên trình duyệt đã dựng nó. Nhờ người gửi xuất file tòa nhà rồi mở ở tab Bản vẽ.', 'This building only exists in the browser that made it.'), 'warn', 7000);
  if (a.set.length) {
    state.proposal = a.set.filter((x) => state.units.has(x.unit));
    renderOverview();
  }
  if (a.unit && (state.units.has(a.unit) || successors(a.unit).length)) openUnit(a.unit, a.layout, a.name);
  else if (asked && (!known || !state.proposal?.length)) toast(L('Link này trỏ tới ô không có trong tòa nhà mẫu (có thể từ bản vẽ tải lên ở máy khác).', 'This link points to a unit that is not in the sample building.'), 'warn', 6000);
}
// a link pasted into the same tab only changes the hash
window.addEventListener('hashchange', async () => {
  const a = parseHash(location.hash);
  if (a.ref) state.ref = a.ref;
  if (a.src) state.arrival = a.src;
  if ((a.src || a.ref) && state.role !== 'tenant') setRole('tenant');
  try {
    await openFromHash(a);
  } catch (err) {
    console.error(err);
  }
});

// ---------------------------------------------------------------- start
try {
  state.lang = params.get('lang') === 'en' ? 'en' : 'vi';
  applyLang(state.lang);
  applyRole();
  // saved buildings: waited for only when the address asks for one
  const saved = mine.start().then(() => state.building && !document.querySelector('.pic, .led') && renderPipeline());
  if (ARRIVAL.building.startsWith('up:')) await Promise.race([saved, new Promise((ok) => setTimeout(ok, 1500))]);
  await openFromHash(ARRIVAL);
  renderLegend();
} catch (err) {
  console.error(err);
  toast('Không dựng được mô hình mẫu.', 'error');
}
// the cover lifts when the first picture is there (or after a while, for a page opened in the background)
await Promise.race([scene.ready, new Promise((ok) => setTimeout(ok, 2500))]);
$('loading').hidden = true;
