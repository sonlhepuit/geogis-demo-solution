import '../shared/styles.css';
import '../lighting/lighting.css';
import '../flood/flood.css';
import './trees.css';
import { mountChrome, packagePanelHTML, wireTabs, toast, esc, fmt, lockedButton, interactionGuard } from '../shared/layout.js';
import { createMap, whenIdle, STYLES, maplibregl, distanceM } from '../shared/map.js';
import { buildRouter } from '../lighting/routing.js';
import { TreeModel, generateTrees, SPECIES, HEALTH, RISK, riskLevel, BEAUFORT, hhmm } from './model.js';
import { createTreeLayer, NATURAL } from './tree3d.js';

mountChrome({ active: 'trees' });
const $ = (id) => document.getElementById(id);
const showTab = wireTabs(document.querySelector('.side'));
$('collapse').addEventListener('click', () => $('app').classList.toggle('side-collapsed'));

const BBOX = [105.8405, 21.0205, 105.8625, 21.0385];
const map = createMap('map', { style: STYLES.dark, bounds: BBOX, fitBoundsOptions: { padding: { top: 70, bottom: 10, left: 10, right: 10 } }, maxPitch: 72 });
const fc = (features) => ({ type: 'FeatureCollection', features });
let m;
let colorBy = 'risk';
let tree3d = null;
const MODEL_ZOOM = 15;
const WIND_DIR = Math.atan2(0.45, -1); // same direction as the wind streaks on screen
const PRUNE_COST = 1800000; // đ / cây lớn, đơn giá giả định

map.on('load', async () => {
  await whenIdle(map);
  const nameAt = makeNamer();
  const trees = generateTrees(map, BBOX, nameAt);
  if (trees.length < 100) {
    $('loading-text').textContent = 'Không tải được dữ liệu đường phố. Hãy tải lại trang.';
    return;
  }
  $('loading-text').textContent = 'Đang dựng đồ thị đường cho định tuyến…';
  await new Promise((r) => setTimeout(r, 20));
  const router = buildRouter(map, BBOX);
  const dn = router.nearestNode([BBOX[0] + 0.0015, BBOX[1] + 0.001]);
  const depot = dn >= 0 ? router.nodeAt(dn) : [BBOX[0], BBOX[1]];
  m = new TreeModel({
    trees,
    router,
    depot,
    teams: [
      { name: 'Đội cắt tỉa 1 (xe thang)', kind: 'prune', icon: '🪚' },
      { name: 'Đội cắt tỉa 2 (xe thang)', kind: 'prune', icon: '🪚' },
      { name: 'Xe cẩu thu dọn 1', kind: 'clear', icon: '🚜' },
      { name: 'Xe cẩu thu dọn 2', kind: 'clear', icon: '🚜' },
      { name: 'Tổ ứng cứu đa năng', kind: 'both', icon: '🚚' },
    ],
  });
  window.__trees = { m, map };
  installLayers(depot);
  buildPanels();
  wireModel();
  $('loading').hidden = true;
  $('site-sub').textContent = `Khu Hoàn Kiếm, Hà Nội · ${fmt(trees.length)} cây đường phố, ${Object.keys(SPECIES).length} loài, ${m.crews.length} đội. Vị trí sinh dọc đường OSM; loài, kích thước, sức khỏe và bão là mô phỏng.`;
  m.start();
  setSpeed(60);
  updatePanels();
});

function makeNamer() {
  const NC = 0.0004;
  const named = new Map();
  const lines = (g) => (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []);
  for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation_name' })) {
    const name = f.properties['name:vi'] || f.properties.name;
    if (!name) continue;
    for (const ln of lines(f.geometry))
      for (let i = 1; i < ln.length; i++) {
        const n = Math.max(1, Math.ceil(distanceM(ln[i - 1], ln[i]) / 10));
        for (let k = 0; k <= n; k++) {
          const p = [ln[i - 1][0] + ((ln[i][0] - ln[i - 1][0]) * k) / n, ln[i - 1][1] + ((ln[i][1] - ln[i - 1][1]) * k) / n];
          const key = `${Math.floor(p[0] / NC)}:${Math.floor(p[1] / NC)}`;
          if (!named.has(key)) named.set(key, []);
          named.get(key).push({ p, name });
        }
      }
  }
  return (p) => {
    let best = null;
    let bd = 35;
    const cx = Math.floor(p[0] / NC);
    const cy = Math.floor(p[1] / NC);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const s of named.get(`${cx + dx}:${cy + dy}`) || []) {
          const d = distanceM(p, s.p);
          if (d < bd) {
            bd = d;
            best = s.name;
          }
        }
    return best;
  };
}

