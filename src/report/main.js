import '../shared/styles.css';
import '../lighting/lighting.css';
import './report.css';
import { mountChrome, packagePanelHTML, wireTabs, toast, esc, fmt, lockedButton, downloadBlob, interactionGuard } from '../shared/layout.js';
import { createMap, whenIdle, STYLES, maplibregl, distanceM } from '../shared/map.js';
import { makeNamer, roadSampler, wardIndex } from '../shared/roads.js';
import { buildRouter } from '../lighting/routing.js';
import { ReportHub, CATS, UNITS, STATUS, PRIO, CHANNELS, rng, hhmm, stamp, dur, fmtDay, dateOf, DAY, maskName, maskPhone, photoSVG } from './model.js';
import { createCitizenApp } from './citizen.js';

mountChrome({ active: 'report' });
const $ = (id) => document.getElementById(id);
const showTab = wireTabs(document.querySelector('.side'));
$('collapse').addEventListener('click', () => $('app').classList.toggle('side-collapsed'));

const BBOX = [105.783, 21.022, 105.812, 21.045];
const map = createMap('map', { style: STYLES.light, bounds: BBOX, fitBoundsOptions: { padding: { top: 70, bottom: 10, left: 10, right: 10 } } });
const fc = (features) => ({ type: 'FeatureCollection', features });
const app = { map, hub: null, selected: null, colorBy: 'status', publicMode: false, qFilter: 'review', qCat: '', qWard: '' };
window.__report = app;
app.select = (id, fly) => select(id, fly);
app.changed = () => changed();
app.markDirty = () => (dirty = true);
let markers = new Map();
let dirty = true;

map.on('load', async () => {
  await whenIdle(map);
  const rand = rng(7);
  const sampler = roadSampler(map, BBOX, rand);
  if (sampler.count < 50) {
    $('loading-text').textContent = 'Không tải được dữ liệu đường phố. Hãy tải lại trang.';
    return;
  }
  const namer = makeNamer(map);
  const { wards, wardOf, fromOSM } = wardIndex(map, BBOX, ['Khu vực Tây Bắc', 'Khu vực Đông Bắc', 'Khu vực Tây Nam', 'Khu vực Đông Nam']);
  $('loading-text').textContent = 'Đang dựng đồ thị đường cho định tuyến…';
  await new Promise((r) => setTimeout(r, 20));
  const router = buildRouter(map, BBOX);
  const hub = new ReportHub({ sampler, namer, wardOf, wards, router });
  app.hub = hub;
  app.citizen = createCitizenApp(app);
  install();
  buildPanels();
  wire();
  $('loading').hidden = true;
  $('site-sub').textContent = `Khu Cầu Giấy, Hà Nội · ${wards.length} ${fromOSM ? 'phường (theo nhãn OSM)' : 'khu vực'}, ${hub.crews.length} tổ xử lý, ${fmt(hub.history.length)} phản ánh 90 ngày qua. Đường, tên phố là dữ liệu OSM thật; phản ánh, người dân, đơn vị là mô phỏng.`;
  hub.start();
  setSpeed(60);
  updatePanels();
});

