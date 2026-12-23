import '../shared/styles.css';
import '../lighting/lighting.css';
import './lease.css';
import { mountChrome, packagePanelHTML, wireTabs, toast, downloadBlob, esc, fmt, lockedButton } from '../shared/layout.js';
import { sampleDxf, parseDxf, layerSummary, recognizePlan, analyzeUnit, compass8, KINDS, SITE, fitOut, fitForNeed, leaseCost, COST, sunMap, sunStats, DENSITY } from './plan.js';
import { LeaseScene, STATUS } from './scene.js';
import { createStore, LEAD_STATUS, SOURCES, leadsCsv } from './store.js';
import { loadContext } from './osm.js';

// ---------------------------------------------------------------- page mode
// ?embed=1&lang=en&brand=Name&color=%23hex : white-label viewer for the landlord's own website
const params = new URLSearchParams(location.search);
const EMBED = params.has('embed');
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
const money = (v) => (state.lang === 'en' ? `${fmt(v / 1e6, 1)}M VND` : `${fmt(v / 1e6, 1)} triệu đ`);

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
  arrival: (location.hash.match(/src=(\w+)/) || [])[1] || null,
};

const fitCache = new Map();
const sunCache = new Map();
const anaCache = new Map();
const clearCaches = () => {
  fitCache.clear();
  sunCache.clear();
  anaCache.clear();
};
const ctxNow = () => state.ctx.get(state.bid) || null;
const floorOf = (n) => state.building.floors.find((f) => f.n === n);
const needKey = () => JSON.stringify([state.need.people, state.need.meeting, state.need.pantry, state.need.density]);
const getFit = (u, { need = state.needOn } = {}) => {
  const k = `${state.bid}|${u.key}|${u.label}|${need ? needKey() : state.density}`;
  if (!fitCache.has(k)) fitCache.set(k, need ? fitForNeed(state.building.plans[u.key], u, state.need) : fitOut(state.building.plans[u.key], u, state.density));
  return fitCache.get(k);
};
// sun map per floor when real neighbours are known (their shade depends on height), else per plan type
const getSunMap = (n) => {
  const f = floorOf(n);
  const ctx = ctxNow();
  const k = `${state.bid}|${ctx ? n : f.key}|${state.day}|${ctx ? 'c' : '-'}`;
  if (!sunCache.has(k)) sunCache.set(k, sunMap(state.building.plans[f.key], state.day, ctx ? { obstacles: ctx.buildings, elev: f.elev } : {}));
  return sunCache.get(k);
};
const analysis = (u) => {
  const ctx = ctxNow();
  const k = `${state.bid}|${u.id}|${state.day}|${ctx ? 'c' : '-'}`;
  if (!anaCache.has(k)) anaCache.set(k, analyzeUnit(state.building.plans[u.key], u, { day: state.day, obstacles: ctx?.buildings, elev: floorOf(u.floor).elev }));
  return anaCache.get(k);
};

// Without WebGL (some embedded/sandboxed browsers, GPU disabled) three.js cannot start: say so instead of spinning forever.
const hasWebGL = (() => {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
})();
if (!hasWebGL) {
  $('loading').innerHTML = `<div class="no-webgl"><b>Trình duyệt này chưa bật WebGL nên không hiển thị được 3D.</b><span>Hãy mở trang bằng Chrome, Edge hoặc Firefox trên máy tính hoặc điện thoại, và bật “Use graphics acceleration when available” nếu đang tắt.</span><code>${location.href}</code></div>`;
  $('model-info').textContent = 'Không khởi tạo được WebGL.';
  throw new Error('WebGL unavailable');
}
const scene = new LeaseScene($('viewer'));

// ---------------------------------------------------------------- building data
function planFromDxf(text, mapping, opts) {
  const doc = parseDxf(text);
  const layers = layerSummary(doc);
  const map = mapping || Object.fromEntries(layers.map((l) => [l.name, l.kind]));
  return recognizePlan(doc, map, opts);
}

function makeBuilding({ name, plans, floors, sample, keep }) {
  const units = new Map();
  for (const f of floors) {
    if (f.podium) continue;
    const plan = plans[f.key];
    const r = rng(f.n * 977 + (sample ? 3 : 11));
    for (const a of plan.areas) {
      const id = /^\d+$/.test(a.name) ? `${pad(f.n)}.${a.name}` : `T${f.n} ${a.name}`;
      const x = r();
      const status = x < 0.36 ? 'vacant' : x < 0.5 ? 'hold' : 'leased';
      const price = Math.round((420 + f.n * 5 + r() * 40) / 5) * 5 * 1000;
      const month = 1 + Math.floor(r() * 6);
      const prev = keep?.get(id);
      units.set(id, {
        id,
        floor: f.n,
        key: f.key,
        name: id,
        label: a.name,
        poly: a.poly,
        area: a.area,
        status: prev?.status ?? status,
        price: prev?.price ?? price,
        ready: prev ? prev.ready : status === 'leased' ? null : `${pad(month)}/2027`,
        tenant: prev?.tenant ?? (status === 'leased' ? `Đơn vị thuê ${pad(f.n)}-${a.name} (mô phỏng)` : ''),
        tour: prev?.tour ?? '',
      });
    }
  }
  return { name, plans, floors, units, sample };
}