// ---------- layers ----------
const crewMarkers = new Map();
function installLayers(depot) {
  const pts = fc(m.trees.map((t) => ({ type: 'Feature', id: t.id, geometry: { type: 'Point', coordinates: t.coord }, properties: { id: t.id, sp: t.species, h: t.height } })));
  map.addSource('trees', { type: 'geojson', data: pts, promoteId: 'id' });
  map.addSource('crew-route', { type: 'geojson', data: fc([]) });
  map.addLayer({
    id: 'bldg-3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14, layout: { visibility: 'none' },
    paint: { 'fill-extrusion-color': '#2a3547', 'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 10], 'fill-extrusion-opacity': 0.8 },
  });
  const fallen = ['boolean', ['feature-state', 'fallen'], false];
  tree3d = createTreeLayer(map, m.trees, { minZoom: MODEL_ZOOM });
  map.addLayer(tree3d.layer);
  window.__trees.tree3d = tree3d;
  tree3d.setColor(treeColor);
  map.addLayer({
    id: 'tree-pt', type: 'circle', source: 'trees', maxzoom: MODEL_ZOOM,
    paint: {
      'circle-color': colorExpr(),
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, ['*', ['get', 'h'], 0.12], 18, ['*', ['get', 'h'], 0.55]],
      'circle-opacity': ['case', fallen, 0.25, 0.9],
      'circle-stroke-width': ['case', ['boolean', ['feature-state', 'pruned'], false], 1.6, 0],
      'circle-stroke-color': '#e8f7f8',
    },
  });
  map.addLayer({ id: 'crew-route', type: 'line', source: 'crew-route', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#22c3e6', 'line-width': 3.5, 'line-dasharray': [1, 1.2] } });
  map.addSource('fallen', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'fallen-ring', type: 'circle', source: 'fallen', paint: { 'circle-radius': 12, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-width': ['case', ['get', 'blocking'], 3, 2], 'circle-stroke-color': ['case', ['get', 'cleared'], '#2f9e6b', ['get', 'blocking'], '#ff3b3b', '#ff8c42'] } });
  map.addLayer({ id: 'fallen-x', type: 'symbol', source: 'fallen', layout: { 'text-field': ['case', ['get', 'cleared'], '✓', ['get', 'blocking'], '⛔', '✕'], 'text-size': 14, 'text-allow-overlap': true, 'text-font': ['Noto Sans Bold'] }, paint: { 'text-color': '#fff', 'text-halo-color': '#06101c', 'text-halo-width': 1.5 } });
  const el = document.createElement('div');
  el.className = 'depot-marker';
  el.textContent = 'HQ';
  el.title = 'Xí nghiệp cây xanh (mô phỏng)';
  new maplibregl.Marker({ element: el }).setLngLat(depot).addTo(map);
  map.on('click', 'tree-pt', (e) => e.features?.[0] && treePopup(e.features[0].properties.id));
  map.on('click', (e) => {
    if (map.getZoom() < MODEL_ZOOM) return;
    const t = tree3d.pick(e.point);
    if (t) treePopup(t.id);
  });
  map.on('mousemove', (e) => {
    if (map.getZoom() < MODEL_ZOOM) return;
    map.getCanvas().style.cursor = tree3d.pick(e.point) ? 'pointer' : '';
  });
  for (const id of ['tree-pt']) {
    map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
  }
  // pulse for fallen trees
  let last = 0;
  const frame = (ts) => {
    if (ts - last > 80) {
      last = ts;
      const p = (Math.sin(ts / 250) + 1) / 2;
      map.setPaintProperty('fallen-ring', 'circle-radius', 8 + p * 10);
      map.setPaintProperty('fallen-ring', 'circle-stroke-opacity', 0.3 + (1 - p) * 0.7);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  pushStates(true);
  renderLegend();
  initWind();
}
function colorExpr() {
  if (colorBy === 'natural') return ['match', ['get', 'sp'], ...Object.entries(NATURAL).flatMap(([k, c]) => [k, c]), '#4c9d58'];
  if (colorBy === 'species') return ['match', ['get', 'sp'], ...Object.entries(SPECIES).flatMap(([k, s]) => [k, s.color]), '#4c9d58'];
  const lv = ['coalesce', ['feature-state', 'risk'], 0];
  return ['match', lv, 0, RISK[0].color, 1, RISK[1].color, 2, RISK[2].color, RISK[3].color];
}
// Crown colour of the 3D trees: risk colours keep a little of the natural green.
const mix = (a, b, f) => {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `#${pa.map((v, i) => Math.round(v + (pb[i] - v) * f).toString(16).padStart(2, '0')).join('')}`;
};
function treeColor(t) {
  if (colorBy === 'natural') return NATURAL[t.species];
  if (colorBy === 'species') return SPECIES[t.species].color;
  return mix(RISK[riskLevel(t.risk)].color, NATURAL[t.species], 0.18);
}
// species palette for the legend/colour mode uses distinct hues
const SPECIES_COLORS = ['#7bd389', '#f2c14e', '#ff7ab6', '#7fb6ff', '#2f9e6b', '#c56cf0', '#ffb86b', '#9be15d', '#4fd1c5', '#ff6b6b'];
Object.keys(SPECIES).forEach((k, i) => (SPECIES[k].color = SPECIES_COLORS[i % SPECIES_COLORS.length]));

function pushStates(all = false) {
  let changed = all;
  for (const t of m.trees) {
    const st = { risk: riskLevel(t.risk), fallen: !!t.fallen, pruned: t.pruned };
    const sig = `${st.risk}${st.fallen}${st.pruned}`;
    if (!all && sig === t.sig) continue;
    t.sig = sig;
    changed = true;
    map.setFeatureState({ source: 'trees', id: t.id }, st);
  }
  if (changed && tree3d) tree3d.update();
  map.getSource('fallen').setData(fc(m.trees.filter((t) => t.fallen).map((t) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: t.coord }, properties: { blocking: t.fallen.blocking, cleared: t.cleared } }))));
  for (const c of m.crews) {
    let mk = crewMarkers.get(c.id);
    if (!mk) {
      const el = document.createElement('div');
      el.className = 'team-marker';
      el.textContent = c.icon;
      el.title = c.name;
      mk = new maplibregl.Marker({ element: el }).setLngLat(c.pos).addTo(map);
      crewMarkers.set(c.id, mk);
    }
    mk.setLngLat(c.pos);
    mk.getElement().classList.toggle('moving', c.status === 'enroute');
  }
  map.getSource('crew-route').setData(fc(m.crews.filter((c) => c.trip).map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: c.trip.coords } }))));
}

