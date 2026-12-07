import '../shared/styles.css';
import { mountChrome, lockedButton, packagePanelHTML, wireTabs, toast, fmt, esc } from '../shared/layout.js';
import { openContact } from '../shared/contact.js';
import { createMap, whenIdle, STYLES, maplibregl } from '../shared/map.js';
import { buildNetwork } from './network.js';
import { PROFILES, Simulation, SUNSET, SUNRISE, isNight } from './simulation.js';

mountChrome({ active: 'lighting' });
wireTabs(document.querySelector('.side'));
document.getElementById('collapse').addEventListener('click', () => document.getElementById('app').classList.toggle('side-collapsed'));

const BBOX = [105.8445, 21.0215, 105.8605, 21.0375];
const STATUS = {
  on: { label: 'Đang sáng', color: '#ffd166' },
  dim: { label: 'Giảm sáng', color: '#f2a93b' },
  off: { label: 'Tắt', color: '#55657a' },
  lamp: { label: 'Hỏng bóng / driver', color: '#ff4d4d' },
  offline: { label: 'Mất kết nối', color: '#a7b3c4' },
};
const hhmm = (min) => {
  const m = ((Math.floor(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

const map = createMap('map', {
  style: STYLES.dark,
  bounds: BBOX,
  fitBoundsOptions: { padding: 20 },
  maxBounds: [
    [BBOX[0] - 0.03, BBOX[1] - 0.02],
    [BBOX[2] + 0.03, BBOX[3] + 0.02],
  ],
});

let sim;
let selectedPopup;

map.on('load', async () => {
  await whenIdle(map);
  const network = buildNetwork(map, BBOX);
  if (network.lights.length < 50) {
    document.getElementById('loading').innerHTML = '<div>Không tải được dữ liệu đường phố. Hãy tải lại trang.</div>';
    return;
  }
  sim = new Simulation(network);
  addLayers(network);
  document.getElementById('loading').hidden = true;
  renderLegend();
  renderCabinets();
  renderRoi();
  renderLocked();
  document.getElementById('pkg').innerHTML = packagePanelHTML('lighting');
  sim.onTick = onTick;
  sim.onAlert = () => renderAlerts();
  sim.start();
  setSpeed(300);
  onTick();
  renderAlerts();
});

function addLayers(network) {
  map.addSource('lights', { type: 'geojson', data: network.lightsGeoJSON, promoteId: 'id' });
  map.addSource('cabinets', { type: 'geojson', data: network.cabinetsGeoJSON });
  const level = ['coalesce', ['feature-state', 'level'], 0];
  const status = ['coalesce', ['feature-state', 'status'], 'off'];
  map.addLayer({
    id: 'light-glow',
    type: 'circle',
    source: 'lights',
    paint: {
      'circle-color': '#ffc24a',
      'circle-blur': 1,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, ['*', level, 0.08], 18, ['*', level, 0.32]],
      'circle-opacity': ['*', 0.0055, level],
    },
  });
  map.addLayer({
    id: 'light-core',
    type: 'circle',
    source: 'lights',
    paint: {
      'circle-color': [
        'match',
        status,
        'on', STATUS.on.color,
        'dim', STATUS.dim.color,
        'lamp', STATUS.lamp.color,
        'offline', STATUS.offline.color,
        STATUS.off.color,
      ],
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 2.2, 17, 5, 19, 8],
      'circle-stroke-width': ['case', ['boolean', ['feature-state', 'selected'], false], 3, ['match', status, ['lamp', 'offline'], 1.2, 0]],
      'circle-stroke-color': ['case', ['boolean', ['feature-state', 'selected'], false], '#ffffff', '#111a26'],
    },
  });
  map.addLayer({
    id: 'cabinet-pt',
    type: 'circle',
    source: 'cabinets',
    paint: {
      'circle-color': '#1f9aa6',
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 5, 18, 10],
      'circle-stroke-width': 2,
      'circle-stroke-color': '#e8f7f8',
    },
  });
  map.addLayer({
    id: 'cabinet-label',
    type: 'symbol',
    source: 'cabinets',
    minzoom: 15,
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 11,
      'text-offset': [0, 1.3],
      'text-allow-overlap': false,
    },
    paint: { 'text-color': '#bfeef2', 'text-halo-color': '#0b1320', 'text-halo-width': 1.5 },
  });

  map.on('click', 'light-core', (e) => {
    const f = e.features?.[0];
    if (f) openLight(f.properties.id, e.lngLat);
  });
  map.on('click', 'cabinet-pt', (e) => {
    const f = e.features?.[0];
    if (!f) return;
    new maplibregl.Popup({ offset: 10 })
      .setLngLat(e.lngLat)
      .setHTML(cabinetHTML(f.properties.id))
      .addTo(map);
  });
  for (const id of ['light-core', 'cabinet-pt']) {
    map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
  }
}

