import '../shared/styles.css';
import { mountChrome, lockedButton, packagePanelHTML, wireTabs, toast, downloadBlob, esc, fmt } from '../shared/layout.js';
import { createMap, whenIdle, STYLES, maplibregl } from '../shared/map.js';
import { ImagePane } from './imagepane.js';
import { buildSample, SAMPLE_BOUNDS } from './sample.js';
import {
  toMerc, fromMerc, fitTransform, apply, residuals, pixelSize, groundScale,
  VN2000_PROVINCES, vn2000ToLonLat, lonLatToVn2000, formatLon0, lengthM, areaM2,
} from './transform.js';

mountChrome({ active: 'georef' });
const showTab = wireTabs(document.querySelector('.side'));
const $ = (id) => document.getElementById(id);
$('collapse').addEventListener('click', () => $('app').classList.toggle('side-collapsed'));

const MAX_MB = 25;
const MAX_PX = 4000;
const pane = new ImagePane($('img-pane'));
const map = createMap('map', { style: STYLES.street, center: [105.852, 21.029], zoom: 14.6 });

const state = {
  source: null, // {canvas, name, sample?}
  gcps: [],
  method: 'affine',
  T: null,
  pending: null,
  inputMode: 'map',
  lon0: 105,
  draw: null, // {kind, coords}
  features: [],
  overlayUrl: null,
};
let seq = 1;
const markers = new Map();
let predictMarker = null;

const setLoading = (t) => {
  $('loading').hidden = !t;
  if (t) $('loading-text').textContent = t;
};

// ---------- sources ----------
async function useSample({ quick = false } = {}) {
  setLoading('Đang dựng bản scan mẫu từ dữ liệu OpenStreetMap…');
  map.fitBounds(SAMPLE_BOUNDS, { padding: 10, duration: 0 });
  await whenIdle(map);
  if (document.fonts?.ready) await document.fonts.ready;
  const s = buildSample(map);
  setSource({ canvas: s.canvas, name: s.name, sample: s });
  state.lon0 = s.lon0;
  setLoading(null);
  showTab('gcp');
  if (quick) {
    // pick four grid crosses spread over the sheet, as a surveyor would
    const cs = s.crosses;
    const pick = () => cs.reduce((best, c) => (score(c) < score(best) ? c : best), cs[0]);
    const minX = Math.min(...cs.map((c) => c.px[0])), maxX = Math.max(...cs.map((c) => c.px[0]));
    const minY = Math.min(...cs.map((c) => c.px[1])), maxY = Math.max(...cs.map((c) => c.px[1]));
    let target;
    const score = (c) => Math.hypot(c.px[0] - target[0], c.px[1] - target[1]);
    const chosen = [];
    for (const t of [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]) {
      target = t;
      const c = pick();
      if (!chosen.includes(c)) chosen.push(c);
    }
    // a human click is never pixel-perfect: add a small, repeatable offset
    const jitter = [[1.6, -1.1], [-1.3, 1.8], [2.1, 0.9], [-0.8, -1.9]];
    chosen.forEach((c, i) => addGcp([c.px[0] + jitter[i][0], c.px[1] + jitter[i][1]], c.lonlat, 'vn2000', { X: c.X, Y: c.Y }));
    toast('Đã đặt 4 điểm từ giao điểm lưới VN-2000. Ảnh đã được chồng lên bản đồ.', 'ok', 5000);
  } else {
    toast('Mẹo: bấm vào một dấu + có ghi tọa độ trên ảnh, rồi chọn “Nhập VN-2000”.', 'info', 6000);
  }
}

function setSource(src) {
  state.source = src;
  state.gcps = [];
  state.T = null;
  state.pending = null;
  seq = 1;
  for (const m of markers.values()) m.remove();
  markers.clear();
  removeOverlay();
  if (state.overlayUrl) URL.revokeObjectURL(state.overlayUrl);
  state.overlayUrl = null;
  $('img-empty').hidden = true;
  pane.setImage(src.canvas);
  src.canvas.toBlob((b) => {
    state.overlayUrl = URL.createObjectURL(b);
    update();
  }, 'image/png');
  update();
}

$('use-sample').addEventListener('click', () => useSample());
$('quick-demo').addEventListener('click', () => useSample({ quick: true }));

const drop = $('drop');
$('file').addEventListener('change', (e) => e.target.files[0] && openFile(e.target.files[0]));
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.style.borderColor = 'var(--brand)'; }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => (drop.style.borderColor = '')));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  if (e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
});