function treePopup(id) {
  const t = m.byId.get(Number(id));
  const S = SPECIES[t.species];
  const lv = riskLevel(t.risk);
  const v = m.vulnerability(t);
  const parts = [
    ['Loài dễ gãy', S.brittle * 0.3],
    ['Kích thước', 0.2 * Math.min(1, (t.height - 6) / 22)],
    ['Độ nghiêng', 0.18 * Math.min(1, t.tilt / 15)],
    ['Sức khỏe', HEALTH[t.health].f * 0.9],
    ['Tán lá', 0.14 * (t.pruned ? 0.25 : t.crown)],
    ['Rễ hư hại', t.roots ? 0.08 : 0],
  ].filter((p) => p[1] > 0.005);
  const pop = new maplibregl.Popup({ offset: 10, maxWidth: '320px' })
    .setLngLat(t.coord)
    .setHTML(`<div style="min-width:250px">
      <div class="row between"><b>${esc(S.name)} · ${esc(t.code)}</b><span class="pill" style="--c:${t.fallen ? '#ff3b3b' : RISK[lv].color}">${t.fallen ? (t.cleared ? 'Đã thu dọn' : 'Đã đổ') : `Nguy cơ ${RISK[lv].label}`}</span></div>
      <div class="small muted">${esc(t.road)} · ${t.side === 'road' ? 'sát lòng đường' : 'trên vỉa hè'}</div>
      <table class="kv" style="margin:6px 0"><tr><td>Cao / ĐK thân</td><td>${t.height} m · ${t.dbh} cm</td></tr><tr><td>Tuổi ước tính</td><td>${t.age} năm</td></tr>
      <tr><td>Độ nghiêng</td><td class="${t.tilt > 5 ? 'bad' : ''}">${t.tilt}°</td></tr><tr><td>Sức khỏe</td><td class="${t.health >= 2 ? 'bad' : ''}">${HEALTH[t.health].label}${t.roots ? ', rễ hư hại' : ''}</td></tr>
      <tr><td>Cắt tỉa gần nhất</td><td>${t.pruned ? `hôm nay ${hhmm(t.lastPrune)}` : `${Math.round(t.lastPruneDays / 30)} tháng trước`}</td></tr>
      <tr><td>Nguy cơ khi bão cấp 10</td><td><b>${Math.round(t.risk * 100)}%</b> <span class="muted">(chỉ số dễ tổn thương ${Math.round(v * 100)})</span></td></tr></table>
      <div class="small" style="font-weight:600;margin-bottom:3px">Các yếu tố đóng góp</div>
      ${parts.map(([k, x]) => `<div class="row gap-s small" style="margin:2px 0"><span style="width:84px">${k}</span><div class="bar" style="flex:1;--c:#ff8c42"><span style="width:${Math.min(100, (x / 0.35) * 100)}%"></span></div></div>`).join('')}
      ${t.history.length ? `<div class="small muted" style="margin-top:6px">${t.history.slice(0, 3).map((h) => `${h.at !== null ? hhmm(h.at) + ' · ' : ''}${esc(h.kind)}: ${esc(h.note)}`).join('<br>')}</div>` : ''}
      <div class="row gap-s wrap" style="margin-top:8px">${!t.fallen && !t.pruned ? '<button class="btn btn-ghost btn-sm" data-t="prune">🪚 Giao cắt tỉa</button>' : ''}${t.fallen && !t.cleared ? '<button class="btn btn-ghost btn-sm" data-t="clear">🚜 Điều xe thu dọn</button>' : ''}</div></div>`)
    .addTo(map);
  tree3d?.select(t.id);
  pop.on('close', () => tree3d?.select(null));
  pop.getElement().addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    const kind = b.dataset.t === 'prune' ? 'Cắt tỉa' : 'Thu dọn cây đổ';
    let job = m.jobs.find((j) => j.tree === t.id && j.kind === kind && j.status !== 'done');
    if (!job) job = m.createJob(t, kind, kind === 'Cắt tỉa' ? 'Thường' : 'Khẩn');
    if (!job.crew) m.autoAssign(job);
    toast(`${job.code}: ${kind} ${t.code} đã giao cho ${m.crews.find((c) => c.id === job.crew)?.name ?? 'đội'}.`, 'ok');
    pop.remove();
    updatePanels();
  });
}

