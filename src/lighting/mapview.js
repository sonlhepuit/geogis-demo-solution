// Map layers for the lighting twin: lights, alarm pulses, cabinets, 3D poles and buildings,
// admin boundaries, technician routes, and drawing tools.
import { maplibregl } from '../shared/map.js';
import { SEVERITY } from './engine.js';

export const STATUS = {
  on: { label: 'Đang sáng', color: '#ffd166' },
  dim: { label: 'Giảm sáng', color: '#f2a93b' },
  off: { label: 'Tắt', color: '#55657a' },
  fault: { label: 'Hỏng', color: '#ff4d4d' },
  offline: { label: 'Mất kết nối / mất nguồn', color: '#a7b3c4' },
};
const fc = (features) => ({ type: 'FeatureCollection', features });

export class LightingMap {
  constructor(map, engine) {
    this.map = map;
    this.e = engine;
    this.drawState = null;
    this.handlers = {};
    this.is3d = false;
    this.selected = new Set();
  }

  on(ev, fn) {
    this.handlers[ev] = fn;
  }

  install() {
    const map = this.map;
    // admin boundaries from OSM (province level 4, commune/ward level ≥ 6)
    map.addLayer({
      id: 'admin-commune', type: 'line', source: 'openmaptiles', 'source-layer': 'boundary',
      filter: ['all', ['>=', ['get', 'admin_level'], 6], ['<=', ['get', 'admin_level'], 9], ['!=', ['get', 'maritime'], 1]],
      layout: { visibility: 'none', 'line-join': 'round' },
      paint: { 'line-color': '#7fd1ff', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 16, 2], 'line-dasharray': [3, 2], 'line-opacity': 0.75 },
    });
    map.addLayer({
      id: 'admin-province', type: 'line', source: 'openmaptiles', 'source-layer': 'boundary',
      filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
      layout: { visibility: 'none', 'line-join': 'round' },
      paint: { 'line-color': '#ffb86b', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 1, 12, 3.5], 'line-opacity': 0.9 },
    });
    map.addLayer({
      id: 'admin-country', type: 'line', source: 'openmaptiles', 'source-layer': 'boundary',
      filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
      layout: { visibility: 'none' },
      paint: { 'line-color': '#ff6b6b', 'line-width': 2.5 },
    });
    map.addLayer({
      id: 'admin-labels', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place',
      filter: ['in', ['get', 'class'], ['literal', ['province', 'state', 'city', 'town', 'suburb']]],
      layout: {
        visibility: 'none',
        'text-field': ['coalesce', ['get', 'name:vi'], ['get', 'name']],
        'text-font': ['Noto Sans Bold'],
        'text-size': ['match', ['get', 'class'], ['province', 'state'], 15, 'city', 14, 12],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.06,
      },
      paint: { 'text-color': '#bfe6ff', 'text-halo-color': '#06101c', 'text-halo-width': 1.6 },
    });
    // ward/zone label for our zones
    map.addSource('zones', { type: 'geojson', data: this.zonesGeoJSON() });
    map.addLayer({
      id: 'zone-label', type: 'symbol', source: 'zones', minzoom: 13,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-allow-overlap': false },
      paint: { 'text-color': '#7fd1ff', 'text-halo-color': '#06101c', 'text-halo-width': 1.8, 'text-opacity': 0.85 },
    });

    // 3D buildings
    map.addLayer({
      id: 'bldg-3d', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 14,
      layout: { visibility: 'none' },
      paint: {
        'fill-extrusion-color': '#2a3547',
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 10],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-opacity': 0.85,
      },
    });

    map.addSource('lights', { type: 'geojson', data: this.lightsGeoJSON(), promoteId: 'id' });
    map.addSource('poles', { type: 'geojson', data: this.polesGeoJSON(), promoteId: 'id' });
    map.addSource('cabinets', { type: 'geojson', data: this.cabinetsGeoJSON(), promoteId: 'id' });
    map.addSource('techs', { type: 'geojson', data: fc([]) });
    map.addSource('tech-routes', { type: 'geojson', data: fc([]) });
    map.addSource('draw', { type: 'geojson', data: fc([]) });

    const level = ['coalesce', ['feature-state', 'level'], 0];
    const status = ['coalesce', ['feature-state', 'status'], 'off'];
    const statusColor = ['match', status, 'on', STATUS.on.color, 'dim', STATUS.dim.color, 'fault', STATUS.fault.color, 'offline', STATUS.offline.color, STATUS.off.color];
    const alarm = ['coalesce', ['feature-state', 'alarm'], 0];
    const sel = ['boolean', ['feature-state', 'selected'], false];

    map.addLayer({
      id: 'light-glow', type: 'circle', source: 'lights',
      paint: {
        'circle-color': '#ffc24a',
        'circle-blur': 1,
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, ['*', level, 0.08], 18, ['*', level, 0.34]],
        'circle-opacity': ['*', 0.0055, level],
      },
    });
    map.addLayer({
      id: 'poles-3d', type: 'fill-extrusion', source: 'poles',
      layout: { visibility: 'none' },
      paint: {
        'fill-extrusion-color': ['case', sel, '#ffffff', statusColor],
        'fill-extrusion-height': ['get', 'h'],
        'fill-extrusion-opacity': 0.95,
      },
    });
    map.addLayer({
      id: 'alarm-pulse', type: 'circle', source: 'lights',
      paint: {
        'circle-color': 'rgba(0,0,0,0)',
        'circle-radius': 10,
        'circle-stroke-width': ['case', ['>', alarm, 0], 2.5, 0],
        'circle-stroke-color': ['match', alarm, 3, SEVERITY.critical.color, 2, SEVERITY.major.color, SEVERITY.minor.color],
        'circle-stroke-opacity': ['case', ['>', alarm, 0], 0.9, 0],
      },
    });
    map.addLayer({
      id: 'light-core', type: 'circle', source: 'lights',
      paint: {
        'circle-color': statusColor,
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, ['case', sel, 3.2, 1.8], 17, ['case', sel, 7, 5], 19, ['case', sel, 10, 8]],
        'circle-stroke-width': ['case', sel, 2, ['>', alarm, 0], 1, 0],
        'circle-stroke-color': ['case', sel, '#ffffff', '#111a26'],
      },
    });
    map.addLayer({
      id: 'cab-pulse', type: 'circle', source: 'cabinets',
      paint: {
        'circle-color': 'rgba(0,0,0,0)',
        'circle-radius': 16,
        'circle-stroke-width': ['case', ['>', ['coalesce', ['feature-state', 'alarm'], 0], 0], 3, 0],
        'circle-stroke-color': ['match', ['coalesce', ['feature-state', 'alarm'], 0], 3, SEVERITY.critical.color, 2, SEVERITY.major.color, SEVERITY.minor.color],
      },
    });
    map.addLayer({
      id: 'cabinet-pt', type: 'circle', source: 'cabinets',
      paint: {
        'circle-color': ['case', ['boolean', ['feature-state', 'down'], false], '#ff3b3b', '#1f9aa6'],
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 4, 18, 10],
        'circle-stroke-width': ['case', ['boolean', ['feature-state', 'selected'], false], 3.5, 2],
        'circle-stroke-color': ['case', ['boolean', ['feature-state', 'selected'], false], '#ffffff', '#e8f7f8'],
      },
    });
    map.addLayer({
      id: 'cabinet-label', type: 'symbol', source: 'cabinets', minzoom: 15,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-offset': [0, 1.3] },
      paint: { 'text-color': '#bfeef2', 'text-halo-color': '#0b1320', 'text-halo-width': 1.5 },
    });
    map.addLayer({
      id: 'tech-route', type: 'line', source: 'tech-routes',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['get', 'color'], 'line-width': 4, 'line-opacity': 0.85, 'line-dasharray': [1, 1.2] },
    });
    map.addLayer({
      id: 'tech-stop', type: 'symbol', source: 'tech-routes', filter: ['==', ['geometry-type'], 'Point'],
      layout: { 'text-field': ['get', 'n'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-allow-overlap': true },
      paint: { 'text-color': '#0b1320', 'text-halo-color': ['get', 'color'], 'text-halo-width': 6 },
    });
    map.addLayer({
      id: 'draw-fill', type: 'fill', source: 'draw', filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': '#7fd1ff', 'fill-opacity': 0.15 },
    });
    map.addLayer({
      id: 'draw-line', type: 'line', source: 'draw', filter: ['!=', ['geometry-type'], 'Point'],
      paint: { 'line-color': '#7fd1ff', 'line-width': 2, 'line-dasharray': [2, 1] },
    });
    map.addLayer({
      id: 'draw-pt', type: 'circle', source: 'draw', filter: ['==', ['geometry-type'], 'Point'],
      paint: { 'circle-color': ['coalesce', ['get', 'color'], '#7fd1ff'], 'circle-radius': ['coalesce', ['get', 'r'], 4], 'circle-stroke-color': '#fff', 'circle-stroke-width': 1 },
    });

    this.techMarkers = new Map();
    this.wireClicks();
    this.pushAll();
    this.animate();
  }

  // ---------- data ----------
  lightsGeoJSON() {
    return fc(this.e.lights.map((l) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: l.coord }, properties: { id: l.id } })));
  }
  polesGeoJSON() {
    const s = 0.0000045;
    return fc(
      this.e.lights.map((l) => {
        const [x, y] = l.coord;
        return { type: 'Feature', properties: { id: l.id, h: l.poleHeight }, geometry: { type: 'Polygon', coordinates: [[[x - s, y - s], [x + s, y - s], [x + s, y + s], [x - s, y + s], [x - s, y - s]]] } };
      }),
    );
  }
  cabinetsGeoJSON() {
    return fc(this.e.cabinets.map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c.coord }, properties: { id: c.id, name: c.name } })));
  }
  zonesGeoJSON() {
    return fc(
      this.e.zones.map((z) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: z.labelCoord || this.e.zoneCenter(z.id) },
        properties: { name: z.name },
      })),
    );
  }
  refreshTopology() {
    this.map.getSource('lights').setData(this.lightsGeoJSON());
    this.map.getSource('poles').setData(this.polesGeoJSON());
    this.pushAll();
  }
  pushAll() {
    for (const l of this.e.lights) this.pushLight(l);
    this.pushCabinets();
  }
  pushLight(l) {
    const st = { level: l.m?.status === 'offline' ? 0 : Math.round(l.m?.level ?? 0), status: l.m?.status ?? 'off', alarm: l.alarmRank || 0, selected: this.selected.has(l.id) };
    this.map.setFeatureState({ source: 'lights', id: l.id }, st);
    this.map.setFeatureState({ source: 'poles', id: l.id }, st);
  }
  pushChanges() {
    for (const l of this.e.drainChanges()) this.pushLight(l);
    this.pushCabinets();
  }
  pushCabinets() {
    const rank = new Map();
    for (const a of this.e.alarms.values()) {
      if (a.assetKind !== 'cabinet') continue;
      rank.set(a.assetId, Math.max(rank.get(a.assetId) || 0, SEVERITY[a.sev].rank));
    }
    for (const c of this.e.cabinets) {
      this.map.setFeatureState({ source: 'cabinets', id: c.id }, { alarm: rank.get(c.id) || 0, down: c.fault === 'phase_loss', selected: this.selectedCabinet === c.id });
    }
  }
  setSelection(ids, cabinetId = null) {
    const prev = this.selected;
    this.selected = new Set(ids);
    for (const id of prev) if (!this.selected.has(id)) {
      const l = this.e.byId.get(id);
      if (l) this.pushLight(l);
    }
    for (const id of this.selected) {
      const l = this.e.byId.get(id);
      if (l) this.pushLight(l);
    }
    this.selectedCabinet = cabinetId;
    this.pushCabinets();
  }

  // pulsing rings for alarms
  animate() {
    let last = 0;
    const frame = (ts) => {
      if (ts - last > 70) {
        last = ts;
        const p = (Math.sin(ts / 260) + 1) / 2;
        const z = this.map.getZoom();
        const base = z < 15 ? 5 : z < 17 ? 9 : 14;
        this.map.setPaintProperty('alarm-pulse', 'circle-radius', base + p * base * 0.9);
        this.map.setPaintProperty('alarm-pulse', 'circle-stroke-opacity', 0.25 + (1 - p) * 0.75);
        this.map.setPaintProperty('cab-pulse', 'circle-radius', base * 1.4 + p * base * 1.2);
        this.map.setPaintProperty('cab-pulse', 'circle-stroke-opacity', 0.3 + (1 - p) * 0.7);
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // ---------- modes ----------
  set3d(on) {
    this.is3d = on;
    const vis = on ? 'visible' : 'none';
    this.map.setLayoutProperty('bldg-3d', 'visibility', vis);
    this.map.setLayoutProperty('poles-3d', 'visibility', vis);
    this.map.easeTo({ pitch: on ? 60 : 0, bearing: on ? -25 : 0, duration: 900 });
  }
  setAdmin(on) {
    for (const id of ['admin-commune', 'admin-province', 'admin-country', 'admin-labels']) this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  }

  // ---------- technicians ----------
  renderTechs(focusTechId = null) {
    for (const t of this.e.techs) {
      let mk = this.techMarkers.get(t.id);
      if (!mk) {
        const el = document.createElement('div');
        el.className = 'tech-marker';
        el.style.setProperty('--c', t.color);
        el.title = t.name;
        el.textContent = t.name.split(' ').pop()[0];
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.handlers.tech?.(t.id);
        });
        mk = new maplibregl.Marker({ element: el }).setLngLat(t.pos).addTo(this.map);
        this.techMarkers.set(t.id, mk);
      }
      mk.setLngLat(t.pos);
      mk.getElement().classList.toggle('moving', t.status === 'enroute');
    }
    const feats = [];
    for (const t of this.e.techs) {
      if (focusTechId !== null && t.id !== focusTechId) continue;
      if (t.trip) feats.push({ type: 'Feature', properties: { color: t.color }, geometry: { type: 'LineString', coordinates: t.trip.coords } });
      else if (t.plan && t.plan.legs.length && focusTechId !== null) {
        t.plan.legs.forEach((leg, i) => {
          feats.push({ type: 'Feature', properties: { color: t.color }, geometry: { type: 'LineString', coordinates: leg.coords } });
          feats.push({ type: 'Feature', properties: { color: t.color, n: String(i + 1) }, geometry: { type: 'Point', coordinates: leg.coords[leg.coords.length - 1] } });
        });
      }
    }
    this.map.getSource('tech-routes').setData(fc(feats));
  }

  // ---------- clicks & drawing ----------
  wireClicks() {
    const map = this.map;
    map.on('click', (ev) => {
      if (this.drawState) return this.drawClick(ev);
      const f = map.queryRenderedFeatures(ev.point, { layers: ['cabinet-pt', 'light-core', 'poles-3d'] })[0];
      if (!f) return this.handlers.empty?.();
      if (f.layer.id === 'cabinet-pt') this.handlers.cabinet?.(f.properties.id);
      else this.handlers.light?.(f.properties.id);
    });
    map.on('dblclick', (ev) => {
      if (this.drawState && this.drawState.kind !== 'point') {
        ev.preventDefault();
        this.finishDraw();
      }
    });
    for (const id of ['light-core', 'cabinet-pt', 'poles-3d']) {
      map.on('mouseenter', id, () => !this.drawState && (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', id, () => !this.drawState && (map.getCanvas().style.cursor = ''));
    }
    document.addEventListener('keydown', (e) => {
      if (!this.drawState) return;
      if (e.key === 'Escape') this.cancelDraw();
      if (e.key === 'Enter') this.finishDraw();
    });
  }
  startDraw(kind, onDone, onChange) {
    this.drawState = { kind, coords: [], onDone, onChange };
    this.map.doubleClickZoom.disable();
    this.map.getCanvas().style.cursor = 'crosshair';
  }
  drawClick(ev) {
    const c = [ev.lngLat.lng, ev.lngLat.lat];
    const d = this.drawState;
    if (d.kind === 'point') {
      d.coords = [c];
      this.finishDraw();
      return;
    }
    d.coords.push(c);
    this.renderDraft();
    d.onChange?.(d.coords);
  }
  renderDraft(extra = []) {
    const d = this.drawState;
    const feats = d ? d.coords.map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } })) : [];
    if (d && d.coords.length > 1) {
      const coords = d.kind === 'polygon' ? [...d.coords, d.coords[0]] : d.coords;
      feats.push({ type: 'Feature', properties: {}, geometry: d.kind === 'polygon' && d.coords.length > 2 ? { type: 'Polygon', coordinates: [coords] } : { type: 'LineString', coordinates: coords } });
    }
    this.map.getSource('draw').setData(fc([...feats, ...extra]));
  }
  showPreview(points) {
    this.renderDraft(points.map((c) => ({ type: 'Feature', properties: { color: '#9be15d', r: 5 }, geometry: { type: 'Point', coordinates: c } })));
  }
  finishDraw() {
    const d = this.drawState;
    if (!d) return;
    const pts = d.coords.filter((c, i, a) => i === 0 || Math.hypot(c[0] - a[i - 1][0], c[1] - a[i - 1][1]) > 1e-9);
    this.drawState = null;
    this.map.getCanvas().style.cursor = '';
    setTimeout(() => this.map.doubleClickZoom.enable(), 300);
    d.onDone?.(pts);
  }
  cancelDraw() {
    this.drawState = null;
    this.map.getCanvas().style.cursor = '';
    this.map.getSource('draw').setData(fc([]));
    setTimeout(() => this.map.doubleClickZoom.enable(), 300);
    this.handlers.drawCancel?.();
  }
  clearDraw() {
    this.map.getSource('draw').setData(fc([]));
  }
  fitScope(lights, extra = []) {
    const pts = [...lights.map((l) => l.coord), ...extra];
    if (!pts.length) return;
    if (pts.length === 1) return this.map.flyTo({ center: pts[0], zoom: Math.max(this.map.getZoom(), 17.5), speed: 1.4 });
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    this.map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 60, maxZoom: 17.5, duration: 800 });
  }
}

export function pointInPolygon([x, y], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