let pdfDoc = null;
let pdfName = '';
async function openFile(file) {
  if (file.size > MAX_MB * 1048576) {
    toast(`File ${fmt(file.size / 1048576, 0)} MB vượt giới hạn ${MAX_MB} MB của bản demo.`, 'warn', 5000);
    return;
  }
  try {
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
      setLoading('Đang đọc PDF…');
      const pdfjs = await import('pdfjs-dist');
      const workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
      pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
      pdfDoc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
      pdfName = file.name.replace(/\.pdf$/i, '');
      $('pdf-pages').hidden = pdfDoc.numPages < 2;
      $('pdf-page').max = pdfDoc.numPages;
      $('pdf-page').value = 1;
      $('pdf-count').textContent = `/ ${pdfDoc.numPages} trang`;
      await renderPdfPage(1);
    } else {
      setLoading('Đang đọc ảnh…');
      pdfDoc = null;
      $('pdf-pages').hidden = true;
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, MAX_PX / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k);
      c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      setSource({ canvas: c, name: file.name.replace(/\.[^.]+$/, '') + '.png' });
      if (k < 1) toast(`Ảnh được thu nhỏ còn ${c.width}×${c.height}px trong bản demo.`, 'info', 5000);
    }
    setLoading(null);
    showTab('gcp');
  } catch (err) {
    console.error(err);
    setLoading(null);
    toast('Không đọc được file này.', 'error');
  }
}
async function renderPdfPage(n) {
  setLoading(`Đang dựng trang ${n}…`);
  const page = await pdfDoc.getPage(n);
  const vp0 = page.getViewport({ scale: 1 });
  const scale = Math.min(4, 2600 / Math.max(vp0.width, vp0.height));
  const viewport = page.getViewport({ scale });
  const c = document.createElement('canvas');
  c.width = Math.round(viewport.width);
  c.height = Math.round(viewport.height);
  await page.render({ canvas: c, viewport }).promise;
  setSource({ canvas: c, name: `${pdfName}-trang-${n}.png` });
  setLoading(null);
}
$('pdf-page').addEventListener('change', (e) => {
  const n = Math.max(1, Math.min(pdfDoc?.numPages || 1, Number(e.target.value) || 1));
  if (pdfDoc) renderPdfPage(n);
});

// ---------- control points ----------
pane.onClick = (px) => {
  if (!state.source) return;
  state.pending = px;
  pane.pending = px;
  pane.draw();
  showTab('gcp');
  renderPending();
  showPrediction();
};

function showPrediction() {
  predictMarker?.remove();
  predictMarker = null;
  if (!state.pending || !state.T) return;
  const ll = fromMerc(apply(state.T, state.pending));
  const el = document.createElement('div');
  el.className = 'gcp-marker predict';
  el.textContent = '?';
  predictMarker = new maplibregl.Marker({ element: el }).setLngLat(ll).addTo(map);
  if (!map.getBounds().contains(ll)) map.easeTo({ center: ll });
}

