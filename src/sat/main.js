import '../shared/styles.css';
import '../lighting/lighting.css';
import './sat.css';
import { mountChrome, packagePanelHTML, wireTabs, toast, esc, fmt, lockedButton, downloadBlob } from '../shared/layout.js';
import { createMap, whenIdle, STYLES, maplibregl, distanceM } from '../shared/map.js';
import { searchScenes, gridFor, readScene, detect, rgbImage, changeImage, CLASSES } from './engine.js';

mountChrome({ active: 'sat' });
const $ = (id) => document.getElementById(id);
const showTab = wireTabs(document.querySelector('.side'));
$('collapse').addEventListener('click', () => $('app').classList.toggle('side-collapsed'));

const PRESETS = [
  { id: 'vangiang', name: 'Văn Giang – Gia Lâm', place: 'Hưng Yên / Hà Nội', bbox: [105.929, 20.915, 105.984, 20.96], tile: '48QWJ', season: 'north', note: 'Vùng ven đô phía Đông Nam Hà Nội, nhiều khu đô thị mới giai đoạn 2020–2025.' },
  { id: 'longthanh', name: 'Sân bay Long Thành', place: 'Đồng Nai', bbox: [107.018, 10.758, 107.075, 10.81], tile: '48PYS', season: 'south', note: 'Công trình hạ tầng quy mô lớn, khởi công năm 2021.' },
  { id: 'thuthiem', name: 'Thủ Thiêm', place: 'TP. Hồ Chí Minh', bbox: [106.708, 10.765, 106.748, 10.795], tile: '48PXT', season: 'south', note: 'Khu đô thị mới bờ Đông sông Sài Gòn: đường, công trình, cây xanh mới.' },
];
const SEASONS = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]; // dry season ending in that year
const range = (y, season) => (season === 'north' ? [`${y - 1}-11-01`, `${y}-03-31`] : [`${y - 1}-12-01`, `${y}-04-30`]);
const TYPE_W = { build: 1, waterfill: 1.3, vegloss: 0.9, waternew: 0.5, veggain: 0.05 };
const STATUS = {
  new: ['Mới phát hiện', '#7a8699'],
  assigned: ['Đang kiểm tra', '#5b6ee1'],
  legal: ['Hợp lệ / có phép', '#2f9e6b'],
  violation: ['Vi phạm', '#ff3b3b'],
  false: ['Báo động giả', '#b0b7c3'],
};
const INSPECTORS = ['Nguyễn Văn Hải', 'Trần Thị Mai', 'Lê Quốc Bảo', 'Phạm Minh Tuấn'];
const S = { aoi: PRESETS[0], before: 2020, after: 2025, minHa: 0.5, sens: 1, mode: 'swipe', split: 0.5, showChange: true, res: null, sel: null, log: [] };
window.__sat = S;

const map = createMap('map', { style: STYLES.light, bounds: [[S.aoi.bbox[0], S.aoi.bbox[1]], [S.aoi.bbox[2], S.aoi.bbox[3]]], fitBoundsOptions: { padding: 60 }, maxZoom: 18 });
const fc = (features) => ({ type: 'FeatureCollection', features });
const aoiPoly = (b) => [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]]];

