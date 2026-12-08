import '../shared/styles.css';
import './lighting.css';
import { mountChrome, packagePanelHTML, wireTabs, toast, esc } from '../shared/layout.js';
import { createMap, whenIdle, STYLES } from '../shared/map.js';
import { buildNetwork } from './network.js';
import { buildRouter } from './routing.js';
import { Engine, isNight, hhmm, fmtSimDate, SUNSET, SUNRISE, SEVERITY } from './engine.js';
import { LightingMap, STATUS, pointInPolygon } from './mapview.js';
import { SITES } from './sites.js';
import { createPanels } from './panels.js';
import { createDrawer } from './drawer.js';
import { createField } from './field.js';

mountChrome({ active: 'lighting' });
const $ = (id) => document.getElementById(id);
const showTab = wireTabs(document.querySelector('.side'));
$('collapse').addEventListener('click', () => $('app').classList.toggle('side-collapsed'));

const params = new URLSearchParams(location.search);
const site = SITES[params.get('site')] || SITES.hoankiem;
$('site').innerHTML = Object.values(SITES).map((s) => `<option value="${s.id}" ${s.id === site.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
$('site').addEventListener('change', (e) => {
  params.set('site', e.target.value);
  location.search = params.toString();
});

const map = createMap('map', {
  style: STYLES.dark,
  bounds: site.bbox,
  fitBoundsOptions: { padding: { top: 80, bottom: 20, left: 20, right: 20 } },
  maxPitch: 70,
});

const app = { site, map, scope: { type: 'city' }, showTab, focusTech: null };
window.__lighting = app; // handy for debugging in the console

map.on('load', async () => {
  await whenIdle(map);
  const net = buildNetwork(map, site);
  if (net.lights.length < 30) {
    $('loading-text').textContent = 'Không tải được dữ liệu đường phố cho khu vực này. Hãy tải lại trang.';
    return;
  }
  $('loading-text').textContent = 'Đang dựng đồ thị đường cho định tuyến…';
  await new Promise((r) => setTimeout(r, 20));
  const e = new Engine(net, site);
  const router = buildRouter(map, site.bbox);
  e.router = router;
  // depot: road node near the south-west corner of the site
  const depotNode = router.nearestNode([site.bbox[0] + 0.0015, site.bbox[1] + 0.0012]);
  e.initTechs(depotNode >= 0 ? router.nodeAt(depotNode) : [site.bbox[0], site.bbox[1]]);
  app.e = e;
  app.mv = new LightingMap(map, e);
  app.mv.install();
  app.panels = createPanels(app);
  app.drawer = createDrawer(app);
  app.field = createField(app);
  wireMap();
  wireToolbar();
  wireEngine();
  renderLegend();
  $('site-sub').textContent = `${site.name} · ${e.lights.length.toLocaleString('vi-VN')} đèn, ${e.cabinets.length} tủ, ${e.routes.length} tuyến, ${e.zones.length} ${net.wardBased ? 'phường/xã' : 'khu vực'}. Vị trí đèn sinh từ đường OSM, thiết bị và sự cố là mô phỏng.`;
  $('pkg').innerHTML = packagePanelHTML('lighting');
  $('loading').hidden = true;
  app.mv.renderTechs();
  e.start();
  setSpeed(300);
  updateClock();
  app.panels.updateAll();
});

// ---------- selection & navigation ----------
app.selectScope = (scope, { fly = true, open = true } = {}) => {
  app.scope = scope;
  const ls = app.e.scopeLights(scope);
  app.mv.setSelection(scope.type === 'city' ? [] : ls.map((l) => l.id), scope.type === 'cabinet' ? scope.id : null);
  if (fly) {
    if (scope.type === 'cabinet') app.mv.fitScope(ls, [app.e.cabinets[scope.id].coord]);
    else if (scope.type === 'city') map.fitBounds(site.bbox, { padding: 40, duration: 800 });
    else app.mv.fitScope(ls);
  }
  if (open && scope.type !== 'light') showTab('manage');
  app.panels.update();
};
app.openLight = (id) => {
  const l = app.e.byId.get(id);
  if (!l) return;
  app.selectScope({ type: 'light', id }, { fly: false, open: false });
  app.drawer.light(id);
};
app.flyTo = (coord, zoom = 17.5) => map.flyTo({ center: coord, zoom: Math.max(map.getZoom(), zoom), speed: 1.5 });

function wireMap() {
  app.mv.on('light', (id) => app.openLight(id));
  app.mv.on('cabinet', (id) => {
    app.selectScope({ type: 'cabinet', id }, { fly: false, open: false });
    app.drawer.cabinet(id);
  });
  app.mv.on('tech', (id) => app.drawer.tech(id));
  app.mv.on('empty', () => {});
  app.mv.on('drawCancel', () => hideHint());
}

// ---------- toolbar ----------
const playBtn = $('play');
function setSpeed(v) {
  app.e.speed = v;
  document.querySelectorAll('#speed button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === v)));
}
function wireToolbar() {
  playBtn.addEventListener('click', () => {
    if (app.e.running) app.e.stop();
    else app.e.start();
    playBtn.textContent = app.e.running ? '⏸' : '▶';
  });
  $('speed').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-speed]');
    if (b) setSpeed(Number(b.dataset.speed));
  });
  $('jump').addEventListener('change', (ev) => {
    if (!ev.target.value) return;
    app.e.jumpTo(ev.target.value);
    toast(`Đã tua tới ${ev.target.value}.`, 'info');
    ev.target.value = '';
  });
  $('btn-3d').addEventListener('click', (ev) => {
    const on = !app.mv.is3d;
    app.mv.set3d(on);
    ev.currentTarget.setAttribute('aria-pressed', String(on));
    if (on) toast('Chế độ 3D: cột đèn tô màu theo trạng thái, nhà cao theo dữ liệu OSM. Giữ chuột phải để xoay.', 'info', 5000);
  });
  $('btn-admin').addEventListener('click', (ev) => {
    const on = ev.currentTarget.getAttribute('aria-pressed') !== 'true';
    app.mv.setAdmin(on);
    ev.currentTarget.setAttribute('aria-pressed', String(on));
    if (on) {
      toast('Ranh giới hành chính từ OpenStreetMap: cam = tỉnh/thành phố, xanh nét đứt = xã/phường. Thu nhỏ để xem toàn quốc.', 'info', 6000);
      if (map.getZoom() > 13) map.easeTo({ zoom: 12.2, duration: 900 });
    }
  });
  $('btn-lasso').addEventListener('click', () => {
    showHint('Bấm các đỉnh để khoanh vùng chọn đèn, bấm đúp để kết thúc. Esc để hủy.');
    app.mv.startDraw('polygon', (pts) => {
      hideHint();
      app.mv.clearDraw();
      if (pts.length < 3) return;
      const ids = app.e.lights.filter((l) => pointInPolygon(l.coord, pts)).map((l) => l.id);
      if (!ids.length) return toast('Không có đèn nào trong vùng chọn.', 'warn');
      app.selectScope({ type: 'lights', ids, label: `Vùng chọn (${ids.length} đèn)` }, { fly: false });
      toast(`Đã chọn ${ids.length} đèn. Dùng bảng Quản lý để điều khiển, lập lịch hoặc sửa hàng loạt.`, 'ok', 4500);
    });
  });
  $('btn-add').addEventListener('click', () => {
    showTab('manage');
    app.panels.openAddLights();
  });
  $('btn-phone').addEventListener('click', () => app.field.toggle());
}
function showHint(text) {
  const h = $('draw-hint');
  h.hidden = false;
  h.innerHTML = `<span>${esc(text)}</span><button class="btn btn-ghost btn-sm" id="hint-cancel">Hủy</button>`;
  $('hint-cancel').onclick = () => app.mv.cancelDraw();
}
function hideHint() {
  $('draw-hint').hidden = true;
}
app.showHint = showHint;
app.hideHint = hideHint;

function updateClock() {
  const e = app.e;
  $('clock').textContent = hhmm(e.t);
  $('clock-date').textContent = fmtSimDate(e.t);
  $('daylight').innerHTML = isNight(e.t) ? `<span style="color:#f2a93b">● đêm</span>` : `<span class="muted">○ ngày</span>`;
  $('daylight').title = `Hoàng hôn ${hhmm(SUNSET)} · bình minh ${hhmm(SUNRISE)}`;
}

// ---------- engine events ----------
function wireEngine() {
  const e = app.e;
  let lastPanel = 0;
  e.on('evaluated', () => app.mv.pushChanges());
  e.on('tick', () => {
    updateClock();
    app.mv.renderTechs(app.focusTech);
    const now = performance.now();
    if (now - lastPanel > 700) {
      lastPanel = now;
      app.panels.update(true);
      app.drawer.refresh();
      app.field.refresh();
    }
  });
  // realtime pop-ups for high and critical alarms; minor ones go to the Cảnh báo tab only
  e.on('alarm', (a) => a.sev !== 'minor' && pushFeed(a));
  e.on('wo', () => {
    app.panels.update();
    app.drawer.refresh();
    app.field.refresh();
  });
  e.on('topology', () => {
    app.mv.refreshTopology();
    app.panels.updateAll();
  });
}

// realtime alarm feed with blinking for critical events
function pushFeed(a) {
  const feed = $('feed');
  const asset = app.e.alarmAsset(a);
  const el = document.createElement('div');
  el.className = `feed-item ${a.sev}`;
  el.style.setProperty('--c', SEVERITY[a.sev].color);
  el.innerHTML = `<span class="dot" style="background:${SEVERITY[a.sev].color}"></span><div style="flex:1"><b>${esc(a.label)}</b>${esc(asset?.code || asset?.name || '')} · ${esc(hhmm(a.raisedAt))}${a.assetKind === 'light' ? ` · ${esc(asset?.routeName || '')}` : ''}${a.children ? ` · gom ${a.children} đèn` : ''}</div><span class="pill" style="--c:${SEVERITY[a.sev].color}">${SEVERITY[a.sev].label}</span>`;
  el.addEventListener('click', () => {
    app.openAlarm(a);
    el.remove();
  });
  feed.prepend(el);
  while (feed.children.length > 4) feed.lastChild.remove();
  setTimeout(() => el.remove(), a.sev === 'critical' ? 15000 : 8000);
}
app.openAlarm = (a) => {
  if (a.assetKind === 'light') {
    const l = app.e.byId.get(a.assetId);
    if (l) {
      app.flyTo(l.coord);
      app.openLight(l.id);
    }
  } else if (a.assetKind === 'cabinet') {
    const c = app.e.cabinets[a.assetId];
    app.flyTo(c.coord, 16.5);
    app.selectScope({ type: 'cabinet', id: c.id }, { fly: false, open: false });
    app.drawer.cabinet(c.id);
  } else {
    app.selectScope({ type: 'zone', id: a.assetId });
  }
};

function renderLegend() {
  $('legend').innerHTML =
    Object.values(STATUS).map((s) => `<div class="legend-row"><span class="dot" style="background:${s.color};margin:0"></span>${s.label}</div>`).join('') +
    `<div class="legend-row"><span class="dot" style="background:transparent;border:2px solid ${SEVERITY.critical.color};margin:0"></span>Cảnh báo (nhấp nháy)</div>` +
    '<div class="legend-row"><span class="dot" style="background:#1f9aa6;margin:0;outline:2px solid #e8f7f8"></span>Tủ điện</div>' +
    '<div class="legend-row"><span class="dot" style="background:#22c3e6;margin:0;outline:2px solid #fff"></span>Thợ hiện trường</div>';
}
