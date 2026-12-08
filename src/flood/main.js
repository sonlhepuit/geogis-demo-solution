import '../shared/styles.css';
import '../lighting/lighting.css';
import './flood.css';
import { mountChrome, packagePanelHTML, wireTabs, toast, esc, fmt, lockedButton, interactionGuard } from '../shared/layout.js';
import { createMap, whenIdle, STYLES, maplibregl, distanceM } from '../shared/map.js';
import { buildRouter } from '../lighting/routing.js';
import { loadDEM, quantiles, DEM_URL } from './dem.js';
import { FloodModel, LEVELS, levelOf, hhmm } from './model.js';

mountChrome({ active: 'flood' });
const $ = (id) => document.getElementById(id);
const showTab = wireTabs(document.querySelector('.side'));
$('collapse').addEventListener('click', () => $('app').classList.toggle('side-collapsed'));

const BBOX = [105.815, 21.0, 105.865, 21.045];
const map = createMap('map', {
  style: STYLES.dark,
  bounds: BBOX,
  fitBoundsOptions: { padding: { top: 70, bottom: 10, left: 10, right: 10 } },
  maxPitch: 75,
});
const fc = (features) => ({ type: 'FeatureCollection', features });
let m; // model
let router;

map.on('load', async () => {
  try {
    await whenIdle(map);
    $('loading-text').textContent = 'Đang tải mô hình địa hình (DEM)…';
    const dem = await loadDEM(BBOX, 14);
    $('loading-text').textContent = 'Đang dựng mạng đường, điểm trũng và đồ thị định tuyến…';
    await new Promise((r) => setTimeout(r, 20));
    const net = buildNetwork(dem);
    router = buildRouter(map, BBOX);
    const depotNode = router.nearestNode([BBOX[0] + 0.004, BBOX[3] - 0.004]);
    const depot = depotNode >= 0 ? router.nodeAt(depotNode) : [BBOX[0], BBOX[3]];
    m = new FloodModel({ dem, ...net, router, depot });
    window.__flood = { m, map };
    installLayers(depot);
    buildPanels();
    wireModel();
    m.evaluate();
    refreshMap();
    $('loading').hidden = true;
    $('site-sub').textContent = `Nội đô Hà Nội · ${fmt(net.segments.length)} đoạn đường, ${net.hotspots.length} cảm biến mực nước tại điểm trũng, ${net.pumps.length} trạm bơm. Địa hình: AWS Terrain Tiles (~30 m), mưa và sự cố là mô phỏng.`;
    m.start();
    setSpeed(120);
    toast('Chọn một kịch bản mưa ở tab Kịch bản, hoặc kéo thanh “Mưa hiện tại”.', 'info', 6000);
  } catch (err) {
    console.error(err);
    $('loading-text').textContent = 'Không tải được dữ liệu địa hình. Hãy tải lại trang.';
  }
});

// ---------- network: road segments, hotspots, pumps, buildings ----------
function lines(g) {
  return g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
}
function buildNetwork(dem) {
  const inBox = ([x, y]) => x >= BBOX[0] && x <= BBOX[2] && y >= BBOX[1] && y <= BBOX[3];
  // names of roads, for labels
  const NC = 0.0004;
  const named = new Map();
  for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation_name' })) {
    const name = f.properties['name:vi'] || f.properties.name;
    if (!name) continue;
    for (const ln of lines(f.geometry))
      for (const p of ln) {
        const k = `${Math.floor(p[0] / NC)}:${Math.floor(p[1] / NC)}`;
        if (!named.has(k)) named.set(k, []);
        named.get(k).push({ p, name });
      }
  }
  const nameAt = (p) => {
    let best = null;
    let bd = 60;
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
  // road segments of at most ~60 m
  const ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service']);
  const seen = new Set();
  const segments = [];
  for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' })) {
    if (!ROADS.has(f.properties.class) || f.properties.brunnel === 'tunnel') continue;
    for (const ln of lines(f.geometry)) {
      let cur = [ln[0]];
      let len = 0;
      const flush = () => {
        if (cur.length < 2) return;
        const mid = cur[Math.floor(cur.length / 2)];
        const a = cur[0];
        const b = cur[cur.length - 1];
        const midP = cur.length === 2 ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : mid;
        const key = `${midP[0].toFixed(5)}:${midP[1].toFixed(5)}`;
        if (inBox(midP) && !seen.has(key)) {
          seen.add(key);
          segments.push({ id: segments.length, coords: cur, mid: midP, length: len, cls: f.properties.class, elev: dem.at(midP[0], midP[1]) });
        }
      };
      for (let i = 1; i < ln.length; i++) {
        const d = distanceM(ln[i - 1], ln[i]);
        if (len + d > 60 && cur.length > 1) {
          flush();
          cur = [ln[i - 1]];
          len = 0;
        }
        cur.push(ln[i]);
        len += d;
      }
      flush();
    }
  }
  // elevation distribution of the streets drives the water level
  const q = quantiles(segments.map((s) => s.elev));
  // hotspots: lowest named street points, spread at least 450 m apart
  const cand = segments
    .filter((s) => ['primary', 'secondary', 'tertiary', 'minor', 'trunk'].includes(s.cls))
    .sort((a, b) => a.elev - b.elev);
  const hotspots = [];
  for (const s of cand) {
    if (hotspots.length >= 12) break;
    if (hotspots.some((h) => distanceM(h.coord, s.mid) < 450)) continue;
    const road = nameAt(s.mid);
    if (!road) continue;
    hotspots.push({ id: hotspots.length + 1, code: `WL-${String(hotspots.length + 1).padStart(2, '0')}`, road, name: `Điểm trũng ${road}`, coord: s.mid, elev: s.elev, depth: 0, level: 0 });
  }
  // pumps next to named lakes (storage ponds), otherwise near low points
  const lakes = [];
  for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'water_name' })) {
    const n = f.properties['name:vi'] || f.properties.name;
    const c = f.geometry.type === 'Point' ? f.geometry.coordinates : f.geometry.coordinates?.[0];
    if (!n || !c || !inBox(c) || lakes.some((l) => l.name === n)) continue;
    lakes.push({ name: n, coord: c });
  }
  const pumps = lakes.slice(0, 4).map((l, i) => ({ id: i + 1, name: `Trạm bơm P${i + 1} · ${l.name}`, coord: l.coord, capacity: 6, status: 'off' }));
  while (pumps.length < 3 && hotspots[pumps.length * 3]) {
    const h = hotspots[pumps.length * 3];
    pumps.push({ id: pumps.length + 1, name: `Trạm bơm P${pumps.length + 1} · ${h.road}`, coord: [h.coord[0] + 0.0012, h.coord[1] + 0.0008], capacity: 6, status: 'off' });
  }
  // regular grid over the area (~25 m) for flooded-area estimates
  const grid = [];
  const N = 180;
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      const lon = BBOX[0] + ((i + 0.5) / N) * (BBOX[2] - BBOX[0]);
      const lat = BBOX[1] + ((j + 0.5) / N) * (BBOX[3] - BBOX[1]);
      grid.push([lon, lat, dem.at(lon, lat)]);
    }
  const cellHa = (distanceM([BBOX[0], BBOX[1]], [BBOX[2], BBOX[1]]) / N) * (distanceM([BBOX[0], BBOX[1]], [BBOX[0], BBOX[3]]) / N) / 10000;
  return { segments, hotspots, pumps, grid, cellHa, q };
}