function sampleBuilding() {
  const plans = { A: planFromDxf(sampleDxf('A')), B: planFromDxf(sampleDxf('B')) };
  const floors = [{ n: 1, podium: true, elev: 0, h: 9, key: 'A' }];
  for (let n = 3; n <= 20; n++) floors.push({ n, elev: 9 + (n - 3) * 3.8, h: 3.8, key: n <= 11 ? 'A' : 'B' });
  return makeBuilding({ name: 'Tòa văn phòng DN-07 (mô phỏng)', plans, floors, sample: true });
}

const MESSY_URL = new URL('../../samples/mat-bang-tang-7-mo-phong.dxf', location.href).href;
const MESSY_PDF_URL = new URL('../../samples/mat-bang-tang-7-mo-phong.pdf', location.href).href;

async function messyBuilding() {
  const text = await (await fetch(MESSY_URL)).text();
  const plan = planFromDxf(text);
  const floors = Array.from({ length: 12 }, (_, i) => ({ n: i + 1, elev: i * 3.8, h: 3.8, key: 'U' }));
  return makeBuilding({ name: 'Tòa T7 dựng từ bản vẽ “thực tế” mẫu (mô phỏng)', plans: { U: plan }, floors, sample: false });
}

// buildings the landlord manages (admin tab); uploads are added for this session
const registry = [
  { id: 'dn07', name: 'Tòa văn phòng DN-07 (mô phỏng)', make: async () => sampleBuilding() },
  { id: 't7', name: 'Tòa T7 dựng từ bản vẽ “thực tế” mẫu (mô phỏng)', make: messyBuilding },
];

function setBuilding(b, id) {
  flushView();
  state.bid = id;
  state.store = createStore(id);
  state.store.applyTo(b.units);
  state.store.seed(b.units);
  state.building = b;
  state.units = b.units;
  state.floor = null;
  state.unit = null;
  state.needResults = null;
  clearCaches();
  scene.setBuilding(b);
  scene.setContext(state.ctx.get(id) || null);
  scene.showBuilding();
  state.planKey = Object.keys(b.plans)[0];
  const office = b.floors.filter((f) => !f.podium);
  $('floor-sel').innerHTML = `<option value="">${L('Toàn tòa', 'Whole building')}</option>${office
    .slice()
    .reverse()
    .map((f) => `<option value="${f.n}">${L('Tầng', 'Floor')} ${f.n}</option>`)
    .join('')}`;
  renderInfo();
  renderAll();
  applySun();
  loadCtx(id);
}

async function openBuilding(id) {
  const r = registry.find((x) => x.id === id);
  if (!r) return;
  $('loading').hidden = false;
  try {
    const b = r.building || (r.building = await r.make());
    setBuilding(b, id);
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
  $('model-info').innerHTML = EMBED
    ? `<b>${esc(b.name)}</b> · ${office.length} ${L('tầng', 'floors')} · ${fmt(total)} m² ${L('cho thuê', 'leasable')}`
    : `<b>${esc(b.name)}</b> · ${office.length} tầng văn phòng · ${fmt(total)} m² cho thuê. Mặt bằng dựng tự động từ bản vẽ; trạng thái, giá và khách là <b>mô phỏng</b>.`;
}

// real surroundings from OpenStreetMap: shade on the facade, context in 3D
async function loadCtx(id) {
  if (state.ctxStatus.has(id)) return updateSiteLine();
  state.ctxStatus.set(id, 'loading');
  updateSiteLine();
  try {
    const b = state.building;
    const ctx = await loadContext(SITE, Object.values(b.plans)[0]);
    state.ctx.set(id, ctx);
    state.ctxStatus.set(id, 'ok');
    if (state.bid !== id) return;
    scene.setContext(ctx);
    clearCaches();
    refreshExtras();
    renderUnit();
  } catch (err) {
    console.warn('OSM context unavailable', err);
    state.ctxStatus.set(id, 'fail');
  }
  updateSiteLine();
}
function updateSiteLine() {
  const st = state.ctxStatus.get(state.bid);
  const ctx = ctxNow();
  $('site').textContent =
    st === 'ok' && ctx
      ? L(`${SITE.label} · ${ctx.buildings.length} nhà lân cận từ OSM`, `Hanoi (simulated site) · ${ctx.buildings.length} neighbouring buildings from OSM`)
      : st === 'loading'
        ? L('Đang tải bối cảnh OSM…', 'Loading OSM context…')
        : L(`${SITE.label} · bối cảnh giả lập`, 'Hanoi (simulated site) · placeholder context');
}

// ---------------------------------------------------------------- navigation
function goBuilding() {
  state.floor = null;
  state.overlay = false;
  scene.showBuilding();
  $('sun-legend').hidden = true;
  $('floor-sel').value = '';
  renderAll();
  applySun();
}

function goFloor(n, { fly = true } = {}) {
  state.floor = n;
  state.overlay = false;
  const units = floorUnits(n);
  scene.showFloor(n, units, { fly });
  if (state.unit && state.units.get(state.unit)?.floor !== n) state.unit = null;
  scene.setTiles(scene.current, units, state.unit);
  $('floor-sel').value = String(n);
  state.planKey = scene.current.key;
  refreshExtras();
  renderAll();
  applySun();
}

// desks / rooms for the selected unit and the sun map, both drawn on the open floor
function refreshExtras() {
  if (state.floor == null || !scene.current) return;
  scene.setSunMap(state.sunMapOn ? getSunMap(state.floor) : null);
  const u = state.unit && state.units.get(state.unit);
  scene.setDesks(u && u.floor === state.floor && state.showDesks ? getFit(u) : null);
  $('sun-legend').hidden = !state.sunMapOn;
}

// time spent on a unit (for the landlord's dashboard)
function flushView() {
  if (!state.view || !state.store) return;
  state.store.addDwell(state.view.index, Math.round((Date.now() - state.view.t0) / 1000));
  state.view = null;
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) flushView();
  else if (state.unit && state.store) state.view = { index: state.store.trackView(state.unit, EMBED ? 'embed' : 'web'), t0: Date.now() };
});
window.addEventListener('pagehide', flushView);