function renderPending() {
  const box = $('pending');
  if (!state.pending) {
    box.innerHTML = '';
    return;
  }
  const prov = VN2000_PROVINCES.map((p) => `<option value="${p.lon0}" ${p.lon0 === state.lon0 ? 'selected' : ''}>${esc(p.name)} (${formatLon0(p.lon0)})</option>`).join('');
  const m = state.inputMode;
  box.innerHTML = `
    <div class="pending-box">
      <div class="row between"><b>Điểm ${seq} trên ảnh: (${Math.round(state.pending[0])}, ${Math.round(state.pending[1])}) px</b><button class="icon-btn" id="pending-cancel" aria-label="Hủy">✕</button></div>
      <div class="seg" id="input-mode" style="margin:8px 0">
        <button data-mode="map" aria-pressed="${m === 'map'}">Bấm trên bản đồ</button>
        <button data-mode="vn2000" aria-pressed="${m === 'vn2000'}">Nhập VN-2000</button>
        <button data-mode="wgs84" aria-pressed="${m === 'wgs84'}">Nhập WGS84</button>
      </div>
      ${
        m === 'map'
          ? `<p class="small muted" style="margin:0">Giờ bấm vị trí tương ứng trên bản đồ bên phải.${state.T ? ' Vòng đỏ nét đứt là vị trí dự đoán.' : ''}</p>`
          : m === 'vn2000'
            ? `<form id="coord-form">
                <div class="field-row"><label>X (Bắc, m)<input name="X" required inputmode="decimal" placeholder="2326400"></label><label>Y (Đông, m)<input name="Y" required inputmode="decimal" placeholder="588400"></label></div>
                <label style="margin-bottom:8px">Kinh tuyến trục<select name="lon0">${prov}</select></label>
                <button class="btn btn-primary btn-sm" type="submit">Thêm điểm</button>
              </form>`
            : `<form id="coord-form">
                <div class="field-row"><label>Vĩ độ<input name="lat" required inputmode="decimal" placeholder="21.0285"></label><label>Kinh độ<input name="lon" required inputmode="decimal" placeholder="105.8522"></label></div>
                <button class="btn btn-primary btn-sm" type="submit">Thêm điểm</button>
              </form>`
      }
    </div>`;
  $('pending-cancel').onclick = () => {
    state.pending = null;
    pane.pending = null;
    pane.draw();
    renderPending();
    showPrediction();
  };
  $('input-mode').onclick = (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b) return;
    state.inputMode = b.dataset.mode;
    renderPending();
  };
  const form = $('coord-form');
  if (form) {
    form.querySelector('input').focus();
    form.onsubmit = (e) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(form));
      const n = (v) => Number(String(v).replace(/\s/g, '').replace(',', '.'));
      if (m === 'vn2000') {
        const X = n(d.X), Y = n(d.Y), lon0 = Number(d.lon0);
        if (!(X > 500000 && X < 3000000 && Y > 100000 && Y < 900000)) {
          toast('Tọa độ VN-2000 chưa hợp lệ: X khoảng 0,9–2,6 triệu m, Y khoảng 200–800 nghìn m.', 'warn', 5000);
          return;
        }
        state.lon0 = lon0;
        addGcp(state.pending, vn2000ToLonLat(X, Y, lon0), 'vn2000', { X, Y });
      } else {
        const lat = n(d.lat), lon = n(d.lon);
        if (!(lat > -85 && lat < 85 && lon > -180 && lon < 180)) {
          toast('Kinh độ / vĩ độ chưa hợp lệ.', 'warn');
          return;
        }
        addGcp(state.pending, [lon, lat], 'wgs84');
      }
    };
  }
}

map.on('click', (e) => {
  if (state.draw) return drawClick(e);
  if (state.pending && state.inputMode === 'map') addGcp(state.pending, [e.lngLat.lng, e.lngLat.lat], 'map');
});

function addGcp(px, lonlat, input, extra = {}) {
  const g = { n: seq++, px: [...px], lonlat, merc: toMerc(lonlat), input, ...extra };
  state.gcps.push(g);
  state.pending = null;
  pane.pending = null;
  const el = document.createElement('div');
  el.className = 'gcp-marker';
  el.textContent = g.n;
  const mk = new maplibregl.Marker({ element: el, draggable: true }).setLngLat(lonlat).addTo(map);
  mk.on('dragend', () => {
    const ll = mk.getLngLat();
    g.lonlat = [ll.lng, ll.lat];
    g.merc = toMerc(g.lonlat);
    g.input = 'map';
    update();
  });
  markers.set(g.n, mk);
  renderPending();
  update();
}

function removeGcp(n) {
  state.gcps = state.gcps.filter((g) => g.n !== n);
  markers.get(n)?.remove();
  markers.delete(n);
  update();
}
$('clear-gcp').addEventListener('click', () => {
  for (const g of [...state.gcps]) removeGcp(g.n);
});
$('method').addEventListener('click', (e) => {
  const b = e.target.closest('[data-m]');
  if (!b) return;
  state.method = b.dataset.m;
  update();
});
$('opacity').addEventListener('input', (e) => {
  if (map.getLayer('scan')) map.setPaintProperty('scan', 'raster-opacity', Number(e.target.value) / 100);
});
$('toggle-view').addEventListener('click', () => {
  const s = $('split');
  s.classList.toggle('map-only');
  $('toggle-view').textContent = s.classList.contains('map-only') ? 'Xem song song' : 'Chỉ xem bản đồ';
  setTimeout(() => map.resize(), 50);
});

function removeOverlay() {
  if (map.getLayer('scan')) map.removeLayer('scan');
  if (map.getSource('scan')) map.removeSource('scan');
}