// ---------- map layers ----------
let teamMarkers = new Map();
function installLayers(depot) {
  const before = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  map.addSource('dem-relief', { type: 'raster-dem', tiles: [DEM_URL], encoding: 'terrarium', tileSize: 256, maxzoom: 15 });
  map.addSource('dem-terrain', { type: 'raster-dem', tiles: [DEM_URL], encoding: 'terrarium', tileSize: 256, maxzoom: 15 });
  map.addLayer({ id: 'flood-water', type: 'color-relief', source: 'dem-relief', paint: { 'color-relief-opacity': 0.9, 'color-relief-color': waterRamp(-Infinity) } }, before);
  map.addLayer({
    id: 'bldg-3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14,
    layout: { visibility: 'none' },
    paint: { 'fill-extrusion-color': '#2a3547', 'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 10], 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': 0.85 },
  });
  map.addSource('segs', { type: 'geojson', data: fc(m.segments.map((s) => ({ type: 'Feature', id: s.id, properties: {}, geometry: { type: 'LineString', coordinates: s.coords } }))) });
  const lv = ['coalesce', ['feature-state', 'lv'], 0];
  map.addLayer({
    id: 'segs', type: 'line', source: 'segs',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': ['match', lv, 1, LEVELS[1].color, 2, LEVELS[2].color, 3, LEVELS[3].color, 4, LEVELS[4].color, 'rgba(0,0,0,0)'],
      'line-width': ['interpolate', ['linear'], ['zoom'], 13, ['match', lv, 0, 0, 1, 1.5, 2, 2.5, 3, 3.5, 4], 17, ['match', lv, 0, 0, 1, 4, 2, 6, 3, 8, 10]],
      'line-opacity': 0.95,
    },
  });
  map.addSource('route', { type: 'geojson', data: fc([]) });
  map.addLayer({ id: 'route-short', type: 'line', source: 'route', filter: ['==', ['get', 'kind'], 'short'], paint: { 'line-color': '#b0b8c4', 'line-width': 4, 'line-dasharray': [1.5, 1.5] } });
  map.addLayer({ id: 'route-safe', type: 'line', source: 'route', filter: ['==', ['get', 'kind'], 'safe'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#35e08f', 'line-width': 5 } });
  map.addLayer({ id: 'route-team', type: 'line', source: 'route', filter: ['==', ['get', 'kind'], 'team'], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#22c3e6', 'line-width': 4, 'line-dasharray': [1, 1.2] } });
  map.addLayer({ id: 'route-pts', type: 'circle', source: 'route', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 7, 'circle-color': ['coalesce', ['get', 'color'], '#fff'], 'circle-stroke-width': 2, 'circle-stroke-color': '#0b1320' } });

  map.addSource('hot', { type: 'geojson', data: hotGeo(), promoteId: 'id' });
  const hl = ['coalesce', ['feature-state', 'lv'], 0];
  map.addLayer({ id: 'hot-pulse', type: 'circle', source: 'hot', paint: { 'circle-radius': 14, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-width': ['case', ['>=', hl, 2], 3, 0], 'circle-stroke-color': ['match', hl, 2, LEVELS[2].color, 3, LEVELS[3].color, LEVELS[4].color] } });
  map.addLayer({ id: 'hot-pt', type: 'circle', source: 'hot', paint: { 'circle-radius': 7, 'circle-color': ['match', hl, 1, LEVELS[1].color, 2, LEVELS[2].color, 3, LEVELS[3].color, 4, LEVELS[4].color, '#2f9e6b'], 'circle-stroke-width': 2, 'circle-stroke-color': '#fff' } });
  map.addLayer({
    id: 'hot-label', type: 'symbol', source: 'hot',
    layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-offset': [0, 1.5], 'text-anchor': 'top', 'text-allow-overlap': true },
    paint: { 'text-color': '#fff', 'text-halo-color': '#06101c', 'text-halo-width': 2 },
  });
  map.addSource('pumps', { type: 'geojson', data: pumpGeo() });
  map.addLayer({ id: 'pump-pt', type: 'circle', source: 'pumps', paint: { 'circle-radius': 9, 'circle-color': ['match', ['get', 'status'], 'on', '#1e88e5', 'fault', '#ff3b3b', '#55657a'], 'circle-stroke-width': 2.5, 'circle-stroke-color': '#e3f2fd' } });
  map.addLayer({
    id: 'pump-label', type: 'symbol', source: 'pumps', minzoom: 13.5,
    layout: { 'text-field': ['concat', '⛲ ', ['get', 'short']], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-offset': [0, 1.4], 'text-anchor': 'top' },
    paint: { 'text-color': '#bfe3ff', 'text-halo-color': '#06101c', 'text-halo-width': 1.6 },
  });
  const depotEl = document.createElement('div');
  depotEl.className = 'depot-marker';
  depotEl.title = 'Trung tâm điều hành thoát nước (mô phỏng)';
  depotEl.textContent = 'HQ';
  new maplibregl.Marker({ element: depotEl }).setLngLat(depot).addTo(map);

  for (const id of ['hot-pt', 'pump-pt']) {
    map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
  }
  map.on('click', (e) => {
    if (routeMode) return routeClick(e);
    const f = map.queryRenderedFeatures(e.point, { layers: ['hot-pt', 'pump-pt', 'segs'] })[0];
    if (!f) return;
    if (f.layer.id === 'hot-pt') return hotspotPopup(f.properties.id);
    if (f.layer.id === 'pump-pt') return pumpPopup(f.properties.id, e.lngLat);
    const s = m.segments[f.id];
    if (s) new maplibregl.Popup({ offset: 8 }).setLngLat(e.lngLat).setHTML(`<b>Đoạn đường ngập</b><div class="small">Sâu ~${Math.round(s.depth * 100)} cm · ${LEVELS[s.level].label}</div>`).addTo(map);
  });
  // animate hotspot rings
  let last = 0;
  const frame = (ts) => {
    if (ts - last > 70) {
      last = ts;
      const p = (Math.sin(ts / 240) + 1) / 2;
      map.setPaintProperty('hot-pulse', 'circle-radius', 10 + p * 12);
      map.setPaintProperty('hot-pulse', 'circle-stroke-opacity', 0.25 + (1 - p) * 0.75);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  renderLegend();
}

function waterRamp(L) {
  if (!Number.isFinite(L)) return ['interpolate', ['linear'], ['elevation'], -100, 'rgba(0,0,0,0)', 100, 'rgba(0,0,0,0)'];
  return ['interpolate', ['linear'], ['elevation'], L - 8, 'rgba(8,48,120,0.9)', L - 2.5, 'rgba(20,95,200,0.75)', L - 0.6, 'rgba(60,150,235,0.6)', L - 0.01, 'rgba(120,195,250,0.45)', L, 'rgba(120,195,250,0)', L + 1, 'rgba(0,0,0,0)'];
}
const hotGeo = () => fc(m.hotspots.map((h) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: h.coord }, properties: { id: h.id, label: `${h.code} ${h.depth >= 0.05 ? `${Math.round(h.depth * 100)} cm` : ''}${m.closures.has(h.id) ? ' ⛔' : ''}${h.pumping ? ' 🚒' : ''}${h.blocked ? ' ⚠' : ''}` } })));
const pumpGeo = () => fc(m.pumps.map((p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p.coord }, properties: { id: p.id, status: p.status, short: p.name.split(' · ')[0] } })));

let lastL = null;
function refreshMap() {
  // re-colouring the DEM is the expensive part: only when the level moved noticeably
  if (lastL === null || !Number.isFinite(m.L) !== !Number.isFinite(lastL) || Math.abs(m.L - lastL) > 0.04) {
    lastL = m.L;
    map.setPaintProperty('flood-water', 'color-relief-color', waterRamp(m.L));
  }
  for (const s of m.segments) {
    if (s.level !== s.shown) {
      s.shown = s.level;
      map.setFeatureState({ source: 'segs', id: s.id }, { lv: s.level });
    }
  }
  map.getSource('hot').setData(hotGeo());
  for (const h of m.hotspots) map.setFeatureState({ source: 'hot', id: h.id }, { lv: h.level });
  map.getSource('pumps').setData(pumpGeo());
  for (const t of m.teams) {
    let mk = teamMarkers.get(t.id);
    if (!mk) {
      const el = document.createElement('div');
      el.className = 'team-marker';
      el.textContent = t.icon;
      el.title = t.name;
      mk = new maplibregl.Marker({ element: el }).setLngLat(t.pos).addTo(map);
      teamMarkers.set(t.id, mk);
    }
    mk.setLngLat(t.pos);
    mk.getElement().classList.toggle('moving', t.status === 'enroute');
  }
  if (!routeMode && !safeResult) {
    const feats = m.teams.filter((t) => t.trip).map((t) => ({ type: 'Feature', properties: { kind: 'team' }, geometry: { type: 'LineString', coordinates: t.trip.coords } }));
    map.getSource('route').setData(fc(feats));
  }
}

function hotspotPopup(id) {
  const h = m.hotspots.find((x) => x.id === id);
  const pop = new maplibregl.Popup({ offset: 12, maxWidth: '300px' })
    .setLngLat(h.coord)
    .setHTML(`<div style="min-width:230px"><div class="row between"><b>${esc(h.code)} · ${esc(h.road)}</b></div>
      <div class="small" style="margin:4px 0">Sâu <b>${Math.round(h.depth * 100)} cm</b> · <span style="color:${LEVELS[h.level].color}">${LEVELS[h.level].label}</span></div>
      <div class="small muted">Cảm biến mực nước siêu âm · cao độ nền ${fmt(h.elev, 1)} m (DEM)</div>
      <div class="row gap-s wrap" style="margin-top:8px">
        <button class="btn btn-ghost btn-sm" data-p="pump">🚒 Điều xe bơm</button>
        <button class="btn btn-ghost btn-sm" data-p="close">${m.closures.has(h.id) ? 'Thông xe' : '⛔ Cấm đường'}</button>
        <button class="btn btn-ghost btn-sm" data-p="route">🧭 Đường an toàn tới đây</button>
      </div></div>`)
    .addTo(map);
  pop.getElement().addEventListener('click', (e) => {
    const b = e.target.closest('[data-p]');
    if (!b) return;
    if (b.dataset.p === 'pump') {
      const t = m.nearestFree('pump', h);
      if (t) m.dispatch(t.id, h.id);
      else toast('Không còn xe bơm rảnh.', 'warn');
    } else if (b.dataset.p === 'close') {
      if (m.closures.has(h.id)) m.openRoad(h.id);
      else m.closeRoad(h.id, 'Điều phối viên');
    } else {
      showSafeRoute(m.teams[0].pos, h.coord);
    }
    pop.remove();
    m.evaluate();
    refreshMap();
    updatePanels();
  });
}
function pumpPopup(id, lngLat) {
  const p = m.pumps.find((x) => x.id === id);
  const pop = new maplibregl.Popup({ offset: 12 })
    .setLngLat(lngLat)
    .setHTML(`<b>${esc(p.name)}</b><div class="small">Công suất tương đương ${p.capacity} mm/h trên lưu vực · ${p.status === 'on' ? 'đang chạy' : p.status === 'fault' ? 'SỰ CỐ mất điện' : 'chờ'}</div>
      <div class="row gap-s" style="margin-top:6px"><button class="btn btn-ghost btn-sm" data-pp>${p.status === 'on' ? 'Dừng bơm' : p.status === 'fault' ? 'Khôi phục điện' : 'Bật bơm'}</button></div>`)
    .addTo(map);
  pop.getElement().querySelector('[data-pp]').onclick = () => {
    p.status = p.status === 'on' ? 'off' : 'on';
    m.log(`${p.name}: ${p.status === 'on' ? 'bật bơm' : 'dừng bơm'} (điều khiển từ xa).`, 'control');
    pop.remove();
    refreshMap();
    updatePanels();
  };
}

// ---------- safe route tool ----------
let routeMode = null;
let safeResult = null;
function routeClick(e) {
  const c = [e.lngLat.lng, e.lngLat.lat];
  routeMode.pts.push(c);
  map.getSource('route').setData(fc(routeMode.pts.map((p, i) => ({ type: 'Feature', properties: { color: i ? '#ff8c42' : '#35e08f' }, geometry: { type: 'Point', coordinates: p } }))));
  if (routeMode.pts.length === 2) {
    const [a, b] = routeMode.pts;
    routeMode = null;
    $('draw-hint').hidden = true;
    map.getCanvas().style.cursor = '';
    showSafeRoute(a, b);
  }
}
function maxDepthAlong(coords) {
  let mx = 0;
  for (let i = 1; i < coords.length; i++) mx = Math.max(mx, m.depthAt((coords[i - 1][0] + coords[i][0]) / 2, (coords[i - 1][1] + coords[i][1]) / 2));
  return mx;
}
function showSafeRoute(a, b) {
  const short = router.route(a, b);
  const safe = m.safeRoute(a, b);
  const feats = [
    { type: 'Feature', properties: { kind: 'short' }, geometry: { type: 'LineString', coordinates: short.coords } },
    ...(safe ? [{ type: 'Feature', properties: { kind: 'safe' }, geometry: { type: 'LineString', coordinates: safe.coords } }] : []),
    { type: 'Feature', properties: { color: '#35e08f' }, geometry: { type: 'Point', coordinates: a } },
    { type: 'Feature', properties: { color: '#ff8c42' }, geometry: { type: 'Point', coordinates: b } },
  ];
  map.getSource('route').setData(fc(feats));
  safeResult = { short, safe, dShort: maxDepthAlong(short.coords), dSafe: safe ? maxDepthAlong(safe.coords) : null };
  const xs = short.coords.map((p) => p[0]).concat(safe ? safe.coords.map((p) => p[0]) : []);
  const ys = short.coords.map((p) => p[1]).concat(safe ? safe.coords.map((p) => p[1]) : []);
  map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 80, maxZoom: 16 });
  showTab('response');
  updatePanels();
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
$('btn-3d').addEventListener('click', (e) => {
  const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on));
  map.setTerrain(on ? { source: 'dem-terrain', exaggeration: 2.2 } : null);
  map.setLayoutProperty('bldg-3d', 'visibility', on ? 'visible' : 'none');
  map.easeTo({ pitch: on ? 62 : 0, bearing: on ? -20 : 0, duration: 900 });
});
$('btn-water').addEventListener('click', (e) => {
  const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
  e.currentTarget.setAttribute('aria-pressed', String(on));
  map.setLayoutProperty('flood-water', 'visibility', on ? 'visible' : 'none');
});
$('btn-route').addEventListener('click', () => {
  if (!m) return;
  routeMode = { pts: [] };
  safeResult = null;
  map.getCanvas().style.cursor = 'crosshair';
  const h = $('draw-hint');
  h.hidden = false;
  h.innerHTML = '<span>Bấm điểm xuất phát, rồi điểm đến. Hệ thống so sánh đường ngắn nhất với đường tránh ngập.</span><button class="btn btn-ghost btn-sm" id="route-cancel">Hủy</button>';
  $('route-cancel').onclick = () => {
    routeMode = null;
    h.hidden = true;
    map.getCanvas().style.cursor = '';
  };
});

// ---------- panels ----------
const SCENARIOS = [
  { id: 'shower', icon: '🌦', name: 'Mưa rào 40 mm/h', desc: '45 phút. Đọng nước vài điểm trũng, hệ thống cống tự tiêu.', profile: [[0, 45, 40]] },
  { id: 'heavy', icon: '🌧', name: 'Mưa lớn 80 mm/h', desc: 'Tăng dần trong 90 phút. Nhiều tuyến ngập 20–40 cm, luật tự bật bơm và điều xe.', profile: [[0, 20, 35], [20, 70, 85], [70, 100, 40]] },
  { id: 'extreme', icon: '⛈', name: 'Mưa cực đoan + mất điện trạm bơm', desc: '120 mm/h trong 1 giờ, một trạm bơm mất điện sau 20 phút. Cần cấm đường, điều phối.', profile: [[0, 60, 120], [60, 120, 60]], fault: true },
  { id: 'block', icon: '🍂', name: 'Tắc cống cục bộ', desc: 'Rác và lá làm tắc cửa thu nước tại một điểm: nước dâng nhanh hơn xung quanh.', block: true },
  { id: 'stop', icon: '🌤', name: 'Tạnh mưa, nước rút', desc: 'Dừng mưa, giữ trạm bơm chạy để nước rút.', profile: [] },
];

function buildPanels() {
  $('p-overview').innerHTML = `
    <div class="block card-s rain-card">
      <div class="row between"><b>Mưa hiện tại</b><span id="rain-val" class="small"></span></div>
      <input type="range" id="rain-slider" min="0" max="150" step="5" value="0" aria-label="Cường độ mưa">
      <div class="row between small muted"><span>0</span><span>Chỉnh tay (bỏ qua kịch bản)</span><span>150 mm/h</span></div>
      <div class="bar-wrap" id="balance"></div>
    </div>
    <div class="block card-s" id="forecast"></div>
    <div class="block kpis" id="kpis"></div>
    <div class="block"><h3>Diễn biến mưa & độ sâu ngập</h3><svg id="chart" viewBox="0 0 360 130" style="width:100%;height:auto;display:block"></svg>
      <div class="row gap-m small muted" style="margin-top:4px"><span class="row gap-s"><span class="dot" style="background:#7fb6ff;margin:0"></span>Mưa (mm/h)</span><span class="row gap-s"><span class="dot" style="background:#ff8c42;margin:0"></span>Sâu nhất (cm)</span></div></div>
    <div class="block"><h3>Tuyến đường ngập</h3><div id="roads"></div></div>
    <div class="block"><h3>Nhật ký điều hành</h3><ul class="list" id="log"></ul></div>`;
  $('rain-slider').addEventListener('input', (e) => {
    m.manualRain = Number(e.target.value);
    m.rain = [];
    updatePanels();
  });

  $('p-hotspots').innerHTML = `
    <div class="notice">Cảm biến mực nước đặt tại các điểm trũng nhất trên mạng đường (tính từ địa hình). Ngưỡng: 15 cm cảnh báo, 30 cm nguy hiểm, 50 cm cấm đường.</div>
    <ul class="list" id="hot-list"></ul>
    <div class="block locked-stack" id="hot-locked"></div>`;
  $('hot-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('hot-locked').append(
    lockedButton('Kết nối cảm biến mực nước, trạm đo mưa, camera AI thật', { solution: 'flood' }),
    lockedButton('Mô hình thủy lực 1D/2D (SWMM, HEC-RAS) trên DEM LiDAR', { solution: 'flood' }),
  );

  $('p-response').innerHTML = `
    <div class="block" id="safe-card"></div>
    <div class="block"><h3>Lực lượng ứng phó</h3><div id="teams"></div></div>
    <div class="block"><h3>Trạm bơm</h3><div id="pumps"></div></div>
    <div class="block"><h3>Đường đang cấm / phân luồng</h3><ul class="list" id="closures"></ul></div>
    <div class="block locked-stack" id="resp-locked"></div>`;
  $('resp-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('resp-locked').append(
    lockedButton('Gửi cảnh báo thật qua Zalo OA / SMS / app người dân', { solution: 'flood', tier: 'enterprise' }),
    lockedButton('Điều khiển trạm bơm, cửa phai qua SCADA', { solution: 'flood', tier: 'enterprise' }),
    lockedButton('Đẩy đường cấm lên bản đồ dẫn đường, biển báo điện tử', { solution: 'flood' }),
  );

  $('p-scenario').innerHTML = `
    <div class="notice">Mỗi kịch bản tạo một trận mưa mô phỏng. Bật “×300” để xem nhanh cả trận.</div>
    <div class="scen-grid block">${SCENARIOS.map((s) => `<button class="scen" data-scen="${s.id}"><span class="ic">${s.icon}</span><b>${esc(s.name)}</b><span>${esc(s.desc)}</span></button>`).join('')}</div>
    <div class="block"><h3>Luật tự động</h3><div id="rules"></div></div>
    <div class="block locked-stack" id="scen-locked"></div>`;
  $('scen-locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('scen-locked').append(
    lockedButton('Dự báo ngập 1–3 giờ từ radar mưa & mô hình AI', { solution: 'flood' }),
    lockedButton('Thư viện kịch bản lịch sử, so sánh phương án công trình', { solution: 'flood', tier: 'enterprise' }),
  );
  $('rules').innerHTML = m.rules.map((r) => `<div class="card-s"><div class="row between"><span style="flex:1;font-size:13px">${esc(r.name)}</span><label class="switch"><input type="checkbox" data-rule="${r.id}" ${r.enabled ? 'checked' : ''}><span></span></label></div></div>`).join('');
  $('rules').addEventListener('change', (e) => {
    const r = m.rules.find((x) => x.id === e.target.dataset.rule);
    if (r) r.enabled = e.target.checked;
  });
  $('p-scenario').addEventListener('click', (e) => {
    const b = e.target.closest('[data-scen]');
    if (!b) return;
    const s = SCENARIOS.find((x) => x.id === b.dataset.scen);
    runScenario(s);
  });
  $('pkg').innerHTML = packagePanelHTML('flood');

  document.querySelector('.side').addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    const disp = e.target.closest('[data-disp]');
    const recall = e.target.closest('[data-recall]');
    const close = e.target.closest('[data-close]');
    const pump = e.target.closest('[data-pump]');
    const clearRoute = e.target.closest('[data-clear-route]');
    if (go) {
      const h = m.hotspots.find((x) => x.id === Number(go.dataset.go));
      map.flyTo({ center: h.coord, zoom: 16.3, speed: 1.4 });
      setTimeout(() => hotspotPopup(h.id), 900);
    }
    if (disp) {
      const [tid, hid] = disp.dataset.disp.split(':').map(Number);
      if (!hid) return toast('Chọn điểm ngập cho đội.', 'warn');
      m.dispatch(tid, hid);
    }
    if (recall) m.recall(Number(recall.dataset.recall));
    if (close) {
      const id = Number(close.dataset.close);
      if (m.closures.has(id)) m.openRoad(id);
      else m.closeRoad(id, 'Điều phối viên');
    }
    if (pump) {
      const p = m.pumps.find((x) => x.id === Number(pump.dataset.pump));
      p.status = p.status === 'on' ? 'off' : 'on';
      m.log(`${p.name}: ${p.status === 'on' ? 'bật bơm' : 'dừng bơm'} (điều khiển từ xa).`, 'control');
    }
    if (clearRoute) {
      safeResult = null;
      map.getSource('route').setData(fc([]));
    }
    if (go || disp || recall || close || pump || clearRoute) {
      m.evaluate();
      refreshMap();
      updatePanels();
    }
  });
  document.querySelectorAll('.side [data-tab]').forEach((b) => b.addEventListener('click', () => setTimeout(updatePanels, 0)));
}