function selectUnit(id, { tab = true, fly = false } = {}) {
  const u = state.units.get(id);
  if (!u) return;
  if (state.unit !== id) {
    flushView();
    const src = EMBED ? 'embed' : state.arrival === 'link' ? 'link' : state.arrival === 'pdf' ? 'brochure' : 'web';
    state.arrival = null;
    state.view = { index: state.store.trackView(id, src), t0: Date.now() };
  }
  state.unit = id;
  if (state.floor !== u.floor) goFloor(u.floor);
  else scene.setTiles(scene.current, floorUnits(u.floor), id);
  refreshExtras();
  if (fly !== null) scene.focusUnit(u);
  history.replaceState(null, '', `#u=${encodeURIComponent(id)}`);
  renderAll();
  if (tab) showTab('unit');
}

const floorUnits = (n) => [...state.units.values()].filter((u) => u.floor === n);

scene.onPickFloor = (n) => goFloor(n);
scene.onPickUnit = (id) => selectUnit(id);
scene.onHover = (n, e) => {
  const tip = $('tip');
  if (n == null) return (tip.hidden = true);
  const us = floorUnits(n);
  const vac = us.filter((u) => u.status === 'vacant');
  tip.hidden = false;
  tip.innerHTML = `<b>${L('Tầng', 'Floor')} ${n}</b> · ${vac.length}/${us.length} ${L('ô trống', 'vacant')}${vac.length ? ` · ${fmt(vac.reduce((s, u) => s + u.area, 0))} m²` : ''}<br><span class="muted">${L('Bấm để xem mặt bằng', 'Click to open the floor')}</span>`;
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
  $('heading').textContent = L(`Đang nhìn về ${compass8(h)}`, `Looking ${cmp(compass8(h))}`);
}
scene.controls.addEventListener('change', updateCompass);

const currentPlan = () => state.building.plans[scene.current?.key ?? state.planKey] || Object.values(state.building.plans)[0];

// ---------------------------------------------------------------- panels
let activeTab = 'overview';
function showTab(id) {
  activeTab = id;
  showTabRaw(id);
  if (id === 'admin') renderAdmin();
}
document.querySelector('.tabs').addEventListener('click', (e) => {
  const t = e.target.closest('[data-tab]')?.dataset.tab;
  if (!t) return;
  activeTab = t;
  if (t === 'admin') renderAdmin();
});