// ---------- wind overlay ----------
let windParticles = [];
function initWind() {
  const c = $('wind');
  const g = c.getContext('2d');
  const resize = () => {
    c.width = c.clientWidth;
    c.height = c.clientHeight;
  };
  new ResizeObserver(resize).observe(c);
  resize();
  windParticles = Array.from({ length: 220 }, () => ({ x: Math.random() * c.width, y: Math.random() * c.height, l: 20 + Math.random() * 40 }));
  const frame = () => {
    const bf = m ? m.windAt() : 3;
    g.clearRect(0, 0, c.width, c.height);
    if (bf >= 6) {
      const sp = (bf - 5) * 2.6;
      const n = Math.round(windParticles.length * Math.min(1, (bf - 5) / 7));
      g.strokeStyle = `rgba(200,225,255,${0.12 + Math.min(0.3, (bf - 6) * 0.04)})`;
      g.lineWidth = 1.2;
      g.beginPath();
      for (let i = 0; i < n; i++) {
        const p = windParticles[i];
        p.x -= sp;
        p.y += sp * 0.45;
        if (p.x < -60 || p.y > c.height + 60) {
          p.x = c.width + Math.random() * 100;
          p.y = Math.random() * c.height - 60;
        }
        g.moveTo(p.x, p.y);
        g.lineTo(p.x + p.l, p.y - p.l * 0.45);
      }
      g.stroke();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// ---------- toolbar ----------
function setSpeed(v) {
  m.speed = v;
  document.querySelectorAll('#speed button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === v)));
}
$('speed').addEventListener('click', (e) => {
  const b = e.target.closest('[data-speed]');
  if (b && m) setSpeed(Number(b.dataset.speed));
});
$('play').addEventListener('click', () => {
  if (!m) return;
  if (m.running) m.stop();
  else m.start();
  $('play').textContent = m.running ? '⏸' : '▶';
});
$('colorby').addEventListener('click', (e) => {
  const b = e.target.closest('[data-c]');
  if (!b || !m) return;
  colorBy = b.dataset.c;
  document.querySelectorAll('#colorby button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  map.setPaintProperty('tree-pt', 'circle-color', colorExpr());
  tree3d?.setColor(treeColor);
  renderLegend();
});
$('btn-3d').addEventListener('click', (e) => {
  const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on));
  map.setLayoutProperty('bldg-3d', 'visibility', on ? 'visible' : 'none');
  map.easeTo({ pitch: on ? 62 : 0, bearing: on ? -25 : 0, zoom: on ? Math.max(map.getZoom(), 17) : map.getZoom(), duration: 900 });
});

// ---------- panels ----------
const STORMS = [
  { id: 'gust', icon: '🌬', name: 'Giông mạnh cấp 8', desc: 'Giông chiều, gió giật cấp 8 trong khoảng 1 giờ.', bf: 8 },
  { id: 'typhoon', icon: '🌀', name: 'Bão cấp 10, giật cấp 12', desc: 'Bão đổ bộ, gió mạnh dần trong 1,5 giờ rồi suy yếu.', bf: 11 },
  { id: 'super', icon: '⛈', name: 'Kịch bản cực đoan cấp 13', desc: 'Siêu bão: dùng để kiểm tra năng lực ứng phó tối đa.', bf: 13 },
];
function buildPanels() {
  $('p-overview').innerHTML = `
    <div class="block card-s" id="wind-card"></div>
    <div class="block kpis" id="kpis"></div>
    <div class="block"><h3>Phân bố nguy cơ (khi bão cấp 10)</h3><div id="risk-bar" class="risk-stack"></div><div id="risk-legend" class="row gap-m wrap small" style="margin-top:6px"></div></div>
    <div class="block"><h3>Theo loài cây</h3><div id="species"></div></div>
    <div class="block"><h3>Nhật ký</h3><ul class="list" id="log"></ul></div>`;
  $('p-risk').innerHTML = `
    <div class="notice">Chỉ số nguy cơ kết hợp loài (độ giòn gỗ), chiều cao, độ nghiêng, sức khỏe, độ rậm tán, tình trạng rễ và cấp gió. Bấm một cây trên bản đồ để xem từng yếu tố.</div>
    <div class="block card-s" id="plan-card"></div>
    <div class="row gap-s block"><select id="f-sp"><option value="">Mọi loài</option>${Object.entries(SPECIES).map(([k, s]) => `<option value="${k}">${esc(s.name)}</option>`).join('')}</select><select id="f-lv"><option value="2">Nguy cơ cao trở lên</option><option value="3">Chỉ rất cao</option><option value="1">Từ trung bình</option></select></div>
    <table class="data-table block" id="risk-table"></table>
    <div class="block locked-stack" id="risk-locked"></div>`;
  $('risk-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('risk-locked').append(
    lockedButton('Kiểm kê cây tự động bằng AI từ ảnh đường phố / LiDAR', { solution: 'trees' }),
    lockedButton('Cảm biến nghiêng gắn thân cây, cảnh báo realtime', { solution: 'trees' }),
    lockedButton('App kiểm tra cây ngoài hiện trường, chụp ảnh, đo đạc', { solution: 'trees', tier: 'enterprise' }),
  );
  $('p-storm').innerHTML = `
    <div class="notice">Chạy một cơn bão mô phỏng: cây nguy cơ cao đổ trước, cây đổ chắn đường được báo ngay, tạo lệnh thu dọn và điều xe theo đường còn thông.</div>
    <div class="scen-grid block">${STORMS.map((s) => `<button class="scen" data-storm="${s.id}"><span class="ic">${s.icon}</span><b>${esc(s.name)}</b><span>${esc(s.desc)}</span></button>`).join('')}<button class="scen" data-storm="reset"><span class="ic">↺</span><b>Khôi phục</b><span>Dựng lại toàn bộ cây, xóa công việc.</span></button></div>
    <div class="block card-s"><b>So sánh: có và không cắt tỉa trước bão</b><div class="small muted" style="margin:4px 0 8px">Ước tính số cây đổ nếu bão cấp 11 đi qua, trên trạng thái cây hiện tại.</div><div id="compare"></div></div>
    <div class="block locked-stack" id="storm-locked"></div>`;
  $('storm-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('storm-locked').append(
    lockedButton('Lấy dự báo đường đi và cấp gió bão từ cơ quan khí tượng', { solution: 'trees' }),
    lockedButton('Cảnh báo người dân, phương tiện tránh tuyến nguy hiểm', { solution: 'trees', tier: 'enterprise' }),
  );
  $('p-jobs').innerHTML = `
    <div class="row gap-s block"><button class="btn btn-primary btn-sm" id="assign-all">Tự phân công việc chưa giao</button></div>
    <div class="block"><h3>Đội</h3><div id="crews"></div></div>
    <div class="block"><h3>Công việc</h3><ul class="list" id="jobs"></ul></div>`;
  $('pkg').innerHTML = packagePanelHTML('trees');

  $('f-sp').addEventListener('change', updatePanels);
  $('f-lv').addEventListener('change', updatePanels);
  document.querySelector('.side').addEventListener('click', (e) => {
    const st = e.target.closest('[data-storm]');
    const go = e.target.closest('[data-tree]');
    const plan = e.target.closest('[data-plan]');
    if (st) runStorm(st.dataset.storm);
    if (go) {
      const t = m.byId.get(Number(go.dataset.tree));
      map.flyTo({ center: t.coord, zoom: 18, speed: 1.4 });
      setTimeout(() => treePopup(t.id), 900);
    }
    if (plan) {
      const n = Number(plan.dataset.plan);
      if (plan.dataset.instant) {
        const list = m.trees.filter((t) => !t.pruned && !t.fallen && riskLevel(t.risk) >= 2).sort((a, b) => b.risk - a.risk).slice(0, n);
        const before = m.expectedFalls(11);
        m.instantPrune(list);
        const after = m.expectedFalls(11);
        m.log(`Hoàn tất cắt tỉa ${list.length} cây trước bão (tua nhanh). Ước tính cây đổ khi bão cấp 11: ${Math.round(before)} → ${Math.round(after)}.`, 'plan');
        toast(`Đã cắt tỉa ${list.length} cây. Ước tính cây đổ: ${Math.round(before)} → ${Math.round(after)}.`, 'ok', 6000);
      } else {
        const list = m.planPruning(n);
        toast(`Đã tạo ${list.length} lệnh cắt tỉa và phân cho 2 đội cắt tỉa + tổ đa năng.`, 'ok', 5000);
      }
      pushStates();
    }
    if (e.target.id === 'assign-all') {
      const open = m.jobs.filter((j) => !j.crew && j.status !== 'done');
      open.forEach((j) => m.autoAssign(j));
      toast(`Đã phân công ${open.length} việc.`, 'ok');
    }
    if (st || go || plan || e.target.id === 'assign-all') updatePanels();
  });
  document.querySelectorAll('.side [data-tab]').forEach((b) => b.addEventListener('click', () => setTimeout(updatePanels, 0)));
}

function runStorm(id) {
  if (id === 'reset') {
    for (const t of m.trees) {
      t.fallen = null;
      t.cleared = false;
      t.pruned = false;
      t.risk = m.baseRisk(t);
    }
    m.jobs = [];
    m.storm = null;
    m.crews.forEach((c) => Object.assign(c, { status: 'idle', trip: null, job: null, queue: [], pos: [m.depot[0], m.depot[1]] }));
    m.log('Khôi phục toàn bộ cây và công việc.', 'scenario');
    pushStates(true);
    return;
  }
  const s = STORMS.find((x) => x.id === id);
  m.startStorm(s.bf, s.name);
  setSpeed(180);
  map.fitBounds(BBOX, { padding: { top: 70, bottom: 10, left: 10, right: 10 } });
  toast(`${s.icon} ${s.name}. Cây đổ chắn đường sẽ được báo ngay.`, 'warn', 4500);
}

function wireModel() {
  let last = 0;
  m.on('tick', () => {
    $('clock').textContent = hhmm(m.t);
    const bf = m.windAt();
    $('wind-now').textContent = `💨 cấp ${Math.round(bf)}`;
    $('wind-now').classList.toggle('heavy', bf >= 8);
    tree3d?.setWind(bf, WIND_DIR);
    pushStates();
    const now = performance.now();
    if (now - last > 700) {
      last = now;
      updatePanels(true);
    }
  });
  m.on('fall', ({ tree, job }) => {
    if (tree.fallen.blocking) {
      pushFeed(tree);
      m.autoAssign(job);
    }
  });
}
function pushFeed(t) {
  const feed = $('feed');
  const el = document.createElement('div');
  el.className = 'feed-item critical';
  el.style.setProperty('--c', '#ff3b3b');
  el.innerHTML = `<span class="dot" style="background:#ff3b3b"></span><div style="flex:1"><b>Cây đổ chắn đường</b>${esc(SPECIES[t.species].name)} ${esc(t.code)} · ${esc(t.road)} · ${hhmm(t.fallen.at)}</div>`;
  el.onclick = () => {
    map.flyTo({ center: t.coord, zoom: 18 });
    setTimeout(() => treePopup(t.id), 900);
    el.remove();
  };
  feed.prepend(el);
  while (feed.children.length > 4) feed.lastChild.remove();
  setTimeout(() => el.remove(), 9000);
}

const visible = (id) => !document.querySelector(`[data-panel="${id}"]`).hidden;
const LOGC = { fall: '#ff3b3b', done: '#2f9e6b', plan: '#22c3e6', scenario: '#7fb6ff', info: '#8e9aab' };
let cmpCache = { t: -1 };
const busy = interactionGuard(document.querySelector('.side'));
function updatePanels(fromTimer = false) {
  if (!m || (fromTimer && busy())) return;
  const st = m.stats();
  $('badge-jobs').textContent = st.openJobs || '';
  if (visible('overview')) {
    const bf = st.wind;
    $('wind-card').innerHTML = `<div class="row between"><div><div class="small muted">Gió hiện tại</div><b style="font-size:24px">Cấp ${Math.round(bf)}</b> <span class="small muted">~${fmt(BEAUFORT[Math.min(14, Math.max(5, Math.round(bf)))] ?? 8, 0)} m/s</span></div><div style="text-align:right">${m.storm && m.t <= m.storm.end ? `<span class="pill" style="--c:#ff8c42">${esc(m.storm.label)}</span><div class="small muted" style="margin-top:4px">Đỉnh lúc ${hhmm(m.storm.peak)} · kết thúc ${hhmm(m.storm.end)}</div>` : '<span class="small muted">Không có bão</span>'}</div></div>`;
    $('kpis').innerHTML = `
      <div class="kpi"><b>${fmt(st.total)}</b><span>Cây đường phố</span></div>
      <div class="kpi"><b style="color:var(--danger)">${fmt(st.lv[2] + st.lv[3])}</b><span>Nguy cơ cao / rất cao</span></div>
      <div class="kpi"><b>${fmt(st.pruned)}</b><span>Đã cắt tỉa trong đợt</span></div>
      <div class="kpi"><b style="color:${st.fallen ? 'var(--danger)' : ''}">${fmt(st.fallen)}</b><span>Cây đổ · ${st.cleared} đã thu dọn</span></div>
      <div class="kpi"><b style="color:${st.blocking ? 'var(--danger)' : ''}">${st.blocking}</b><span>Điểm chắn đường</span></div>
      <div class="kpi"><b>${st.openJobs}</b><span>Công việc đang mở</span></div>`;
    const alive = st.lv.reduce((a, b) => a + b, 0) || 1;
    $('risk-bar').innerHTML = st.lv.map((n, i) => `<span style="width:${(n / alive) * 100}%;background:${RISK[i].color}" title="${RISK[i].label}: ${n}"></span>`).join('');
    $('risk-legend').innerHTML = st.lv.map((n, i) => `<span class="row gap-s"><span class="dot" style="background:${RISK[i].color};margin:0"></span>${RISK[i].label} ${fmt(n)}</span>`).join('');
    const bySp = {};
    for (const t of m.trees) {
      const r = (bySp[t.species] ||= { n: 0, hi: 0, fallen: 0 });
      r.n++;
      if (!t.fallen && riskLevel(t.risk) >= 2) r.hi++;
      if (t.fallen) r.fallen++;
    }
    $('species').innerHTML = `<table class="data-table"><thead><tr><th>Loài</th><th class="num">Số cây</th><th class="num">Nguy cơ cao</th><th class="num">Đã đổ</th></tr></thead><tbody>${Object.entries(bySp)
      .sort((a, b) => b[1].hi / b[1].n - a[1].hi / a[1].n)
      .map(([k, r]) => `<tr><td><span class="dot" style="background:${SPECIES[k].color};display:inline-block;margin-right:6px"></span>${esc(SPECIES[k].name)}</td><td class="num">${r.n}</td><td class="num" style="color:${r.hi / r.n > 0.3 ? 'var(--danger)' : ''}">${Math.round((r.hi / r.n) * 100)}%</td><td class="num">${r.fallen || ''}</td></tr>`)
      .join('')}</tbody></table>`;
    $('log').innerHTML = m.events.slice(0, 14).map((e) => `<li><span class="dot" style="background:${LOGC[e.kind] || '#8e9aab'}"></span><div><div class="small muted">${hhmm(e.t)}</div>${esc(e.text)}</div></li>`).join('') || '<li class="muted small">Chưa có sự kiện.</li>';
  }
  if (visible('risk')) {
    const hi = m.trees.filter((t) => !t.pruned && !t.fallen && riskLevel(t.risk) >= 2).length;
    $('plan-card').innerHTML = `<b>Kế hoạch cắt tỉa trước bão</b>
      <div class="small" style="margin:4px 0 8px">${fmt(hi)} cây nguy cơ cao chưa cắt tỉa. Chi phí ước tính ${fmt((Math.min(hi, 150) * PRUNE_COST) / 1e6, 0)} triệu đồng cho 150 cây ưu tiên (đơn giá giả định).</div>
      <div class="row gap-s wrap"><button class="btn btn-primary btn-sm" data-plan="40">Giao 40 cây nguy cơ nhất</button><button class="btn btn-ghost btn-sm" data-plan="150" data-instant="1">Cắt tỉa ngay 150 cây (tua nhanh)</button></div>`;
    const sp = $('f-sp').value;
    const minLv = Number($('f-lv').value);
    const list = m.trees.filter((t) => !t.fallen && riskLevel(t.risk) >= minLv && (!sp || t.species === sp)).sort((a, b) => b.risk - a.risk);
    $('risk-table').innerHTML = `<thead><tr><th>Cây</th><th>Tuyến</th><th class="num">Cao</th><th class="num">Nguy cơ</th></tr></thead><tbody>${list
      .slice(0, 60)
      .map((t) => `<tr class="clickable" data-tree="${t.id}"><td><b>${esc(SPECIES[t.species].name)}</b><div class="small muted">${esc(t.code)}${t.pruned ? ' · đã tỉa' : ''}</div></td><td>${esc(t.road)}</td><td class="num">${t.height} m</td><td class="num" style="color:${RISK[riskLevel(t.risk)].color};font-weight:700">${Math.round(t.risk * 100)}%</td></tr>`)
      .join('')}</tbody>${list.length > 60 ? `<caption class="small muted" style="caption-side:bottom;text-align:left;padding-top:6px">Hiển thị 60 / ${list.length} cây</caption>` : ''}`;
  }
  if (visible('storm')) {
    if (Math.abs(cmpCache.t - m.t) > 10 || cmpCache.pruned !== m.stats().pruned) {
      const cur = m.expectedFalls(11);
      // what-if: prune the 150 riskiest
      const saved = m.trees.map((t) => t.pruned);
      const list = m.trees.filter((t) => !t.pruned && !t.fallen && riskLevel(t.risk) >= 2).sort((a, b) => b.risk - a.risk).slice(0, 150);
      list.forEach((t) => (t.pruned = true));
      const after = m.expectedFalls(11);
      m.trees.forEach((t, i) => (t.pruned = saved[i]));
      cmpCache = { t: m.t, pruned: m.stats().pruned, cur, after, n: list.length };
    }
    const c = cmpCache;
    $('compare').innerHTML = `<div class="kpis"><div class="kpi"><b style="color:var(--danger)">~${Math.round(c.cur)}</b><span>cây đổ nếu giữ nguyên</span></div><div class="kpi"><b style="color:var(--ok)">~${Math.round(c.after)}</b><span>nếu cắt tỉa thêm ${c.n} cây nguy cơ nhất</span></div></div>`;
  }
  if (visible('jobs')) {
    const STS = { idle: 'Sẵn sàng', enroute: 'Đang di chuyển', working: 'Đang làm' };
    $('crews').innerHTML = m.crews.map((c) => `<div class="card-s"><div class="row between"><b>${c.icon} ${esc(c.name)}</b><span class="pill" style="--c:${c.status === 'idle' ? '#2f9e6b' : '#1f9aa6'}">${STS[c.status]}</span></div><div class="small muted" style="margin-top:3px">${c.job ? `Đang: ${esc(m.jobs.find((j) => j.id === c.job)?.code ?? '')}` : 'Không có việc'}${c.queue.length ? ` · chờ ${c.queue.length} việc` : ''}</div></div>`).join('');
    const JS = { new: 'Mới', assigned: 'Đã giao', enroute: 'Đang tới', working: 'Đang làm', done: 'Xong' };
    const open = m.jobs.filter((j) => j.status !== 'done');
    $('jobs').innerHTML = [...open, ...m.jobs.filter((j) => j.status === 'done').slice(0, 10)]
      .slice(0, 60)
      .map((j) => {
        const t = m.byId.get(j.tree);
        return `<li class="clickable" data-tree="${t.id}"><span class="dot" style="background:${j.kind === 'Cắt tỉa' ? '#22c3e6' : '#ff3b3b'}"></span><div style="flex:1"><div class="row between"><b>${esc(j.code)} · ${esc(j.kind)}</b><span class="small">${JS[j.status]}</span></div><div class="small muted">${esc(SPECIES[t.species].name)} ${esc(t.code)} · ${esc(t.road)} · ${esc(j.priority)}${j.crew ? ` · ${esc(m.crews.find((c) => c.id === j.crew).name)}` : ''}</div></div></li>`;
      })
      .join('') || '<li class="muted small">Chưa có công việc.</li>';
  }
}

function renderLegend() {
  if (colorBy === 'natural') {
    $('legend').innerHTML = `<div class="small" style="font-weight:700;margin-bottom:4px">Màu tự nhiên</div><div class="small muted" style="max-width:200px">Mô hình 3D dựng theo dáng từng loài: xà cừ tán xòe, hoa sữa tán tầng, bàng tán tầng ngang, phượng và điệp tây tán dù.</div>`;
  } else if (colorBy === 'species') {
    $('legend').innerHTML = `<div class="small" style="font-weight:700;margin-bottom:4px">Loài cây</div>${Object.values(SPECIES).map((s) => `<div class="legend-row"><span class="dot" style="background:${s.color};margin:0"></span>${esc(s.name)}</div>`).join('')}`;
  } else {
    $('legend').innerHTML = `<div class="small" style="font-weight:700;margin-bottom:4px">Nguy cơ gãy đổ (bão cấp 10)</div>${RISK.map((r) => `<div class="legend-row"><span class="dot" style="background:${r.color};margin:0"></span>${r.label}</div>`).join('')}<div class="legend-row"><span class="dot" style="background:transparent;border:2px solid #ff3b3b;margin:0"></span>Cây đổ chắn đường</div><div class="legend-row"><span class="dot" style="background:#4c9d58;outline:2px solid #e8f7f8;margin:0"></span>Đã cắt tỉa</div>`;
  }
}