// ---------- panels ----------
function buildPanels() {
  $('p-area').innerHTML = `<div class="notice small">Ảnh thật từ vệ tinh Sentinel-2 (Copernicus, 10 m/pixel), lấy trực tiếp từ kho dữ liệu mở trên AWS. Trình duyệt chỉ tải đúng phần ảnh của khu vực (khoảng 10–25 MB) và tự tính toán, không qua máy chủ nào.</div>
    <div class="block"><h3>Khu vực mẫu</h3><div id="presets"></div>
      <button class="btn btn-ghost btn-sm" id="draw" style="margin-top:6px">✏️ Vẽ khu vực bất kỳ trên bản đồ</button></div>
    <div class="block card-s"><b>Hai thời điểm so sánh</b> <span class="small muted">(mùa khô, chọn cảnh ít mây nhất)</span>
      <div class="form-grid" style="margin-top:8px">
        <label>Trước<select id="y0">${SEASONS.slice(0, -1).map((y) => `<option value="${y}" ${y === S.before ? 'selected' : ''}>Mùa khô ${y - 1}–${y}</option>`).join('')}</select></label>
        <label>Sau<select id="y1">${SEASONS.slice(1).map((y) => `<option value="${y}" ${y === S.after ? 'selected' : ''}>Mùa khô ${y - 1}–${y}</option>`).join('')}</select></label>
        <label>Độ nhạy<input type="range" id="sens" min="0.7" max="1.4" step="0.05" value="1"></label>
        <label>Diện tích tối thiểu<select id="minha"><option value="0.25">0,25 ha</option><option value="0.5" selected>0,5 ha</option><option value="1">1 ha</option><option value="3">3 ha</option></select></label>
      </div>
      <button class="btn btn-primary btn-block" id="run" style="margin-top:10px">▶ Phân tích biến động</button>
      <div id="scene-info" class="small" style="margin-top:8px"></div></div>
    <div class="block"><h3>Cách hệ thống phát hiện</h3><ol class="small method">
      <li>Tìm cảnh Sentinel-2 L2A ít mây nhất của mỗi mùa khô trên cùng ô lưới, cắt đúng khu vực.</li>
      <li>Che mây, bóng mây bằng lớp phân loại cảnh (SCL) của ESA.</li>
      <li>Tính chỉ số thực vật NDVI, nước MNDWI, đất xây dựng NDBI cho từng pixel 10 m ở hai thời điểm.</li>
      <li>Phân loại thay đổi: cây xanh → đất trống/xây dựng, lấp mặt nước, mặt nước mới, phủ xanh.</li>
      <li>Lọc nhiễu, gom pixel liền kề thành vùng, tính diện tích, đối chiếu bản đồ nền để xếp ưu tiên.</li></ol></div>
    <div class="block locked-stack" id="area-locked"></div>`;
  $('area-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('area-locked').append(
    lockedButton('Theo dõi tự động mỗi 5 ngày, cảnh báo qua email/Zalo khi có biến động mới', { solution: 'sat' }),
    lockedButton('Radar Sentinel-1 nhìn xuyên mây cho mùa mưa', { solution: 'sat' }),
    lockedButton('Ảnh độ phân giải cao (0,5–3 m) và AI nhận diện công trình, nhà', { solution: 'sat', tier: 'enterprise' }),
  );
  $('p-changes').innerHTML = `<div id="ch-empty" class="small muted">Chạy phân tích ở tab Khu vực để xem các vùng biến động.</div><div id="ch-body" hidden>
    <div class="row gap-s wrap block"><select id="f-type" style="width:auto"><option value="">Mọi loại</option>${Object.entries(CLASSES).map(([k, c]) => `<option value="${k}">${c.short}</option>`).join('')}</select>
      <select id="f-st" style="width:auto"><option value="">Mọi trạng thái</option>${Object.entries(STATUS).map(([k, s]) => `<option value="${k}">${s[0]}</option>`).join('')}</select>
      <span class="small muted" id="ch-count"></span></div>
    <div id="ch-detail"></div>
    <div id="ch-list"></div></div>`;
  $('p-report').innerHTML = '<div id="rep" class="small muted">Chưa có kết quả phân tích.</div><div class="block locked-stack" id="rep-locked"></div>';
  $('rep-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('rep-locked').append(
    lockedButton('Đối chiếu giấy phép xây dựng, quy hoạch 1/500, bản đồ địa chính', { solution: 'sat' }),
    lockedButton('App kiểm tra hiện trường: dẫn đường, ảnh, biên bản; báo cáo định kỳ gửi Sở', { solution: 'sat', tier: 'enterprise' }),
  );
  $('pkg').innerHTML = packagePanelHTML('sat');
  renderPresets();
}
function renderPresets() {
  $('presets').innerHTML = [...PRESETS, ...(S.aoi.id === 'custom' ? [S.aoi] : [])]
    .map((p) => `<button class="preset ${S.aoi.id === p.id ? 'on' : ''}" data-preset="${p.id}"><b>${esc(p.name)}</b><span class="small muted">${esc(p.place)} · ${fmt(areaKm2(p.bbox), 1)} km²</span><span class="small">${esc(p.note)}</span></button>`)
    .join('');
}
const areaKm2 = (b) => (distanceM([b[0], b[1]], [b[2], b[1]]) * distanceM([b[0], b[1]], [b[0], b[3]])) / 1e6;