function runScenario(s) {
  if (s.block) {
    const h = [...m.hotspots].sort((a, b) => b.level - a.level || a.elev - b.elev)[Math.floor(Math.random() * 4)];
    h.blocked = true;
    m.log(`Kịch bản: tắc cửa thu nước tại ${h.road}.`, 'scenario');
    if (m.rainAt() < 20) m.setRain([[0, 40, 45]], 'mưa 45 mm/h để thấy tác động của tắc cống');
    map.flyTo({ center: h.coord, zoom: 15.8 });
  } else {
    m.setRain(s.profile, s.name);
    $('rain-slider').value = 0;
    if (s.id === 'stop') m.pumps.forEach((p) => p.status !== 'fault' && (p.status = 'on'));
    if (s.fault) {
      const p = m.pumps[0];
      setTimeout(() => {
        p.status = 'fault';
        m.log(`Sự cố: ${p.name} mất điện, ngừng bơm.`, 'alarm');
        toast(`⚡ ${p.name} mất điện`, 'error', 5000);
      }, 20 * 60 * 1000 / m.speed / 1);
    }
    map.fitBounds(BBOX, { padding: { top: 70, bottom: 10, left: 10, right: 10 } });
  }
  toast(`${s.icon} ${s.name}`, 'warn', 3000);
  updatePanels();
}