function overlayCorners() {
  const { width: w, height: h } = state.source.canvas;
  return [[0, 0], [w, 0], [w, h], [0, h]].map((p) => fromMerc(apply(state.T, p)));
}

let firstFit = true;
function update() {
  document.querySelectorAll('#method button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === state.method)));
  const need = state.method === 'helmert' ? 2 : 3;
  state.T = state.gcps.length >= need ? fitTransform(state.gcps, state.method) : null;
  pane.points = state.gcps.map((g) => ({ n: g.n, px: g.px }));
  pane.draw();

  // residual table
  const res = state.T ? residuals(state.T, state.gcps) : null;
  const rows = state.gcps
    .map((g, i) => {
      const r = res?.res[i];
      const cls = r === undefined ? '' : r > Math.max(3 * (res.rms || 1), 5) ? 'res-bad' : 'res-ok';
      const coord = g.input === 'vn2000' ? `X ${fmt(g.X, 0)}<br>Y ${fmt(g.Y, 0)}` : `${g.lonlat[1].toFixed(6)}<br>${g.lonlat[0].toFixed(6)}`;
      return `<tr class="clickable" data-gcp="${g.n}"><td><b>${g.n}</b></td><td>${Math.round(g.px[0])}, ${Math.round(g.px[1])}</td><td class="small">${coord}<div class="muted">${{ map: 'bản đồ', vn2000: 'VN-2000', wgs84: 'WGS84' }[g.input]}</div></td><td class="num ${cls}">${r === undefined ? '–' : `${fmt(r, 2)} m`}</td><td><button class="icon-btn" data-del="${g.n}" aria-label="Xóa điểm ${g.n}">✕</button></td></tr>`;
    })
    .join('');
  $('gcp-table').innerHTML = state.gcps.length
    ? `<thead><tr><th>#</th><th>Ảnh (px)</th><th>Tọa độ</th><th class="num">Sai số</th><th></th></tr></thead><tbody>${rows}</tbody>`
    : '<tbody><tr><td class="muted">Chưa có điểm nào.</td></tr></tbody>';

  // fit KPIs
  const center = state.T && state.source ? fromMerc(apply(state.T, [state.source.canvas.width / 2, state.source.canvas.height / 2])) : null;
  let truth = '–';
  if (state.T && state.source?.sample) {
    // compare with the known true geometry of the synthetic scan
    const { width: w, height: h } = state.source.canvas;
    let s = 0, n = 0;
    for (let i = 1; i < 6; i++) for (let j = 1; j < 6; j++) {
      const p = [(w * i) / 6, (h * j) / 6];
      const a = apply(state.T, p);
      const b = toMerc(state.source.sample.toLonLat(p));
      s += Math.hypot(a[0] - b[0], a[1] - b[1]) * groundScale(center[1]);
      n++;
    }
    truth = `${fmt(s / n, 2)} m`;
  }
  $('fit-kpis').innerHTML = `
    <div class="kpi"><b>${state.gcps.length}</b><span>Điểm (cần ≥ ${need})</span></div>
    <div class="kpi"><b>${res ? `${fmt(res.rms, 2)} m` : '–'}</b><span>Sai số trung phương (RMS)</span></div>
    <div class="kpi"><b>${state.T ? `${fmt(pixelSize(state.T, center[1]), 2)} m` : '–'}</b><span>Kích thước 1 pixel</span></div>
    ${state.source?.sample ? `<div class="kpi"><b>${truth}</b><span>Sai lệch so với vị trí thật (bản mẫu)</span></div>` : `<div class="kpi"><b>${state.gcps.length > need ? 'Có' : 'Chưa'}</b><span>Đủ điểm dư để kiểm tra</span></div>`}`;
  const n = state.gcps.length;
  $('gcp-help').textContent = !state.source
    ? 'Chọn bản đồ mẫu hoặc nạp file ở bước 1.'
    : n < need
      ? `Bấm một điểm dễ nhận ra trên ảnh (ngã tư, góc nhà, giao điểm lưới), rồi bấm đúng vị trí đó trên bản đồ hoặc nhập tọa độ. Cần thêm ${need - n} điểm.`
      : n === need
        ? `Đã đủ ${need} điểm tối thiểu, ảnh đã được chồng lên bản đồ. Thêm 1–2 điểm nữa để kiểm tra sai số.`
        : `${n} điểm, sai số trung phương ${fmt(res.rms, 2)} m. Điểm có sai số đỏ nên đặt lại; có thể kéo điểm trên bản đồ để chỉnh.`;

  // overlay
  if (state.T && state.overlayUrl) {
    const coords = overlayCorners();
    if (map.getSource('scan')) map.getSource('scan').setCoordinates(coords);
    else {
      map.addSource('scan', { type: 'image', url: state.overlayUrl, coordinates: coords });
      map.addLayer({ id: 'scan', type: 'raster', source: 'scan', paint: { 'raster-opacity': Number($('opacity').value) / 100, 'raster-fade-duration': 0 } }, firstSymbolLayer());
    }
    if (firstFit) {
      firstFit = false;
      const lons = coords.map((c) => c[0]);
      const lats = coords.map((c) => c[1]);
      map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 30 });
    }
    $('dig-help').textContent = 'Vẽ trên bản đồ để số hóa. Bấm từng đỉnh, bấm đúp hoặc “Hoàn tất” để kết thúc.';
  } else {
    removeOverlay();
    firstFit = true;
  }
  showPrediction();
  ['exp-world', 'exp-gcp'].forEach((id) => ($(id).disabled = !state.T));
}