// ---------- map layers ----------
let canv = {};
map.on('load', () => {
  map.addSource('aoi', { type: 'geojson', data: fc([{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: aoiPoly(S.aoi.bbox) } }]) });
  map.addLayer({ id: 'aoi-line', type: 'line', source: 'aoi', paint: { 'line-color': '#2f9e6b', 'line-width': 2.5, 'line-dasharray': [3, 2] } });
  map.addSource('patches', { type: 'geojson', data: fc([]), promoteId: 'id' });
  map.addSource('patch-pt', { type: 'geojson', data: fc([]) });
  buildPanels();
  wire();
  renderLegend();
});
function setAOI(p) {
  S.aoi = p;
  map.getSource('aoi').setData(fc([{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: aoiPoly(p.bbox) } }]));
  map.fitBounds([[p.bbox[0], p.bbox[1]], [p.bbox[2], p.bbox[3]]], { padding: 60, duration: 800 });
  renderPresets();
}
function installRaster(g) {
  for (const id of ['chg-l', 'sat-l', 'patch-fill', 'patch-line', 'patch-label']) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of ['sat', 'chg']) if (map.getSource(id)) map.removeSource(id);
  const before = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  map.addSource('sat', { type: 'image', url: compose(), coordinates: g.corners });
  map.addLayer({ id: 'sat-l', type: 'raster', source: 'sat', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'nearest' } }, before);
  map.addSource('chg', { type: 'image', url: canv.chg.toDataURL(), coordinates: g.corners });
  map.addLayer({ id: 'chg-l', type: 'raster', source: 'chg', layout: { visibility: S.showChange ? 'visible' : 'none' }, paint: { 'raster-fade-duration': 0, 'raster-resampling': 'nearest', 'raster-opacity': 0.75 } }, before);
  map.addLayer({ id: 'patch-fill', type: 'fill', source: 'patches', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', ['boolean', ['feature-state', 'sel'], false], 0.35, 0.01] } });
  map.addLayer({ id: 'patch-line', type: 'line', source: 'patches', paint: { 'line-color': ['case', ['boolean', ['feature-state', 'sel'], false], '#ffffff', ['get', 'color']], 'line-width': ['case', ['boolean', ['feature-state', 'sel'], false], 3.5, 1.6] } });
  map.addLayer({ id: 'patch-label', type: 'symbol', source: 'patch-pt', minzoom: 13, layout: { 'text-field': ['concat', '#', ['to-string', ['get', 'id']]], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-allow-overlap': false }, paint: { 'text-color': '#fff', 'text-halo-color': '#111', 'text-halo-width': 1.4 } });
}
function toCanvas(rgba, g) {
  const c = document.createElement('canvas');
  c.width = g.W;
  c.height = g.H;
  c.getContext('2d').putImageData(new ImageData(rgba, g.W, g.H), 0, 0);
  return c;
}
function compose() {
  const { A, B } = canv;
  const out = canv.out || (canv.out = document.createElement('canvas'));
  out.width = A.width;
  out.height = A.height;
  const ctx = out.getContext('2d');
  if (S.mode === 'before') ctx.drawImage(A, 0, 0);
  else if (S.mode === 'after') ctx.drawImage(B, 0, 0);
  else {
    const x = Math.round(A.width * S.split);
    ctx.drawImage(A, 0, 0);
    ctx.drawImage(B, x, 0, A.width - x, A.height, x, 0, A.width - x, A.height);
    ctx.fillStyle = '#fff';
    ctx.fillRect(x - 1, 0, 2, A.height);
  }
  return out.toDataURL();
}
let raf = 0;
function refreshSat() {
  if (!S.res || raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    map.getSource('sat')?.updateImage({ url: compose(), coordinates: S.res.g.corners });
  });
}
function refreshChange() {
  if (!S.res) return;
  const show = Object.keys(CLASSES).filter((k) => !S.hidden?.has(k));
  canv.chg = toCanvas(changeImage(S.res.det, S.res.g, show), S.res.g);
  map.getSource('chg')?.updateImage({ url: canv.chg.toDataURL(), coordinates: S.res.g.corners });
}

// ---------- analysis ----------
let bytes = 0;
const origFetch = window.fetch.bind(window);
window.fetch = async (...a) => {
  const r = await origFetch(...a);
  if (String(a[0]?.url || a[0]).includes('sentinel-cogs')) bytes += Number(r.headers.get('content-length') || 0);
  return r;
};
const setLoading = (t, sub = '') => {
  $('loading').hidden = !t;
  $('loading-text').textContent = t || '';
  $('loading-sub').textContent = sub;
};
async function analyse() {
  const p = S.aoi;
  if (S.after <= S.before) return toast('Thời điểm "Sau" phải muộn hơn "Trước".', 'warn');
  const t0 = performance.now();
  bytes = 0;
  $('run').disabled = true;
  try {
    setLoading('Đang tìm ảnh Sentinel-2 trong kho dữ liệu mở…', `${S.before - 1}–${S.before} và ${S.after - 1}–${S.after}`);
    const [ib, ia] = await Promise.all([searchScenes(p.bbox, ...range(S.before, p.season), 25), searchScenes(p.bbox, ...range(S.after, p.season), 25)]);
    const tiles = [...new Set(ib.map((f) => f.properties['grid:code']))].filter((t) => ia.some((f) => f.properties['grid:code'] === t));
    if (!tiles.length) throw new Error('Không tìm được cặp cảnh ít mây cùng ô lưới cho hai mùa đã chọn. Thử mùa khác hoặc khu vực khác.');
    const tile = tiles.find((t) => p.tile && t.endsWith(p.tile)) || tiles[0];
    const candA = ib.filter((f) => f.properties['grid:code'] === tile).slice(0, 3);
    const candB = ia.filter((f) => f.properties['grid:code'] === tile).slice(0, 3);
    const g = gridFor(candA[0], p.bbox);
    if (g.W * g.H > 1100 * 1100) throw new Error('Khu vực quá lớn cho bản demo (tối đa khoảng 40 km²).');
    const steps = { red: 'đỏ', green: 'lục', nir: 'cận hồng ngoại', swir16: 'hồng ngoại sóng ngắn', scl: 'phân loại mây', visual: 'màu thật' };
    const read = async (cands, label) => {
      for (const it of cands) {
        const sc = await readScene(it, g, (k, n, tot) => setLoading(`Đang đọc ảnh ${label} (${fmtDate(it)}): xong kênh ${steps[k]} (${n}/${tot})`, `${fmt(bytes / 1e6, 1)} MB đã tải · chỉ đọc phần ảnh ${g.W}×${g.H} pixel của khu vực`));
        if (sc.validFrac >= 0.75 || it === cands[cands.length - 1]) return { item: it, sc };
      }
      return null;
    };
    const [ra, rb] = await Promise.all([read(candA, 'trước'), read(candB, 'sau')]);
    setLoading('Đang tính chỉ số và tách vùng biến động…', `${fmt(bytes / 1e6, 1)} MB đã tải`);
    await new Promise((r) => setTimeout(r, 30));
    const det = detect(ra.sc, rb.sc, g, { minPx: Math.round((S.minHa * 1e4) / 100), sens: S.sens });
    canv = { A: toCanvas(rgbImage(ra.sc, g), g), B: toCanvas(rgbImage(rb.sc, g), g) };
    canv.chg = toCanvas(changeImage(det, g), g);
    S.res = { g, det, A: ra.item, B: rb.item, validA: ra.sc.validFrac, validB: rb.sc.validFrac, mb: bytes / 1e6, sec: (performance.now() - t0) / 1000, at: new Date() };
    installRaster(g);
    map.fitBounds([[p.bbox[0], p.bbox[1]], [p.bbox[2], p.bbox[3]]], { padding: 40, duration: 600 });
    await whenIdle(map);
    loadContext();
    for (const pt of det.patches) Object.assign(pt, context(pt), { status: 'new', events: [{ at: new Date(), t: 'Phát hiện tự động' }] });
    rankPatches();
    setPatchData();
    $('dates').textContent = `${fmtDate(ra.item)} → ${fmtDate(rb.item)}`;
    $('lbl-a').textContent = `Trước · ${fmtDate(ra.item)}`;
    $('lbl-b').textContent = `Sau · ${fmtDate(rb.item)}`;
    $('swipe').hidden = S.mode !== 'swipe';
    renderSceneInfo();
    renderChanges();
    renderReport();
    setLoading('');
    const tot = det.patches.reduce((a, x) => a + x.areaHa, 0);
    toast(`Tìm thấy ${det.patches.length} vùng biến động, tổng ${fmt(tot, 1)} ha (${fmt(S.res.sec, 0)} giây, ${fmt(S.res.mb, 1)} MB).`, 'ok', 6000);
    showTab('changes');
  } catch (e) {
    setLoading('');
    toast(`Không phân tích được: ${e.message}`, 'warn', 7000);
    console.error(e);
  } finally {
    $('run').disabled = false;
  }
}
const fmtDate = (it) => it.properties.datetime.slice(0, 10).split('-').reverse().join('/');

// OSM land use / land cover at the patch centre, from the vector tiles loaded for the area.
const CTX = {
  'landcover:farmland': ['Đất nông nghiệp', 1.6], 'landcover:wood': ['Rừng, cây gỗ', 1.8], 'landcover:grass': ['Đồng cỏ, bãi trống', 1.2], 'landcover:wetland': ['Đất ngập nước', 1.7], 'landcover:sand': ['Bãi cát', 1.1],
  'landuse:residential': ['Khu dân cư', 0.9], 'landuse:industrial': ['Khu công nghiệp', 0.7], 'landuse:commercial': ['Khu thương mại', 0.8], 'landuse:retail': ['Khu thương mại', 0.8], 'landuse:construction': ['Công trường đã có trên bản đồ', 0.5], 'landuse:cemetery': ['Nghĩa trang', 1.3], 'landuse:military': ['Đất quốc phòng', 0.6],
  'aeroway:aerodrome': ['Khu sân bay', 0.5], 'park:park': ['Công viên', 1.5], 'landuse:park': ['Công viên', 1.5], 'water:river': ['Sông', 1.4], 'water:lake': ['Hồ, ao', 1.5], 'water:pond': ['Hồ, ao', 1.5],
};
let ctxFeats = [];
function loadContext() {
  ctxFeats = [];
  for (const layer of ['landuse', 'landcover', 'aeroway', 'park', 'water']) {
    for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: layer })) {
      if (!/Polygon/.test(f.geometry.type)) continue;
      const key = `${layer}:${f.properties.class}`;
      if (CTX[key]) ctxFeats.push({ key, g: f.geometry });
    }
  }
}
const inRing = ([x, y], ring) => {
  let ins = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
};
const inGeom = (p, g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).some((poly) => inRing(p, poly[0]) && !poly.slice(1).some((h) => inRing(p, h)));
function context(pt) {
  // more specific uses win over broad land cover
  const hits = ctxFeats.filter((f) => inGeom(pt.center, f.g)).map((f) => f.key);
  const key = hits.find((k) => !k.startsWith('landcover')) || hits[0];
  const [label, w] = key ? CTX[key] : ['Chưa có trên bản đồ nền', 1.2];
  return { ctx: label, ctxW: w };
}
function rankPatches() {
  for (const p of S.res.det.patches) {
    p.score = p.areaHa * TYPE_W[p.type] * p.ctxW;
    p.prio = p.score >= 8 ? 'Cao' : p.score >= 2 ? 'TB' : 'Thấp';
  }
}
function setPatchData() {
  const ps = S.res.det.patches;
  map.getSource('patches').setData(fc(ps.filter(visible).map((p) => ({ type: 'Feature', id: p.id, properties: { id: p.id, color: CLASSES[p.type].hex }, geometry: { type: 'Polygon', coordinates: [p.ring] } }))));
  map.getSource('patch-pt').setData(fc(ps.filter(visible).slice(0, 80).map((p) => ({ type: 'Feature', properties: { id: p.id }, geometry: { type: 'Point', coordinates: p.center } }))));
  if (S.sel) map.setFeatureState({ source: 'patches', id: S.sel }, { sel: true });
}
const visible = (p) => (!$('f-type').value || p.type === $('f-type').value) && (!$('f-st').value || p.status === $('f-st').value) && !S.hidden?.has(p.type);

