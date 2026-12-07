import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

maplibregl.setWorkerUrl(workerUrl);

export { maplibregl };

export const STYLES = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  street: 'https://tiles.openfreemap.org/styles/liberty',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};

export function createMap(container, options = {}) {
  const map = new maplibregl.Map({
    container,
    style: STYLES.light,
    attributionControl: { compact: true },
    ...options,
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
  return map;
}

// Resolves once the map has rendered everything for the current view.
export const whenIdle = (map) => new Promise((resolve) => map.once('idle', resolve));

// Metres between two lon/lat points (equirectangular, fine at city scale).
export function distanceM([lon1, lat1], [lon2, lat2]) {
  const R = 6371008.8;
  const x = ((lon2 - lon1) * Math.PI) / 180 * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  const y = ((lat2 - lat1) * Math.PI) / 180;
  return Math.hypot(x, y) * R;
}