function firstSymbolLayer() {
  return map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
}

$('gcp-table').addEventListener('click', (e) => {
  const del = e.target.closest('[data-del]');
  if (del) return removeGcp(Number(del.dataset.del));
  const tr = e.target.closest('[data-gcp]');
  if (!tr) return;
  const g = state.gcps.find((x) => x.n === Number(tr.dataset.gcp));
  pane.centerOn(g.px);
  map.easeTo({ center: g.lonlat, zoom: Math.max(map.getZoom(), 17) });
});

// ---------- digitising ----------
const KINDS = ['Thửa đất', 'Ranh giới quy hoạch', 'Công trình', 'Tuyến hạ tầng', 'Điểm khảo sát', 'Khác'];
map.on('load', () => {
  map.addSource('draw', { type: 'geojson', data: fc([]) });
  map.addSource('draft', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'draw-fill', type: 'fill', source: 'draw', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#5b6ee1', 'fill-opacity': 0.25 } });
  map.addLayer({ id: 'draw-line', type: 'line', source: 'draw', filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#3f51d6', 'line-width': 2.5 } });
  map.addLayer({ id: 'draw-pt', type: 'circle', source: 'draw', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': '#3f51d6', 'circle-radius': 6, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
  map.addLayer({ id: 'draw-label', type: 'symbol', source: 'draw', layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-offset': [0, 1.2] }, paint: { 'text-color': '#2a37a8', 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });
  map.addLayer({ id: 'draft-line', type: 'line', source: 'draft', paint: { 'line-color': '#d64545', 'line-width': 2, 'line-dasharray': [2, 1] } });
  map.addLayer({ id: 'draft-pt', type: 'circle', source: 'draft', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': '#d64545', 'circle-radius': 4 } });
});
const fc = (features) => ({ type: 'FeatureCollection', features });

document.getElementById('draw-tools').addEventListener('click', (e) => {
  const b = e.target.closest('[data-draw]');
  if (!b) return;
  if (!state.T) {
    toast('Hãy gắn tọa độ cho ảnh trước (bước 2) để số hóa đúng vị trí.', 'warn');
  }
  startDraw(b.dataset.draw);
});
function startDraw(kind) {
  state.draw = { kind, coords: [] };
  map.doubleClickZoom.disable();
  map.getCanvas().style.cursor = 'crosshair';
  $('finish').hidden = kind === 'point';
  $('cancel-draw').hidden = false;
  document.querySelectorAll('[data-draw]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.draw === kind)));
  toast(kind === 'point' ? 'Bấm lên bản đồ để đặt điểm.' : 'Bấm từng đỉnh trên bản đồ, bấm đúp để kết thúc.', 'info');
}
function stopDraw() {
  state.draw = null;
  map.getCanvas().style.cursor = '';
  setTimeout(() => map.doubleClickZoom.enable(), 300);
  $('finish').hidden = true;
  $('cancel-draw').hidden = true;
  map.getSource('draft')?.setData(fc([]));
}
function drawClick(e) {
  const c = [e.lngLat.lng, e.lngLat.lat];
  const d = state.draw;
  if (d.kind === 'point') {
    addFeature({ type: 'Point', coordinates: c });
    stopDraw();
    return;
  }
  d.coords.push(c);
  renderDraft();
}
function renderDraft() {
  const d = state.draw;
  const feats = d.coords.map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c } }));
  if (d.coords.length > 1) {
    const line = d.kind === 'polygon' ? [...d.coords, d.coords[0]] : d.coords;
    feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: line } });
  }
  map.getSource('draft').setData(fc(feats));
}
function finishDraw() {
  const d = state.draw;
  if (!d) return;
  // a double click adds the same vertex twice
  const pts = d.coords.filter((c, i, a) => i === 0 || Math.hypot(c[0] - a[i - 1][0], c[1] - a[i - 1][1]) > 1e-9);
  if (d.kind === 'polygon' && pts.length >= 3) addFeature({ type: 'Polygon', coordinates: [[...pts, pts[0]]] });
  else if (d.kind === 'line' && pts.length >= 2) addFeature({ type: 'LineString', coordinates: pts });
  else toast('Chưa đủ đỉnh để tạo đối tượng.', 'warn');
  stopDraw();
}
map.on('dblclick', (e) => {
  if (state.draw && state.draw.kind !== 'point') {
    e.preventDefault();
    finishDraw();
  }
});
$('finish').addEventListener('click', finishDraw);
$('cancel-draw').addEventListener('click', stopDraw);
document.addEventListener('keydown', (e) => {
  if (!state.draw) return;
  if (e.key === 'Escape') stopDraw();
  if (e.key === 'Enter') finishDraw();
});

function addFeature(geometry) {
  const kind = geometry.type === 'Point' ? 'Điểm khảo sát' : geometry.type === 'LineString' ? 'Tuyến hạ tầng' : 'Thửa đất';
  const n = state.features.length + 1;
  state.features.push({ id: n, geometry, name: `${kind} ${n}`, kind });
  renderFeatures();
}
function measure(f) {
  if (f.geometry.type === 'Polygon') return `${fmt(areaM2(f.geometry.coordinates[0].slice(0, -1)), 1)} m²`;
  if (f.geometry.type === 'LineString') return `${fmt(lengthM(f.geometry.coordinates), 1)} m`;
  const vn = lonLatToVn2000(f.geometry.coordinates, state.lon0);
  return `X ${fmt(vn.X, 1)} · Y ${fmt(vn.Y, 1)}`;
}
function renderFeatures() {
  map.getSource('draw')?.setData(fc(state.features.map((f) => ({ type: 'Feature', geometry: f.geometry, properties: { name: f.name } }))));
  const box = $('features');
  if (!state.features.length) {
    box.innerHTML = '<h3>Đối tượng đã số hóa</h3><p class="small muted">Chưa có đối tượng nào.</p>';
    return;
  }
  box.innerHTML = `<h3>Đối tượng đã số hóa (${state.features.length})</h3>${state.features
    .map(
      (f) => `<div data-f="${f.id}"><div class="feature-row">
        <input value="${esc(f.name)}" data-name="${f.id}" aria-label="Tên">
        <select data-kind="${f.id}">${KINDS.map((k) => `<option ${k === f.kind ? 'selected' : ''}>${k}</option>`).join('')}</select>
        <button class="icon-btn" data-fdel="${f.id}" aria-label="Xóa">✕</button></div>
        <div class="small muted" style="margin:-2px 0 8px">${f.geometry.type === 'Polygon' ? 'Diện tích' : f.geometry.type === 'LineString' ? 'Chiều dài' : 'VN-2000'}: ${measure(f)}</div></div>`,
    )
    .join('')}`;
}
$('features').addEventListener('input', (e) => {
  const n = e.target.dataset.name;
  if (n) {
    state.features.find((f) => f.id === Number(n)).name = e.target.value;
    map.getSource('draw')?.setData(fc(state.features.map((f) => ({ type: 'Feature', geometry: f.geometry, properties: { name: f.name } }))));
  }
});
$('features').addEventListener('change', (e) => {
  const k = e.target.dataset.kind;
  if (k) state.features.find((f) => f.id === Number(k)).kind = e.target.value;
});
$('features').addEventListener('click', (e) => {
  const d = e.target.closest('[data-fdel]');
  if (!d) return;
  state.features = state.features.filter((f) => f.id !== Number(d.dataset.fdel));
  renderFeatures();
});
renderFeatures();

// ---------- export ----------
const baseName = () => (state.source?.name || 'scan.png').replace(/\.png$/i, '');
$('exp-geojson').addEventListener('click', () => {
  const feats = state.features.map((f) => ({
    type: 'Feature',
    geometry: f.geometry,
    properties: {
      name: f.name,
      kind: f.kind,
      ...(f.geometry.type === 'Polygon' ? { area_m2: Number(areaM2(f.geometry.coordinates[0].slice(0, -1)).toFixed(2)) } : {}),
      ...(f.geometry.type === 'LineString' ? { length_m: Number(lengthM(f.geometry.coordinates).toFixed(2)) } : {}),
    },
  }));
  if (state.T) {
    const c = overlayCorners();
    feats.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[...c, c[0]]] }, properties: { name: 'Khung ảnh', kind: 'footprint', source: state.source.name, method: state.method } });
    const res = residuals(state.T, state.gcps);
    state.gcps.forEach((g, i) => feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: g.lonlat }, properties: { name: `GCP ${g.n}`, kind: 'gcp', image_u: Math.round(g.px[0]), image_v: Math.round(g.px[1]), residual_m: Number(res.res[i].toFixed(3)) } }));
  }
  if (!feats.length) return toast('Chưa có dữ liệu để xuất.', 'warn');
  downloadBlob(JSON.stringify(fc(feats), null, 2), `${baseName()}.geojson`, 'application/geo+json');
  toast(`Đã xuất ${feats.length} đối tượng GeoJSON.`, 'ok');
});
$('exp-world').addEventListener('click', () => {
  if (!state.T) return;
  const T = state.T;
  // world file: pixel size / rotation terms and centre of the upper-left pixel
  const pgw = [T.A, T.D, T.B, T.E, T.A * 0.5 + T.B * 0.5 + T.C, T.D * 0.5 + T.E * 0.5 + T.F].map((v) => v.toFixed(10)).join('\n');
  state.source.canvas.toBlob((b) => {
    downloadBlob(b, `${baseName()}.png`);
    setTimeout(() => downloadBlob(`${pgw}\n`, `${baseName()}.pgw`), 400);
    toast('Đã xuất PNG + PGW (EPSG:3857). Trong QGIS chọn CRS EPSG:3857 khi mở.', 'ok', 5000);
  }, 'image/png');
});
$('exp-gcp').addEventListener('click', () => {
  if (!state.T) return;
  const res = residuals(state.T, state.gcps);
  const lines = ['n,image_u,image_v,lon,lat,vn2000_X,vn2000_Y,lon0,input,residual_m'];
  state.gcps.forEach((g, i) => {
    const vn = lonLatToVn2000(g.lonlat, state.lon0);
    lines.push([g.n, g.px[0].toFixed(1), g.px[1].toFixed(1), g.lonlat[0].toFixed(8), g.lonlat[1].toFixed(8), vn.X.toFixed(3), vn.Y.toFixed(3), state.lon0, g.input, res.res[i].toFixed(3)].join(','));
  });
  downloadBlob(`${lines.join('\n')}\n`, `${baseName()}-gcp.csv`, 'text/csv');
});