let lastSelected = null;
function select(id) {
  if (lastSelected !== null) map.setFeatureState({ source: 'lights', id: lastSelected }, { selected: false });
  lastSelected = id;
  if (id !== null) map.setFeatureState({ source: 'lights', id }, { selected: true });
}

function lightHTML(l) {
  const s = sim.lightView(l);
  const st = STATUS[s.status];
  return `
    <div style="min-width:220px">
      <div class="row between"><b>${esc(l.code)}</b><span class="small" style="color:${st.color === '#ffd166' ? '#b07a00' : st.color}">● ${st.label}</span></div>
      <table class="data-table" style="margin:6px 0">
        <tr><td>Loại đèn</td><td>${esc(l.typeLabel)}</td></tr>
        <tr><td>Tuyến</td><td>${esc(l.roadLabel)}</td></tr>
        <tr><td>Tủ điện</td><td>${esc(sim.cabinet(l.cabinet).name)} · ${esc(PROFILES[sim.cabinet(l.cabinet).profile].name)}</td></tr>
        <tr><td>Mức sáng</td><td>${s.status === 'offline' ? 'không rõ' : `${Math.round(s.level)}%`}</td></tr>
        <tr><td>Công suất</td><td>${s.status === 'offline' ? 'không rõ' : `${Math.round(s.power)} W`}</td></tr>
        ${l.override !== null ? `<tr><td>Điều khiển</td><td>Tay: ${l.override}%</td></tr>` : ''}
      </table>
      ${
        l.smart
          ? `<div class="row gap-s wrap">
              <button class="btn btn-ghost btn-sm" data-ovr="100">100%</button>
              <button class="btn btn-ghost btn-sm" data-ovr="50">50%</button>
              <button class="btn btn-ghost btn-sm" data-ovr="0">Tắt</button>
              ${l.override !== null ? '<button class="btn btn-ghost btn-sm" data-ovr="auto">Theo kịch bản</button>' : ''}
            </div>
            <p class="small muted" style="margin:6px 0 0">Điều khiển trên mô hình mô phỏng. Điều khiển đèn thật có trong gói PoC.</p>`
          : '<p class="small muted" style="margin:0">Đèn sodium chưa có bộ điều khiển: chỉ bật/tắt theo tủ, không giảm sáng.</p>'
      }
    </div>`;
}

function openLight(id, lngLat) {
  const l = sim.lights[id];
  select(id);
  selectedPopup?.remove();
  selectedPopup = new maplibregl.Popup({ offset: 12, maxWidth: '300px' })
    .setLngLat(lngLat || l.coord)
    .setHTML(lightHTML(l))
    .addTo(map);
  selectedPopup.on('close', () => {
    if (lastSelected === id) select(null);
  });
  wirePopup(l);
}
function wirePopup(l) {
  selectedPopup.getElement().querySelectorAll('[data-ovr]').forEach((b) =>
    b.addEventListener('click', () => {
      l.override = b.dataset.ovr === 'auto' ? null : Number(b.dataset.ovr);
      sim.refresh();
      selectedPopup.setHTML(lightHTML(l));
      wirePopup(l);
    }),
  );
}