// ---------- map ----------
function reportsGeo() {
  const h = app.hub;
  return fc(
    h.reports
      .filter((r) => r.status !== 'merged' && (r.status !== 'closed' || h.t - r.created < DAY) && r.status !== 'rejected' && (!app.publicMode || r.status !== 'new'))
      .map((r) => ({ type: 'Feature', id: r.id, properties: { id: r.id, status: r.status, cat: r.cat, n: r.reporters, overdue: STATUS[r.status].open && h.t > r.deadline ? 1 : 0, sel: app.selected === r.id ? 1 : 0, mine: r.mine ? 1 : 0 }, geometry: { type: 'Point', coordinates: r.coord } })),
  );
}
function colorExpr() {
  if (app.colorBy === 'cat') return ['match', ['get', 'cat'], ...Object.entries(CATS).flatMap(([k, c]) => [k, c.color]), '#999'];
  return ['match', ['get', 'status'], ...Object.entries(STATUS).flatMap(([k, s]) => [k, s.color]), '#999'];
}
function install() {
  const before = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  map.addLayer({ id: 'admin-ward', type: 'line', source: 'openmaptiles', 'source-layer': 'boundary', filter: ['all', ['>=', ['get', 'admin_level'], 6], ['<=', ['get', 'admin_level'], 9], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': '#c2185b', 'line-width': 1.4, 'line-dasharray': [3, 2], 'line-opacity': 0.55 } }, before);
  map.addSource('hist', { type: 'geojson', data: fc(app.hub.history.map((h) => ({ type: 'Feature', properties: { cat: h.cat }, geometry: { type: 'Point', coordinates: h.p } }))) });
  map.addLayer({ id: 'heat', type: 'heatmap', source: 'hist', layout: { visibility: 'none' }, paint: { 'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 13, 14, 17, 40], 'heatmap-intensity': 0.7, 'heatmap-opacity': 0.75, 'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(0,0,0,0)', 0.2, '#ffe082', 0.5, '#ff8c42', 0.8, '#e53935', 1, '#7b1fa2'] } }, before);
  map.addSource('hot', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'hot-ring', type: 'circle', source: 'hot', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 10, 17, 40], 'circle-color': ['get', 'color'], 'circle-opacity': 0.18, 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'hot-label', type: 'symbol', source: 'hot', layout: { 'text-field': ['concat', ['get', 'n'], ' lần'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-offset': [0, 2.2], 'text-allow-overlap': true }, paint: { 'text-color': '#1d2733', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });
  map.addSource('trip', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'trip-line', type: 'line', source: 'trip', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3.5, 'line-opacity': 0.8, 'line-dasharray': [1, 1.6] } });
  map.addSource('tour', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'tour-line', type: 'line', source: 'tour', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#5b6ee1', 'line-width': 5, 'line-opacity': 0.55 } });
  map.addSource('reports', { type: 'geojson', data: reportsGeo() });
  map.addLayer({ id: 'rep-pulse', type: 'circle', source: 'reports', filter: ['==', ['get', 'overdue'], 1], paint: { 'circle-radius': 14, 'circle-color': '#ff3b3b', 'circle-opacity': 0.35 } });
  map.addLayer({ id: 'rep', type: 'circle', source: 'reports', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, ['+', 4, ['min', ['get', 'n'], 6]], 17, ['+', 8, ['*', 1.5, ['min', ['get', 'n'], 6]]]], 'circle-color': colorExpr(), 'circle-stroke-color': ['case', ['==', ['get', 'sel'], 1], '#111', ['==', ['get', 'mine'], 1], '#ff5a5f', '#fff'], 'circle-stroke-width': ['case', ['==', ['get', 'sel'], 1], 3.5, ['==', ['get', 'mine'], 1], 3, 1.6] } });
  map.addLayer({ id: 'rep-n', type: 'symbol', source: 'reports', filter: ['>', ['get', 'n'], 1], layout: { 'text-field': ['to-string', ['get', 'n']], 'text-font': ['Noto Sans Bold'], 'text-size': 10, 'text-allow-overlap': true }, paint: { 'text-color': '#fff' } });
  map.on('click', 'rep', (e) => e.features?.[0] && select(e.features[0].properties.id));
  map.on('click', 'hot-ring', (e) => {
    const f = e.features?.[0];
    if (f) showTab('hot');
  });
  for (const id of ['rep', 'hot-ring']) {
    map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
  }
  let ph = 0;
  setInterval(() => {
    ph += 0.35;
    if (map.getLayer('rep-pulse')) map.setPaintProperty('rep-pulse', 'circle-radius', 12 + 7 * Math.abs(Math.sin(ph)));
  }, 120);
  renderLegend();
}
function syncMap() {
  const h = app.hub;
  if (dirty) {
    map.getSource('reports').setData(reportsGeo());
    dirty = false;
  }
  // crews as HTML markers
  for (const c of h.crews) {
    let m = markers.get(c.id);
    if (!m) {
      const el = document.createElement('div');
      el.className = 'tech-marker crew';
      el.textContent = c.icon;
      el.title = `${c.name} · ${UNITS[c.unit].name}`;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        crewPopup(c);
      });
      m = new maplibregl.Marker({ element: el }).setLngLat(c.pos).addTo(map);
      markers.set(c.id, m);
    }
    m.setLngLat(c.pos);
    m.getElement().classList.toggle('moving', !!c.trip);
    m.getElement().classList.toggle('idle', c.job === null);
    m.getElement().style.display = app.publicMode ? 'none' : '';
  }
  map.getSource('trip').setData(
    fc(h.crews.filter((c) => c.trip && !app.publicMode).map((c) => ({ type: 'Feature', properties: { color: CATS[h.reports[c.job].cat].color }, geometry: { type: 'LineString', coordinates: c.trip.coords } }))),
  );
}
function crewPopup(c) {
  const h = app.hub;
  const job = c.job !== null ? h.reports[c.job] : null;
  new maplibregl.Popup({ offset: 16, maxWidth: '300px' })
    .setLngLat(c.pos)
    .setHTML(`<b>${c.icon} ${esc(c.name)}</b><div class="small muted">${esc(UNITS[c.unit].name)} · tổ trưởng ${esc(c.lead)}</div>
      <div class="small" style="margin-top:6px">${job ? `${job.status === 'enroute' ? 'Đang đến' : 'Đang xử lý'} <b>${esc(job.code)}</b>${job.status === 'enroute' ? `, tới lúc ${hhmm(job.eta)}` : ''}` : 'Đang rảnh'} · hàng chờ ${c.queue.filter((x) => x !== c.job).length} · xong hôm nay ${c.doneToday}</div>`)
    .addTo(map);
}
function select(id, fly = false) {
  app.selected = id;
  dirty = true;
  const r = app.hub.reports[id];
  if (fly) map.flyTo({ center: r.coord, zoom: Math.max(map.getZoom(), 16), speed: 1.4 });
  renderDrawer();
}

// ---------- drawer (report detail) ----------
const drawer = $('drawer');
function renderDrawer() {
  const h = app.hub;
  if (app.selected === null) {
    drawer.hidden = true;
    return;
  }
  const r = h.reports[app.selected];
  if (drawer.contains(document.activeElement) && ['SELECT', 'INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  drawer.hidden = false;
  const st = STATUS[r.status];
  const left = r.deadline - h.t;
  const pub = app.publicMode;
  const crew = r.crew !== null ? h.crews[r.crew] : null;
  const dup = r.dupOf !== null ? h.reports[r.dupOf] : null;
  const scroll = drawer.scrollTop;
  drawer.innerHTML = `<div class="drawer-head"><div class="row between"><b style="font-size:15px">${CATS[r.cat].icon} ${esc(r.code)}</b><button class="icon-btn" data-close aria-label="Đóng">✕</button></div>
      <div class="row gap-s wrap" style="margin-top:4px"><span class="pill" style="--c:${st.color}">${st.label}</span><span class="pill" style="--c:${CATS[r.cat].color}">${CATS[r.cat].short}</span><span class="pill" style="--c:${PRIO[r.prio].color}">${PRIO[r.prio].label}</span>${r.reporters > 1 ? `<span class="pill" style="--c:#5b6ee1">${r.reporters} người báo</span>` : ''}</div></div>
    <div class="drawer-body">
      <p style="margin:0 0 8px">“${esc(r.text)}”</p>
      <div class="photo-row" style="margin-bottom:8px"><figure class="ph"><img src="${r.photo || photoSVG(r.cat)}" alt="Ảnh người dân gửi"><figcaption>${r.photo ? 'Ảnh người dân gửi' : 'Trước (minh họa)'}</figcaption></figure>${r.after ? `<figure class="ph"><img src="${photoSVG(r.cat, true)}" alt="Ảnh sau xử lý"><figcaption>Sau xử lý</figcaption></figure>` : ''}</div>
      <table class="kv">
        <tr><td>Địa điểm</td><td>${esc(r.addr)}</td></tr>
        <tr><td>Tiếp nhận</td><td>${stamp(r.created)} · ${CHANNELS[r.channel]}</td></tr>
        <tr><td>Người phản ánh</td><td>${pub ? 'Ẩn trong chế độ công khai' : `${esc(maskName(r.citizen.name))} · ${maskPhone(r.citizen.phone)}`}</td></tr>
        <tr><td>Đơn vị xử lý</td><td>${esc(UNITS[r.unit].name)}${crew && !pub ? `<div class="small muted">Tổ ${esc(crew.name)} · ${esc(crew.lead)}</div>` : ''}</td></tr>
        <tr><td>Hạn xử lý</td><td class="${STATUS[r.status].open && left < 0 ? 'bad' : ''}">${stamp(r.deadline)} (${dur(r.sla)})${STATUS[r.status].open ? `<div class="small">${left < 0 ? `Quá hạn ${dur(-left)}` : `Còn ${dur(left)}`}</div>` : r.doneAt !== undefined ? `<div class="small ${r.doneAt <= r.deadline ? 'ok' : 'bad'}">Xử lý trong ${dur(r.doneAt - r.created)} · ${r.doneAt <= r.deadline ? 'đúng hạn' : 'trễ hạn'}</div>` : ''}</td></tr>
        ${r.rating ? `<tr><td>Đánh giá</td><td>${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}${r.comment ? `<div class="small muted">${esc(r.comment)}</div>` : ''}</td></tr>` : ''}
      </table>
      ${pub ? '' : aiBox(r, dup)}
      ${pub ? '' : actionsFor(r, dup)}
      <h3 style="margin-top:14px">Diễn biến</h3>
      <ul class="timeline">${r.events.map((e) => `<li style="--c:${STATUS[e.status].color}"><div class="when">${stamp(e.t)} · ${STATUS[e.status].label}</div>${esc(e.note)}</li>`).join('')}</ul>
      ${pub ? '' : `<div class="small muted">Thông báo đã gửi người dân: ${h.notices.filter((n) => n.rid === r.id).length} lần</div>`}
    </div>`;
  drawer.scrollTop = scroll;
}
function aiBox(r, dup) {
  return `<div class="ai-box"><div class="row between"><b>🤖 AI phân loại</b><span class="small muted">${r.ai.invalid ? 'nghi ngoài thẩm quyền' : `tin cậy ${Math.round(r.ai.conf * 100)}%`}</span></div>
    ${r.ai.top.map(([k, v]) => `<div class="row gap-s" style="margin-top:4px"><span class="small" style="width:92px">${CATS[k].short}</span><div class="bar" style="flex:1;--c:${CATS[k].color}"><span style="width:${Math.round(v * 100)}%"></span></div><span class="small" style="width:34px;text-align:right">${Math.round(v * 100)}%</span></div>`).join('')}
    ${r.ai.urgentWords.length ? `<div class="small" style="margin-top:4px">⚠ Có từ khóa khẩn: ${r.ai.urgentWords.map((w) => `<b>${esc(w)}</b>`).join(', ')}</div>` : ''}
    ${dup ? `<div class="small" style="margin-top:4px">🔁 Có thể trùng <a href="#" data-sel="${dup.id}">${esc(dup.code)}</a> (cách ${fmt(distanceM(dup.coord, r.coord), 0)} m, ${STATUS[dup.status].label.toLowerCase()})</div>` : ''}</div>`;
}
function actionsFor(r, dup) {
  if (r.status === 'new') {
    return `<form class="card-s" id="approve-form" style="margin-top:10px"><b>Duyệt và chuyển xử lý</b><div class="form-grid" style="margin-top:6px">
      <label>Lĩnh vực<select name="cat">${Object.entries(CATS).map(([k, c]) => `<option value="${k}" ${k === r.cat ? 'selected' : ''}>${c.short}</option>`).join('')}</select></label>
      <label>Ưu tiên<select name="prio">${Object.entries(PRIO).map(([k, p]) => `<option value="${k}" ${k === r.prio ? 'selected' : ''}>${p.label}</option>`).join('')}</select></label>
      <label class="full">Đơn vị<select name="unit"><option value="">Theo lĩnh vực (gợi ý)</option>${Object.entries(UNITS).map(([k, u]) => `<option value="${k}">${u.name}</option>`).join('')}</select></label></div>
      <div class="row gap-s wrap" style="margin-top:8px"><button class="btn btn-primary btn-sm" type="submit">✓ Duyệt & chuyển</button>${dup ? `<button class="btn btn-ghost btn-sm" type="button" data-merge="${r.id}">🔁 Gộp vào ${esc(dup.code)}</button>` : ''}
      <select id="reject-reason" style="width:auto;font-size:12px;padding:5px"><option>Không thuộc thẩm quyền, hướng dẫn gửi cơ quan khác</option><option>Nội dung không rõ, đề nghị bổ sung ảnh/vị trí</option><option>Thông tin quảng cáo / không phải phản ánh</option></select><button class="btn btn-ghost btn-sm" type="button" data-reject="${r.id}">Từ chối</button></div></form>`;
  }
  if (r.status === 'closed' && r.unhappy) return `<div class="notice small" style="margin-top:10px">Người dân chưa hài lòng (${r.rating}★). <button class="btn btn-primary btn-sm" data-reopen="${r.id}">Mở lại xử lý</button></div>`;
  if (['assigned', 'enroute', 'working'].includes(r.status)) {
    const crew = app.hub.crews[r.crew];
    return `<div class="row gap-s wrap" style="margin-top:10px">${r.status === 'assigned' ? `<button class="btn btn-ghost btn-sm" data-urgent="${r.id}">⚡ Ưu tiên tổ ${esc(crew.name)} làm ngay</button>` : ''}<button class="btn btn-ghost btn-sm" data-crew="${crew.id}">Xem tổ trên bản đồ</button></div>`;
  }
  return '';
}
drawer.addEventListener('click', (e) => {
  const h = app.hub;
  if (e.target.closest('[data-close]')) {
    app.selected = null;
    dirty = true;
    renderDrawer();
    return;
  }
  const sel = e.target.closest('[data-sel]');
  if (sel) {
    e.preventDefault();
    select(Number(sel.dataset.sel), true);
  }
  const mg = e.target.closest('[data-merge]');
  if (mg) {
    const r = h.reports[Number(mg.dataset.merge)];
    const into = h.reports[r.dupOf];
    h.merge(r, into);
    toast(`Đã gộp ${r.code} vào ${into.code}.`, 'ok');
    select(into.id);
    changed();
  }
  const rj = e.target.closest('[data-reject]');
  if (rj) {
    const r = h.reports[Number(rj.dataset.reject)];
    h.reject(r, $('reject-reason').value);
    toast(`${r.code}: đã từ chối và thông báo người dân.`, 'info');
    changed();
  }
  const ro = e.target.closest('[data-reopen]');
  if (ro) {
    h.reopen(h.reports[Number(ro.dataset.reopen)]);
    changed();
  }
  const ug = e.target.closest('[data-urgent]');
  if (ug) {
    const r = h.reports[Number(ug.dataset.urgent)];
    const c = h.crews[r.crew];
    c.queue = [r.id, ...c.queue.filter((x) => x !== r.id)];
    toast(`Tổ ${c.name} sẽ làm ${r.code} ngay sau việc hiện tại.`, 'ok');
    changed();
  }
  const cr = e.target.closest('[data-crew]');
  if (cr) {
    const c = h.crews[Number(cr.dataset.crew)];
    map.flyTo({ center: c.pos, zoom: 16 });
    crewPopup(c);
  }
});
drawer.addEventListener('submit', (e) => {
  e.preventDefault();
  const h = app.hub;
  const r = h.reports[app.selected];
  const d = Object.fromEntries(new FormData(e.target));
  const crew = h.approve(r, { cat: d.cat, prio: d.prio, unit: d.unit || null });
  toast(`${r.code} → ${UNITS[r.unit].name}, tổ ${crew.name}.`, 'ok');
  changed();
});
function changed() {
  dirty = true;
  renderDrawer();
  updatePanels();
  app.citizen?.render();
}

// ---------- panels ----------
const busy = interactionGuard(document.querySelector('.side'));
const SCEN = [
  ['rain', '🌧', 'Mưa lớn', '14 phản ánh ngập, cây gãy trong 40 phút; gom báo trùng'],
  ['dup', '🔁', 'Nhiều người báo một sự cố', '6 báo cùng một hố sâu; AI xếp Khẩn, gộp trùng'],
  ['sla', '⏰', 'Quá hạn & leo thang', 'Phản ánh bị giữ lâu, báo lãnh đạo phường'],
  ['hard', '🤔', 'Phản ánh khó', 'Mơ hồ, ngoài thẩm quyền: cán bộ duyệt tay'],
];
function buildPanels() {
  const h = app.hub;
  $('p-overview').innerHTML = `<div class="block kpis kpis-3" id="kpis"></div>
    <div class="block"><h3>Kịch bản demo</h3><div class="scen-grid">${SCEN.map(([id, ic, t, d]) => `<button class="scen" data-scen="${id}"><span class="ic">${ic}</span><b>${t}</b><span>${d}</span></button>`).join('')}</div></div>
    <div class="block card-s"><b>Tự động hóa</b>
      <label class="auto-row small">Tự duyệt khi AI tin cậy ≥ 60%<span class="switch"><input type="checkbox" id="auto-approve" checked><span></span></span></label>
      <label class="auto-row small">Tự gộp báo trùng (&lt; 90 m) sau 20 phút nếu chưa ai xử lý<span class="switch"><input type="checkbox" id="auto-merge" checked><span></span></span></label></div>
    <div class="block"><h3>Phản ánh 14 ngày</h3><svg id="trend" viewBox="0 0 360 120" style="width:100%;height:auto;display:block"></svg></div>
    <div class="block"><h3>Theo lĩnh vực (30 ngày)</h3><div id="by-cat"></div></div>
    <div class="block"><h3>Hoạt động</h3><ul class="list" id="events"></ul></div>
    <div class="block"><h3>Tin nhắn gửi người dân (mô phỏng)</h3><ul class="list" id="notices"></ul></div>`;
  $('p-queue').innerHTML = `<div class="seg block" id="q-filter" style="display:flex;flex-wrap:wrap">
      <button data-q="review">Cần duyệt</button><button data-q="active">Đang xử lý</button><button data-q="overdue">Quá hạn</button><button data-q="done">Đã xử lý</button><button data-q="all">Tất cả</button></div>
    <div class="form-grid block"><label>Lĩnh vực<select id="q-cat"><option value="">Tất cả</option>${Object.entries(CATS).map(([k, c]) => `<option value="${k}">${c.short}</option>`).join('')}</select></label>
      <label>Phường<select id="q-ward"><option value="">Tất cả</option>${h.wards.map((w, i) => `<option value="${i}">${esc(w.name)}</option>`).join('')}</select></label></div>
    <div class="row between block"><span class="small muted" id="q-count"></span><button class="btn btn-ghost btn-sm" id="q-csv">⬇ CSV</button></div>
    <div id="q-list"></div>
    <div class="block locked-stack" id="q-locked"></div>`;
  $('q-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('q-locked').append(
    lockedButton('AI nhận diện ảnh (ổ gà, rác, cây đổ…) và giọng nói từ tổng đài', { solution: 'report' }),
    lockedButton('Kết nối kênh thật: Zalo OA, tổng đài, cổng dịch vụ công, app di động', { solution: 'report' }),
    lockedButton('Liên thông hệ thống quản lý văn bản, ký số phiếu chuyển', { solution: 'report', tier: 'enterprise' }),
  );
  $('p-units').innerHTML = `<div class="block"><h3>Hiệu quả đơn vị (30 ngày)</h3><table class="data-table" id="unit-table"></table></div>
    <div class="block"><h3>Tổ xử lý</h3><div id="crews"></div></div>
    <div class="block"><h3>Theo phường (30 ngày)</h3><table class="data-table" id="ward-table"></table></div>
    <div class="block locked-stack" id="u-locked"></div>`;
  $('u-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('u-locked').append(
    lockedButton('App cán bộ xử lý: nhận việc, dẫn đường, check-in GPS, ảnh trước/sau', { solution: 'report' }),
    lockedButton('Báo cáo định kỳ tự động gửi lãnh đạo, xếp hạng phường', { solution: 'report', tier: 'enterprise' }),
  );
  $('p-hot').innerHTML = `<div class="notice small">Những nơi cùng một loại sự việc lặp lại nhiều lần trong 90 ngày. Xử lý triệt để ở đây giảm phản ánh lặp lại và chi phí đi lại của đội.</div>
    <div class="row gap-s wrap block"><button class="btn btn-ghost btn-sm" id="hot-show" aria-pressed="false">Hiện điểm nóng trên bản đồ</button><button class="btn btn-ghost btn-sm" id="hot-heat">Bản đồ nhiệt</button></div>
    <div id="hot-list"></div>
    <div class="block locked-stack" id="h-locked"></div>`;
  $('h-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('h-locked').append(lockedButton('Dự báo điểm nóng theo mùa mưa, lịch lễ hội; đề xuất ngân sách duy tu', { solution: 'report', tier: 'enterprise' }));
  $('pkg').innerHTML = packagePanelHTML('report');
}
const CROSS = { light: ['Smart Lighting', '../lighting/'], flood: ['Flood Twin', '../flood/'], tree: ['Tree Twin', '../trees/'] };
const ADVICE = {
  road: 'Thảm lại cả đoạn ~100 m thay vì vá ổ gà lặp lại',
  flood: 'Cải tạo cống, thêm ga thu nước; đưa vào kế hoạch chống ngập',
  waste: 'Đặt thêm điểm tập kết, camera chống đổ trộm, tăng lượt thu gom',
  light: 'Thay cụm đèn cũ bằng LED có bộ điều khiển, giám sát từ xa',
  encroach: 'Kẻ vạch phân định vỉa hè, kiểm tra định kỳ theo giờ cao điểm',
  tree: 'Khảo sát cây, cắt tỉa trước mùa mưa bão',
  traffic: 'Kiểm tra hệ thống tín hiệu cả nút giao',
  noise: 'Làm việc với hộ kinh doanh, ký cam kết',
  build: 'Rà soát cấp phép khu vực',
  other: 'Cán bộ phường khảo sát',
};

function wire() {
  const h = app.hub;
  h.on('tick', () => {
    $('clock').textContent = hhmm(h.t);
    const d = dateOf(h.t);
    $('clock-day').textContent = `${['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][d.getDay()]} ${fmtDay(h.t)}`;
    syncMap();
  });
  h.on('new', (r) => {
    dirty = true;
    pushFeed(r, `${CATS[r.cat].icon} Phản ánh mới ${r.code}`, `${CATS[r.cat].short} · ${r.addr}${r.dupOf !== null ? ' · nghi trùng' : ''}`, r.prio === 'urgent' ? '#ff3b3b' : CATS[r.cat].color, r.prio === 'urgent');
  });
  h.on('status', () => (dirty = true));
  h.on('overdue', (r) => {
    dirty = true;
    pushFeed(r, `⏰ Quá hạn ${r.code}`, `${CATS[r.cat].short} · ${h.wards[r.ward].name} · đã báo lãnh đạo phường`, '#ff3b3b', true);
  });
  setInterval(() => {
    updatePanels(true);
    if (app.selected !== null && !drawer.matches(':hover')) renderDrawer();
    app.citizen.render(true);
  }, 1000);

  const side = document.querySelector('.side');
  side.addEventListener('click', (e) => {
    const sc = e.target.closest('[data-scen]');
    if (sc) {
      const res = h.scenario(sc.dataset.scen);
      if (!res) return;
      dirty = true;
      toast(res.text, 'warn', 6000);
      if (res.focus) select(res.focus.id, true);
      else if (res.center) map.flyTo({ center: res.center, zoom: 15.4 });
      if (sc.dataset.scen === 'hard') {
        app.qFilter = 'review';
        showTab('queue');
      }
      updatePanels();
    }
    const q = e.target.closest('[data-q]');
    if (q) {
      app.qFilter = q.dataset.q;
      updatePanels();
    }
    const it = e.target.closest('[data-rid]');
    if (it && !e.target.closest('[data-approve],[data-qmerge]')) {
      if (e.target.closest('a')) e.preventDefault();
      select(Number(it.dataset.rid), true);
    }
    const ap = e.target.closest('[data-approve]');
    if (ap) {
      const r = h.reports[Number(ap.dataset.approve)];
      const c = h.approve(r);
      toast(`${r.code} → ${UNITS[r.unit].short}, tổ ${c.name}.`, 'ok');
      changed();
    }
    const mg = e.target.closest('[data-qmerge]');
    if (mg) {
      const r = h.reports[Number(mg.dataset.qmerge)];
      h.merge(r, h.reports[r.dupOf]);
      changed();
    }
    const opt = e.target.closest('[data-opt]');
    if (opt) {
      const c = h.crews[Number(opt.dataset.opt)];
      const before = c.queue.filter((x) => x !== c.job).map((id) => h.reports[id].coord);
      let naive = 0;
      let p = c.pos;
      for (const q2 of before) {
        naive += h.router.route(p, q2).length;
        p = q2;
      }
      const res = h.optimise(c);
      if (!res) return toast('Tổ cần ít nhất 2 việc đang chờ để sắp xếp lộ trình.', 'info');
      const coords = [];
      p = c.pos;
      for (const id of res.ids) {
        const rt = h.router.route(p, h.reports[id].coord);
        coords.push(...rt.coords);
        p = h.reports[id].coord;
      }
      map.getSource('tour').setData(fc([{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }]));
      const xs = coords.map((x) => x[0]);
      const ys = coords.map((x) => x[1]);
      map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 90, maxZoom: 16 });
      toast(`Tổ ${c.name}: lộ trình ${res.ids.length} điểm, ${fmt(res.length / 1000, 1)} km (thứ tự cũ ${fmt(naive / 1000, 1)} km).`, 'ok', 5000);
      updatePanels();
    }
    const cz = e.target.closest('[data-crewzoom]');
    if (cz) {
      const c = h.crews[Number(cz.dataset.crewzoom)];
      map.flyTo({ center: c.pos, zoom: 16 });
      crewPopup(c);
    }
    const hs = e.target.closest('[data-hot]');
    if (hs) {
      const s = app.hot[Number(hs.dataset.hot)];
      map.flyTo({ center: s.p, zoom: 16.5 });
      showHot(true);
    }
    const plan = e.target.closest('[data-plan]');
    if (plan) {
      const s = app.hot[Number(plan.dataset.plan)];
      s.planned = true;
      toast(`Đã đưa "${ADVICE[s.cat]}" tại ${s.road || 'điểm này'} vào kế hoạch duy tu quý tới (mô phỏng).`, 'ok', 5000);
      updatePanels();
    }
  });
  $('auto-approve').addEventListener('change', (e) => (h.autoApprove = e.target.checked));
  $('auto-merge').addEventListener('change', (e) => (h.autoMerge = e.target.checked));
  $('q-cat').addEventListener('change', (e) => ((app.qCat = e.target.value), updatePanels()));
  $('q-ward').addEventListener('change', (e) => ((app.qWard = e.target.value), updatePanels()));
  $('q-csv').addEventListener('click', () => {
    const rows = [['ma', 'linh_vuc', 'uu_tien', 'trang_thai', 'dia_chi', 'phuong', 'kenh', 'tiep_nhan', 'han', 'don_vi', 'so_nguoi_bao', 'danh_gia', 'lon', 'lat'], ...queueList().map((r) => [r.code, CATS[r.cat].short, PRIO[r.prio].label, STATUS[r.status].label, r.addr, h.wards[r.ward].name, CHANNELS[r.channel], stamp(r.created), stamp(r.deadline), UNITS[r.unit].name, r.reporters, r.rating ?? '', r.coord[0].toFixed(6), r.coord[1].toFixed(6)])];
    const cell = (v) => (/[",;\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    downloadBlob(`﻿${rows.map((r) => r.map(cell).join(',')).join('\n')}`, 'phan-anh.csv', 'text/csv;charset=utf-8');
  });
  $('hot-show').addEventListener('click', () => showHot($('hot-show').getAttribute('aria-pressed') !== 'true'));
  $('hot-heat').addEventListener('click', () => $('btn-heat').click());
  document.querySelectorAll('.side [data-tab]').forEach((b) => b.addEventListener('click', () => setTimeout(() => {
    updatePanels();
    if (b.dataset.tab === 'hot') showHot(true);
  }, 0)));
}
function showHot(on) {
  $('hot-show').setAttribute('aria-pressed', String(on));
  const hot = app.hot || [];
  map.getSource('hot').setData(fc(on ? hot.map((s) => ({ type: 'Feature', properties: { n: s.n, color: CATS[s.cat].color }, geometry: { type: 'Point', coordinates: s.p } })) : []));
}
function queueList() {
  const h = app.hub;
  return h.reports
    .filter((r) => r.status !== 'merged')
    .filter((r) => {
      const f = app.qFilter;
      if (f === 'review') return r.status === 'new';
      if (f === 'active') return ['assigned', 'enroute', 'working'].includes(r.status);
      if (f === 'overdue') return STATUS[r.status].open && h.t > r.deadline;
      if (f === 'done') return ['done', 'closed', 'rejected'].includes(r.status);
      return true;
    })
    .filter((r) => (!app.qCat || r.cat === app.qCat) && (app.qWard === '' || r.ward === Number(app.qWard)))
    .sort((a, b) => (STATUS[a.status].open ? a.deadline - h.t : 1e9 - b.created) - (STATUS[b.status].open ? b.deadline - h.t : 1e9 - a.created));
}

function updatePanels(fromTimer = false) {
  const h = app.hub;
  if (!h || (fromTimer && busy())) return;
  const vis = (id) => !document.querySelector(`[data-panel="${id}"]`).hidden;
  const s = h.stats();
  $('badge-queue').textContent = s.review || '';
  if (vis('overview')) {
    $('kpis').innerHTML = `
      <div class="kpi"><b>${s.today}</b><span>Tiếp nhận hôm nay</span></div>
      <div class="kpi"><b>${s.open}</b><span>Đang mở · ${s.review} chờ duyệt</span></div>
      <div class="kpi"><b style="color:${s.overdue ? 'var(--danger)' : 'var(--ok)'}">${s.overdue}</b><span>Quá hạn</span></div>
      <div class="kpi"><b style="color:var(--ok)">${fmt(s.onTime * 100, 0)}%</b><span>Đúng hạn (30 ngày)</span></div>
      <div class="kpi"><b>${fmt(s.avgH, 1)} h</b><span>Thời gian xử lý TB</span></div>
      <div class="kpi"><b style="color:#f2a93b">${fmt(s.rating, 1)}★</b><span>Mức hài lòng</span></div>`;
    const days = h.daily(14);
    const W = 360, H = 120;
    const mx = Math.max(...days.map((d) => d.n), 1);
    const bw = (W - 20) / days.length;
    $('trend').innerHTML = days.map((d, i) => {
      const x = 10 + i * bw;
      const hh = (d.n / mx) * (H - 30);
      const hl = (d.late / mx) * (H - 30);
      return `<rect x="${x + 2}" y="${H - 16 - hh}" width="${bw - 4}" height="${hh}" rx="2" fill="#5b6ee1" opacity="${d.day === Math.floor(h.t / DAY) ? 1 : 0.55}"><title>${fmtDay(d.day * DAY)}: ${d.n} phản ánh, ${d.late} trễ hạn</title></rect><rect x="${x + 2}" y="${H - 16 - hl}" width="${bw - 4}" height="${hl}" rx="2" fill="#ff3b3b" opacity="0.8"/>${i % 2 === 0 || i === days.length - 1 ? `<text x="${x + bw / 2}" y="${H - 4}" font-size="8.5" text-anchor="middle" fill="currentColor" opacity=".6">${fmtDay(d.day * DAY)}</text>` : ''}<text x="${x + bw / 2}" y="${H - 19 - hh}" font-size="8" text-anchor="middle" fill="currentColor" opacity=".7">${d.n}</text>`;
    }).join('') + `<g font-size="9" fill="currentColor"><rect x="10" y="2" width="8" height="8" fill="#5b6ee1"/><text x="22" y="9">Phản ánh</text><rect x="74" y="2" width="8" height="8" fill="#ff3b3b"/><text x="86" y="9">Trễ hạn</text></g>`;
    const cnt = {};
    for (const x of h.history) if (x.created > h.t - 30 * DAY) cnt[x.cat] = (cnt[x.cat] || 0) + 1;
    const m2 = Math.max(1, ...Object.values(cnt));
    $('by-cat').innerHTML = Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<div class="row gap-s" style="margin:4px 0"><span class="small" style="width:110px">${CATS[k].icon} ${CATS[k].short}</span><div class="bar" style="flex:1;--c:${CATS[k].color}"><span style="width:${(n / m2) * 100}%"></span></div><b class="small" style="width:28px;text-align:right">${n}</b></div>`).join('');
    const KC = { new: '#5b6ee1', assign: '#22a6c3', done: '#2f9e6b', overdue: '#ff3b3b', merge: '#a26bdb', reject: '#7a8699', unhappy: '#ff8c42' };
    $('events').innerHTML = h.events.slice(0, 8).map((e) => `<li class="clickable" ${e.rid !== undefined ? `data-rid="${e.rid}"` : ''}><span class="dot" style="background:${KC[e.kind] || '#999'}"></span><div style="min-width:0"><div class="small muted">${hhmm(e.t)}</div><div class="small">${esc(e.text)}</div></div></li>`).join('') || '<li class="small muted">Đồng hồ đang chạy, phản ánh mới sẽ xuất hiện ở đây.</li>';
    $('notices').innerHTML = h.notices.slice(0, 5).map((n) => `<li><span class="dot" style="background:${n.ch === 'Zalo OA' ? '#0068ff' : n.ch === 'SMS' ? '#ff8c42' : '#2f9e6b'}"></span><div style="min-width:0"><div class="small muted">${hhmm(n.t)} · ${n.ch} → ${n.to}</div><div class="small">${esc(n.text)}</div></div></li>`).join('');
  }
  if (vis('queue')) {
    document.querySelectorAll('#q-filter button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.q === app.qFilter)));
    const list = queueList();
    $('q-count').textContent = `${list.length} phản ánh`;
    $('q-list').innerHTML = list.slice(0, 60).map((r) => {
      const st = STATUS[r.status];
      const left = r.deadline - h.t;
      const pct = Math.max(0, Math.min(100, ((h.t - r.created) / r.sla) * 100));
      const dup = r.dupOf !== null && r.status === 'new' ? h.reports[r.dupOf] : null;
      return `<div class="card-s q-card clickable ${app.selected === r.id ? 'active' : ''}" data-rid="${r.id}"><div class="row between"><b>${CATS[r.cat].icon} ${esc(r.code)}</b><span class="pill" style="--c:${st.color}">${st.label}</span></div>
        <div class="small" style="margin:3px 0">${esc(r.text)}</div>
        <div class="small muted">${esc(r.addr)} · ${CHANNELS[r.channel]}${r.reporters > 1 ? ` · <b>${r.reporters} người báo</b>` : ''}</div>
        ${st.open ? `<div class="row gap-s" style="margin-top:5px"><div class="bar" style="flex:1;--c:${left < 0 ? '#ff3b3b' : pct > 75 ? '#ff8c42' : '#2f9e6b'}"><span style="width:${pct}%"></span></div><span class="small ${left < 0 ? 'bad-t' : ''}" style="white-space:nowrap">${left < 0 ? `Quá ${dur(-left)}` : `Còn ${dur(left)}`}</span></div>` : r.rating ? `<div class="small">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}${r.unhappy ? ' · <b style="color:var(--danger)">chưa hài lòng</b>' : ''}</div>` : ''}
        ${r.status === 'new' ? `<div class="small" style="margin-top:5px">🤖 ${CATS[r.ai.cat].short} ${Math.round(r.ai.conf * 100)}% · ${PRIO[r.prio].label}${r.ai.invalid ? ' · <b>nghi ngoài thẩm quyền</b>' : ''}${dup ? ` · 🔁 trùng ${esc(dup.code)}` : ''}</div>
          <div class="row gap-s wrap" style="margin-top:6px"><button class="btn btn-primary btn-sm" data-approve="${r.id}">✓ Duyệt → ${esc(UNITS[r.unit].short)}</button>${dup ? `<button class="btn btn-ghost btn-sm" data-qmerge="${r.id}">🔁 Gộp</button>` : ''}<button class="btn btn-ghost btn-sm" data-rid="${r.id}">Chi tiết</button></div>` : ''}</div>`;
    }).join('') || `<p class="small muted">${app.qFilter === 'review' ? 'Không có phản ánh chờ duyệt. Thử kịch bản "Phản ánh khó" ở tab Tổng quan, hoặc tắt tự duyệt.' : 'Không có phản ánh.'}</p>`;
  }
  if (vis('units')) {
    $('unit-table').innerHTML = `<thead><tr><th>Đơn vị</th><th class="num">Mở</th><th class="num">Quá hạn</th><th class="num">Đúng hạn</th><th class="num">TB (h)</th></tr></thead><tbody>${h.byUnit().filter((u) => u.n || u.open).map((u) => `<tr><td>${esc(u.short)}</td><td class="num">${u.open}</td><td class="num" style="color:${u.overdue ? 'var(--danger)' : ''}">${u.overdue}</td><td class="num">${fmt(u.onTime * 100, 0)}%</td><td class="num">${fmt(u.avgH, 1)}</td></tr>`).join('')}</tbody>`;
    $('crews').innerHTML = h.crews.map((c) => {
      const job = c.job !== null ? h.reports[c.job] : null;
      const waiting = c.queue.filter((x) => x !== c.job).length;
      return `<div class="card-s"><div class="row between"><b class="clickable" data-crewzoom="${c.id}">${c.icon} ${esc(c.name)}</b><span class="small muted">${esc(c.lead)}</span></div>
        <div class="small">${job ? `${job.status === 'enroute' ? `🚗 Đang đến <a href="#" data-rid="${job.id}">${esc(job.code)}</a>, tới ${hhmm(job.eta)}` : `🔧 Đang xử lý <a href="#" data-rid="${job.id}">${esc(job.code)}</a>`}` : '<span class="muted">Đang rảnh</span>'} · chờ ${waiting} · xong ${c.doneToday}</div>
        ${waiting >= 2 ? `<button class="btn btn-ghost btn-sm" style="margin-top:6px" data-opt="${c.id}">🧭 Sắp xếp lộ trình ${waiting} điểm</button>` : ''}</div>`;
    }).join('');
    $('ward-table').innerHTML = `<thead><tr><th>Phường</th><th class="num">Phản ánh</th><th class="num">Đúng hạn</th><th class="num">TB (h)</th><th class="num">★</th></tr></thead><tbody>${h.byWard().sort((a, b) => b.n - a.n).map((w) => `<tr><td>${esc(w.name)}${w.open ? `<div class="small muted">${w.open} đang mở</div>` : ''}</td><td class="num">${w.n}</td><td class="num">${fmt(((w.n - w.late) / Math.max(1, w.n)) * 100, 0)}%</td><td class="num">${fmt(w.took / Math.max(1, w.n) / 60, 1)}</td><td class="num">${fmt(w.rating / Math.max(1, w.rated), 1)}</td></tr>`).join('')}</tbody>`;
  }
  if (vis('hot')) {
    if (!app.hot) app.hot = h.hotspots();
    $('hot-list').innerHTML = app.hot.map((s, i) => {
      const x = CROSS[s.cat];
      return `<div class="card-s"><div class="row between"><b class="clickable" data-hot="${i}">${CATS[s.cat].icon} ${esc(s.road || 'Ngõ không tên')}</b><span class="pill" style="--c:${CATS[s.cat].color}">${s.n} lần / 90 ngày</span></div>
        <div class="small muted">${CATS[s.cat].short} · ${esc(h.wards[s.ward].name)} · gần nhất ${fmtDay(s.last)}</div>
        <div class="small" style="margin-top:4px">💡 ${ADVICE[s.cat]}</div>
        <div class="row gap-s wrap" style="margin-top:6px">${s.planned ? '<span class="pill" style="--c:#2f9e6b">Đã vào kế hoạch</span>' : `<button class="btn btn-ghost btn-sm" data-plan="${i}">＋ Đưa vào kế hoạch duy tu</button>`}${x ? `<a class="btn btn-ghost btn-sm" href="${x[1]}">Xem trong ${x[0]} ↗</a>` : ''}</div></div>`;
    }).join('') || '<p class="small muted">Chưa có điểm lặp lại đủ nhiều.</p>';
  }
}

function pushFeed(r, title, text, color, critical = false) {
  const feed = $('feed');
  const el = document.createElement('div');
  el.className = `feed-item${critical ? ' critical' : ''}`;
  el.style.setProperty('--c', color);
  el.innerHTML = `<span class="dot" style="background:${color}"></span><div style="flex:1;min-width:0"><b>${esc(title)}</b><span class="small">${esc(text)}</span></div>`;
  el.onclick = () => {
    select(r.id, true);
    el.remove();
  };
  feed.prepend(el);
  while (feed.children.length > 3) feed.lastChild.remove();
  setTimeout(() => el.remove(), 8000);
}

// ---------- toolbar ----------
function setSpeed(v) {
  app.hub.speed = v;
  document.querySelectorAll('#speed button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === v)));
}
$('speed').addEventListener('click', (e) => {
  const b = e.target.closest('[data-speed]');
  if (b && app.hub) setSpeed(Number(b.dataset.speed));
});
$('play').addEventListener('click', () => {
  const h = app.hub;
  if (!h) return;
  if (h.running) h.stop();
  else h.start();
  $('play').textContent = h.running ? '⏸' : '▶';
});
$('colorby').addEventListener('click', (e) => {
  const b = e.target.closest('[data-c]');
  if (!b || !app.hub) return;
  app.colorBy = b.dataset.c;
  document.querySelectorAll('#colorby button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  map.setPaintProperty('rep', 'circle-color', colorExpr());
  renderLegend();
});
$('btn-heat').addEventListener('click', (e) => {
  if (!app.hub) return;
  const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on));
  map.setLayoutProperty('heat', 'visibility', on ? 'visible' : 'none');
  renderLegend();
});
$('btn-public').addEventListener('click', (e) => {
  if (!app.hub) return;
  app.publicMode = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(app.publicMode));
  $('public-banner').hidden = !app.publicMode;
  dirty = true;
  syncMap();
  renderDrawer();
});
$('btn-phone').addEventListener('click', () => app.citizen?.toggle());
function renderLegend() {
  const heat = $('btn-heat').getAttribute('aria-pressed') === 'true';
  const body =
    app.colorBy === 'cat'
      ? Object.values(CATS).map((c) => `<div class="legend-row"><span class="dot" style="background:${c.color};margin:0"></span>${c.short}</div>`).join('')
      : Object.entries(STATUS).filter(([k]) => !['merged', 'rejected'].includes(k)).map(([, s]) => `<div class="legend-row"><span class="dot" style="background:${s.color};margin:0"></span>${s.label}</div>`).join('');
  $('legend').innerHTML = `<div class="small" style="font-weight:700;margin-bottom:4px">${app.colorBy === 'cat' ? 'Lĩnh vực' : 'Trạng thái'}</div>${body}
    <div class="legend-row" style="margin-top:4px"><span class="dot" style="background:#ff3b3b;margin:0;box-shadow:0 0 0 4px rgba(255,59,59,.3)"></span>Quá hạn (nhấp nháy)</div>
    <div class="legend-row"><span style="width:18px;border-top:2px dashed #c2185b;display:inline-block"></span>Ranh giới phường (OSM)</div>
    ${heat ? '<div class="legend-row"><span style="width:60px;height:8px;border-radius:4px;background:linear-gradient(90deg,#ffe082,#ff8c42,#e53935,#7b1fa2);display:inline-block"></span>Mật độ 90 ngày</div>' : ''}`;
}