function wireModel() {
  let last = 0;
  m.on('tick', () => {
    $('clock').textContent = hhmm(m.t);
    const r = m.rainAt();
    $('rain-now').textContent = `🌧 ${Math.round(r)} mm/h`;
    $('rain-now').classList.toggle('heavy', r >= 50);
    refreshMap();
    const now = performance.now();
    if (now - last > 600) {
      last = now;
      updatePanels(true);
    }
  });
  m.on('alarm', (a) => pushFeed(a));
  m.on('log', () => {});
}

function pushFeed(a) {
  const feed = $('feed');
  const el = document.createElement('div');
  const c = LEVELS[a.level].color;
  el.className = `feed-item ${a.level >= 3 ? 'critical' : ''}`;
  el.style.setProperty('--c', c);
  el.innerHTML = `<span class="dot" style="background:${c}"></span><div style="flex:1"><b>${esc(a.label)}</b>${esc(a.hotspot.road)} · ${Math.round(a.hotspot.depth * 100)} cm · ${hhmm(a.t)}</div>`;
  el.onclick = () => {
    map.flyTo({ center: a.hotspot.coord, zoom: 16.3 });
    setTimeout(() => hotspotPopup(a.hotspot.id), 900);
    el.remove();
  };
  feed.prepend(el);
  while (feed.children.length > 4) feed.lastChild.remove();
  setTimeout(() => el.remove(), 9000);
}

