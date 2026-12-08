import '../shared/styles.css';
import '../lighting/lighting.css';
import { mountChrome, packagePanelHTML, wireTabs, toast, esc, fmt, lockedButton, downloadBlob, interactionGuard } from '../shared/layout.js';
import { createMap, STYLES, maplibregl, distanceM } from '../shared/map.js';
import { buildRouter } from '../lighting/routing.js';
import { EVModel, hexGrid, POI_WEIGHT, SITE_TYPES, BANDS, SPEED_M_MIN } from './model.js';

mountChrome({ active: 'ev' });
const $ = (id) => document.getElementById(id);
const showTab = wireTabs(document.querySelector('.side'));
$('collapse').addEventListener('click', () => $('app').classList.toggle('side-collapsed'));

const BBOX = [105.8, 20.995, 105.872, 21.055];
const map = createMap('map', { style: STYLES.light, bounds: BBOX, fitBoundsOptions: { padding: { top: 70, bottom: 10, left: 10, right: 10 } }, maxPitch: 70 });
const fc = (features) => ({ type: 'FeatureCollection', features });
let m;
let selected = null;
let layerMode = 'demand';
let isoMode = false;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const idle = () => new Promise((r) => (map.loaded() && map.areTilesLoaded() ? r() : map.once('idle', r)));

map.on('load', async () => {
  try {
    // 1. scan points of interest at zoom 14 (they are only in high-zoom tiles)
    const pois = new Map();
    const named = new Map(); // road-name samples for labelling candidates
    const NC = 0.0005;
    const cols = 3;
    const rows = 3;
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < rows; j++) {
        const c = [BBOX[0] + ((i + 0.5) / cols) * (BBOX[2] - BBOX[0]), BBOX[1] + ((j + 0.5) / rows) * (BBOX[3] - BBOX[1])];
        map.jumpTo({ center: c, zoom: 14.2 });
        await idle();
        $('loading-text').textContent = `Đang quét điểm dịch vụ trên bản đồ… ${i * rows + j + 1}/${cols * rows}`;
        for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'poi' })) {
          if (f.geometry.type !== 'Point') continue;
          const [x, y] = f.geometry.coordinates;
          if (x < BBOX[0] || x > BBOX[2] || y < BBOX[1] || y > BBOX[3]) continue;
          const key = `${x.toFixed(5)}:${y.toFixed(5)}:${f.properties.class}`;
          if (!pois.has(key)) pois.set(key, { coord: [x, y], cls: f.properties.class, sub: f.properties.subclass, name: f.properties['name:vi'] || f.properties.name || '' });
        }
        for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation_name' })) {
          const name = f.properties['name:vi'] || f.properties.name;
          if (!name) continue;
          const parts = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
          for (const ln of parts)
            for (const q of ln) {
              const k = `${Math.floor(q[0] / NC)}:${Math.floor(q[1] / NC)}`;
              if (!named.has(k)) named.set(k, []);
              named.get(k).push({ q, name });
            }
        }
      }
    map.fitBounds(BBOX, { padding: { top: 70, bottom: 10, left: 10, right: 10 }, duration: 0 });
    await idle();
    $('loading-text').textContent = 'Đang dựng đồ thị đường và lưới nhu cầu…';
    await wait(20);
    const router = buildRouter(map, BBOX, 0.002);
    // 2. demand on hexagons
    const { cells, cellAt } = hexGrid(BBOX, 230);
    for (const p of pois.values()) {
      const w = POI_WEIGHT[p.cls] ?? (p.sub === 'department_store' || p.sub === 'mall' ? 6 : 0.4);
      const c = cellAt(p.coord);
      if (!c) continue;
      c.demand += w;
      c.pois++;
    }
    const roadNear = (p) => {
      let best = null;
      let bd = 150;
      const cx = Math.floor(p[0] / NC);
      const cy = Math.floor(p[1] / NC);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const r of named.get(`${cx + dx}:${cy + dy}`) || []) {
            const d = distanceM(p, r.q);
            if (d < bd) {
              bd = d;
              best = r.name;
            }
          }
      return best || 'đường nội bộ';
    };
    // 3. candidate sites (deduped 180 m) and simulated existing chargers
    const cands = [];
    const kindOf = (p) => (p.cls === 'parking' ? 'parking' : p.cls === 'fuel' ? 'fuel' : p.cls === 'grocery' && (p.sub === 'supermarket' || p.sub === 'department_store') ? 'grocery' : p.sub === 'mall' ? 'grocery' : p.cls === 'lodging' && p.sub === 'hotel' ? 'lodging' : p.cls === 'office' && p.sub === 'company' ? 'office' : null);
    const order = { parking: 0, fuel: 1, grocery: 2, office: 3, lodging: 4 };
    const list = [...pois.values()].map((p) => ({ ...p, kind: kindOf(p) })).filter((p) => p.kind).sort((a, b) => order[a.kind] - order[b.kind]);
    for (const p of list) {
      if (cands.some((c) => distanceM(c.coord, p.coord) < 180)) continue;
      cands.push({ id: cands.length, coord: p.coord, kind: p.kind, name: p.name || `${SITE_TYPES[p.kind].label} · ${roadNear(p.coord)}` });
      if (cands.length >= 140) break;
    }
    const fuel = cands.filter((c) => c.kind === 'fuel');
    const existing = [];
    for (let k = 0; k < fuel.length && existing.length < 6; k += 2) existing.push({ ...fuel[k], id: 1000 + k, name: `Trạm sạc hiện có E${existing.length + 1} (mô phỏng)` });
    for (const e of existing) cands.splice(cands.findIndex((c) => distanceM(c.coord, e.coord) < 1), 1);
    cands.forEach((c, i) => (c.id = i));
    m = new EVModel({ cells, candidates: cands, existing, router });
    $('loading-text').textContent = 'Đang tính vùng tiếp cận 5 phút cho từng ứng viên…';
    await wait(20);
    m.prepare();
    m.rankAll();
    m.optimise();
    window.__ev = { m, map };
    install();
    buildPanels();
    refreshAll();
    $('loading').hidden = true;
    $('site-sub').textContent = `Nội đô Hà Nội · ${fmt(pois.size)} điểm dịch vụ OSM → nhu cầu trên ${cells.length} ô lục giác 230 m · ${cands.length} điểm ứng viên (bãi đỗ, cây xăng, siêu thị, văn phòng, khách sạn) · ${existing.length} trạm hiện có (mô phỏng).`;
  } catch (err) {
    console.error(err);
    $('loading-text').textContent = 'Không tải được dữ liệu bản đồ. Hãy tải lại trang.';
  }
});

