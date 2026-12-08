import '../shared/styles.css';
import '../lighting/lighting.css';
import { mountChrome, packagePanelHTML, wireTabs, toast, esc, fmt, lockedButton, downloadBlob, interactionGuard } from '../shared/layout.js';
import { createMap, whenIdle, STYLES, maplibregl } from '../shared/map.js';
import { generateLots, seedDeals, Wastewater, LOT_STATUS, SECTORS, STAGES, WW } from './model.js';

mountChrome({ active: 'kcn' });
const $ = (id) => document.getElementById(id);
const showTab = wireTabs(document.querySelector('.side'));
$('collapse').addEventListener('click', () => $('app').classList.toggle('side-collapsed'));

const BBOX = [105.758, 21.098, 105.79, 21.122];
const map = createMap('map', { style: STYLES.light, bounds: BBOX, fitBoundsOptions: { padding: { top: 70, bottom: 10, left: 10, right: 10 } }, maxPitch: 70 });
const fc = (features) => ({ type: 'FeatureCollection', features });
const SECTOR_COLORS = Object.fromEntries(SECTORS.map((s, i) => [s, ['#5b6ee1', '#ff8c42', '#e0457b', '#2f9e6b', '#f2c14e', '#22c3e6', '#a26bdb', '#8a6d3b'][i]]));
let lots = [];
let deals = [];
let ww;
let colorBy = 'status';
let highlight = new Set();
let odooLog = [];
let matchFor = null;

map.on('load', async () => {
  await whenIdle(map);
  const g = generateLots(map, BBOX);
  lots = g.lots;
  if (lots.length < 10) {
    $('loading-text').textContent = 'Không tải được dữ liệu đất công nghiệp. Hãy tải lại trang.';
    return;
  }
  deals = seedDeals(lots);
  ww = new Wastewater(lots.filter((l) => l.status === 'operating'));
  install();
  buildPanels();
  refresh();
  $('loading').hidden = true;
  const ha = lots.reduce((a, l) => a + l.areaHa, 0);
  $('site-sub').textContent = `Khu công nghiệp mẫu tại Đông Anh, Hà Nội · ${lots.length} lô, ${fmt(ha, 0)} ha đất công nghiệp (theo vùng đất công nghiệp OSM). Doanh nghiệp, giá thuê, số liệu môi trường và Odoo là mô phỏng.`;
  window.__kcn = { lots, deals, ww, map };
  setInterval(() => {
    ww.step();
    const ex = ww.exceed();
    if (ex.length && !ww.alerted) {
      ww.alerted = true;
      pushFeed(`Nước thải sau xử lý vượt giới hạn: ${ex.map((k) => WW[k].label).join(', ')}`, '#ff3b3b');
    }
    if (!ex.length) ww.alerted = false;
    $('badge-env').textContent = ex.length || '';
    updatePanels(true);
  }, 1000);
});