const visible = (id) => !document.querySelector(`[data-panel="${id}"]`).hidden;
const LOGC = { alarm: '#ff8c42', clear: '#2f9e6b', rule: '#c56cf0', dispatch: '#22c3e6', close: '#ff3b3b', scenario: '#7fb6ff', control: '#1e88e5', info: '#8e9aab' };
const busy = interactionGuard(document.querySelector('.side'));
function updatePanels(fromTimer = false) {
  if (!m || (fromTimer && busy())) return;
  const st = m.stats();
  $('badge-hot').textContent = st.hotspots || '';
  if (visible('overview')) {
    $('rain-val').textContent = `${Math.round(st.rain)} mm/h${m.manualRain !== null ? ' (chỉnh tay)' : ''}`;
    if (m.manualRain === null) $('rain-slider').value = Math.round(st.rain / 5) * 5;
    const net = st.rain * 0.85 - st.drain;
    $('balance').innerHTML = `<div class="row between small" style="margin-top:8px"><span>Nước vào ~${Math.round(st.rain * 0.85)} mm/h</span><span>Tiêu thoát ${Math.round(st.drain)} mm/h (cống + ${st.pumpsOn} trạm bơm)</span></div>
      <div class="small" style="margin-top:4px;color:${net > 0 ? 'var(--danger)' : 'var(--ok)'}">${net > 0 ? `▲ Lưu vực đang tích nước: +${Math.round(net)} mm/h` : m.S > 0.5 ? '▼ Nước đang rút' : 'Ổn định'}</div>`;
    const fc2 = m.forecast(120);
    $('forecast').innerHTML = fc2.rising && fc2.worst?.d >= 0.05
      ? `<b>Dự báo 2 giờ tới</b><div class="small" style="margin-top:4px">Đỉnh ngập khoảng <b>${hhmm(fc2.peakAt)}</b>, sâu nhất <b>~${Math.round(fc2.worst.d * 100)} cm</b> tại ${esc(fc2.worst.h.road)}.</div><div class="small muted">Theo dữ liệu mưa của kịch bản (mô phỏng radar mưa).</div>`
      : `<b>Dự báo 2 giờ tới</b><div class="small muted" style="margin-top:4px">${st.maxDepth >= 0.05 ? 'Mực nước đã qua đỉnh, đang rút dần.' : 'Không có nguy cơ ngập trong 2 giờ tới.'}</div>`;
    $('kpis').innerHTML = `
      <div class="kpi"><b style="color:${st.hotspots ? 'var(--danger)' : 'var(--ok)'}">${st.hotspots}</b><span>Điểm ngập ≥ 15 cm / ${m.hotspots.length} cảm biến</span></div>
      <div class="kpi"><b>${Math.round(st.maxDepth * 100)} cm</b><span>Sâu nhất</span></div>
      <div class="kpi"><b>${fmt(st.kmWarn, 1)}</b><span>km đường ngập ≥ 15 cm</span></div>
      <div class="kpi"><b style="color:${st.kmClosed ? 'var(--danger)' : ''}">${fmt(st.kmDanger, 1)}</b><span>km ≥ 30 cm (không nên đi)</span></div>
      <div class="kpi"><b>${fmt(st.areaHa, 0)} ha</b><span>Diện tích ngập ≥ 15 cm</span></div>
      <div class="kpi"><b>${m.closures.size}</b><span>Tuyến đang cấm / phân luồng</span></div>`;
    drawChart();
    const byRoad = new Map();
    for (const s of st.flooded) {
      const name = s.road ?? (s.road = nameNear(s.mid));
      const r = byRoad.get(name) || { name, km: 0, max: 0 };
      r.km += s.length / 1000;
      r.max = Math.max(r.max, s.depth);
      byRoad.set(name, r);
    }
    const top = [...byRoad.values()].sort((a, b) => b.max - a.max || b.km - a.km).slice(0, 8);
    $('roads').innerHTML = top.length
      ? `<table class="data-table"><thead><tr><th>Tuyến</th><th class="num">Dài ngập</th><th class="num">Sâu nhất</th></tr></thead><tbody>${top.map((r) => `<tr><td>${esc(r.name)}</td><td class="num">${fmt(r.km * 1000, 0)} m</td><td class="num" style="color:${LEVELS[levelOf(r.max)].color}">${Math.round(r.max * 100)} cm</td></tr>`).join('')}</tbody></table>`
      : '<p class="small muted">Chưa có tuyến nào ngập ≥ 15 cm.</p>';
    $('log').innerHTML = m.events.slice(0, 14).map((e) => `<li><span class="dot" style="background:${LOGC[e.kind] || '#8e9aab'}"></span><div><div class="small muted">${hhmm(e.t)}</div>${esc(e.text)}</div></li>`).join('') || '<li class="muted small">Chưa có sự kiện.</li>';
  }
  if (visible('hotspots')) {
    $('hot-list').innerHTML = [...m.hotspots]
      .sort((a, b) => b.depth - a.depth)
      .map((h) => {
        const c = LEVELS[h.level].color;
        return `<li style="flex-direction:column;align-items:stretch">
          <div class="row between"><b class="clickable" data-go="${h.id}" style="cursor:pointer">${esc(h.code)} · ${esc(h.road)}</b><span class="pill" style="--c:${c}">${Math.round(h.depth * 100)} cm</span></div>
          <div class="bar" style="--c:${c};margin:6px 0"><span style="width:${Math.min(100, (h.depth / 0.7) * 100)}%"></span></div>
          <div class="row between small"><span class="muted">${LEVELS[h.level].label}${h.pumping ? ' · 🚒 đang bơm' : ''}${m.closures.has(h.id) ? ' · ⛔ cấm đường' : ''}${h.blocked ? ' · ⚠ tắc cống' : ''}</span>
          <span class="row gap-s"><button class="btn btn-ghost btn-sm" data-go="${h.id}">Xem</button><button class="btn btn-ghost btn-sm" data-close="${h.id}">${m.closures.has(h.id) ? 'Thông xe' : 'Cấm đường'}</button></span></div></li>`;
      })
      .join('');
  }
  if (visible('response')) {
    const sr = safeResult;
    $('safe-card').innerHTML = sr
      ? `<div class="card-s" style="border-color:#35e08f"><div class="row between"><b>🧭 So sánh lộ trình</b><button class="btn btn-ghost btn-sm" data-clear-route>Xóa</button></div>
          <table class="data-table" style="margin-top:6px"><tr><th></th><th class="num">Dài</th><th class="num">Ngập sâu nhất</th></tr>
          <tr><td><span class="dot" style="background:#b0b8c4;display:inline-block"></span> Ngắn nhất</td><td class="num">${fmt(sr.short.length / 1000, 2)} km</td><td class="num" style="color:${LEVELS[levelOf(sr.dShort)].color}">${Math.round(sr.dShort * 100)} cm</td></tr>
          <tr><td><span class="dot" style="background:#35e08f;display:inline-block"></span> An toàn</td><td class="num">${sr.safe ? `${fmt(sr.safe.length / 1000, 2)} km` : '—'}</td><td class="num">${sr.safe ? `${Math.round(sr.dSafe * 100)} cm` : 'không có đường khô'}</td></tr></table>
          <p class="small muted" style="margin:6px 0 0">Đường an toàn tránh đoạn ngập ≥ 30 cm và hạn chế đoạn 15–30 cm.</p></div>`
      : '<div class="notice">Dùng nút <b>🧭 Đường an toàn</b> trên bản đồ để so sánh đường ngắn nhất với đường tránh ngập cho xe cứu hộ, xe bơm hoặc người dân.</div>';
    const opts = m.hotspots.filter((h) => h.level >= 1).sort((a, b) => b.depth - a.depth);
    $('teams').innerHTML = m.teams
      .map((t) => {
        const tg = t.target ? m.hotspots.find((h) => h.id === t.target) : null;
        const stt = { idle: 'Sẵn sàng', enroute: 'Đang di chuyển', onsite: 'Tại hiện trường' }[t.status];
        return `<div class="card-s"><div class="row between"><b>${t.icon} ${esc(t.name)}</b><span class="pill" style="--c:${t.status === 'idle' ? '#2f9e6b' : '#1f9aa6'}">${stt}</span></div>
          ${tg ? `<div class="small" style="margin-top:4px">Nhiệm vụ: ${esc(tg.road)}</div>` : ''}
          <div class="row gap-s" style="margin-top:6px">${t.status === 'idle' ? `<select id="tsel-${t.id}" style="flex:1;padding:5px 8px;font-size:12.5px">${opts.length ? opts.map((h) => `<option value="${h.id}">${esc(h.code)} · ${esc(h.road)} (${Math.round(h.depth * 100)} cm)</option>`).join('') : '<option value="">Chưa có điểm ngập</option>'}</select><button class="btn btn-primary btn-sm" data-disp="${t.id}:${opts[0]?.id ?? 0}" onclick="this.dataset.disp='${t.id}:'+(document.getElementById('tsel-${t.id}').value||0)">Điều đi</button>` : `<button class="btn btn-ghost btn-sm" data-recall="${t.id}">Hoàn thành, thu hồi</button>`}</div></div>`;
      })
      .join('');
    $('pumps').innerHTML = m.pumps.map((p) => `<div class="card-s"><div class="row between"><b style="font-size:13px">${esc(p.name)}</b><span class="pill" style="--c:${p.status === 'on' ? '#1e88e5' : p.status === 'fault' ? '#ff3b3b' : '#8e9aab'}">${p.status === 'on' ? 'Đang bơm' : p.status === 'fault' ? 'Mất điện' : 'Chờ'}</span></div><div class="row between small" style="margin-top:4px"><span class="muted">${p.capacity} mm/h tương đương</span><button class="btn btn-ghost btn-sm" data-pump="${p.id}">${p.status === 'on' ? 'Dừng' : p.status === 'fault' ? 'Khôi phục điện' : 'Bật'}</button></div></div>`).join('');
    $('closures').innerHTML = [...m.closures].map((id) => m.hotspots.find((h) => h.id === id)).map((h) => `<li><span class="dot" style="background:#ff3b3b"></span><div style="flex:1">${esc(h.road)}<div class="small muted">${Math.round(h.depth * 100)} cm</div></div><button class="btn btn-ghost btn-sm" data-close="${h.id}">Thông xe</button></li>`).join('') || '<li class="muted small">Không có.</li>';
  }
}
function nameNear(p) {
  let best = null;
  for (const h of m.hotspots) if (distanceM(h.coord, p) < 250 && (!best || distanceM(h.coord, p) < distanceM(best.coord, p))) best = h;
  if (best) return best.road;
  const f = map.queryRenderedFeatures(map.project(p), { layers: map.getStyle().layers.filter((l) => l['source-layer'] === 'transportation_name').map((l) => l.id) })[0];
  return f?.properties?.name || 'Đường nội bộ';
}