function renderAll() {
  renderToolbar();
  renderOverview();
  renderUnit();
  renderPipeline();
  if (activeTab === 'admin') renderAdmin();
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
            `<button class="stk-cell st-${u.status}${match(u) ? '' : ' dim'}${u.id === state.unit ? ' sel' : ''}${needIds.has(u.id) ? ' need' : ''}" style="flex-grow:${Math.round(u.area)}" data-unit="${esc(u.id)}" title="${esc(u.id)} · ${fmt(u.area)} m² · ${stLabel(u.status)}">${esc(u.label)}</button>`,
        )
        .join('');
      return `<div class="stk-row${f.n === state.floor ? ' cur' : ''}"><button class="stk-fl" data-floor="${f.n}">${f.n}</button><div class="stk-cells">${cells}</div></div>`;
    })
    .join('');
  const podium = state.building.floors.find((f) => f.podium);
  const N = state.need;
  $('p-overview').innerHTML = `
    <div class="block kpis">
      <div class="kpi"><b>${fmt(s.total)} m²</b><span>${L('Diện tích cho thuê (ước tính)', 'Leasable area (estimate)')}</span></div>
      <div class="kpi"><b style="color:var(--ok)">${fmt(s.vacA)} m²</b><span>${L('Còn trống', 'Vacant')} · ${s.vac.length} ${L('ô', 'units')}</span></div>
      <div class="kpi"><b>${fmt(s.occ * 100)}%</b><span>${L('Tỷ lệ lấp đầy', 'Occupancy')}</span></div>
      <div class="kpi"><b>${s.hold.length}</b><span>${L('Ô đang đàm phán', 'Units under offer')}</span></div>
    </div>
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
    const cand = [...state.units.values()].filter((u) => u.status !== 'leased');
    const res = [];
    for (const u of cand) {
      const fit = getFit(u, { need: true });
      const cost = leaseCost(u, { people: N.people });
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
        return `<li class="clickable" data-need-unit="${esc(r.u.id)}"><span class="dot" style="background:${r.fits && r.budgetOk && r.facingOk ? STATUS.vacant.color : '#c9ced6'}"></span><span style="flex:1"><b>${esc(r.u.id)}</b> · ${fmt(r.u.area)} m² · <b>${r.fit.seats}</b> ${L('chỗ', 'seats')}${r.fit.rooms.length ? ` + ${r.fit.rooms.length} ${L('phòng', 'rooms')}` : ''}<br><span class="small muted">≈ ${money(r.cost.total)}/${L('tháng', 'month')} · ${esc(r.dirs.map(cmp).join(', ') || '—')}${r.u.status === 'hold' ? ` · ${stLabel('hold')}` : ''}${flags.length ? ` · <span class="warn-t">${flags.join(', ')}</span>` : ''}</span></span></li>`;
      })
      .join('')}</ul>`;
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
function costRows(u, people) {
  const c = leaseCost(u, { people });
  return {
    c,
    rows: [
      [L(`Tiền thuê (${fmt(u.price)} đ/m²)`, `Rent (${fmt(u.price)} VND/m²)`), c.rent],
      [L(`Phí dịch vụ (${fmt(COST.service)} đ/m²)`, `Service charge (${fmt(COST.service)} VND/m²)`), c.service],
      [L(`Gửi xe (${c.nCars} ô tô, ${c.nBikes} xe máy)`, `Parking (${c.nCars} cars, ${c.nBikes} motorbikes)`), c.parking],
      [L('VAT 10% (thuê + dịch vụ)', 'VAT 10% (rent + service)'), c.vat],
    ],
  };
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
  const people = state.needOn ? state.need.people : fit.seats || Math.round(u.area / 8);
  const { c, rows } = costRows(u, people);
  const tips = [];
  if (a.sunHours.afternoon >= 2) tips.push(L('Có nắng chiều chiếu trực tiếp: nên tính rèm hoặc kính Low-E, máy lạnh công suất lớn hơn.', 'Direct afternoon sun: plan for blinds or low-E glass and more cooling.'));
  if (a.facing.some(([d]) => d === 'Bắc' || d === 'Đông Bắc' || d === 'Tây Bắc') && sunTotal < 1.5) tips.push(L('Ánh sáng tán xạ đều, hợp làm khu làm việc tập trung.', 'Even, diffuse daylight: good for focused work.'));
  if (a.facing.length >= 2) tips.push(L(`Ô góc, nhìn ${a.facing.length} hướng.`, `Corner unit with ${a.facing.length} outlooks.`));
  if (sm.hotShare > 0.12) tips.push(L(`${fmt(sm.hotShare * 100)}% diện tích có nắng trực tiếp trên 2 giờ: nên chừa khoảng sát kính, xoay màn hình vuông góc với cửa sổ.`, `${fmt(sm.hotShare * 100)}% of the floor gets over 2 h of direct sun: keep desks back from the glass, screens perpendicular to windows.`));
  if (a.shadedHours >= 1) tips.push(L(`Nhà lân cận che khoảng ${fmt(a.shadedHours, 1)} giờ nắng trong ngày này.`, `Neighbouring buildings block about ${fmt(a.shadedHours, 1)} h of sun on this day.`));
  const needTxt = `${state.need.people} ${L('người', 'people')}${state.need.meeting ? `, ${state.need.meeting} ${L('phòng họp', 'meeting room(s)')}` : ''}${state.need.pantry ? ', pantry' : ''}`;
  const showTenant = u.status === 'leased' && u.tenant && !settings.hideTenants && !EMBED;
  host.innerHTML = `
    <div class="block row between"><div><h3 style="margin:0">${L('Ô', 'Unit')} ${esc(u.id)}</h3><span class="small muted">${L('Tầng', 'Floor')} ${u.floor} · ${L('mặt bằng kiểu', 'plan type')} ${esc(u.key)}</span></div><span class="pill st-pill st-${u.status}">${stLabel(u.status)}</span></div>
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
    <div class="block card-s fit-card">
      <div class="row between wrap gap-s"><b>🪑 ${L('Bố trí thử', 'Test fit')}</b>
        <div class="seg" id="dens">${Object.entries(DENSITY)
          .map(([k, d]) => `<button data-dens="${k}" aria-pressed="${!state.needOn && k === state.density}">${L(d.label, { airy: 'Spacious', std: 'Standard', dense: 'Dense' }[k])}</button>`)
          .join('')}<button data-dens="need" aria-pressed="${state.needOn}">${L('Theo nhu cầu', 'Your brief')}</button></div></div>
      <div class="fit-num"><b>${fit.seats}</b><span>${L('chỗ ngồi', 'workstations')}<br>${fit.seats ? `${fmt(u.area / fit.seats, 1)} m²/${L('người', 'person')}` : ''}</span>${
        state.needOn
          ? `<span class="fit-need ${fit.fits ? 'ok' : 'bad'}">${fit.fits ? L('Đáp ứng', 'Fits') : L('Chưa đủ', 'Short')}: ${esc(needTxt)}${fit.rooms.length ? `<br>${fit.rooms.map((r) => (r.kind === 'meeting' ? L(`Phòng họp ${r.cap} chỗ`, `Meeting room (${r.cap})`) : 'Pantry')).join(' · ')}` : ''}</span>`
          : ''
      }</div>
      <label class="small chk"><input type="checkbox" id="show-desks" ${state.showDesks ? 'checked' : ''}> ${L('Hiện bàn ghế trên 3D', 'Show furniture in 3D')}</label>
      <p class="small muted" style="margin:6px 0 0">${state.needOn ? L(`Theo nhu cầu đã nhập ở tab Tòa nhà (${esc(needTxt)}). Phòng họp và pantry đặt phía trong, chừa mặt kính cho chỗ ngồi.`, `From the brief on the Building tab (${esc(needTxt)}). Rooms go on the inner side, keeping the glass for desks.`) : L(`Bàn đôi đối diện ${fmt(DENSITY[state.density].along, 1)} × 0,7 m, lối đi ${fmt(DENSITY[state.density].aisle, 1)} m, chừa cửa, cột, lõi và mặt kính. Phương án sơ bộ để ước sức chứa.`, `Facing desk pairs ${fmt(DENSITY[state.density].along, 1)} × 0.7 m, ${fmt(DENSITY[state.density].aisle, 1)} m aisles, clear of doors, columns, core and glazing. Indicative only.`)}</p>
    </div>
    <div class="block card-s">
      <div class="row between"><b>💰 ${L('Chi phí ước tính / tháng', 'Estimated monthly cost')}</b><span class="small muted">${people} ${L('người', 'people')}</span></div>
      <table class="kv cost-t">${rows.map(([k, v]) => `<tr><td>${k}</td><td class="num">${money(v)}</td></tr>`).join('')}
        <tr class="tot"><td>${L('Tổng / tháng', 'Total / month')}</td><td class="num"><b>${money(c.total)}</b></td></tr>
        <tr><td>${L('Bình quân / người', 'Per person')}</td><td class="num">${money(c.perPerson)}</td></tr>
        <tr><td>${L(`Đặt cọc (${COST.deposit} tháng thuê + phí)`, `Deposit (${COST.deposit} months rent + service)`)}</td><td class="num">${money(c.deposit)}</td></tr>
      </table>
      <p class="small muted" style="margin:4px 0 0">${L('Biểu phí mô phỏng; bản thật lấy theo chính sách của tòa nhà.', 'Simulated tariff; the real one comes from the building policy.')}</p>
    </div>
    ${tips.length ? `<div class="block card-s small">${tips.map((t) => `• ${esc(t)}`).join('<br>')}</div>` : ''}
    <div class="block row gap-s wrap">
      <button class="btn btn-primary btn-sm" id="btn-lead">📅 ${L('Đặt lịch xem / nhận báo giá', 'Book a viewing / get a quote')}</button>
      <button class="btn btn-ghost btn-sm" id="btn-inside">👁 ${L('Nhìn từ trong ô', 'Inside view')}</button>
      <button class="btn btn-ghost btn-sm" id="btn-link">🔗 ${L('Sao chép link ô', 'Copy link')}</button>
      <button class="btn btn-ghost btn-sm" id="btn-pdf">📄 Brochure PDF</button>
      <button class="btn btn-ghost btn-sm" id="btn-share">🖼 ${L('Ảnh chia sẻ Zalo/Facebook', 'Share image')}</button>
      ${u.tour ? `<a class="btn btn-ghost btn-sm" href="${esc(u.tour)}" target="_blank" rel="noopener">🔭 ${L('Tour 360° thực tế', '360° tour')}</a>` : ''}
    </div>
    ${EMBED ? '' : '<div class="block locked-stack" id="unit-locked"><h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3></div>'}`;
  if (!EMBED)
    $('unit-locked').append(
      lockedButton('Phương án fit-out chi tiết, xuất DWG cho nhà thầu', { solution: 'lease' }),
      lockedButton('Quét LiDAR / ảnh 360° thực tế từng ô (tích hợp Matterport, Panoee)', { solution: 'lease' }),
      lockedButton('Đồng bộ trạng thái ô với CRM / phần mềm quản lý tòa nhà', { solution: 'lease', tier: 'enterprise' }),
    );
  $('btn-inside').onclick = () => {
    const best = a.facing[0]?.[0];
    const w = a.windowList.find((x) => compass8(x.bearing) === best);
    scene.insideView(u, w ? w.n : [0, 1]);
    toast(L('Kéo chuột để nhìn quanh. Bấm “Nhìn toàn bộ” để quay lại.', 'Drag to look around. Use “Fit view” to go back.'), 'info', 3500);
  };
  $('dens').onclick = (e) => {
    const k = e.target.closest('[data-dens]')?.dataset.dens;
    if (!k) return;
    if (k === 'need') state.needOn = true;
    else {
      state.needOn = false;
      state.density = k;
    }
    refreshExtras();
    renderUnit();
  };
  $('show-desks').onchange = (e) => {
    state.showDesks = e.target.checked;
    refreshExtras();
  };
  $('btn-link').onclick = async () => {
    const url = `${location.origin}${location.pathname}${location.search}#u=${encodeURIComponent(u.id)}&src=link`;
    try {
      await navigator.clipboard.writeText(url);
      toast(L('Đã sao chép link tới ô này.', 'Link copied.'), 'ok');
    } catch {
      toast(url, 'info', 6000);
    }
  };
  $('btn-lead').onclick = () => openLeadForm(u);
  $('btn-pdf').onclick = () => makeBrochure(u, 'pdf');
  $('btn-share').onclick = () => makeBrochure(u, 'image');
}