// ---------- changes panel ----------
function renderSceneInfo() {
  const r = S.res;
  const it = (x, v) => `<div class="scene"><b>${x === r.A ? 'Trước' : 'Sau'}: ${fmtDate(x)}</b><div class="tiny muted">${esc(x.id)} · mây cả cảnh ${fmt(x.properties['eo:cloud_cover'], 1)}% · dùng được ${fmt(v * 100, 0)}% khu vực</div></div>`;
  $('scene-info').innerHTML = `${it(r.A, r.validA)}${it(r.B, r.validB)}<div class="tiny muted">${r.g.W}×${r.g.H} pixel · ${fmt(r.mb, 1)} MB · ${fmt(r.sec, 0)} giây · ô lưới ${esc(r.g.tile)}</div>`;
}
function renderChanges() {
  const r = S.res;
  if (!r) return;
  $('ch-empty').hidden = true;
  $('ch-body').hidden = false;
  const list = r.det.patches.filter(visible);
  const open = r.det.patches.filter((p) => p.prio === 'Cao' && p.status === 'new').length;
  $('badge-ch').textContent = open || '';
  $('ch-count').textContent = `${list.length} vùng · ${fmt(list.reduce((a, p) => a + p.areaHa, 0), 1)} ha`;
  $('ch-list').innerHTML = list
    .slice(0, 120)
    .map((p) => `<div class="card-s patch ${S.sel === p.id ? 'on' : ''}" data-p="${p.id}"><div class="row between"><b>#${p.id} · ${CLASSES[p.type].short}</b><span class="pill" style="--c:${STATUS[p.status][1]}">${STATUS[p.status][0]}</span></div>
      <div class="small"><span class="sw" style="background:${CLASSES[p.type].hex}"></span>${fmt(p.areaHa, 2)} ha · ${esc(p.ctx)} · ưu tiên <b class="prio-${p.prio}">${p.prio}</b></div></div>`)
    .join('') || '<p class="small muted">Không có vùng nào theo bộ lọc.</p>';
  renderDetail();
}
function crop(c, p, pad = 12) {
  const [c0, r0, c1, r1] = p.box;
  const x = Math.max(0, c0 - pad);
  const y = Math.max(0, r0 - pad);
  const w = Math.min(c.width, c1 + pad) - x;
  const h = Math.min(c.height, r1 + pad) - y;
  const k = Math.max(1, Math.min(4, Math.floor(150 / Math.max(w, h))));
  const o = document.createElement('canvas');
  o.width = w * k;
  o.height = h * k;
  const ctx = o.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(c, x, y, w, h, 0, 0, w * k, h * k);
  return o.toDataURL();
}
function renderDetail() {
  const p = S.res?.det.patches.find((x) => x.id === S.sel);
  if (!p) {
    $('ch-detail').innerHTML = '';
    return;
  }
  const insp = p.inspector ? `<div class="small">Giao: <b>${esc(p.inspector)}</b> · hạn ${esc(p.due)}</div>` : '';
  $('ch-detail').innerHTML = `<div class="card-s detail"><div class="row between"><b style="font-size:15px">Vùng #${p.id} · ${CLASSES[p.type].label}</b><button class="icon-btn" data-unsel aria-label="Bỏ chọn">✕</button></div>
    <div class="ba"><figure><img src="${crop(canv.A, p)}" alt="Trước"><figcaption>${fmtDate(S.res.A)}</figcaption></figure><figure><img src="${crop(canv.B, p)}" alt="Sau"><figcaption>${fmtDate(S.res.B)}</figcaption></figure></div>
    <table class="kv"><tr><td>Diện tích</td><td><b>${fmt(p.areaHa, 2)} ha</b> (${fmt(p.px)} pixel 10 m)</td></tr><tr><td>Thay đổi NDVI</td><td>${p.dNDVI > 0 ? '+' : ''}${fmt(p.dNDVI, 2)}</td></tr>
      <tr><td>Bản đồ nền</td><td>${esc(p.ctx)}</td></tr><tr><td>Ưu tiên</td><td><b class="prio-${p.prio}">${p.prio}</b> <span class="tiny muted">(điểm ${fmt(p.score, 1)} = diện tích × loại × bối cảnh)</span></td></tr>
      <tr><td>Tọa độ tâm</td><td>${p.center[1].toFixed(5)}, ${p.center[0].toFixed(5)}</td></tr></table>
    ${insp}
    <div class="row gap-s wrap" style="margin-top:8px">${p.status === 'new' ? `<select id="insp" style="width:auto">${INSPECTORS.map((n) => `<option>${n}</option>`).join('')}</select><button class="btn btn-primary btn-sm" data-assign>Giao kiểm tra hiện trường</button>` : ''}
      ${p.status === 'assigned' ? '<button class="btn btn-ghost btn-sm" data-st="legal">✓ Hợp lệ / có phép</button><button class="btn btn-ghost btn-sm" data-st="violation">⚠ Vi phạm</button><button class="btn btn-ghost btn-sm" data-st="false">Báo động giả</button>' : ''}
      ${['legal', 'violation', 'false'].includes(p.status) ? '<button class="btn btn-ghost btn-sm" data-st="assigned">Mở lại</button>' : ''}
      <a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="https://www.google.com/maps/@${p.center[1]},${p.center[0]},17z/data=!3m1!1e3">Ảnh nền khác ↗</a></div>
    <ul class="timeline" style="margin-top:10px">${p.events.map((e) => `<li><div class="when">${e.at.toLocaleString('vi-VN')}</div>${esc(e.t)}</li>`).join('')}</ul></div>`;
}
function select(id, fly = true) {
  if (S.sel) map.setFeatureState({ source: 'patches', id: S.sel }, { sel: false });
  S.sel = id;
  if (id) {
    map.setFeatureState({ source: 'patches', id }, { sel: true });
    const p = S.res.det.patches.find((x) => x.id === id);
    if (fly) {
      const xs = p.ring.map((q) => q[0]);
      const ys = p.ring.map((q) => q[1]);
      map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 120, maxZoom: 16.5, duration: 700 });
    }
  }
  renderChanges();
  if (id) $('ch-detail').scrollIntoView({ block: 'nearest' });
}