function drawChart() {
  const svg = $('chart');
  const hs = m.history;
  if (hs.length < 2) {
    svg.innerHTML = '<text x="180" y="65" text-anchor="middle" font-size="11" fill="var(--muted)">Đang thu thập dữ liệu…</text>';
    return;
  }
  const W = 360, H = 130, P = 26;
  const x = (i) => P + (i / Math.max(1, hs.length - 1)) * (W - P - 6);
  const yr = (v) => H - 18 - (v / 150) * (H - 30);
  const yd = (v) => H - 18 - (v / 80) * (H - 30);
  const bw = Math.max(2, (W - P) / hs.length - 1);
  svg.innerHTML = `<line x1="${P}" x2="${W - 4}" y1="${H - 18}" y2="${H - 18}" stroke="var(--line)"/>
    ${hs.map((h, i) => `<rect x="${x(i) - bw / 2}" y="${yr(h.rain)}" width="${bw}" height="${H - 18 - yr(h.rain)}" fill="#7fb6ff" opacity=".55"/>`).join('')}
    <path d="${hs.map((h, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${yd(h.max * 100).toFixed(1)}`).join('')}" fill="none" stroke="#ff8c42" stroke-width="2.2"/>
    <line x1="${P}" x2="${W - 4}" y1="${yd(30)}" y2="${yd(30)}" stroke="#ff8c42" stroke-dasharray="3 3" opacity=".5"/><text x="${W - 4}" y="${yd(30) - 3}" font-size="9" text-anchor="end" fill="#ff8c42">30 cm</text>
    <text x="${P}" y="${H - 4}" font-size="9" fill="var(--muted)">${hhmm(hs[0].t)}</text><text x="${W - 4}" y="${H - 4}" font-size="9" text-anchor="end" fill="var(--muted)">${hhmm(hs[hs.length - 1].t)}</text>`;
}

function renderLegend() {
  $('legend').innerHTML = `<div class="small" style="font-weight:700;margin-bottom:4px">Độ sâu ngập</div>${LEVELS.slice(1)
    .map((l) => `<div class="legend-row"><span style="width:18px;height:4px;border-radius:2px;background:${l.color};display:inline-block"></span>${l.label}</div>`)
    .join('')}<div class="legend-row"><span class="dot" style="background:#1e88e5;margin:0;outline:2px solid #e3f2fd"></span>Trạm bơm</div><div class="legend-row"><span class="dot" style="background:#2f9e6b;margin:0;outline:2px solid #fff"></span>Cảm biến mực nước</div>`;
}