// ---------- map ----------
function lotsGeo() {
  return fc(lots.map((l) => ({ type: 'Feature', id: l.id, properties: { id: l.id, code: l.code, status: l.status, sector: l.tenant?.sector ?? '', kva: l.powerKVA, h: l.height ?? 0, hl: highlight.has(l.id) ? 1 : 0 }, geometry: { type: 'Polygon', coordinates: [l.ring] } })));
}
function bldGeo() {
  return fc(lots.filter((l) => l.status === 'operating' || l.status === 'building').map((l) => {
    const [x0, y0] = l.ring[0];
    const [x1, , ] = l.ring[1];
    const y1 = l.ring[2][1];
    const sx = (x1 - x0) * 0.18;
    const sy = (y1 - y0) * 0.2;
    return { type: 'Feature', properties: { h: l.status === 'building' ? l.height * 0.45 : l.height, building: l.status === 'building' }, geometry: { type: 'Polygon', coordinates: [[[x0 + sx, y0 + sy], [x1 - sx, y0 + sy], [x1 - sx, y1 - sy], [x0 + sx, y1 - sy], [x0 + sx, y0 + sy]]] } };
  }));
}
function colorExpr() {
  if (colorBy === 'sector') return ['match', ['get', 'sector'], ...SECTORS.flatMap((s) => [s, SECTOR_COLORS[s]]), '#e3e7ee'];
  if (colorBy === 'power') return ['interpolate', ['linear'], ['get', 'kva'], 800, '#fff3e0', 2400, '#ffb74d', 4000, '#e65100'];
  return ['match', ['get', 'status'], ...Object.entries(LOT_STATUS).flatMap(([k, v]) => [k, v.color]), '#ccc'];
}
let infra;
function install() {
  const before = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  map.addSource('lots', { type: 'geojson', data: lotsGeo() });
  map.addLayer({ id: 'lot-fill', type: 'fill', source: 'lots', paint: { 'fill-color': colorExpr(), 'fill-opacity': ['case', ['==', ['get', 'hl'], 1], 0.9, 0.62] } }, before);
  map.addLayer({ id: 'lot-line', type: 'line', source: 'lots', paint: { 'line-color': ['case', ['==', ['get', 'hl'], 1], '#111', '#ffffff'], 'line-width': ['case', ['==', ['get', 'hl'], 1], 3, 1.2] } }, before);
  map.addLayer({ id: 'lot-label', type: 'symbol', source: 'lots', minzoom: 14.6, layout: { 'text-field': ['get', 'code'], 'text-font': ['Noto Sans Bold'], 'text-size': 11 }, paint: { 'text-color': '#1d2733', 'text-halo-color': '#fff', 'text-halo-width': 1.4 } });
  map.addSource('bld', { type: 'geojson', data: bldGeo() });
  map.addLayer({ id: 'bld-3d', type: 'fill-extrusion', source: 'bld', layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': ['case', ['get', 'building'], '#c9b6e8', '#b7c3d3'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0.9 } });
  // utilities: substation, wastewater plant and feeders (illustrative layout)
  const c = [(BBOX[0] + BBOX[2]) / 2, (BBOX[1] + BBOX[3]) / 2];
  const sub = [BBOX[0] + (BBOX[2] - BBOX[0]) * 0.12, BBOX[1] + (BBOX[3] - BBOX[1]) * 0.55];
  const wwtp = [BBOX[0] + (BBOX[2] - BBOX[0]) * 0.86, BBOX[1] + (BBOX[3] - BBOX[1]) * 0.18];
  const zoneCenters = [0, 1, 2, 3].map((z) => {
    const ls = lots.filter((l) => l.zone === z);
    return ls.length ? [ls.reduce((a, l) => a + l.center[0], 0) / ls.length, ls.reduce((a, l) => a + l.center[1], 0) / ls.length] : c;
  });
  infra = { sub, wwtp };
  map.addSource('infra', {
    type: 'geojson',
    data: fc([
      ...zoneCenters.map((z) => ({ type: 'Feature', properties: { kind: 'power' }, geometry: { type: 'LineString', coordinates: [sub, z] } })),
      ...zoneCenters.map((z) => ({ type: 'Feature', properties: { kind: 'sewer' }, geometry: { type: 'LineString', coordinates: [z, wwtp] } })),
      { type: 'Feature', properties: { kind: 'sub', name: 'Trạm 110/22 kV' }, geometry: { type: 'Point', coordinates: sub } },
      { type: 'Feature', properties: { kind: 'wwtp', name: 'Trạm xử lý nước thải tập trung' }, geometry: { type: 'Point', coordinates: wwtp } },
    ]),
  });
  map.addLayer({ id: 'infra-line', type: 'line', source: 'infra', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': ['match', ['get', 'kind'], 'power', '#e65100', '#1e88e5'], 'line-width': 2.5, 'line-dasharray': [2, 1.5], 'line-opacity': 0.85 } });
  map.addLayer({ id: 'infra-pt', type: 'circle', source: 'infra', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 11, 'circle-color': ['match', ['get', 'kind'], 'sub', '#e65100', '#1e88e5'], 'circle-stroke-width': 3, 'circle-stroke-color': '#fff' } });
  map.addLayer({ id: 'infra-label', type: 'symbol', source: 'infra', filter: ['==', ['geometry-type'], 'Point'], layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-offset': [0, 1.6] }, paint: { 'text-color': '#1d2733', 'text-halo-color': '#fff', 'text-halo-width': 1.6 } });
  map.on('click', 'lot-fill', (e) => e.features?.[0] && lotPopup(lots[e.features[0].properties.id], e.lngLat));
  map.on('click', 'infra-pt', (e) => {
    const k = e.features?.[0]?.properties.kind;
    if (k === 'wwtp') showTab('env');
  });
  for (const id of ['lot-fill', 'infra-pt']) {
    map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
  }
  renderLegend();
}
function refresh() {
  map.getSource('lots').setData(lotsGeo());
  map.getSource('bld').setData(bldGeo());
  updatePanels(true);
}
function lotPopup(l, at) {
  const d = deals.find((x) => x.lot === l.id);
  const st = LOT_STATUS[l.status];
  const pop = new maplibregl.Popup({ offset: 8, maxWidth: '320px' })
    .setLngLat(at || l.center)
    .setHTML(`<div style="min-width:240px"><div class="row between"><b>Lô ${esc(l.code)}</b><span class="pill" style="--c:${st.color}">${st.label}</span></div>
      <table class="kv" style="margin:6px 0"><tr><td>Diện tích</td><td>${fmt(l.areaHa, 2)} ha</td></tr><tr><td>Giá thuê</td><td>${l.price} USD/m² (cả kỳ)</td></tr>
      <tr><td>Điện đấu nối sẵn</td><td>${fmt(l.powerKVA)} kVA</td></tr><tr><td>Nước cấp</td><td>${l.waterM3} m³/ngày</td></tr><tr><td>Ngành được phép</td><td>${l.sectors.map(esc).join(', ')}</td></tr>
      ${l.tenant ? `<tr><td>Doanh nghiệp</td><td>${esc(l.tenant.name)}<div class="small muted">${esc(l.tenant.sector)} · ${esc(l.tenant.country)} · ${fmt(l.tenant.staff)} lao động</div></td></tr>` : ''}
      ${d ? `<tr><td>Cơ hội</td><td>${esc(d.investor)} · ${STAGES.find((s) => s.id === d.stage).label}</td></tr>` : ''}</table>
      ${l.status === 'free' ? '<button class="btn btn-primary btn-sm" data-new>＋ Tạo cơ hội cho lô này</button>' : ''}</div>`)
    .addTo(map);
  pop.getElement().querySelector('[data-new]')?.addEventListener('click', () => {
    const deal = newDeal({ investor: 'Nhà đầu tư mới', country: 'Việt Nam', sector: l.sectors[0], needHa: Math.round(l.areaHa * 10) / 10, needKVA: Math.round(l.powerKVA * 0.8) }, l);
    pop.remove();
    showTab('crm');
    toast(`Đã tạo cơ hội #${deal.odooId} cho lô ${l.code} và đồng bộ sang Odoo (mô phỏng).`, 'ok', 4500);
  });
}

// ---------- CRM ----------
function odoo(method, args) {
  odooLog.unshift({ at: new Date().toLocaleTimeString('vi-VN'), text: `crm.lead.${method}(${JSON.stringify(args)})` });
  if (odooLog.length > 30) odooLog.pop();
}
function newDeal(d, lot = null) {
  const id = Math.max(0, ...deals.map((x) => x.id)) + 1;
  const deal = { id, odooId: 4100 + id, stage: lot ? 'visit' : 'lead', lot: lot?.id ?? null, valueUSD: Math.round((lot ? lot.areaHa : d.needHa) * 10000 * (lot?.price ?? 115)), next: lot ? 'Đón đoàn khảo sát' : 'Gửi hồ sơ giới thiệu KCN', ...d };
  deals.push(deal);
  if (lot) lot.status = 'nego';
  odoo('create', { name: `${deal.investor} - ${deal.sector}`, partner_country: deal.country, x_area_ha: deal.needHa, x_power_kva: deal.needKVA, stage_id: STAGES.find((s) => s.id === deal.stage).odoo, x_lot_code: lot?.code ?? false });
  refresh();
  return deal;
}
function advance(deal) {
  const i = STAGES.findIndex((s) => s.id === deal.stage);
  if (i >= STAGES.length - 1) return;
  deal.stage = STAGES[i + 1].id;
  const lot = deal.lot !== null ? lots[deal.lot] : null;
  if (lot) lot.status = deal.stage === 'mou' ? 'reserved' : deal.stage === 'contract' ? 'leased' : 'nego';
  odoo('write', [[deal.odooId], { stage_id: STAGES[i + 1].odoo, ...(lot ? { x_lot_code: lot.code, x_lot_status: lot.status } : {}) }]);
  if (deal.stage === 'contract') {
    toast(`🎉 ${deal.investor} ký hợp đồng thuê lô ${lot?.code ?? ''}. Odoo tạo hợp đồng & lịch thu tiền (mô phỏng).`, 'ok', 5000);
    odoo('action_set_won', [[deal.odooId]]);
  }
  refresh();
}
function lose(deal) {
  const lot = deal.lot !== null ? lots[deal.lot] : null;
  if (lot && ['nego', 'reserved'].includes(lot.status)) lot.status = 'free';
  deals = deals.filter((x) => x !== deal);
  odoo('action_set_lost', [[deal.odooId], { lost_reason: 'Nhà đầu tư chọn địa điểm khác' }]);
  refresh();
}
function matches(d) {
  return lots
    .filter((l) => l.status === 'free' && l.areaHa >= d.needHa * 0.85 && l.powerKVA >= d.needKVA && l.sectors.includes(d.sector))
    .sort((a, b) => Math.abs(a.areaHa - d.needHa) - Math.abs(b.areaHa - d.needHa))
    .slice(0, 5);
}

// ---------- panels ----------
const busy = interactionGuard(document.querySelector('.side'));
function buildPanels() {
  $('p-overview').innerHTML = `<div class="block kpis" id="kpis"></div>
    <div class="block"><h3>Tình trạng lô đất</h3><div class="risk-stack" id="st-bar" style="display:flex;height:14px;border-radius:7px;overflow:hidden"></div><div id="st-legend" class="row gap-m wrap small" style="margin-top:6px"></div></div>
    <div class="block"><h3>Doanh nghiệp theo ngành</h3><div id="sectors"></div></div>
    <div class="block card-s" id="env-mini"></div>
    <div class="block"><h3>Đồng bộ Odoo CRM (mô phỏng)</h3><ul class="list" id="odoo-log"></ul></div>`;
  $('p-lots').innerHTML = `<div class="form-grid block">
      <label>Trạng thái<select id="f-st"><option value="">Tất cả</option>${Object.entries(LOT_STATUS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
      <label>Ngành<select id="f-sec"><option value="">Tất cả</option>${SECTORS.map((s) => `<option>${s}</option>`).join('')}</select></label>
      <label>Diện tích tối thiểu (ha)<input id="f-ha" type="number" step="0.1" value="0"></label>
      <label>Điện tối thiểu (kVA)<input id="f-kva" type="number" step="100" value="0"></label></div>
    <div class="row between block"><span class="small muted" id="lot-count"></span><button class="btn btn-ghost btn-sm" id="lot-csv">⬇ CSV</button></div>
    <table class="data-table" id="lot-table"></table>
    <div class="block locked-stack" id="lot-locked"></div>`;
  $('lot-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('lot-locked').append(
    lockedButton('Nạp quy hoạch chi tiết 1/500, bản vẽ CAD, sổ đỏ từng lô', { solution: 'kcn' }),
    lockedButton('Hồ sơ lô đất PDF tự động gửi nhà đầu tư (đa ngôn ngữ)', { solution: 'kcn' }),
  );
  $('p-crm').innerHTML = `<form class="block card-s" id="deal-form"><b>＋ Cơ hội mới</b><div class="form-grid" style="margin-top:8px">
      <label class="full">Nhà đầu tư<input name="investor" required placeholder="Tên doanh nghiệp"></label>
      <label>Quốc gia<input name="country" value="Hàn Quốc"></label>
      <label>Ngành<select name="sector">${SECTORS.map((s) => `<option>${s}</option>`).join('')}</select></label>
      <label>Diện tích cần (ha)<input name="needHa" type="number" step="0.1" value="1.5"></label>
      <label>Điện cần (kVA)<input name="needKVA" type="number" step="100" value="1500"></label>
      <div class="full row gap-s"><button class="btn btn-ghost btn-sm" type="button" id="find">🔎 Gợi ý lô phù hợp</button><button class="btn btn-primary btn-sm" type="submit">Lưu cơ hội</button></div></div>
      <div id="match" class="small" style="margin-top:8px"></div></form>
    <div id="pipeline"></div>
    <div class="block locked-stack" id="crm-locked"></div>`;
  $('crm-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('crm-locked').append(
    lockedButton('Kết nối Odoo thật: CRM, hợp đồng thuê, hóa đơn phí hạ tầng', { solution: 'kcn' }),
    lockedButton('Cổng nhà đầu tư: xem lô trống, đặt lịch khảo sát trực tuyến', { solution: 'kcn', tier: 'enterprise' }),
  );
  $('p-env').innerHTML = `<div class="notice">Trạm xử lý nước thải tập trung, đo tự động mỗi phút (mô phỏng). Mỗi doanh nghiệp có đồng hồ đo lưu lượng / COD đầu ra để truy vết khi có sự cố.</div>
    <div class="row gap-s wrap block"><button class="btn btn-primary btn-sm" id="spike">⚠ Mô phỏng doanh nghiệp xả vượt chuẩn</button><button class="btn btn-ghost btn-sm" id="trace">🔎 Truy vết nguồn xả</button></div>
    <table class="data-table block" id="ww-table"></table>
    <div class="block"><h3>COD sau xử lý (mg/l)</h3><svg id="ww-chart" viewBox="0 0 360 110" style="width:100%;height:auto;display:block"></svg></div>
    <div class="block"><h3>Đầu ra doanh nghiệp (COD, mg/l)</h3><table class="data-table" id="meters"></table></div>
    <div class="block locked-stack" id="env-locked"></div>`;
  $('env-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('env-locked').append(
    lockedButton('Kết nối trạm quan trắc tự động, truyền số liệu về Sở TN&MT', { solution: 'kcn' }),
    lockedButton('Quan trắc khí thải, bụi, tiếng ồn; báo cáo môi trường định kỳ', { solution: 'kcn', tier: 'enterprise' }),
  );
  $('pkg').innerHTML = packagePanelHTML('kcn');

  ['f-st', 'f-sec', 'f-ha', 'f-kva'].forEach((id) => $(id).addEventListener('input', () => {
    const f = lotFilter();
    highlight = new Set(lots.filter(f).map((l) => l.id));
    if (!$('f-st').value && !$('f-sec').value && !Number($('f-ha').value) && !Number($('f-kva').value)) highlight.clear();
    refresh();
  }));
  $('lot-csv').addEventListener('click', () => {
    const rows = [['code', 'zone', 'status', 'area_ha', 'price_usd_m2', 'power_kva', 'water_m3_day', 'tenant', 'sector'], ...lots.filter(lotFilter()).map((l) => [l.code, 'ABCD'[l.zone], LOT_STATUS[l.status].label, l.areaHa.toFixed(2), l.price, l.powerKVA, l.waterM3, l.tenant?.name ?? '', l.tenant?.sector ?? ''])];
    const cell = (v) => (/[",;\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    downloadBlob(`﻿${rows.map((r) => r.map(cell).join(',')).join('\n')}`, 'lo-dat-kcn.csv', 'text/csv;charset=utf-8');
  });
  const formData = () => {
    const d = Object.fromEntries(new FormData($('deal-form')));
    return { ...d, needHa: Number(d.needHa) || 1, needKVA: Number(d.needKVA) || 0 };
  };
  $('find').addEventListener('click', () => {
    const d = formData();
    const ms = matches(d);
    matchFor = d;
    highlight = new Set(ms.map((l) => l.id));
    refresh();
    $('match').innerHTML = ms.length
      ? `<b>${ms.length} lô phù hợp</b> (đang tô đậm trên bản đồ):<ul class="list">${ms.map((l) => `<li class="clickable" data-pick="${l.id}"><div style="flex:1"><b>Lô ${esc(l.code)}</b> · ${fmt(l.areaHa, 2)} ha · ${fmt(l.powerKVA)} kVA · ${l.price} USD/m²</div><button class="btn btn-ghost btn-sm" type="button" data-pick="${l.id}">Chọn</button></li>`).join('')}</ul>`
      : '<span class="muted">Không có lô trống phù hợp. Thử giảm diện tích hoặc công suất điện.</span>';
    if (ms.length) {
      const xs = ms.flatMap((l) => l.ring.map((p) => p[0]));
      const ys = ms.flatMap((l) => l.ring.map((p) => p[1]));
      map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 120, maxZoom: 16 });
    }
  });
  $('deal-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const d = newDeal(formData());
    toast(`Đã lưu cơ hội #${d.odooId} và đồng bộ Odoo (mô phỏng).`, 'ok');
    e.target.reset();
    $('match').innerHTML = '';
  });
  $('spike').addEventListener('click', () => {
    const src = ww.tenants[Math.floor(Math.random() * ww.tenants.length)];
    ww.spike = { lotId: src.id, start: ww.t, until: ww.t + 40 };
    toast('Mô phỏng: một doanh nghiệp xả nước thải chưa xử lý vào hệ thống thu gom.', 'warn', 4500);
  });
  $('trace').addEventListener('click', () => {
    const top = [...ww.meters.entries()].sort((a, b) => b[1] - a[1])[0];
    const l = lots[top[0]];
    highlight = new Set([l.id]);
    refresh();
    map.flyTo({ center: l.center, zoom: 16.2 });
    setTimeout(() => lotPopup(l), 900);
    pushFeed(`Truy vết: đầu ra lô ${l.code} (${(l.tenant?.name ?? '').replace(' (mô phỏng)', '')}) COD ${fmt(top[1], 0)} mg/l, cao nhất khu`, '#ff8c42');
  });
  document.querySelector('.side').addEventListener('click', (e) => {
    const go = e.target.closest('[data-lot]');
    const adv = e.target.closest('[data-adv]');
    const lost = e.target.closest('[data-lost]');
    const pick = e.target.closest('[data-pick]');
    if (go) {
      e.preventDefault();
      const l = lots[Number(go.dataset.lot)];
      map.flyTo({ center: l.center, zoom: 16.2 });
      setTimeout(() => lotPopup(l), 900);
    }
    if (adv) advance(deals.find((d) => d.id === Number(adv.dataset.adv)));
    if (lost) lose(deals.find((d) => d.id === Number(lost.dataset.lost)));
    if (pick && matchFor) {
      const l = lots[Number(pick.dataset.pick)];
      const d = newDeal({ ...matchFor, investor: matchFor.investor || 'Nhà đầu tư mới' }, l);
      toast(`Đã tạo cơ hội #${d.odooId} gắn lô ${l.code}, chuyển sang bước Khảo sát thực địa.`, 'ok', 4500);
      matchFor = null;
      $('match').innerHTML = '';
      $('deal-form').reset();
      highlight.clear();
      refresh();
    }
  });
  document.querySelectorAll('.side [data-tab]').forEach((b) => b.addEventListener('click', () => setTimeout(() => updatePanels(false), 0)));
}
function lotFilter() {
  const st = $('f-st')?.value;
  const sec = $('f-sec')?.value;
  const ha = Number($('f-ha')?.value) || 0;
  const kva = Number($('f-kva')?.value) || 0;
  return (l) => (!st || l.status === st) && (!sec || l.sectors.includes(sec) || l.tenant?.sector === sec) && l.areaHa >= ha && l.powerKVA >= kva;
}

function updatePanels(fromTimer = false) {
  if (!lots.length || (fromTimer && busy())) return;
  const vis = (id) => !document.querySelector(`[data-panel="${id}"]`).hidden;
  const total = lots.reduce((a, l) => a + l.areaHa, 0);
  const by = {};
  for (const l of lots) by[l.status] = (by[l.status] || 0) + l.areaHa;
  const occupied = total - (by.free || 0) - (by.nego || 0);
  const pipe = deals.filter((d) => d.stage !== 'contract').reduce((a, d) => a + d.valueUSD, 0);
  if (vis('overview')) {
    $('kpis').innerHTML = `
      <div class="kpi"><b>${fmt(total, 0)} ha</b><span>Đất công nghiệp · ${lots.length} lô</span></div>
      <div class="kpi"><b style="color:#5b6ee1">${fmt((occupied / total) * 100, 0)}%</b><span>Tỷ lệ lấp đầy</span></div>
      <div class="kpi"><b style="color:var(--ok)">${fmt(by.free || 0, 1)} ha</b><span>Còn trống</span></div>
      <div class="kpi"><b>${lots.filter((l) => l.status === 'operating').length}</b><span>Doanh nghiệp đang vận hành</span></div>
      <div class="kpi"><b>${fmt(pipe / 1e6, 1)}M</b><span>USD giá trị cơ hội đang theo</span></div>
      <div class="kpi"><b>${fmt(lots.reduce((a, l) => a + l.price, 0) / lots.length, 0)}</b><span>USD/m² giá thuê trung bình</span></div>`;
    $('st-bar').innerHTML = Object.entries(LOT_STATUS).map(([k, v]) => `<span style="width:${((by[k] || 0) / total) * 100}%;background:${v.color};display:block;height:100%" title="${v.label}"></span>`).join('');
    $('st-legend').innerHTML = Object.entries(LOT_STATUS).map(([k, v]) => `<span class="row gap-s"><span class="dot" style="background:${v.color};margin:0"></span>${v.label} ${fmt(by[k] || 0, 1)} ha</span>`).join('');
    const sec = {};
    for (const l of lots) if (l.tenant) sec[l.tenant.sector] = (sec[l.tenant.sector] || 0) + 1;
    const mx = Math.max(1, ...Object.values(sec));
    $('sectors').innerHTML = Object.entries(sec).sort((a, b) => b[1] - a[1]).map(([s, n]) => `<div class="row gap-s" style="margin:4px 0"><span class="small" style="width:120px">${esc(s)}</span><div class="bar" style="flex:1;--c:${SECTOR_COLORS[s]}"><span style="width:${(n / mx) * 100}%"></span></div><b class="small" style="width:24px;text-align:right">${n}</b></div>`).join('');
    const ex = ww.exceed();
    $('env-mini').innerHTML = `<div class="row between"><b>Nước thải sau xử lý</b><span class="pill" style="--c:${ex.length ? '#ff3b3b' : '#2f9e6b'}">${ex.length ? `Vượt: ${ex.map((k) => WW[k].label).join(', ')}` : 'Đạt giới hạn'}</span></div><div class="small muted" style="margin-top:4px">COD ${fmt(ww.values.COD, 0)} mg/l · pH ${fmt(ww.values.pH, 1)} · ${fmt(ww.values.Q, 0)} m³/h</div>`;
    $('odoo-log').innerHTML = odooLog.slice(0, 8).map((o) => `<li><span class="dot" style="background:#714b67"></span><div style="min-width:0"><div class="small muted">${o.at} · ✓ 200 (mô phỏng)</div><code style="font-size:11px;word-break:break-all">${esc(o.text)}</code></div></li>`).join('') || '<li class="muted small">Chưa có thay đổi. Tạo hoặc chuyển bước một cơ hội ở tab Nhà đầu tư.</li>';
  }
  if (vis('lots')) {
    const list = lots.filter(lotFilter());
    $('lot-count').textContent = `${list.length} lô · ${fmt(list.reduce((a, l) => a + l.areaHa, 0), 1)} ha`;
    $('lot-table').innerHTML = `<thead><tr><th>Lô</th><th class="num">ha</th><th class="num">kVA</th><th>Trạng thái</th></tr></thead><tbody>${list.slice(0, 80).map((l) => `<tr class="clickable" data-lot="${l.id}"><td><b>${esc(l.code)}</b><div class="small muted">${esc(l.tenant?.name?.replace(' (mô phỏng)', '') ?? l.sectors.join(', '))}</div></td><td class="num">${fmt(l.areaHa, 2)}</td><td class="num">${fmt(l.powerKVA)}</td><td><span class="pill" style="--c:${LOT_STATUS[l.status].color}">${LOT_STATUS[l.status].label}</span></td></tr>`).join('')}</tbody>`;
  }
  if (vis('crm')) {
    $('pipeline').innerHTML = STAGES.map((s) => {
      const ds = deals.filter((d) => d.stage === s.id);
      return `<div class="block"><div class="row between"><h3 style="margin:0">${s.label} <span class="muted" style="text-transform:none">(${ds.length})</span></h3><span class="small muted">${fmt(ds.reduce((a, d) => a + d.valueUSD, 0) / 1e6, 1)}M USD</span></div>
        ${ds.map((d) => `<div class="card-s" style="margin-top:6px"><div class="row between"><b>${esc(d.investor)}</b><span class="small muted">#${d.odooId}</span></div>
          <div class="small muted">${esc(d.country)} · ${esc(d.sector)} · cần ${d.needHa} ha, ${fmt(d.needKVA)} kVA${d.lot !== null ? ` · <a href="#" data-lot="${d.lot}">lô ${esc(lots[d.lot].code)}</a>` : ''}</div>
          <div class="small" style="margin-top:3px">Việc tiếp theo: ${esc(d.next)}</div>
          <div class="row gap-s" style="margin-top:6px">${s.id !== 'contract' ? `<button class="btn btn-primary btn-sm" data-adv="${d.id}">→ ${STAGES[STAGES.findIndex((x) => x.id === s.id) + 1].label}</button><button class="btn btn-ghost btn-sm" data-lost="${d.id}">Mất cơ hội</button>` : '<span class="pill" style="--c:#2f9e6b">Đã ký</span>'}</div></div>`).join('')}</div>`;
    }).join('');
  }
  if (vis('env')) {
    const v = ww.values;
    $('ww-table').innerHTML = `<thead><tr><th>Thông số</th><th class="num">Đo được</th><th class="num">Giới hạn</th><th></th></tr></thead><tbody>${Object.entries(WW).map(([k, p]) => {
      const bad = (p.hi !== undefined && v[k] > p.hi) || (p.lo !== undefined && v[k] < p.lo);
      return `<tr><td>${p.label}</td><td class="num"><b style="color:${bad ? 'var(--danger)' : ''}">${fmt(v[k], p.dec)}</b> ${p.unit}</td><td class="num small muted">${p.lo !== undefined ? `${p.lo}–${p.hi}` : `≤ ${p.hi}`}</td><td>${bad ? '<span class="pill" style="--c:#ff3b3b">Vượt</span>' : '<span class="pill" style="--c:#2f9e6b">Đạt</span>'}</td></tr>`;
    }).join('')}</tbody>`;
    const hs = ww.history;
    const W = 360, H = 110;
    const mx = Math.max(WW.COD.hi * 1.3, ...hs.map((h) => h.COD));
    const x = (i) => 6 + (i / Math.max(1, hs.length - 1)) * (W - 12);
    const y = (c) => H - 8 - (c / mx) * (H - 16);
    $('ww-chart').innerHTML = `<line x1="6" x2="${W - 6}" y1="${y(WW.COD.hi)}" y2="${y(WW.COD.hi)}" stroke="#ff3b3b" stroke-dasharray="4 3"/><text x="${W - 6}" y="${y(WW.COD.hi) - 3}" font-size="9" text-anchor="end" fill="#ff3b3b">Giới hạn ${WW.COD.hi}</text><path d="${hs.map((h, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(h.COD).toFixed(1)}`).join('')}" fill="none" stroke="#1e88e5" stroke-width="2"/>`;
    const top = [...ww.meters.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
    $('meters').innerHTML = `<tbody>${top.map(([id, c]) => `<tr class="clickable" data-lot="${id}"><td><b>Lô ${esc(lots[id].code)}</b><div class="small muted">${esc(lots[id].tenant?.name?.replace(' (mô phỏng)', '') ?? '')}</div></td><td class="num"><b style="color:${c > 300 ? 'var(--danger)' : ''}">${fmt(c, 0)}</b></td></tr>`).join('')}</tbody>`;
  }
}
function pushFeed(text, color) {
  const feed = $('feed');
  const el = document.createElement('div');
  el.className = 'feed-item critical';
  el.style.setProperty('--c', color);
  el.innerHTML = `<span class="dot" style="background:${color}"></span><div style="flex:1"><b>Môi trường</b>${esc(text)}</div>`;
  el.onclick = () => {
    showTab('env');
    el.remove();
  };
  feed.prepend(el);
  while (feed.children.length > 3) feed.lastChild.remove();
  setTimeout(() => el.remove(), 9000);
}

// ---------- toolbar ----------
$('colorby').addEventListener('click', (e) => {
  const b = e.target.closest('[data-c]');
  if (!b || !lots.length) return;
  colorBy = b.dataset.c;
  document.querySelectorAll('#colorby button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  map.setPaintProperty('lot-fill', 'fill-color', colorExpr());
  renderLegend();
});
$('btn-infra').addEventListener('click', (e) => {
  const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on));
  for (const id of ['infra-line', 'infra-pt', 'infra-label']) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
});
$('btn-3d').addEventListener('click', (e) => {
  const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on));
  map.setLayoutProperty('bld-3d', 'visibility', on ? 'visible' : 'none');
  map.easeTo({ pitch: on ? 58 : 0, bearing: on ? -25 : 0, duration: 900 });
});
function renderLegend() {
  let body;
  if (colorBy === 'sector') body = SECTORS.map((s) => `<div class="legend-row"><span class="dot" style="background:${SECTOR_COLORS[s]};margin:0"></span>${s}</div>`).join('') + '<div class="legend-row"><span class="dot" style="background:#e3e7ee;margin:0"></span>Chưa có doanh nghiệp</div>';
  else if (colorBy === 'power') body = '<div class="legend-row"><span style="width:60px;height:8px;border-radius:4px;background:linear-gradient(90deg,#fff3e0,#ffb74d,#e65100);display:inline-block"></span>800 → 4.000 kVA</div>';
  else body = Object.values(LOT_STATUS).map((s) => `<div class="legend-row"><span class="dot" style="background:${s.color};margin:0"></span>${s.label}</div>`).join('');
  $('legend').innerHTML = `<div class="small" style="font-weight:700;margin-bottom:4px">${{ status: 'Trạng thái thuê', sector: 'Ngành nghề', power: 'Điện đấu nối sẵn' }[colorBy]}</div>${body}<div class="legend-row" style="margin-top:4px"><span style="width:18px;border-top:2px dashed #e65100;display:inline-block"></span>Tuyến điện 22 kV</div><div class="legend-row"><span style="width:18px;border-top:2px dashed #1e88e5;display:inline-block"></span>Thu gom nước thải</div>`;
}
void infra;
