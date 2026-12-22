import '../shared/styles.css';
import '../lighting/lighting.css';
import './lease.css';
import { mountChrome, packagePanelHTML, wireTabs, toast, downloadBlob, esc, fmt, lockedButton } from '../shared/layout.js';
import { sampleDxf, parseDxf, layerSummary, recognizePlan, analyzeUnit, compass8, KINDS, SITE, fitOut, sunMap, sunStats, DENSITY } from './plan.js';
import { LeaseScene, STATUS } from './scene.js';

mountChrome({ active: 'lease' });
const $ = (id) => document.getElementById(id);
const showTab = wireTabs(document.querySelector('.side'));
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
  upload: null, // { name, doc, layers }
  density: 'std',
  showDesks: true,
  sunMapOn: false,
  playing: false,
  tour: null,
};
const fitCache = new Map();
const sunCache = new Map();
const getFit = (u) => {
  const k = `${state.building.name}|${u.key}|${u.label}|${state.density}`;
  if (!fitCache.has(k)) fitCache.set(k, fitOut(state.building.plans[u.key], u, state.density));
  return fitCache.get(k);
};
const getSunMap = (key) => {
  const k = `${state.building.name}|${key}|${state.day}`;
  if (!sunCache.has(k)) sunCache.set(k, sunMap(state.building.plans[key], state.day));
  return sunCache.get(k);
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

function makeBuilding({ name, plans, floors, sample }) {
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
      units.set(id, { id, floor: f.n, key: f.key, name: id, label: a.name, poly: a.poly, area: a.area, status, price, ready: status === 'leased' ? null : `${pad(month)}/2027` });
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

function setBuilding(b) {
  state.building = b;
  state.units = b.units;
  state.floor = null;
  state.unit = null;
  scene.setBuilding(b);
  scene.showBuilding();
  state.planKey = Object.keys(b.plans)[0];
  const office = b.floors.filter((f) => !f.podium);
  $('floor-sel').innerHTML = `<option value="">Toàn tòa</option>${office
    .slice()
    .reverse()
    .map((f) => `<option value="${f.n}">Tầng ${f.n}</option>`)
    .join('')}`;
  const total = [...b.units.values()].reduce((s, u) => s + u.area, 0);
  $('model-info').innerHTML = `<b>${esc(b.name)}</b> · ${office.length} tầng văn phòng · ${fmt(total)} m² cho thuê. Mặt bằng dựng tự động từ bản vẽ DXF; trạng thái và giá là <b>mô phỏng</b>.`;
  renderAll();
  applySun();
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

// desks for the selected unit and the sun map, both drawn on the open floor
function refreshExtras() {
  if (state.floor == null || !scene.current) return;
  scene.setSunMap(state.sunMapOn ? getSunMap(scene.current.key) : null);
  const u = state.unit && state.units.get(state.unit);
  scene.setDesks(u && u.floor === state.floor && state.showDesks ? getFit(u) : null);
  $('sun-legend').hidden = !state.sunMapOn;
}

function selectUnit(id, { tab = true, fly = false } = {}) {
  const u = state.units.get(id);
  if (!u) return;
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
  tip.innerHTML = `<b>Tầng ${n}</b> · ${vac.length}/${us.length} ô trống${vac.length ? ` · ${fmt(vac.reduce((s, u) => s + u.area, 0))} m²` : ''}<br><span class="muted">Bấm để xem mặt bằng</span>`;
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
  $('sun-info').textContent = s.el > 0 ? `Mặt trời: hướng ${compass8(s.az)} (${Math.round(s.az)}°), cao ${Math.round(s.el)}°` : 'Mặt trời đã lặn';
  updateCompass();
}

function updateCompass() {
  const plan = currentPlan();
  const h = scene.headingTrue(plan.north);
  $('needle').style.transform = `rotate(${-h}deg)`;
  $('heading').textContent = `Đang nhìn về ${compass8(h)}`;
}
scene.controls.addEventListener('change', updateCompass);

const currentPlan = () => state.building.plans[scene.current?.key ?? state.planKey] || Object.values(state.building.plans)[0];

// ---------------------------------------------------------------- panels
function renderAll() {
  renderToolbar();
  renderOverview();
  renderUnit();
  renderPipeline();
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
  $('btn-tour').textContent = state.tour ? '■ Dừng trình diễn' : '🎬 Trình diễn';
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
  const rows = floors
    .map((f) => {
      const us = floorUnits(f.n).sort((a, b) => a.label.localeCompare(b.label));
      const cells = us
        .map(
          (u) =>
            `<button class="stk-cell st-${u.status}${match(u) ? '' : ' dim'}${u.id === state.unit ? ' sel' : ''}" style="flex-grow:${Math.round(u.area)}" data-unit="${esc(u.id)}" title="${esc(u.id)} · ${fmt(u.area)} m² · ${STATUS[u.status].label}">${esc(u.label)}</button>`,
        )
        .join('');
      return `<div class="stk-row${f.n === state.floor ? ' cur' : ''}"><button class="stk-fl" data-floor="${f.n}">${f.n}</button><div class="stk-cells">${cells}</div></div>`;
    })
    .join('');
  const podium = state.building.floors.find((f) => f.podium);
  const matches = all.filter((u) => u.status === 'vacant' && u.area >= state.minArea).sort((a, b) => b.floor - a.floor);
  $('p-overview').innerHTML = `
    <div class="block kpis">
      <div class="kpi"><b>${fmt(s.total)} m²</b><span>Diện tích cho thuê (ước tính)</span></div>
      <div class="kpi"><b style="color:var(--ok)">${fmt(s.vacA)} m²</b><span>Còn trống · ${s.vac.length} ô</span></div>
      <div class="kpi"><b>${fmt(s.occ * 100)}%</b><span>Tỷ lệ lấp đầy</span></div>
      <div class="kpi"><b>${s.hold.length}</b><span>Ô đang đàm phán</span></div>
    </div>
    <div class="block">
      <div class="row between wrap gap-s"><h3 style="margin:0">Stacking plan</h3>
        <div class="row gap-s">
          <label class="small chk"><input type="checkbox" id="only-vac" ${state.onlyVacant ? 'checked' : ''}> Chỉ ô trống</label>
          <select id="min-area" style="width:auto;padding:4px 6px;font-size:12px">
            ${[0, 100, 150, 300, 400].map((v) => `<option value="${v}" ${v === state.minArea ? 'selected' : ''}>${v ? `≥ ${v} m²` : 'Mọi diện tích'}</option>`).join('')}
          </select>
        </div>
      </div>
      <p class="small muted" style="margin:6px 0">Mỗi hàng là một tầng, mỗi ô rộng theo diện tích. Bấm số tầng để xem mặt bằng 3D, bấm ô để xem chi tiết.</p>
      <div class="stacking">${rows}${podium ? '<div class="stk-row"><span class="stk-fl pod">1–2</span><div class="stk-cells"><span class="stk-cell pod">Sảnh · thương mại</span></div></div>' : ''}</div>
    </div>
    <div class="block"><h3>Ô trống phù hợp (${matches.length})</h3>
      <ul class="list">${
        matches
          .slice(0, 8)
          .map((u) => `<li class="clickable" data-unit="${esc(u.id)}"><span class="dot" style="background:${STATUS.vacant.color}"></span><span style="flex:1"><b>${esc(u.id)}</b> · tầng ${u.floor}<br><span class="small muted">${fmt(u.area)} m² · ${fmt(u.price)} đ/m²/tháng · bàn giao ${u.ready}</span></span></li>`)
          .join('') || '<li class="muted">Không có ô nào khớp bộ lọc.</li>'
      }</ul></div>`;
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
}

function highlightMatches() {
  if (state.floor != null || (!state.onlyVacant && !state.minArea)) return scene.setFloorHighlight(new Set());
  const fl = new Set([...state.units.values()].filter((u) => u.status === 'vacant' && u.area >= state.minArea).map((u) => u.floor));
  scene.setFloorHighlight(fl);
}

function renderUnit() {
  const u = state.unit && state.units.get(state.unit);
  const host = $('p-unit');
  if (!u) {
    host.innerHTML = `<div class="notice">Chọn một ô trên mô hình 3D hoặc trong stacking plan để xem diện tích, hướng, nắng và đặt lịch xem.</div>`;
    return;
  }
  const plan = state.building.plans[u.key];
  const a = analyzeUnit(plan, u, { day: state.day });
  const fit = getFit(u);
  const sm = sunStats(getSunMap(u.key), u.poly);
  const facing = a.facing.map(([d, n]) => `${d} (${n})`).join(', ') || 'Không có cửa sổ';
  const sunTotal = a.sunHours.morning + a.sunHours.afternoon;
  const tips = [];
  if (a.sunHours.afternoon >= 2) tips.push('Có nắng chiều chiếu trực tiếp: nên tính rèm hoặc kính Low-E, máy lạnh công suất lớn hơn.');
  if (a.facing.some(([d]) => d === 'Bắc' || d === 'Đông Bắc' || d === 'Tây Bắc') && sunTotal < 1.5) tips.push('Ánh sáng tán xạ đều, hợp làm khu làm việc tập trung.');
  if (a.facing.length >= 2) tips.push(`Ô góc, nhìn ${a.facing.length} hướng.`);
  if (sm.hotShare > 0.12) tips.push(`${fmt(sm.hotShare * 100)}% diện tích có nắng trực tiếp trên 2 giờ: nên chừa khoảng sát kính, xoay màn hình vuông góc với cửa sổ.`);
  host.innerHTML = `
    <div class="block row between"><div><h3 style="margin:0">Ô ${esc(u.id)}</h3><span class="small muted">Tầng ${u.floor} · mặt bằng kiểu ${esc(u.key)}</span></div><span class="pill st-pill st-${u.status}">${STATUS[u.status].label}</span></div>
    <table class="kv block">
      <tr><td>Diện tích</td><td><b>${fmt(u.area, 1)} m²</b> <span class="small muted">(tính theo tim tường, ước tính)</span></td></tr>
      <tr><td>Giá thuê (mô phỏng)</td><td>${fmt(u.price)} đ/m²/tháng<br><span class="small muted">≈ ${fmt((u.price * u.area) / 1e6, 1)} triệu đ/tháng</span></td></tr>
      <tr><td>Cửa sổ</td><td>${a.windows} ô kính · ${fmt(a.glazing, 1)} m mặt kính</td></tr>
      <tr><td>Hướng nhìn</td><td><b>${esc(facing)}</b></td></tr>
      <tr><td>Cửa vào</td><td>${a.entrance ? `Mở ra hành lang, quay về hướng ${compass8(a.entrance.bearing)} · rộng ${fmt(a.entrance.w, 1)} m` : 'Không xác định'}</td></tr>
      <tr><td>Tới lõi thang máy</td><td>≈ ${fmt(a.toCore)} m</td></tr>
      <tr><td>Nắng ngày ${esc(state.day.split('-').reverse().join('/'))}</td><td>${sunTotal ? `Có nắng vào ô: sáng ${fmt(a.sunHours.morning, 1)} h · chiều ${fmt(a.sunHours.afternoon, 1)} h` : 'Không có nắng trực tiếp'}<br><span class="small muted">${sm.litShare ? `${fmt(sm.litShare * 100)}% sàn có lúc được nắng chiếu, trung bình ${fmt(sm.avg, 1)} h/chỗ` : 'Sàn không có nắng chiếu tới'} · chưa tính nhà xung quanh</span></td></tr>
      <tr><td>Bàn giao</td><td>${u.ready ? `Từ ${u.ready}` : 'Đang có khách thuê'}</td></tr>
    </table>
    <div class="block card-s fit-card">
      <div class="row between wrap gap-s"><b>🪑 Bố trí thử</b><div class="seg" id="dens">${Object.entries(DENSITY).map(([k, d]) => `<button data-dens="${k}" aria-pressed="${k === state.density}">${d.label}</button>`).join('')}</div></div>
      <div class="fit-num"><b>${fit.seats}</b><span>chỗ ngồi<br>${fit.seats ? `${fmt(u.area / fit.seats, 1)} m²/người` : ''}</span></div>
      <label class="small chk"><input type="checkbox" id="show-desks" ${state.showDesks ? 'checked' : ''}> Hiện bàn ghế trên 3D</label>
      <p class="small muted" style="margin:6px 0 0">Bàn đôi đối diện ${fmt(DENSITY[state.density].along, 1)} × 0,7 m, lối đi ${fmt(DENSITY[state.density].aisle, 1)} m, chừa cửa, cột, lõi và mặt kính. Phương án sơ bộ để ước sức chứa.</p>
    </div>
    ${tips.length ? `<div class="block card-s small">${tips.map((t) => `• ${esc(t)}`).join('<br>')}</div>` : ''}
    <div class="block row gap-s wrap">
      <button class="btn btn-ghost btn-sm" id="btn-inside">👁 Nhìn từ trong ô</button>
      <button class="btn btn-ghost btn-sm" id="btn-link">🔗 Sao chép link ô</button>
      <button class="btn btn-primary btn-sm" data-contact data-solution="lease" data-tier="demo" data-feature="Đặt lịch xem ô ${esc(u.id)}" data-note="Muốn xem thực tế ô ${esc(u.id)} (${fmt(u.area)} m², tầng ${u.floor}).">📅 Đặt lịch xem thực tế</button>
    </div>
    <div class="block locked-stack" id="unit-locked"><h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3></div>`;
  $('unit-locked').append(
    lockedButton('Phương án fit-out đầy đủ (phòng họp, pantry), xuất PDF/DWG', { solution: 'lease' }),
    lockedButton('Ảnh 360° / quét LiDAR thực tế từng ô', { solution: 'lease' }),
    lockedButton('Đồng bộ trạng thái ô với CRM / phần mềm quản lý tòa nhà', { solution: 'lease', tier: 'enterprise' }),
  );
  $('btn-inside').onclick = () => {
    // look out towards the facade the unit mostly faces
    const best = a.facing[0]?.[0];
    const w = a.windowList.find((x) => compass8(x.bearing) === best);
    const look = w ? w.n : [0, 1];
    scene.insideView(u, look);
    toast('Kéo chuột để nhìn quanh. Bấm “Nhìn toàn bộ” để quay lại.', 'info', 3500);
  };
  $('dens').onclick = (e) => {
    const k = e.target.closest('[data-dens]')?.dataset.dens;
    if (!k) return;
    state.density = k;
    refreshExtras();
    renderUnit();
  };
  $('show-desks').onchange = (e) => {
    state.showDesks = e.target.checked;
    refreshExtras();
  };
  $('btn-link').onclick = async () => {
    const url = `${location.origin}${location.pathname}#u=${encodeURIComponent(u.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('Đã sao chép link tới ô này.', 'ok');
    } catch {
      toast(url, 'info', 6000);
    }
  };
}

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
      <li><b>Nạp bản vẽ</b><span>DXF từ AutoCAD, đơn vị mm/cm/m</span></li>
      <li><b>Gán lớp</b><span>Tự đoán theo tên lớp: tường, cửa, cửa sổ, cột, lõi, ranh giới ô</span></li>
      <li><b>Nhận dạng</b><span>Ghép cặp nét song song thành tường, đặt cửa vào tường, đọc mũi tên Bắc</span></li>
      <li><b>Dựng 3D</b><span>Đùn tường 3 m, khoét cửa, ô kính, cột, lõi</span></li>
      <li><b>Gắn dữ liệu cho thuê</b><span>Diện tích, hướng, nắng, trạng thái từng ô</span></li>
    </ol>
    <div class="block">
      <div class="row between wrap gap-s"><h3 style="margin:0">Kết quả nhận dạng</h3>
        ${keys.length > 1 ? `<div class="seg" id="plan-key">${keys.map((k) => `<button data-key="${k}" aria-pressed="${k === state.planKey}">Kiểu ${k}</button>`).join('')}</div>` : ''}
      </div>
      <p class="small muted" style="margin:6px 0">${b.sample ? `Bản vẽ mẫu kiểu ${esc(state.planKey)} (${range(state.planKey)}), file DXF tổng hợp, không phải bản vẽ của khách hàng.` : `Bản vẽ của bạn: ${esc(state.upload?.name || '')}`}</p>
      <table class="kv">
        <tr><td>Đơn vị bản vẽ</td><td>${plan.scale === 0.001 ? 'mm' : plan.scale === 0.01 ? 'cm' : plan.scale === 1 ? 'm' : plan.scale} <span class="small muted">(${esc(plan.scaleSource)})</span></td></tr>
        <tr><td>Kích thước sàn</td><td>${fmt(plan.bbox.maxX - plan.bbox.minX, 1)} × ${fmt(plan.bbox.maxY - plan.bbox.minY, 1)} m${plan.footprint && !plan.footprint.leaked ? ` · đường bao ≈ ${fmt(plan.footprint.area)} m²` : ''}</td></tr>
        ${plan.deskew ? `<tr><td>Xoay thẳng</td><td>${fmt(plan.deskew, 1)}° (bản vẽ gốc bị xoay)</td></tr>` : ''}
        <tr><td>Nét tường → tường</td><td>${st.faces} nét → <b>${st.walls}</b> đoạn tường${st.singles ? ` + ${st.singles} tường 1 nét` : ''}</td></tr>
        <tr><td>Cửa đi / cửa sổ</td><td><b>${st.doors}</b> / <b>${st.windows}</b></td></tr>
        <tr><td>Cột / lõi</td><td>${st.columns} / ${st.cores}</td></tr>
        <tr><td>Ô cho thuê</td><td><b>${st.areas}</b> · ${plan.areas.map((a) => `${esc(a.name)}: ${fmt(a.area)} m²`).join(', ')}</td></tr>
        <tr><td>Hướng Bắc</td><td>${fmt(plan.north)}° so với trục dọc bản vẽ ${plan.northFound ? '(đọc từ mũi tên Bắc)' : '(nhập tay)'}</td></tr>
      </table>
      ${plan.warnings.length ? `<div class="notice warn small" style="margin-top:8px">${plan.warnings.map(esc).join('<br>')}</div>` : ''}
      <div class="row gap-s wrap" style="margin-top:10px">
        <button class="btn btn-primary btn-sm" id="btn-play">▶ Xem dựng 3D từ bản vẽ</button>
        ${b.sample ? `<button class="btn btn-ghost btn-sm" id="dl-dxf">⬇ Tải DXF mẫu kiểu ${esc(state.planKey)}</button>` : '<button class="btn btn-ghost btn-sm" id="back-sample">↺ Về tòa mẫu</button>'}
      </div>
    </div>
    <div class="block card-s">
      <b>Thử với bản vẽ của bạn</b>
      <p class="small muted" style="margin:4px 0 8px">Nạp file <b>.dxf</b> mặt bằng một tầng. File DWG thì mở AutoCAD và chọn Save As → DXF. File được đọc ngay trên trình duyệt, không gửi lên máy chủ.</p>
      <div class="row gap-s wrap">
        <label class="btn btn-ghost btn-sm" style="display:inline-flex">📂 Chọn file .dxf<input type="file" id="file" accept=".dxf" hidden></label>
        <button class="btn btn-ghost btn-sm" id="messy">🧪 Thử bản vẽ “thực tế” mẫu</button>
        <a class="btn btn-ghost btn-sm" href="${MESSY_URL}" download>⬇ Tải file đó</a>
      </div>
      <p class="small muted" style="margin:6px 0 0">Bản vẽ mẫu tầng 7 (mô phỏng) vẽ kiểu hay gặp: mặt bằng chữ L gói trong block, xoay 12°, không khai báo đơn vị, tên lớp tiếng Việt, tường vẽ bằng hình chữ nhật lẫn nét đôi, vách kính một nét, cửa lật, cột tô hatch, có trục, kích thước, nội thất, khung tên.</p>
      <div id="mapping"></div>
    </div>
    <div class="block locked-stack" id="pipe-locked"><h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3></div>`;
  $('pipe-locked').append(
    lockedButton('Đọc DWG trực tiếp, PDF vector, nhiều tầng trong một file', { solution: 'lease' }),
    lockedButton('Ảnh scan / ảnh chụp mặt bằng → 3D bằng AI, có người kiểm tra', { solution: 'lease' }),
    lockedButton('Bối cảnh thành phố thật, view từ cửa sổ, che nắng do nhà lân cận', { solution: 'lease' }),
    lockedButton('Nhúng vào website cho thuê, quản lý nhiều tòa nhà', { solution: 'lease', tier: 'enterprise' }),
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
  $('dl-dxf')?.addEventListener('click', () => downloadBlob(sampleDxf(state.planKey), `mat-bang-kieu-${state.planKey}-mo-phong.dxf`, 'application/dxf'));
  $('back-sample')?.addEventListener('click', () => {
    state.upload = null;
    setBuilding(sampleBuilding());
  });
  $('file').addEventListener('change', onFile);
  $('messy').addEventListener('click', loadMessy);
  if (state.upload) renderMapping();
}

// ---------------------------------------------------------------- upload
const MESSY_URL = new URL('../../samples/mat-bang-tang-7-mo-phong.dxf', location.href).href;

async function loadMessy() {
  try {
    const text = await (await fetch(MESSY_URL)).text();
    openDxfText(text, 'mat-bang-tang-7-mo-phong.dxf');
    buildFromUpload({ floors: 12 });
  } catch (err) {
    console.error(err);
    toast('Không tải được bản vẽ mẫu.', 'error');
  }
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
  if (!/\.dxf$/i.test(f.name)) return toast('Bản demo chỉ đọc DXF. Với DWG, hãy Save As → DXF trong AutoCAD.', 'warn', 5000);
  const text = await f.text();
  if (!/SECTION/.test(text.slice(0, 2000)) && !/ENTITIES/.test(text)) return toast('Không phải file DXF dạng ASCII (DXF nhị phân chưa hỗ trợ).', 'error');
  try {
    if (!openDxfText(text, f.name)) return;
    renderMapping();
    toast(`Đọc được ${state.upload.layers.length} lớp. Kiểm tra bảng gán lớp rồi bấm “Dựng 3D”.`, 'ok', 4000);
  } catch (err) {
    console.error(err);
    toast('Không đọc được file DXF này.', 'error');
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
    <div style="margin-top:10px"><b class="small">${esc(up.name)}</b> · ${up.layers.length} lớp</div>
    <div class="map-table"><table class="data-table"><thead><tr><th>Lớp</th><th>Nội dung</th><th>Vai trò</th></tr></thead><tbody>
      ${up.layers
        .map(
          (l, i) =>
            `<tr><td>${esc(l.name)}</td><td class="small muted">${esc(counts(l))}</td><td><select data-layer="${i}">${KINDS.map(([k, n]) => `<option value="${k}" ${k === l.kind ? 'selected' : ''}>${n}</option>`).join('')}</select></td></tr>`,
        )
        .join('')}
    </tbody></table></div>
    <div class="form-grid" style="margin-top:8px">
      <label class="small">Số tầng<input type="number" id="up-floors" min="1" max="40" value="10"></label>
      <label class="small">Đơn vị<select id="up-scale"><option value="">Tự nhận</option><option value="0.001">mm</option><option value="0.01">cm</option><option value="1">m</option></select></label>
      <label class="small">Hướng Bắc (°)<input type="number" id="up-north" min="-360" max="360" placeholder="tự đọc"></label>
    </div>
    <button class="btn btn-primary btn-sm" id="up-build" style="margin-top:8px">Dựng 3D từ bản vẽ này</button>`;
  $('mapping').querySelectorAll('select[data-layer]').forEach((s) => s.addEventListener('change', () => (up.layers[Number(s.dataset.layer)].kind = s.value)));
  $('up-build').onclick = () =>
    buildFromUpload({
      scale: Number($('up-scale').value) || undefined,
      north: $('up-north').value === '' ? undefined : Number($('up-north').value),
      floors: Number($('up-floors').value) || 10,
    });
}

function buildFromUpload({ scale, north, floors: nFloors = 10 }) {
  const up = state.upload;
  {
    const mapping = Object.fromEntries(up.layers.map((l) => [l.name, l.kind]));
    let plan;
    try {
      plan = recognizePlan(up.doc, mapping, { scale, north });
    } catch (err) {
      console.error(err);
      return toast('Lỗi khi nhận dạng bản vẽ.', 'error');
    }
    if (!plan.walls.length) return toast('Không tìm thấy tường. Hãy gán đúng lớp tường rồi thử lại.', 'warn', 5000);
    const span = Math.max(plan.bbox.maxX - plan.bbox.minX, plan.bbox.maxY - plan.bbox.minY);
    if (span > 400 || span < 3) toast(`Sàn rộng ${fmt(span)} m, có thể sai đơn vị. Thử chọn đơn vị khác.`, 'warn', 5000);
    const n = Math.max(1, Math.min(40, nFloors));
    const floors = Array.from({ length: n }, (_, i) => ({ n: i + 1, elev: i * 3.8, h: 3.8, key: 'U' }));
    setBuilding(makeBuilding({ name: `${up.name} · ${n} tầng giả định`, plans: { U: plan }, floors, sample: false }));
    goFloor(1);
    showTab('pipe');
    toast(`Đã dựng: ${plan.stats.walls + plan.stats.singles} đoạn tường, ${plan.stats.doors} cửa, ${plan.stats.windows} cửa sổ, ${plan.areas.length} ô.`, 'ok', 4500);
  }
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
  if (state.sunMapOn) toast('Màu trên sàn: số giờ nắng chiếu trực tiếp trong ngày đang chọn, ở độ cao mặt bàn.', 'info', 4000);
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
    state.hour = 15;
    $('hour').value = '15';
    goBuilding();
    showTab('overview');
    scene.controls.autoRotate = true;
    await step(`<b>${esc(state.building.name)}</b><span>Mặt bằng từng tầng được dựng tự động từ bản vẽ 2D (DXF), không cần mô hình BIM.</span>`, 5000);
    scene.controls.autoRotate = false;
    state.onlyVacant = true;
    highlightMatches();
    renderOverview();
    const vac = [...state.units.values()].filter((u) => u.status === 'vacant').sort((a, b) => b.area - a.area);
    await step(`<b>${new Set(vac.map((u) => u.floor)).size} tầng còn ô trống sáng lên</b><span>Khách lọc theo diện tích, bấm vào tầng để xem.</span>`, 3800);
    state.onlyVacant = false;
    highlightMatches();
    renderOverview();
    const target = vac[0] || [...state.units.values()][0];
    goFloor(target.floor);
    await step(`<b>Tầng ${target.floor}</b><span>Các tầng phía trên được bóc ra; tường, cửa, cửa sổ, cột, lõi đúng như bản vẽ.</span>`, 4200);
    selectUnit(target.id);
    const fit = getFit(target);
    const a = analyzeUnit(state.building.plans[target.key], target, { day: state.day });
    await step(`<b>Ô ${esc(target.id)} · ${fmt(target.area)} m²</b><span>Nhìn về ${esc(a.facing.map(([d]) => d).join(', ') || '—')} · bố trí thử <b>${fit.seats} chỗ ngồi</b>.</span>`, 4800);
    state.sunMapOn = true;
    refreshExtras();
    renderToolbar();
    caption('<b>Nắng trong một ngày</b><span>Bóng nắng chạy theo giờ; màu trên sàn là số giờ nắng chiếu trực tiếp tại từng chỗ ngồi.</span>');
    state.hour = 7;
    if (!(await playDay({ from: 7, to: 17.5, ms: 9000 })) || !T.alive) throw new Error('stop');
    state.sunMapOn = false;
    refreshExtras();
    renderToolbar();
    const w = a.windowList.find((x) => compass8(x.bearing) === a.facing[0]?.[0]);
    scene.insideView(target, w ? w.n : [0, 1]);
    await step('<b>Đứng trong ô nhìn ra</b><span>Khách xem trước không gian, hướng nhìn và ánh sáng trước khi đi xem thực tế.</span>', 4500);
    state.hour = 18.6;
    $('hour').value = String(state.hour);
    goBuilding();
    scene.controls.autoRotate = true;
    await step('<b>Gửi link từng ô cho khách</b><span>Đặt lịch xem thực tế ngay trên trang. Đội cho thuê chỉ dẫn đi xem khách đã quan tâm thật.</span>', 5500);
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
$('legend').innerHTML = `<div class="small" style="font-weight:700;margin-bottom:4px">Trạng thái ô</div>${Object.values(STATUS)
  .map((s) => `<div class="legend-row"><span class="dot" style="background:${s.color};margin:0"></span>${s.label}</div>`)
  .join('')}<div class="small muted" style="margin-top:6px">Dữ liệu cho thuê là mô phỏng</div>`;
$('pkg').innerHTML = packagePanelHTML('lease');
document.querySelector('.side').addEventListener('click', (e) => {
  const u = e.target.closest('[data-unit]');
  const fl = e.target.closest('[data-floor]');
  if (u) selectUnit(u.dataset.unit, { fly: true });
  else if (fl) goFloor(Number(fl.dataset.floor));
});

// ---------------------------------------------------------------- start
try {
  setBuilding(sampleBuilding());
  const m = location.hash.match(/u=([^&]+)/);
  if (m && state.units.has(decodeURIComponent(m[1]))) selectUnit(decodeURIComponent(m[1]), { fly: true });
} catch (err) {
  console.error(err);
  toast('Không dựng được mô hình mẫu.', 'error');
}
$('loading').hidden = true;
$('site').textContent = SITE.label;
