import { distanceM } from '../shared/map.js';

// Seeded RNG so the same streets give the same network on every visit.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ROAD = {
  primary: { label: 'Trục chính', spacing: 30, led: 120, legacy: 250, rank: 0 },
  trunk: { label: 'Trục chính', spacing: 30, led: 120, legacy: 250, rank: 0 },
  secondary: { label: 'Đường liên khu vực', spacing: 30, led: 120, legacy: 250, rank: 1 },
  tertiary: { label: 'Đường khu vực', spacing: 32, led: 90, legacy: 150, rank: 2 },
  minor: { label: 'Phố nội bộ', spacing: 36, led: 60, legacy: 100, rank: 3 },
};

const lines = (geom) =>
  geom.type === 'LineString' ? [geom.coordinates] : geom.type === 'MultiLineString' ? geom.coordinates : [];

// Builds street lights along the vector-tile road network currently loaded in the map.
export function buildNetwork(map, bbox) {
  const raw = map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' });
  const inBox = ([x, y]) => x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3];
  const segments = [];
  for (const f of raw) {
    const cls = f.properties.class;
    if (!ROAD[cls] || f.properties.brunnel === 'tunnel') continue;
    for (const line of lines(f.geometry)) if (line.length > 1) segments.push({ cls, line });
  }
  segments.sort(
    (a, b) => ROAD[a.cls].rank - ROAD[b.cls].rank || a.line[0][0] - b.line[0][0] || a.line[0][1] - b.line[0][1],
  );

  // Place points every `spacing` metres, skipping spots too close to an existing light.
  const CELL = 0.00016; // ~17 m
  const grid = new Map();
  const key = (x, y) => `${Math.floor(x / CELL)}:${Math.floor(y / CELL)}`;
  const tooClose = (p, minD) => {
    const cx = Math.floor(p[0] / CELL);
    const cy = Math.floor(p[1] / CELL);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const arr = grid.get(`${cx + dx}:${cy + dy}`);
        if (arr && arr.some((q) => distanceM(p, q.coord) < minD)) return true;
      }
    return false;
  };
  const points = [];
  for (const { cls, line } of segments) {
    const spacing = ROAD[cls].spacing;
    let carry = spacing / 2;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1];
      const b = line[i];
      const len = distanceM(a, b);
      let d = carry;
      while (d <= len) {
        const t = d / len;
        const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        if (inBox(p) && !tooClose(p, spacing * 0.6)) {
          const pt = { coord: p, cls };
          points.push(pt);
          const k = key(p[0], p[1]);
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(pt);
        }
        d += spacing;
      }
      carry = d - len;
    }
    if (points.length > 1600) break;
  }
  points.sort((a, b) => b.coord[1] - a.coord[1] || a.coord[0] - b.coord[0]);

  // Group lights into control cabinets by ~380 m cells, merging very small groups.
  const CAB = 0.0036;
  const groups = new Map();
  for (const p of points) {
    const k = `${Math.floor((p.coord[0] - bbox[0]) / CAB)}:${Math.floor((p.coord[1] - bbox[1]) / CAB)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  let cabinets = [...groups.values()].map((members) => ({ members, coord: centroid(members) }));
  const small = cabinets.filter((c) => c.members.length < 12);
  cabinets = cabinets.filter((c) => c.members.length >= 12);
  for (const s of small) {
    const near = cabinets.reduce((best, c) => (distanceM(c.coord, s.coord) < distanceM(best.coord, s.coord) ? c : best), cabinets[0]);
    if (near) near.members.push(...s.members);
  }
  cabinets.sort((a, b) => b.coord[1] - a.coord[1] || a.coord[0] - b.coord[0]);

  const rand = rng(20261207);
  const PROFILE_MIX = ['smart', 'smart', 'fixed', 'adaptive', 'smart', 'fixed'];
  const cabs = cabinets.map((c, i) => {
    // place the cabinet on the member light closest to the centroid
    const anchor = c.members.reduce((best, m) => (distanceM(m.coord, c.coord) < distanceM(best.coord, c.coord) ? m : best));
    return {
      id: i,
      name: `Tủ T${String(i + 1).padStart(2, '0')}`,
      coord: [anchor.coord[0] + 0.00008, anchor.coord[1] + 0.00006],
      profile: PROFILE_MIX[i % PROFILE_MIX.length],
      members: c.members,
    };
  });

  const lights = [];
  for (const cab of cabs) {
    for (const p of cab.members) {
      const road = ROAD[p.cls];
      const smart = rand() < 0.72;
      lights.push({
        id: -1,
        coord: p.coord,
        cls: p.cls,
        roadLabel: road.label,
        cabinet: cab.id,
        smart,
        nominal: smart ? road.led : road.legacy,
        legacyW: road.legacy,
        ledW: road.led,
        typeLabel: smart ? `LED ${road.led} W + bộ điều khiển` : `Sodium ${road.legacy} W (chưa chuyển đổi)`,
        fault: null,
        override: null,
        dayOnMinutes: 0,
        last: '',
      });
    }
    delete cab.members;
  }
  lights.sort((a, b) => b.coord[1] - a.coord[1] || a.coord[0] - b.coord[0]);
  lights.forEach((l, i) => {
    l.id = i;
    l.code = `HK-${String(i + 1).padStart(4, '0')}`;
  });

  return {
    lights,
    cabinets: cabs,
    rand,
    lightsGeoJSON: {
      type: 'FeatureCollection',
      features: lights.map((l) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: l.coord }, properties: { id: l.id } })),
    },
    cabinetsGeoJSON: {
      type: 'FeatureCollection',
      features: cabs.map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c.coord }, properties: { id: c.id, name: c.name } })),
    },
  };
}

function centroid(members) {
  const n = members.length;
  return [members.reduce((s, m) => s + m.coord[0], 0) / n, members.reduce((s, m) => s + m.coord[1], 0) / n];
}