// ---------------------------------------------------------------- tenant lead form (stored by the simulated back end)
function openLeadForm(u) {
  const dlg = document.createElement('dialog');
  dlg.className = 'contact-dialog lead-dialog';
  const people = state.needOn ? state.need.people : '';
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
      </div>
      <label>${L('Nhu cầu khác', 'Notes')}<textarea name="need" rows="3" placeholder="${L('Phòng họp, thời gian dọn vào, ngân sách…', 'Meeting rooms, move-in date, budget…')}"></textarea></label>
      <p class="muted small">${L('Bản demo: yêu cầu được lưu ngay trên trình duyệt này để mô phỏng việc gửi cho đội cho thuê (xem ở tab Quản trị). Bản thật gửi email / Zalo OA và lưu vào máy chủ của tòa nhà.', 'Demo: the request is stored in this browser to simulate delivery to the leasing team (see the Admin tab). The real product sends e-mail / Zalo OA and stores it on the building’s server.')}</p>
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
  dlg.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    state.store.addLead({ unit: u.id, name: f.name, company: f.company, phone: f.phone, email: f.email, people: Number(f.people) || null, date: f.date, need: f.need || (state.needOn ? `${state.need.people} người, ${state.need.meeting} phòng họp${state.need.pantry ? ', pantry' : ''}` : ''), source: EMBED ? 'embed' : 'web' });
    close();
    toast(L('Đã gửi yêu cầu tới đội cho thuê (mô phỏng). Chủ tòa thấy ngay ở tab Quản trị.', 'Request sent to the leasing team (simulated).'), 'ok', 4500);
    if (activeTab === 'admin') renderAdmin();
  });
  dlg.showModal();
}