// ---------- locked features ----------
const lockedHead = () => Object.assign(document.createElement('h3'), { className: 'small muted', textContent: 'CÓ TRONG PoC / TRIỂN KHAI', style: 'margin:0 0 4px' });
$('src-locked').append(
  lockedHead(),
  lockedButton('Xử lý hàng loạt nhiều tờ bản đồ', { solution: 'georef', tier: 'enterprise' }),
  lockedButton('File lớn, bản vẽ khổ A0 độ phân giải cao', { solution: 'georef' }),
);
$('gcp-locked').append(
  lockedHead(),
  lockedButton('AI tự gợi ý điểm khống chế, đọc lưới tọa độ', { solution: 'georef' }),
  lockedButton('Biến đổi đa thức / TPS cho bản scan bị méo', { solution: 'georef' }),
);
$('dig-locked').append(
  lockedHead(),
  lockedButton('AI vector hóa thửa đất, ranh giới tự động', { solution: 'georef' }),
  lockedButton('Xuất GeoTIFF / Shapefile / DXF theo VN-2000', { solution: 'georef', tier: 'enterprise' }),
  lockedButton('Đẩy thẳng lên GeoServer / ArcGIS', { solution: 'georef', tier: 'enterprise' }),
);
$('pkg').innerHTML = packagePanelHTML('georef');
update();