// ---------- layers ----------
function install() {
  const before = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  map.addSource('hex', { type: 'geojson', data: hexGeo(), promoteId: 'id' });
  map.addLayer({ id: 'hex-fill', type: 'fill', source: 'hex', paint: { 'fill-color': '#00b8a9', 'fill-opacity': 0 } }, before);
  map.addLayer({ id: 'hex-3d', type: 'fill-extrusion', source: 'hex', layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'n'], 0, '#e0f7f4', 0.3, '#5fd4c8', 0.7, '#00897b', 1, '#004d40'], 'fill-extrusion-height': ['*', ['get', 'n'], 900], 'fill-extrusion-opacity': 0.85 } });
  map.addLayer({ id: 'hex-line', type: 'line', source: 'hex', paint: { 'line-color': '#00b8a9', 'line-opacity': 0.12, 'line-width': 0.6 } }, before);
  map.addSource('iso', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'iso', type: 'line', source: 'iso', layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 16, 4], 'line-opacity': 0.9 } }, before);
  map.addSource('cands', { type: 'geojson', data: candGeo() });
  map.addLayer({ id: 'cand', type: 'circle', source: 'cands', paint: { 'circle-radius': ['interpolate', ['linear'], ['get', 'score'], 0, 3, 100, 8], 'circle-color': ['get', 'color'], 'circle-opacity': 0.75, 'circle-stroke-width': 1, 'circle-stroke-color': '#fff' } });
  map.addSource('exist', { type: 'geojson', data: fc(m.existing.map((e) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: e.coord }, properties: { name: e.name } }))) });
  map.addLayer({ id: 'exist', type: 'circle', source: 'exist', paint: { 'circle-radius': 9, 'circle-color': '#55657a', 'circle-stroke-width': 2.5, 'circle-stroke-color': '#fff' } });
  map.addLayer({ id: 'exist-label', type: 'symbol', source: 'exist', layout: { 'text-field': '⚡', 'text-size': 12, 'text-allow-overlap': true }, paint: { 'text-color': '#fff' } });
  map.addSource('chosen', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'chosen', type: 'circle', source: 'chosen', paint: { 'circle-radius': 13, 'circle-color': '#00b8a9', 'circle-stroke-width': 3, 'circle-stroke-color': '#fff' } });
  map.addLayer({ id: 'chosen-label', type: 'symbol', source: 'chosen', layout: { 'text-field': ['get', 'rank'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-allow-overlap': true }, paint: { 'text-color': '#fff' } });
  for (const id of ['cand', 'chosen', 'exist']) {
    map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', id, () => (map.getCanvas().style.cursor = isoMode ? 'crosshair' : ''));
  }
  map.on('click', (e) => {
    if (isoMode) {
      isoMode = false;
      $('draw-hint').hidden = true;
      map.getCanvas().style.cursor = '';
      showIso([e.lngLat.lng, e.lngLat.lat]);
      new maplibregl.Popup({ offset: 6 }).setLngLat(e.lngLat).setHTML(isoSummary([e.lngLat.lng, e.lngLat.lat])).addTo(map);
      return;
    }
    const f = map.queryRenderedFeatures(e.point, { layers: ['chosen', 'cand', 'exist'] })[0];
    if (f?.layer.id === 'exist') {
      new maplibregl.Popup({ offset: 8 }).setLngLat(e.lngLat).setHTML(`<b>${esc(f.properties.name)}</b><div class="small muted">Trạm cạnh tranh, vùng phủ 5 phút được trừ khỏi nhu cầu mới.</div>`).addTo(map);
      return;
    }
    if (f) return selectSite(m.candidates[f.properties.id], true);
    const h = map.queryRenderedFeatures(e.point, { layers: ['hex-fill'] })[0];
    if (h) {
      const c = m.cells[h.id];
      new maplibregl.Popup({ offset: 6 }).setLngLat(e.lngLat).setHTML(`<b>Ô nhu cầu #${c.id}</b><div class="small">${c.pois} điểm dịch vụ · chỉ số nhu cầu ${fmt(c.demand * m.adoption, 1)}</div>`).addTo(map);
    }
  });
  renderLegend();
}
const maxDemand = () => Math.max(1, ...m.cells.map((c) => c.demand));
function hexGeo() {
  const mx = maxDemand();
  return fc(m.cells.map((c) => ({ type: 'Feature', id: c.id, properties: { id: c.id, n: Math.sqrt(c.demand / mx) }, geometry: { type: 'Polygon', coordinates: [c.ring] } })));
}
const candGeo = () => fc(m.candidates.map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c.coord }, properties: { id: c.id, score: c.sc?.total ?? 0, color: SITE_TYPES[c.kind].color } })));
function refreshAll() {
  map.getSource('cands').setData(candGeo());
  map.getSource('chosen').setData(fc(m.chosen.map((s, i) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: s.coord }, properties: { id: s.id, rank: String(i + 1) } }))));
  paintHex();
  updatePanels();
}
function paintHex() {
  if (layerMode === 'demand') {
    map.setPaintProperty('hex-fill', 'fill-color', ['interpolate', ['linear'], ['get', 'n'], 0, '#ffffff', 0.25, '#b2ebe6', 0.55, '#26c6b8', 0.8, '#00897b', 1, '#004d40']);
    map.setPaintProperty('hex-fill', 'fill-opacity', ['interpolate', ['linear'], ['get', 'n'], 0, 0, 0.05, 0.35, 1, 0.75]);
  } else if (layerMode === 'coverage') {
    const before = m.covered(m.existing);
    const after = m.covered([...m.existing, ...m.chosen]);
    const st = (id) => (before.has(id) ? 1 : after.has(id) ? 2 : 0);
    map.getSource('hex').setData(fc(hexGeo().features.map((f) => ({ ...f, properties: { ...f.properties, cov: st(f.id) } }))));
    map.setPaintProperty('hex-fill', 'fill-color', ['match', ['get', 'cov'], 1, '#8e9aab', 2, '#00b8a9', '#ff8c42']);
    map.setPaintProperty('hex-fill', 'fill-opacity', ['case', ['==', ['get', 'cov'], 0], ['*', ['get', 'n'], 0.6], 0.45]);
  } else map.setPaintProperty('hex-fill', 'fill-opacity', 0);
}
function showIso(p) {
  const { dist } = m.router.reach(p, 15 * SPEED_M_MIN);
  const feats = m.router.reachEdges(dist).map((e) => {
    const min = e.d / SPEED_M_MIN;
    const band = BANDS.find((b) => min <= b.max) || BANDS[2];
    return { type: 'Feature', properties: { c: band.color }, geometry: { type: 'LineString', coordinates: [e.a, e.b] } };
  });
  map.getSource('iso').setData(fc(feats));
}
function isoSummary(p) {
  const d5 = m.cellsIn(m.catchment(p, 5));
  const d10 = m.cellsIn(m.catchment(p, 10));
  return `<b>Vùng tiếp cận từ điểm này</b><table class="kv" style="margin-top:4px"><tr><td>≤ 5 phút</td><td>${d5.size} ô · nhu cầu ${fmt(m.demandOf(d5), 0)}</td></tr><tr><td>≤ 10 phút</td><td>${d10.size} ô · nhu cầu ${fmt(m.demandOf(d10), 0)}</td></tr></table><div class="small muted">Tốc độ đô thị giả định ~18 km/h.</div>`;
}
function selectSite(s, fly = false) {
  selected = s;
  showIso(s.coord);
  if (fly) map.flyTo({ center: s.coord, zoom: Math.max(map.getZoom(), 14.4), speed: 1.4 });
  showTab('sites');
  updatePanels(true);
  const sc = s.sc;
  const fin = m.finance(s);
  new maplibregl.Popup({ offset: 12, maxWidth: '300px' })
    .setLngLat(s.coord)
    .setHTML(`<div style="min-width:240px"><b>${esc(s.name)}</b><div class="small muted">${SITE_TYPES[s.kind].label}${m.chosen.includes(s) ? ` · <b style="color:#00897b">đề xuất #${m.chosen.indexOf(s) + 1}</b>` : ''}</div>
      <div style="font-size:22px;font-weight:800;margin:6px 0">${fmt(sc.total, 0)}<span class="small muted"> / 100 điểm</span></div>
      ${partBars(sc.parts)}
      <div class="small" style="margin-top:6px">~${fmt(fin.sessions, 0)} lượt sạc/ngày · hoàn vốn ~${Number.isFinite(fin.payback) ? fmt(fin.payback, 1) : '–'} năm</div></div>`)
    .addTo(map);
}
function partBars(p) {
  const rows = [
    ['Nhu cầu trong 5 phút', p.demand, '#00b8a9'],
    ['Cạnh tranh (đã có trạm)', p.competition, '#ff8c42'],
    ['Dư công suất lưới (mô phỏng)', p.grid, '#5b6ee1'],
    ['Phù hợp loại địa điểm', SITE_TYPES ? p.type : 0, '#c56cf0'],
  ];
  return rows.map(([k, v, c]) => `<div class="row gap-s small" style="margin:3px 0"><span style="width:150px">${k}</span><div class="bar" style="flex:1;--c:${c}"><span style="width:${Math.round(v * 100)}%"></span></div></div>`).join('');
}

// ---------- toolbar ----------
$('layer').addEventListener('click', (e) => {
  const b = e.target.closest('[data-l]');
  if (!b || !m) return;
  layerMode = b.dataset.l;
  document.querySelectorAll('#layer button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  if (layerMode === 'demand') map.getSource('hex').setData(hexGeo());
  paintHex();
  renderLegend();
});
$('btn-cand').addEventListener('click', (e) => {
  const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on));
  map.setLayoutProperty('cand', 'visibility', on ? 'visible' : 'none');
});
$('btn-iso').addEventListener('click', () => {
  if (!m) return;
  isoMode = true;
  map.getCanvas().style.cursor = 'crosshair';
  const h = $('draw-hint');
  h.hidden = false;
  h.innerHTML = '<span>Bấm một điểm bất kỳ để xem vùng tiếp cận 5 / 10 / 15 phút lái xe.</span>';
});
$('btn-3d').addEventListener('click', (e) => {
  const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on));
  map.setLayoutProperty('hex-3d', 'visibility', on ? 'visible' : 'none');
  map.easeTo({ pitch: on ? 55 : 0, bearing: on ? -20 : 0, duration: 900 });
});

// ---------- panels ----------
const busy = interactionGuard(document.querySelector('.side'));
function buildPanels() {
  $('p-plan').innerHTML = `
    <div class="block kpis" id="kpis"></div>
    <div class="block card-s">
      <b>Thiết lập kịch bản</b>
      <label style="margin-top:8px">Số trạm cần đặt: <b id="k-val"></b><input type="range" id="k" min="3" max="20" value="${m.k}"></label>
      <label>Tỷ lệ xe điện so với hiện nay: <b id="ad-val"></b><input type="range" id="ad" min="1" max="4" step="0.25" value="${m.adoption}"></label>
      <div class="small" style="font-weight:600;margin:8px 0 4px">Trọng số chấm điểm</div>
      ${[['demand', 'Nhu cầu'], ['competition', 'Tránh cạnh tranh'], ['grid', 'Lưới điện'], ['type', 'Loại địa điểm']].map(([k, l]) => `<label style="flex-direction:row;align-items:center;gap:8px;font-weight:500">${l}<input type="range" data-w="${k}" min="0" max="1.5" step="0.1" value="${m.weights[k]}" style="flex:1"></label>`).join('')}
      <button class="btn btn-primary btn-sm" id="run" style="margin-top:8px">Tối ưu lại vị trí</button>
    </div>
    <div class="block card-s" id="method"><b>Cách hệ thống chọn</b><ol class="small" style="margin:6px 0 0;padding-left:18px"><li>Nhu cầu từng ô lục giác = tổng trọng số điểm dịch vụ (bãi đỗ, siêu thị, văn phòng, khách sạn, nhà hàng…).</li><li>Mỗi ứng viên có vùng tiếp cận 5 phút lái xe trên mạng đường thật.</li><li>Thuật toán phủ tối đa chọn lần lượt vị trí phủ thêm nhiều nhu cầu chưa được phục vụ nhất, có tính điểm chất lượng và dư công suất lưới.</li></ol></div>
    <div class="block locked-stack" id="plan-locked"></div>`;
  $('plan-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('plan-locked').append(
    lockedButton('Dữ liệu đăng ký xe, lưu lượng giao thông, dữ liệu viễn thông', { solution: 'ev' }),
    lockedButton('Công suất trạm biến áp thật từ đơn vị điện lực', { solution: 'ev' }),
    lockedButton('Mô hình AI dự báo nhu cầu theo giờ, học từ dữ liệu vận hành', { solution: 'ev', tier: 'enterprise' }),
  );
  $('p-sites').innerHTML = `<div class="row gap-s block"><button class="btn btn-ghost btn-sm" id="csv">⬇ Xuất danh sách (CSV)</button></div><div class="block card-s" id="sel-card" hidden></div><div class="block"><h3>Đề xuất tối ưu</h3><ul class="list" id="chosen-list"></ul></div><div class="block"><h3>Xếp hạng toàn bộ ứng viên</h3><table class="data-table" id="rank"></table></div>`;
  $('p-finance').innerHTML = `<div class="notice">Ước tính sơ bộ cho từng vị trí đề xuất. Giá bán điện sạc, giá điện đầu vào và suất đầu tư là giả định, hãy sửa theo số liệu của bạn.</div>
    <form class="form-grid block" id="fin">
      <label>Trụ sạc mỗi trạm<input type="number" name="chargers" value="${m.fin.chargers}" min="1" max="20"></label>
      <label>kWh mỗi lượt<input type="number" name="kwh" value="${m.fin.kwh}" min="5"></label>
      <label>Giá bán (đ/kWh)<input type="number" name="price" value="${m.fin.price}"></label>
      <label>Giá điện đầu vào (đ/kWh)<input type="number" name="cost" value="${m.fin.cost}"></label>
      <label>Đầu tư mỗi trụ DC (đ)<input type="number" name="capex" value="${m.fin.capex}"></label>
      <label>Vận hành / trạm / tháng (đ)<input type="number" name="opex" value="${m.fin.opex}"></label>
    </form>
    <div class="block kpis" id="fin-kpis"></div><table class="data-table block" id="fin-table"></table>`;
  $('pkg').innerHTML = packagePanelHTML('ev');
  const rerun = () => {
    m.rankAll();
    m.optimise();
    refreshAll();
  };
  $('k').addEventListener('input', (e) => {
    m.k = Number(e.target.value);
    m.optimise();
    refreshAll();
  });
  $('ad').addEventListener('input', (e) => {
    m.adoption = Number(e.target.value);
    rerun();
  });
  document.querySelectorAll('[data-w]').forEach((el) => el.addEventListener('change', () => {
    m.weights[el.dataset.w] = Number(el.value);
    rerun();
  }));
  $('run').addEventListener('click', () => {
    rerun();
    toast(`Đã tối ưu ${m.chosen.length} vị trí.`, 'ok');
  });
  $('fin').addEventListener('input', (e) => {
    m.fin[e.target.name] = Number(e.target.value) || 0;
    updatePanels(true);
  });
  $('csv').addEventListener('click', () => {
    const rows = [['rank', 'name', 'type', 'lon', 'lat', 'score', 'new_demand', 'sessions_day', 'payback_years'], ...m.chosen.map((s, i) => {
      const f = m.finance(s);
      return [i + 1, s.name, SITE_TYPES[s.kind].label, s.coord[0].toFixed(6), s.coord[1].toFixed(6), s.sc.total.toFixed(1), s.sc.newDem.toFixed(1), f.sessions.toFixed(0), Number.isFinite(f.payback) ? f.payback.toFixed(1) : ''];
    })];
    const cell = (v) => (/[",;\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    downloadBlob(`﻿${rows.map((r) => r.map(cell).join(',')).join('\n')}`, 'vi-tri-tram-sac-de-xuat.csv', 'text/csv;charset=utf-8');
  });
  document.querySelector('.side').addEventListener('click', (e) => {
    const r = e.target.closest('[data-site]');
    if (r) selectSite(m.candidates[Number(r.dataset.site)], true);
  });
  document.querySelectorAll('.side [data-tab]').forEach((b) => b.addEventListener('click', () => setTimeout(() => updatePanels(true), 0)));
}

function updatePanels(force = false) {
  if (!m || (!force && busy())) return;
  const vis = (id) => !document.querySelector(`[data-panel="${id}"]`).hidden;
  const tot = m.totalDemand();
  const before = m.demandOf(m.covered(m.existing));
  const after = m.demandOf(m.covered([...m.existing, ...m.chosen]));
  const fins = m.chosen.map((s) => m.finance(s));
  $('k-val') && ($('k-val').textContent = m.k);
  $('ad-val') && ($('ad-val').textContent = `×${m.adoption}`);
  if (vis('plan')) {
    $('kpis').innerHTML = `
      <div class="kpi"><b>${fmt((before / tot) * 100, 0)}%</b><span>Nhu cầu đã được phục vụ (trạm hiện có, ≤ 5 phút)</span></div>
      <div class="kpi"><b style="color:#00897b">${fmt((after / tot) * 100, 0)}%</b><span>Sau khi thêm ${m.chosen.length} trạm đề xuất</span></div>
      <div class="kpi"><b>${fmt(fins.reduce((a, f) => a + f.sessions, 0), 0)}</b><span>Lượt sạc / ngày ước tính</span></div>
      <div class="kpi"><b>${fmt(median(fins.map((f) => f.payback).filter(Number.isFinite)), 1)}</b><span>Năm hoàn vốn (trung vị)</span></div>`;
  }
  if (vis('sites')) {
    const card = $('sel-card');
    if (selected) {
      const f = m.finance(selected);
      card.hidden = false;
      card.innerHTML = `<div class="row between"><b>${esc(selected.name)}</b><span class="pill" style="--c:${SITE_TYPES[selected.kind].color}">${SITE_TYPES[selected.kind].label}</span></div>
        <div style="font-size:22px;font-weight:800;margin:4px 0">${fmt(selected.sc.total, 0)} <span class="small muted">/ 100</span></div>${partBars(selected.sc.parts)}
        <div class="mini-kpis"><div><b>${fmt(selected.sc.newDem * m.adoption, 0)}</b>nhu cầu mới</div><div><b>${fmt(f.sessions, 0)}</b>lượt/ngày</div><div><b>${fmt(f.util * 100, 0)}%</b>công suất dùng</div><div><b>${Number.isFinite(f.payback) ? fmt(f.payback, 1) : '–'}</b>năm hoàn vốn</div></div>`;
    }
    $('chosen-list').innerHTML = m.chosen.map((s, i) => {
      const f = m.finance(s);
      return `<li class="clickable" data-site="${s.id}"><span class="rank-dot">${i + 1}</span><div style="flex:1"><b>${esc(s.name)}</b><div class="small muted">${SITE_TYPES[s.kind].label} · ${fmt(s.sc.total, 0)} điểm · ~${fmt(f.sessions, 0)} lượt/ngày · hoàn vốn ${Number.isFinite(f.payback) ? fmt(f.payback, 1) : '–'} năm</div></div></li>`;
    }).join('');
    const ranked = [...m.candidates].sort((a, b) => b.sc.total - a.sc.total).slice(0, 30);
    $('rank').innerHTML = `<thead><tr><th>Địa điểm</th><th class="num">Điểm</th></tr></thead><tbody>${ranked.map((s) => `<tr class="clickable" data-site="${s.id}"><td>${esc(s.name)}<div class="small muted">${SITE_TYPES[s.kind].label}${m.chosen.includes(s) ? ' · <b style="color:#00897b">được chọn</b>' : ''}</div></td><td class="num"><b>${fmt(s.sc.total, 0)}</b></td></tr>`).join('')}</tbody>`;
  }
  if (vis('finance')) {
    const capex = fins.reduce((a, f) => a + f.capex, 0);
    const margin = fins.reduce((a, f) => a + f.margin, 0);
    $('fin-kpis').innerHTML = `<div class="kpi"><b>${fmt(capex / 1e9, 1)}</b><span>Tỷ đồng đầu tư</span></div><div class="kpi"><b>${fmt(margin / 1e9, 2)}</b><span>Tỷ đồng lợi nhuận gộp / năm</span></div>`;
    $('fin-table').innerHTML = `<thead><tr><th>#</th><th class="num">Lượt/ngày</th><th class="num">kWh/ngày</th><th class="num">Hoàn vốn</th></tr></thead><tbody>${m.chosen.map((s, i) => {
      const f = fins[i];
      return `<tr class="clickable" data-site="${s.id}"><td>${i + 1}. ${esc(s.name.slice(0, 28))}</td><td class="num">${fmt(f.sessions, 0)}</td><td class="num">${fmt(f.kwhDay, 0)}</td><td class="num">${Number.isFinite(f.payback) ? `${fmt(f.payback, 1)} năm` : '–'}</td></tr>`;
    }).join('')}</tbody>`;
  }
}
const median = (a) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

function renderLegend() {
  const body = layerMode === 'coverage'
    ? `<div class="legend-row"><span class="dot" style="background:#8e9aab;margin:0"></span>Đã có trạm phục vụ</div><div class="legend-row"><span class="dot" style="background:#00b8a9;margin:0"></span>Phủ thêm nhờ trạm đề xuất</div><div class="legend-row"><span class="dot" style="background:#ff8c42;margin:0"></span>Chưa được phục vụ</div>`
    : '<div class="legend-row"><span style="width:60px;height:8px;border-radius:4px;background:linear-gradient(90deg,#b2ebe6,#26c6b8,#004d40);display:inline-block"></span>Nhu cầu thấp → cao</div>';
  $('legend').innerHTML = `<div class="small" style="font-weight:700;margin-bottom:4px">${layerMode === 'coverage' ? 'Vùng phủ 5 phút' : 'Nhu cầu sạc'}</div>${body}
    <div class="legend-row"><span class="dot" style="background:#00b8a9;outline:2px solid #fff;margin:0"></span>Vị trí đề xuất</div>
    <div class="legend-row"><span class="dot" style="background:#55657a;outline:2px solid #fff;margin:0"></span>Trạm hiện có (mô phỏng)</div>
    ${Object.values(SITE_TYPES).map((t) => `<div class="legend-row"><span class="dot" style="background:${t.color};margin:0"></span>${t.label}</div>`).join('')}
    <div class="legend-row small muted" style="margin-top:4px">Vùng tiếp cận: ${BANDS.map((b) => `<span style="color:${b.color}">■</span> ${b.label}`).join(' ')}</div>`;
}