// ---------- report ----------
function renderReport() {
  const r = S.res;
  const ps = r.det.patches;
  const byType = Object.keys(CLASSES).map((k) => [k, ps.filter((p) => p.type === k)]).filter(([, a]) => a.length);
  const mx = Math.max(...byType.map(([, a]) => a.reduce((s, p) => s + p.areaHa, 0)), 1);
  const aoiHa = areaKm2(S.aoi.bbox) * 100;
  const st = Object.keys(STATUS).map((k) => [k, ps.filter((p) => p.status === k).length]);
  $('rep').className = '';
  $('rep').innerHTML = `<div class="kpis"><div class="kpi"><b>${ps.length}</b><span>Vùng biến động ≥ ${fmt(S.minHa, 2)} ha</span></div>
      <div class="kpi"><b>${fmt(ps.reduce((a, p) => a + p.areaHa, 0), 1)} ha</b><span>${fmt((ps.reduce((a, p) => a + p.areaHa, 0) / aoiHa) * 100, 1)}% diện tích khu vực</span></div>
      <div class="kpi"><b style="color:var(--danger)">${ps.filter((p) => p.prio === 'Cao').length}</b><span>Ưu tiên kiểm tra cao</span></div>
      <div class="kpi"><b>${fmt(r.sec, 0)} giây</b><span>Thời gian xử lý, ${fmt(r.mb, 1)} MB ảnh</span></div></div>
    <div class="block"><h3>Diện tích theo loại biến động</h3>${byType.map(([k, a]) => { const ha = a.reduce((s, p) => s + p.areaHa, 0); return `<div class="row gap-s" style="margin:5px 0"><span class="small" style="width:130px">${CLASSES[k].short}</span><div class="bar" style="flex:1;--c:${CLASSES[k].hex}"><span style="width:${(ha / mx) * 100}%"></span></div><b class="small" style="width:70px;text-align:right">${fmt(ha, 1)} ha</b></div>`; }).join('')}</div>
    <div class="block"><h3>Tiến độ xử lý</h3><div class="row gap-s wrap">${st.map(([k, n]) => `<span class="pill" style="--c:${STATUS[k][1]}">${STATUS[k][0]}: ${n}</span>`).join('')}</div></div>
    <div class="block"><h3>Nguồn ảnh</h3><div class="small">Sentinel-2 L2A · ${esc(r.A.id)} và ${esc(r.B.id)}<br>Chứa dữ liệu Copernicus Sentinel đã xử lý (${r.A.properties.datetime.slice(0, 4)}, ${r.B.properties.datetime.slice(0, 4)}), lấy từ Earth Search (Element 84) trên AWS Open Data.</div></div>
    <div class="row gap-s wrap block"><button class="btn btn-primary btn-sm" data-geojson>⬇ GeoJSON các vùng</button><button class="btn btn-ghost btn-sm" data-csv>⬇ CSV</button></div>
    <p class="tiny muted">Kết quả phát hiện là gợi ý để kiểm tra, không phải kết luận vi phạm. Độ phân giải 10 m phát hiện tốt thay đổi từ khoảng 0,25 ha; công trình nhỏ cần ảnh độ phân giải cao.</p>`;
}