// ---------------------------------------------------------------- brochure PDF and share image
async function makeBrochure(u, kind) {
  toast(L('Đang tạo…', 'Generating…'), 'info', 1500);
  try {
    const { brochurePdf, shareImage } = await import('./brochure.js');
    const settings = state.store.settings();
    const people = state.needOn ? state.need.people : getFit(u).seats || Math.round(u.area / 8);
    const { c, rows } = costRows(u, people);
    const data = {
      lang: state.lang,
      brand: { name: EMBED && params.get('brand') ? params.get('brand') : settings.brandName, color: EMBED && params.get('color') ? params.get('color') : settings.brandColor, hotline: settings.hotline },
      building: { name: state.building.name },
      unit: u,
      plan: state.building.plans[u.key],
      units: floorUnits(u.floor),
      analysis: analysis(u),
      fit: getFit(u),
      cost: { rows, total: c.total },
      snapshot: scene.snapshot(),
      link: `${location.origin}${location.pathname}#u=${encodeURIComponent(u.id)}&src=pdf`,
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
  const embedUrl = `${location.origin}${location.pathname}?embed=1&lang=${settings.lang}&brand=${encodeURIComponent(settings.brandName)}&color=${encodeURIComponent(settings.brandColor)}`;
  const code = `<iframe src="${embedUrl}" width="100%" height="680" style="border:0;border-radius:12px" allow="clipboard-write" loading="lazy" title="${esc(state.building.name)}"></iframe>`;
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
          .map(
            (l) =>
              `<div class="adm-item"><div class="row between gap-s"><span><b>${esc(l.name)}</b>${l.sim ? '' : ' <span class="pill" style="--c:#2e7dd1">mới</span>'}</span><span class="small muted">${new Date(l.ts).toLocaleDateString('vi-VN')}</span></div>
              <div class="small muted">Ô <a href="#" data-unit="${esc(l.unit)}">${esc(l.unit)}</a> · ${esc([l.company, l.phone, l.people ? `${l.people} người` : '', l.need].filter(Boolean).join(' · '))}${l.date ? ` · muốn xem ${esc(l.date.split('-').reverse().join('/'))}` : ''}</div>
              <div class="row between gap-s" style="margin-top:4px"><span class="small muted">${esc(SOURCES[l.source] || l.source)}</span><select data-lead="${esc(l.id)}">${Object.entries(LEAD_STATUS)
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
    lockedButton('Máy chủ riêng, đăng nhập, phân quyền chủ tòa / môi giới', { solution: 'lease' }),
    lockedButton('Gửi lead tự động qua email, Zalo OA, báo cáo tuần', { solution: 'lease' }),
    lockedButton('Đồng bộ CRM / phần mềm quản lý tòa nhà, nhiều tòa', { solution: 'lease', tier: 'enterprise' }),
  );
  $('adm-bld').onchange = (e) => openBuilding(e.target.value);
  $('adm-floor').onchange = (e) => {
    ADMIN.floor = e.target.value;
    renderAdmin();
  };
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
    u[f] = f === 'ready' ? v || null : v;
    st.setUnit(u.id, { [f]: u[f], ...(f === 'status' ? { ready: u.ready } : {}) });
    clearCaches();
    if (state.floor === u.floor) scene.setTiles(scene.current, floorUnits(u.floor), state.unit);
    renderOverview();
    renderUnit();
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

// ---------------------------------------------------------------- drawing -> 3D pipeline
function renderPipeline() {
  const b = state.building;
  const keys = Object.keys(b.plans);
  const plan = b.plans[state.planKey] || b.plans[keys[0]];
  const st = plan.stats;
  const floorsOf = (k) => b.floors.filter((f) => !f.podium && f.key === k).map((f) => f.n);
  const range = (k) => {
    const f = floorsOf(k);
    return f.length ? (f.length > 1 ? `tầng ${f[0]}–${f[f.length - 1]}` : `tầng ${f[0]}`) : '';
  };
  $('p-pipe').innerHTML = `
    <ol class="pipe-steps block">
      <li><b>Nạp bản vẽ</b><span>DXF từ AutoCAD (mm/cm/m) hoặc PDF vector xuất từ CAD</span></li>
      <li><b>Gán lớp</b><span>Tự đoán theo tên lớp: tường, cửa, cửa sổ, cột, lõi, ranh giới ô</span></li>
      <li><b>Nhận dạng</b><span>Ghép cặp nét song song thành tường, đặt cửa vào tường, đọc mũi tên Bắc</span></li>
      <li><b>Sửa tay nếu cần</b><span>Thêm, xóa tường, cửa, ô thuê; chỉnh hướng Bắc</span></li>
      <li><b>Dựng 3D và gắn dữ liệu</b><span>Đùn tường, khoét cửa; diện tích, hướng, nắng, trạng thái từng ô</span></li>
    </ol>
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
    <div class="block card-s">
      <b>Thử với bản vẽ của bạn</b>
      <p class="small muted" style="margin:4px 0 8px">Nạp file <b>.dxf</b> hoặc <b>.pdf</b> (PDF vector xuất từ AutoCAD, không phải bản scan) mặt bằng một tầng. File DWG thì mở AutoCAD và chọn Save As → DXF. File được đọc ngay trên trình duyệt, không gửi lên máy chủ.</p>
      <div class="row gap-s wrap">
        <label class="btn btn-ghost btn-sm" style="display:inline-flex">📂 Chọn file .dxf / .pdf<input type="file" id="file" accept=".dxf,.pdf" hidden></label>
        <button class="btn btn-ghost btn-sm" id="messy">🧪 Thử DXF “thực tế” mẫu</button>
        <button class="btn btn-ghost btn-sm" id="messy-pdf">🧪 Thử PDF mẫu</button>
      </div>
      <p class="small muted" style="margin:6px 0 0">Bản vẽ mẫu tầng 7 (mô phỏng) vẽ kiểu hay gặp: mặt bằng chữ L gói trong block, xoay 12°, không khai báo đơn vị, tên lớp tiếng Việt, tường vẽ bằng hình chữ nhật lẫn nét đôi, vách kính một nét, cửa lật, cột tô hatch, có trục, kích thước, nội thất, khung tên. Bản PDF là cùng bản vẽ đó xuất ra PDF tỉ lệ 1:100, giữ lớp. <a href="${MESSY_URL}" download>Tải DXF</a> · <a href="${MESSY_PDF_URL}" download>Tải PDF</a></p>
      <div id="mapping"></div>
    </div>
    <div class="block locked-stack" id="pipe-locked"><h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3></div>`;
  $('pipe-locked').append(
    lockedButton('Đọc DWG trực tiếp, nhiều tầng trong một file', { solution: 'lease' }),
    lockedButton('Ảnh scan / ảnh chụp mặt bằng → 3D bằng AI, có người kiểm tra', { solution: 'lease' }),
    lockedButton('Dựng hàng loạt cả danh mục tòa nhà (dịch vụ dựng dữ liệu)', { solution: 'lease', tier: 'enterprise' }),
  );
  $('plan-key')?.addEventListener('click', (e) => {
    const k = e.target.closest('[data-key]')?.dataset.key;
    if (!k) return;
    state.planKey = k;
    renderPipeline();
  });
  $('btn-play').onclick = () => {
    const f = b.floors.find((x) => !x.podium && x.key === state.planKey);
    if (state.floor == null || scene.current?.key !== state.planKey) goFloor(f.n);
    state.overlay = false;
    renderToolbar();
    toast('Bản vẽ 2D gốc → tường được đùn lên 3 m, cửa và kính được khoét theo ký hiệu.', 'info', 3500);
    scene.playExtrude();
  };
  $('btn-edit').onclick = () => editPlan(state.planKey in b.plans ? state.planKey : keys[0]);
  $('dl-dxf')?.addEventListener('click', () => downloadBlob(sampleDxf(state.planKey), `mat-bang-kieu-${state.planKey}-mo-phong.dxf`, 'application/dxf'));
  $('file').addEventListener('change', onFile);
  $('messy').addEventListener('click', () => openBuilding('t7').then(() => showTab('pipe')));
  $('messy-pdf').addEventListener('click', loadMessyPdf);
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
        const plans = { ...b.plans, [key]: plan };
        const nb = makeBuilding({ name: b.name, plans, floors: b.floors, sample: b.sample, keep: b.units });
        const r = registry.find((x) => x.id === state.bid);
        if (r) r.building = nb;
        const floor = state.floor;
        setBuilding(nb, state.bid);
        const f = nb.floors.find((x) => !x.podium && (x.n === floor || x.key === key));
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
  if (!layers.length) {
    toast('PDF không có nét vẽ nào (có thể là bản scan). Bản demo chỉ đọc PDF vector.', 'warn', 5000);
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

async function onFile(e) {
  const f = e.target.files[0];
  if (!f) return;
  if (f.size > 40 * 1048576) return toast('File vượt 40 MB của bản demo.', 'warn');
  try {
    if (/\.pdf$/i.test(f.name)) {
      if (!(await openPdf(await f.arrayBuffer(), f.name))) return;
    } else if (/\.dxf$/i.test(f.name)) {
      const text = await f.text();
      if (!/SECTION/.test(text.slice(0, 2000)) && !/ENTITIES/.test(text)) return toast('Không phải file DXF dạng ASCII (DXF nhị phân chưa hỗ trợ).', 'error');
      if (!openDxfText(text, f.name)) return;
    } else return toast('Bản demo đọc DXF hoặc PDF vector. Với DWG, hãy Save As → DXF trong AutoCAD.', 'warn', 5000);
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
      <label class="small">Số tầng<input type="number" id="up-floors" min="1" max="40" value="12"></label>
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
      floors: Number($('up-floors').value) || 12,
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
  const n = Math.max(1, Math.min(40, nFloors));
  const floors = Array.from({ length: n }, (_, i) => ({ n: i + 1, elev: i * 3.8, h: 3.8, key: 'U' }));
  const id = `up:${up.name}`;
  const b = makeBuilding({ name: `${up.name} · ${n} tầng giả định`, plans: { U: plan }, floors, sample: false });
  const existing = registry.find((r) => r.id === id);
  if (existing) existing.building = b;
  else registry.push({ id, name: `${up.name} (tải lên)`, building: b, make: async () => b });
  setBuilding(b, id);
  goFloor(1);
  showTab('pipe');
  toast(`Đã dựng: ${plan.stats.walls + plan.stats.singles} đoạn tường, ${plan.stats.doors} cửa, ${plan.stats.windows} cửa sổ, ${plan.areas.length} ô.`, 'ok', 4500);
}

// ---------------------------------------------------------------- toolbar
$('mode').addEventListener('click', (e) => {
  const m = e.target.closest('[data-mode]')?.dataset.mode;
  if (m === 'building') goBuilding();
  if (m === 'floor') goFloor(state.floor ?? (state.unit ? state.units.get(state.unit).floor : state.building.floors.find((f) => !f.podium).n));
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
  state.tour = null;
  renderToolbar();
}
scene.onInteract = stopTour;
document.addEventListener('keydown', (e) => e.key === 'Escape' && stopTour());

async function runTour() {
  const T = { alive: true };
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
    const cost = leaseCost(target, { people: state.need.people });
    await step(`<b>${L('Ô', 'Unit')} ${esc(target.id)} · ${fmt(target.area)} m² · ${fit.seats} ${L('chỗ', 'desks')}${fit.rooms.length ? ` + ${fit.rooms.length} ${L('phòng', 'rooms')}` : ''}</b><span>${L('Nhìn về', 'Looks')} ${esc(a.facing.map(([d]) => cmp(d)).join(', ') || '—')} · ≈ ${money(cost.total)}/${L('tháng gồm phí, VAT', 'month all-in')}.</span>`, 5000);
    state.sunMapOn = true;
    refreshExtras();
    renderToolbar();
    caption(`<b>${L('Nắng trong một ngày', 'Sunlight through the day')}</b><span>${L('Màu trên sàn là số giờ nắng trực tiếp tại từng chỗ ngồi, đã tính bóng của nhà lân cận.', 'Floor colour = hours of direct sun per desk, including shade from neighbouring buildings.')}</span>`);
    state.hour = 7;
    if (!(await playDay({ from: 7, to: 17.5, ms: 9000 })) || !T.alive) throw new Error('stop');
    state.sunMapOn = false;
    refreshExtras();
    renderToolbar();
    const w = a.windowList.find((x) => compass8(x.bearing) === a.facing[0]?.[0]);
    scene.insideView(target, w ? w.n : [0, 1]);
    await step(`<b>${L('Đứng trong ô nhìn ra', 'Stand inside and look out')}</b><span>${L('Khách xem trước không gian, hướng nhìn và ánh sáng trước khi đi xem thực tế.', 'Tenants preview space, outlook and light before a site visit.')}</span>`, 4500);
    showTab('unit');
    await step(`<b>${L('Gửi brochure PDF qua Zalo, khách đặt lịch xem ngay trên trang', 'Send a PDF brochure, tenants book a viewing on the page')}</b><span>${L('Mỗi ô có link riêng, ảnh chia sẻ và chi phí đầy đủ.', 'Every unit has its own link, share image and full cost.')}</span>`, 4500);
    if (!EMBED) {
      showTab('admin');
      await step('<b>Chủ tòa biết khách nào quan tâm ô nào</b><span>Lượt xem, thời gian xem, lead và tỷ lệ chuyển đổi; sửa giá, trạng thái là mô hình đổi ngay.</span>', 5500);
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
  $('legend').innerHTML = `<div class="small" style="font-weight:700;margin-bottom:4px">${L('Trạng thái ô', 'Unit status')}</div>${Object.keys(STATUS)
    .map((k) => `<div class="legend-row"><span class="dot" style="background:${STATUS[k].color};margin:0"></span>${stLabel(k)}</div>`)
    .join('')}<div class="small muted" style="margin-top:6px">${L('Dữ liệu cho thuê là mô phỏng', 'Leasing data are simulated')}</div>`;
}
$('pkg').innerHTML = packagePanelHTML('lease');
document.querySelector('.side').addEventListener('click', (e) => {
  const nu = e.target.closest('[data-need-unit]');
  if (nu) {
    state.needOn = true;
    return selectUnit(nu.dataset.needUnit, { fly: true });
  }
  const u = e.target.closest('[data-unit]');
  const fl = e.target.closest('[data-floor]');
  if (u) {
    e.preventDefault();
    selectUnit(u.dataset.unit, { fly: true });
  } else if (fl) goFloor(Number(fl.dataset.floor));
});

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
  if (!state.building) return;
  renderLegend();
  renderInfo();
  $('floor-sel').querySelectorAll('option').forEach((o) => (o.textContent = o.value ? `${L('Tầng', 'Floor')} ${o.value}` : L('Toàn tòa', 'Whole building')));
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

// ---------------------------------------------------------------- start
try {
  state.lang = params.get('lang') === 'en' ? 'en' : 'vi';
  applyLang(state.lang);
  const b = sampleBuilding();
  registry[0].building = b;
  setBuilding(b, 'dn07');
  renderLegend();
  const m = location.hash.match(/u=([^&]+)/);
  if (m && state.units.has(decodeURIComponent(m[1]))) selectUnit(decodeURIComponent(m[1]), { fly: true });
} catch (err) {
  console.error(err);
  toast('Không dựng được mô hình mẫu.', 'error');
}
$('loading').hidden = true;