function cabinetHTML(id) {
  const c = sim.cabinet(id);
  const st = sim.cabinetStats(id);
  return `<div style="min-width:200px"><b>${esc(c.name)}</b>
    <div class="small muted">${st.count} đèn · ${PROFILES[c.profile].name}</div>
    <div class="small" style="margin-top:4px">Đang sáng ${st.lit} · Lỗi ${st.faults} · ${fmt(st.kw, 1)} kW</div></div>`;
}

// ---------- Panels ----------
function onTick() {
  const t = sim.time;
  document.getElementById('clock').textContent = hhmm(t);
  document.getElementById('daylight').innerHTML = isNight(t)
    ? `<span style="color:#f2a93b">● Ban đêm</span> <span class="muted">· mặt trời mọc ${hhmm(SUNRISE)}</span>`
    : `<span class="muted">○ Ban ngày · mặt trời lặn ${hhmm(SUNSET)}</span>`;

  // push only changed feature-states
  for (const ch of sim.drainChanges()) map.setFeatureState({ source: 'lights', id: ch.id }, { level: ch.level, status: ch.status });

  const k = sim.kpis();
  document.getElementById('kpis').innerHTML = `
    <div class="kpi"><b>${fmt(k.total)}</b><span>Đèn trong khu vực</span></div>
    <div class="kpi"><b>${fmt(k.lit)}</b><span>Đang sáng / giảm sáng</span></div>
    <div class="kpi"><b style="color:var(--danger)">${fmt(k.openAlerts)}</b><span>Cảnh báo chưa xử lý</span></div>
    <div class="kpi"><b>${fmt(k.kw, 1)}</b><span>Công suất hiện tại (kW)</span></div>
    <div class="kpi"><b>${fmt(k.kwh24, 0)}</b><span>Điện năng 24h (kWh)</span></div>
    <div class="kpi"><b style="color:var(--ok)">${k.saving24 === null ? '–' : `${fmt(k.saving24, 0)}%`}</b><span>Tiết kiệm so với đèn cũ bật cố định</span></div>`;
  drawChart();
  if (document.querySelector('[data-panel="cab"]:not([hidden])')) updateCabinetStats();
}

function drawChart() {
  const svg = document.getElementById('chart');
  const { actual, baseline, cursor } = sim.history();
  const W = 340, H = 120, P = 22;
  const max = Math.max(1, ...baseline, ...actual) * 1.1;
  const x = (i) => P + (i / (actual.length - 1)) * (W - P - 4);
  const y = (v) => H - 16 - (v / max) * (H - 26);
  const path = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const ticks = [0, 6, 12, 18, 24].map((h) => {
    // history is a rolling 24h window ending at "now"
    const i = (h / 24) * (actual.length - 1);
    const label = hhmm(sim.time - (24 - h) * 60);
    return `<text x="${x(i)}" y="${H - 3}" font-size="9" fill="var(--muted)" text-anchor="middle">${label}</text>`;
  });
  svg.innerHTML = `
    <line x1="${P}" x2="${W - 4}" y1="${y(0)}" y2="${y(0)}" stroke="var(--line)"/>
    <text x="2" y="${y(max / 1.1) + 3}" font-size="9" fill="var(--muted)">${fmt(max / 1.1, 0)}</text>
    <path d="${path(baseline)}" fill="none" stroke="#8e9aab" stroke-width="1.5" stroke-dasharray="3 3"/>
    <path d="${path(actual)}L${x(actual.length - 1)},${y(0)}L${x(0)},${y(0)}Z" fill="#f2a93b" opacity=".18"/>
    <path d="${path(actual)}" fill="none" stroke="#f2a93b" stroke-width="2"/>
    ${ticks.join('')}`;
  void cursor;
}