// ---------- events ----------
function wire() {
  document.querySelector('.side').addEventListener('click', (e) => {
    const pr = e.target.closest('[data-preset]');
    if (pr) {
      const p = [...PRESETS, S.aoi].find((x) => x.id === pr.dataset.preset);
      if (p) setAOI(p);
    }
    if (e.target.closest('#run')) analyse();
    if (e.target.closest('#draw')) startDraw();
    const pc = e.target.closest('[data-p]');
    if (pc) select(Number(pc.dataset.p));
    if (e.target.closest('[data-unsel]')) select(null, false);
    const p = S.res?.det.patches.find((x) => x.id === S.sel);
    if (e.target.closest('[data-assign]') && p) {
      p.status = 'assigned';
      p.inspector = $('insp').value;
      const d = new Date();
      d.setDate(d.getDate() + (p.prio === 'Cao' ? 3 : 7));
      p.due = d.toLocaleDateString('vi-VN');
      p.events.push({ at: new Date(), t: `Giao ${p.inspector} kiểm tra hiện trường, hạn ${p.due}` });
      toast(`Đã giao vùng #${p.id} cho ${p.inspector} (mô phỏng).`, 'ok');
      afterStatus();
    }
    const stb = e.target.closest('[data-st]');
    if (stb && p) {
      p.status = stb.dataset.st;
      p.events.push({ at: new Date(), t: stb.dataset.st === 'assigned' ? 'Mở lại để kiểm tra' : `Kết luận: ${STATUS[p.status][0]}` });
      if (p.status === 'false') toast('Đã ghi nhận báo động giả. Bản PoC dùng phản hồi này để tinh chỉnh ngưỡng theo từng vùng.', 'info', 4500);
      afterStatus();
    }
    if (e.target.closest('[data-geojson]')) {
      const gj = fc(S.res.det.patches.map((x) => ({ type: 'Feature', properties: { id: x.id, loai: CLASSES[x.type].label, dien_tich_ha: +x.areaHa.toFixed(3), d_ndvi: +x.dNDVI.toFixed(3), ban_do_nen: x.ctx, uu_tien: x.prio, trang_thai: STATUS[x.status][0], anh_truoc: S.res.A.id, anh_sau: S.res.B.id }, geometry: { type: 'Polygon', coordinates: [x.ring] } })));
      downloadBlob(JSON.stringify(gj), `bien-dong-${S.aoi.id}-${S.before}-${S.after}.geojson`, 'application/geo+json');
    }
    if (e.target.closest('[data-csv]')) {
      const rows = [['id', 'loai', 'dien_tich_ha', 'lat', 'lon', 'ban_do_nen', 'uu_tien', 'trang_thai'], ...S.res.det.patches.map((x) => [x.id, CLASSES[x.type].label, x.areaHa.toFixed(3), x.center[1].toFixed(6), x.center[0].toFixed(6), x.ctx, x.prio, STATUS[x.status][0]])];
      downloadBlob(`﻿${rows.map((r) => r.map((v) => (/[",]/.test(String(v)) ? `"${v}"` : v)).join(',')).join('\n')}`, `bien-dong-${S.aoi.id}.csv`, 'text/csv;charset=utf-8');
    }
  });
  const afterStatus = () => {
    setPatchData();
    renderChanges();
    renderReport();
  };
  $('y0').addEventListener('change', (e) => (S.before = Number(e.target.value)));
  $('y1').addEventListener('change', (e) => (S.after = Number(e.target.value)));
  $('sens').addEventListener('change', (e) => (S.sens = Number(e.target.value)));
  $('minha').addEventListener('change', (e) => (S.minHa = Number(e.target.value)));
  $('f-type').addEventListener('change', () => (setPatchData(), renderChanges()));
  $('f-st').addEventListener('change', () => (setPatchData(), renderChanges()));
  map.on('click', 'patch-fill', (e) => {
    if (drawing) return;
    const f = e.features?.[0];
    if (f) {
      showTab('changes');
      select(f.properties.id, false);
    }
  });
  map.on('mouseenter', 'patch-fill', () => (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseleave', 'patch-fill', () => (map.getCanvas().style.cursor = drawing ? 'crosshair' : ''));
}
$('mode').addEventListener('click', (e) => {
  const b = e.target.closest('[data-m]');
  if (!b) return;
  S.mode = b.dataset.m;
  document.querySelectorAll('#mode button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  $('swipe').hidden = S.mode !== 'swipe' || !S.res;
  refreshSat();
});
$('swipe-r').addEventListener('input', (e) => {
  S.split = Number(e.target.value) / 100;
  refreshSat();
});
$('btn-change').addEventListener('click', (e) => {
  S.showChange = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(S.showChange));
  if (map.getLayer('chg-l')) map.setLayoutProperty('chg-l', 'visibility', S.showChange ? 'visible' : 'none');
});
$('btn-outline').addEventListener('click', (e) => {
  const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on));
  for (const id of ['patch-line', 'patch-label']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
});
$('legend').addEventListener('click', (e) => {
  const r = e.target.closest('[data-cls]');
  if (!r) return;
  S.hidden ||= new Set();
  const k = r.dataset.cls;
  S.hidden.has(k) ? S.hidden.delete(k) : S.hidden.add(k);
  renderLegend();
  refreshChange();
  if (S.res) {
    setPatchData();
    renderChanges();
  }
});
function renderLegend() {
  $('legend').innerHTML = `<div class="small" style="font-weight:700;margin-bottom:4px">Loại biến động <span class="tiny muted">(bấm để ẩn/hiện)</span></div>${Object.entries(CLASSES).map(([k, c]) => `<div class="legend-row clickable ${S.hidden?.has(k) ? 'off' : ''}" data-cls="${k}"><span class="dot" style="background:${c.hex};margin:0"></span>${c.label}</div>`).join('')}<div class="legend-row"><span class="dot" style="background:#78788c;opacity:.6;margin:0"></span>Mây / không dùng được</div><div class="tiny muted" style="margin-top:4px">Ảnh: Copernicus Sentinel-2</div>`;
}

// ---------- draw custom area ----------
let drawing = false;
let first = null;
function startDraw() {
  drawing = true;
  first = null;
  $('draw-hint').hidden = false;
  map.getCanvas().style.cursor = 'crosshair';
}
function endDraw() {
  drawing = false;
  $('draw-hint').hidden = true;
  map.getCanvas().style.cursor = '';
}
$('draw-cancel').addEventListener('click', endDraw);
map.on('click', (e) => {
  if (!drawing) return;
  const p = [e.lngLat.lng, e.lngLat.lat];
  if (!first) {
    first = p;
    toast('Bấm góc đối diện.', 'info', 1500);
    return;
  }
  const b = [Math.min(first[0], p[0]), Math.min(first[1], p[1]), Math.max(first[0], p[0]), Math.max(first[1], p[1])];
  endDraw();
  const km2 = areaKm2(b);
  if (km2 > 40) return toast(`Khu vực ${fmt(km2, 0)} km² quá lớn cho bản demo (tối đa 40 km²).`, 'warn');
  if (km2 < 0.5) return toast('Khu vực quá nhỏ, hãy vẽ lớn hơn 0,5 km².', 'warn');
  setAOI({ id: 'custom', name: 'Khu vực tự chọn', place: `${b[1].toFixed(3)}, ${b[0].toFixed(3)}`, bbox: b, season: b[1] > 16 ? 'north' : 'south', note: 'Bấm "Phân tích biến động" để chạy.' });
});