function renderAlerts() {
  const alerts = sim.alerts.filter((a) => a.state !== 'resolved').slice(0, 40);
  document.getElementById('alert-count').textContent = `(${sim.alerts.filter((a) => a.state !== 'resolved').length})`;
  const ul = document.getElementById('alerts');
  if (!alerts.length) {
    ul.innerHTML = '<li class="muted">Không có cảnh báo.</li>';
    return;
  }
  ul.innerHTML = alerts
    .map((a) => {
      const l = sim.lights[a.lightId];
      return `<li class="clickable" data-light="${a.lightId}">
        <span class="dot" style="background:${STATUS[a.kind].color}"></span>
        <div style="flex:1"><b>${STATUS[a.kind].label}</b> · ${esc(l.code)}<div class="small muted">${hhmm(a.time)} · ${esc(sim.cabinet(l.cabinet).name)} · ${a.state === 'assigned' ? 'đã giao đội bảo trì' : 'mới'}</div></div>
        <div class="row gap-s">
          ${a.state === 'new' ? `<button class="btn btn-ghost btn-sm" data-assign="${a.id}">Giao việc</button>` : ''}
          <button class="btn btn-ghost btn-sm" data-resolve="${a.id}">Đã sửa</button>
        </div></li>`;
    })
    .join('');
}
document.getElementById('alerts').addEventListener('click', (e) => {
  const assign = e.target.closest('[data-assign]');
  const resolve = e.target.closest('[data-resolve]');
  if (assign) {
    sim.assign(Number(assign.dataset.assign));
    toast('Đã tạo lệnh bảo trì (mô phỏng).', 'ok');
    renderAlerts();
    return;
  }
  if (resolve) {
    sim.resolve(Number(resolve.dataset.resolve));
    renderAlerts();
    onTick();
    return;
  }
  const li = e.target.closest('[data-light]');
  if (li) flyTo(Number(li.dataset.light));
});

function flyTo(id) {
  const l = sim.lights[id];
  map.flyTo({ center: l.coord, zoom: 18, speed: 1.6 });
  map.once('moveend', () => openLight(id));
}

document.getElementById('analyse').addEventListener('click', () => {
  const found = sim.detectAnomalies();
  const ul = document.getElementById('anomalies');
  document.getElementById('analyse-note').textContent = found.length
    ? `Tìm thấy ${found.length} đèn bất thường trong ${fmt(sim.lights.length)} đèn (so sánh với các đèn cùng tủ, cùng loại).`
    : 'Không phát hiện bất thường. Thử chạy mô phỏng thêm vài giờ rồi phân tích lại.';
  ul.innerHTML = found
    .slice(0, 20)
    .map(
      (a) => `<li class="clickable" data-light="${a.light.id}">
      <span class="dot" style="background:${a.kind === 'dayburn' ? '#ff8c42' : '#c56cf0'}"></span>
      <div style="flex:1"><b>${a.kind === 'dayburn' ? 'Sáng ban ngày' : 'Tiêu thụ vượt định mức'}</b> · ${esc(a.light.code)}
      <div class="small muted">${esc(a.reason)}</div></div></li>`,
    )
    .join('');
  if (found.length > 20) ul.insertAdjacentHTML('beforeend', `<li class="muted small">… và ${found.length - 20} đèn khác</li>`);
});
document.getElementById('anomalies').addEventListener('click', (e) => {
  const li = e.target.closest('[data-light]');
  if (li) flyTo(Number(li.dataset.light));
});

// Speed / play
const playBtn = document.getElementById('play');
playBtn.addEventListener('click', () => {
  if (sim.running) sim.stop();
  else sim.start();
  playBtn.textContent = sim.running ? '⏸ Tạm dừng' : '▶ Chạy';
});
function setSpeed(v) {
  sim.speed = v;
  document.querySelectorAll('#speed button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === v)));
}
document.getElementById('speed').addEventListener('click', (e) => {
  const b = e.target.closest('[data-speed]');
  if (b && sim) setSpeed(Number(b.dataset.speed));
});

// Cabinets
function renderCabinets() {
  const all = document.getElementById('all-profile');
  all.innerHTML = `<option value="">— chọn kịch bản —</option>${Object.entries(PROFILES)
    .map(([k, p]) => `<option value="${k}">${p.name}</option>`)
    .join('')}`;
  all.onchange = () => {
    if (!all.value) return;
    sim.cabinets.forEach((c) => (c.profile = all.value));
    sim.refresh();
    renderCabinetList();
    toast(`Đã áp dụng “${PROFILES[all.value].name}” cho ${sim.cabinets.length} tủ.`, 'ok');
    all.value = '';
  };
  renderCabinetList();
}
function renderCabinetList() {
  const ul = document.getElementById('cabinets');
  ul.innerHTML = sim.cabinets
    .map(
      (c) => `<li style="flex-direction:column;align-items:stretch" data-cab="${c.id}">
      <div class="row between"><b class="clickable" data-fly-cab="${c.id}" style="cursor:pointer">${esc(c.name)}</b><span class="small muted" data-cab-stat="${c.id}"></span></div>
      <select data-profile="${c.id}">${Object.entries(PROFILES)
        .map(([k, p]) => `<option value="${k}" ${k === c.profile ? 'selected' : ''}>${p.name}</option>`)
        .join('')}</select>
      <div class="small muted">${PROFILES[c.profile].desc}</div></li>`,
    )
    .join('');
  updateCabinetStats();
}
function updateCabinetStats() {
  sim.cabinets.forEach((c) => {
    const el = document.querySelector(`[data-cab-stat="${c.id}"]`);
    if (!el) return;
    const st = sim.cabinetStats(c.id);
    el.textContent = `${st.count} đèn (${st.smart} LED thông minh) · ${fmt(st.kw, 1)} kW${st.faults ? ` · ${st.faults} lỗi` : ''}`;
  });
}
document.getElementById('cabinets').addEventListener('change', (e) => {
  const sel = e.target.closest('[data-profile]');
  if (!sel) return;
  sim.cabinet(Number(sel.dataset.profile)).profile = sel.value;
  sim.refresh();
  renderCabinetList();
});
document.getElementById('cabinets').addEventListener('click', (e) => {
  const b = e.target.closest('[data-fly-cab]');
  if (!b) return;
  const c = sim.cabinet(Number(b.dataset.flyCab));
  map.flyTo({ center: c.coord, zoom: 17 });
});

// ROI calculator
const ROI_FIELDS = [
  ['lights', 'Số đèn', 'đèn'],
  ['oldW', 'Công suất đèn cũ (TB)', 'W'],
  ['newW', 'Công suất LED mới (TB)', 'W'],
  ['hours', 'Số giờ chiếu sáng / đêm', 'giờ'],
  ['dimSaving', 'Tiết kiệm thêm nhờ giảm sáng', '%'],
  ['price', 'Giá điện (giả định)', 'đ/kWh'],
  ['capex', 'Đầu tư mỗi đèn: LED + bộ điều khiển (giả định)', 'đ'],
  ['co2', 'Hệ số phát thải lưới điện (giả định)', 'kg CO₂/kWh'],
];
function renderRoi() {
  const d = sim.roiDefaults();
  const form = document.getElementById('roi');
  form.innerHTML = ROI_FIELDS.map(
    ([k, label, unit]) => `<label style="margin-bottom:8px"><span>${label} <span class="muted small">(${unit})</span></span>
      <input type="number" step="any" min="0" name="${k}" value="${d[k]}"></label>`,
  ).join('');
  form.addEventListener('input', computeRoi);
  computeRoi();
}
let lastRoi = null;
function computeRoi() {
  const form = document.getElementById('roi');
  const v = Object.fromEntries([...new FormData(form)].map(([k, x]) => [k, Number(x) || 0]));
  const days = 365;
  const oldKwh = (v.lights * v.oldW * v.hours * days) / 1000;
  const newKwh = ((v.lights * v.newW * v.hours * days) / 1000) * (1 - v.dimSaving / 100);
  const saveKwh = Math.max(0, oldKwh - newKwh);
  const saveMoney = saveKwh * v.price;
  const capex = v.lights * v.capex;
  const payback = saveMoney > 0 ? capex / saveMoney : Infinity;
  const tco2 = (saveKwh * v.co2) / 1000;
  lastRoi = { v, oldKwh, newKwh, saveKwh, saveMoney, capex, payback, tco2 };
  document.getElementById('roi-out').innerHTML = `
    <div class="kpi"><b>${fmt(saveKwh / 1000, 0)}</b><span>MWh tiết kiệm / năm</span></div>
    <div class="kpi"><b style="color:var(--ok)">${oldKwh ? fmt((saveKwh / oldKwh) * 100, 0) : 0}%</b><span>Giảm điện năng</span></div>
    <div class="kpi"><b>${fmt(saveMoney / 1e6, 0)}</b><span>Triệu đồng / năm</span></div>
    <div class="kpi"><b>${Number.isFinite(payback) ? fmt(payback, 1) : '–'}</b><span>Năm hoàn vốn</span></div>
    <div class="kpi"><b>${fmt(tco2, 0)}</b><span>Tấn CO₂ giảm / năm</span></div>
    <div class="kpi"><b>${fmt(capex / 1e9, 2)}</b><span>Tỷ đồng đầu tư</span></div>`;
  document.getElementById('roi-note').textContent =
    'Ước tính sơ bộ, chưa gồm chi phí bảo trì giảm, tuổi thọ đèn và giá điện theo khung giờ. PoC sẽ đo trên dữ liệu tiêu thụ thật.';
}
document.getElementById('roi-send').addEventListener('click', () => {
  const r = lastRoi;
  openContact({
    solution: 'lighting',
    tier: 'poc',
    note: `Kết quả tính nhanh trên demo: ${fmt(r.v.lights)} đèn, ${fmt(r.v.oldW)}W → ${fmt(r.v.newW)}W, tiết kiệm khoảng ${fmt(r.saveKwh / 1000, 0)} MWh/năm (~${fmt(r.saveMoney / 1e6, 0)} triệu đồng/năm), hoàn vốn ~${Number.isFinite(r.payback) ? fmt(r.payback, 1) : '–'} năm. Tôi muốn đánh giá trên số liệu thật.`,
  });
});

function renderLocked() {
  const cab = document.getElementById('cab-locked');
  cab.innerHTML = '<h3 class="small muted" style="margin:0 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  cab.append(
    lockedButton('Kết nối tủ điện, bộ điều khiển thật (MQTT, NB-IoT, LoRaWAN, DALI)', { solution: 'lighting' }),
    lockedButton('Lịch theo mùa, ngày lễ, sự kiện', { solution: 'lighting' }),
    lockedButton('Phân quyền đa đơn vị, tích hợp IOC', { solution: 'lighting', tier: 'enterprise' }),
  );
  const roi = document.getElementById('roi-locked');
  roi.innerHTML = '<h3 class="small muted" style="margin:0 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  roi.append(
    lockedButton('Báo cáo đầu tư chi tiết theo tuyến, theo năm', { solution: 'lighting' }),
    lockedButton('Dự báo hỏng hóc 30 ngày bằng machine learning', { solution: 'lighting' }),
    lockedButton('Báo cáo tháng tự động, app hiện trường cho đội bảo trì', { solution: 'lighting', tier: 'enterprise' }),
  );
}

function renderLegend() {
  document.getElementById('legend').innerHTML =
    Object.values(STATUS)
      .map((s) => `<div class="legend-row"><span class="dot" style="background:${s.color};margin:0"></span>${s.label}</div>`)
      .join('') + '<div class="legend-row"><span class="dot" style="background:#1f9aa6;margin:0;outline:2px solid #e8f7f8"></span>Tủ điện</div>';
}

