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

export const ROAD = {
  primary: { label: 'Trục chính', spacing: 30, led: 120, legacy: 250, rank: 0, pole: 10 },
  trunk: { label: 'Trục chính', spacing: 30, led: 150, legacy: 250, rank: 0, pole: 12 },
  secondary: { label: 'Đường liên khu vực', spacing: 30, led: 120, legacy: 250, rank: 1, pole: 10 },
  tertiary: { label: 'Đường khu vực', spacing: 32, led: 90, legacy: 150, rank: 2, pole: 9 },
  minor: { label: 'Phố nội bộ', spacing: 36, led: 60, legacy: 100, rank: 3, pole: 8 },
  service: { label: 'Đường nội bộ', spacing: 36, led: 60, legacy: 100, rank: 4, pole: 8 },
};

export const LUMINAIRES = {
  60: 'LED 60 W · 7.800 lm',
  90: 'LED 90 W · 11.700 lm',
  120: 'LED 120 W · 15.600 lm',
  150: 'LED 150 W · 19.500 lm',
};

const lines = (geom) =>
  geom.type === 'LineString' ? [geom.coordinates] : geom.type === 'MultiLineString' ? geom.coordinates : [];

const daysAgo = (n) => {
  const d = new Date(2026, 11, 12);
  d.setDate(d.getDate() - n);
  return d;
};

const HISTORY_NOTES = [
  ['Bảo dưỡng định kỳ', 'Vệ sinh chóa đèn, kiểm tra đầu nối: đạt'],
  ['Bảo dưỡng định kỳ', 'Đo cách điện, siết lại cáp nguồn trong cột'],
  ['Sửa chữa', 'Thay driver LED do hỏng sau giông sét'],
  ['Sửa chữa', 'Thay bộ điều khiển Zhaga, cập nhật firmware'],
  ['Thay thế', 'Thay bóng sodium 150 W'],
  ['Kiểm tra', 'Kiểm tra sau phản ánh của người dân: đèn chập chờn, đã xử lý tiếp xúc'],
];

// Builds street lights, cabinets, routes and zones from the vector-tile roads loaded in the map.
export function buildNetwork(map, site) {
  const bbox = site.bbox;
  const raw = map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' });
  const inBox = ([x, y]) => x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3];
  const segments = [];
  for (const f of raw) {
    const cls = f.properties.class;
    if (!ROAD[cls] || f.properties.brunnel === 'tunnel') continue;
    for (const line of lines(f.geometry)) if (line.length > 1) segments.push({ cls, line });
  }
  segments.sort((a, b) => ROAD[a.cls].rank - ROAD[b.cls].rank || a.line[0][0] - b.line[0][0] || a.line[0][1] - b.line[0][1]);

  // Index of named roads, used to give each light its route (tuyến) name.
  const NCELL = 0.0004;
  const named = new Map();
  for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation_name' })) {
    const name = f.properties['name:vi'] || f.properties.name || f.properties['name:latin'];
    if (!name) continue;
    for (const line of lines(f.geometry)) {
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1];
        const b = line[i];
        const n = Math.max(1, Math.ceil(distanceM(a, b) / 8));
        for (let k = 0; k <= n; k++) {
          const p = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
          const key = `${Math.floor(p[0] / NCELL)}:${Math.floor(p[1] / NCELL)}`;
          if (!named.has(key)) named.set(key, []);
          named.get(key).push({ p, name });
        }
      }
    }
  }
  const nearestName = (p) => {
    const cx = Math.floor(p[0] / NCELL);
    const cy = Math.floor(p[1] / NCELL);
    let best = null;
    let bd = 28;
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

  // Place points every `spacing` metres, skipping spots too close to an existing light.
  const CELL = 0.00016;
  const grid = new Map();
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
          const k = `${Math.floor(p[0] / CELL)}:${Math.floor(p[1] / CELL)}`;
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

  // Zones = wards/communes. OSM ward labels sit near the ward centre, so the nearest label
  // approximates the ward a light belongs to. Falls back to quadrants when labels are missing.
  const pad = 0.006;
  const wardLabels = [];
  for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'place' })) {
    if (!['suburb', 'town', 'city', 'quarter'].includes(f.properties.class) || f.geometry.type !== 'Point') continue;
    if (f.properties.class === 'quarter' && !/^(phường|xã)/i.test(f.properties.name || '')) continue;
    const [x, y] = f.geometry.coordinates;
    if (x < bbox[0] - pad || x > bbox[2] + pad || y < bbox[1] - pad || y > bbox[3] + pad) continue;
    const name = (f.properties['name:vi'] || f.properties.name || '').trim();
    if (!name || wardLabels.some((w) => w.name === name)) continue;
    if (f.properties.class === 'city' && wardLabels.length) continue;
    wardLabels.push({ name, coord: [x, y], cls: f.properties.class });
  }
  let zoneOf;
  let zones;
  const useWards = wardLabels.filter((w) => w.cls !== 'city').length >= 2;
  if (useWards) {
    const wl = wardLabels.filter((w) => w.cls !== 'city');
    zones = wl.map((w, i) => ({
      id: i,
      name: /^(phường|xã)/i.test(w.name) ? w.name : `${w.cls === 'town' ? 'Xã' : 'Phường'} ${w.name}`,
      labelCoord: w.coord,
      gatewayDown: false,
    }));
    zoneOf = (p) => wl.reduce((best, w, i) => (distanceM(p, w.coord) < distanceM(p, wl[best].coord) ? i : best), 0);
  } else {
    const midX = (bbox[0] + bbox[2]) / 2;
    const midY = (bbox[1] + bbox[3]) / 2;
    zoneOf = ([x, y]) => (y >= midY ? (x < midX ? 0 : 1) : x < midX ? 2 : 3);
    zones = site.zones.map((name, i) => ({ id: i, name, gatewayDown: false }));
  }

  // Cabinets: ~380 m cells, merging very small groups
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

  const rand = rng(20261207 + site.prefix.length);
  const cabs = cabinets.map((c, i) => {
    const anchor = c.members.reduce((best, m) => (distanceM(m.coord, c.coord) < distanceM(best.coord, c.coord) ? m : best));
    const coord = [anchor.coord[0] + 0.00008, anchor.coord[1] + 0.00006];
    return {
      id: i,
      kind: 'cabinet',
      code: `${site.prefix}-T${String(i + 1).padStart(2, '0')}`,
      name: `Tủ T${String(i + 1).padStart(2, '0')}`,
      coord,
      zone: zoneOf(coord),
      members: c.members,
      phaseV: [230, 229, 231],
      vOffset: 0,
      fault: null, // phase_loss | door | comm
      door: 'closed',
      controller: 'Bộ điều khiển tủ (segment controller) · 4G/Ethernet',
      meter: 'Công tơ điện tử 3 pha · Modbus',
      installDate: daysAgo(900 + Math.floor(rand() * 900)),
    };
  });

  const lights = [];
  for (const cab of cabs) {
    for (const p of cab.members) {
      const road = ROAD[p.cls];
      const smart = rand() < 0.78;
      const r = rand();
      const sensors = [];
      if (smart && r < 0.18) sensors.push('motion');
      if (smart && r > 0.94) sensors.push('air');
      if (smart && rand() < 0.35) sensors.push('tilt');
      const routeName = nearestName(p.coord) || `Phố nội bộ ${cab.name}`;
      const install = 200 + Math.floor(rand() * 2400);
      const light = {
        id: -1,
        kind: 'light',
        coord: p.coord,
        cls: p.cls,
        roadLabel: road.label,
        routeName,
        route: -1,
        zone: zoneOf(p.coord),
        cabinet: cab.id,
        phase: Math.floor(rand() * 3),
        smart,
        nominal: smart ? road.led : road.legacy,
        legacyW: road.legacy,
        ledW: road.led,
        luminaire: smart ? LUMINAIRES[road.led] || `LED ${road.led} W` : `Sodium cao áp ${road.legacy} W`,
        cct: smart ? (p.cls === 'minor' ? '3000 K' : '4000 K') : '2000 K',
        controller: smart ? (rand() < 0.6 ? 'Zhaga D4i · NB-IoT' : 'NEMA 7 chân · LoRaWAN') : 'Không (bật/tắt theo tủ)',
        firmware: smart ? `v2.${Math.floor(rand() * 4) + 3}.${Math.floor(rand() * 9)}` : '—',
        sensors,
        poleHeight: road.pole,
        poleMaterial: rand() < 0.8 ? 'Thép mạ kẽm' : 'Bê tông ly tâm',
        installDate: daysAgo(install),
        warrantyEnd: daysAgo(install - 365 * 5),
        burnHours: Math.round((install * 11.6 * (0.85 + rand() * 0.2)) / 10) * 10,
        history: [],
        fault: null,
        override: null,
        dayOnMinutes: 0,
        motionUntil: 0,
        tilt: 0.2 + rand() * 0.6,
        vOffset: 0,
      };
      // seeded maintenance history
      const nHist = rand() < 0.45 ? 1 + Math.floor(rand() * 3) : 0;
      for (let k = 0; k < nHist; k++) {
        const [kind, note] = HISTORY_NOTES[Math.floor(rand() * HISTORY_NOTES.length)];
        if (kind === 'Thay thế' && smart) continue;
        light.history.push({ date: daysAgo(Math.floor(rand() * Math.min(install, 900))), kind, note, team: site.teams[Math.floor(rand() * 2)] });
      }
      light.history.sort((a, b) => b.date - a.date);
      light.lastMaint = light.history.find((h) => h.kind === 'Bảo dưỡng định kỳ')?.date || light.installDate;
      lights.push(light);
    }
    delete cab.members;
  }
  lights.sort((a, b) => b.coord[1] - a.coord[1] || a.coord[0] - b.coord[0]);
  lights.forEach((l, i) => {
    l.id = i;
    l.code = `${site.prefix}-${String(i + 1).padStart(4, '0')}`;
  });

  // keep only zones that received lights, renumbered
  const used = [...new Set([...lights.map((l) => l.zone), ...cabs.map((c) => c.zone)])].sort((a, b) => a - b);
  const remap = new Map(used.map((z, i) => [z, i]));
  zones = used.map((z, i) => ({ ...zones[z], id: i }));
  lights.forEach((l) => (l.zone = remap.get(l.zone)));
  cabs.forEach((c) => (c.zone = remap.get(c.zone) ?? 0));
  const zoneOfMapped = (p) => remap.get(zoneOf(p)) ?? 0;
  const routes = buildRoutes(lights);
  return { lights, cabinets: cabs, zones, routes, rand, zoneOf: zoneOfMapped, wardBased: useWards };
}

export function buildRoutes(lights) {
  const byName = new Map();
  for (const l of lights) {
    if (!byName.has(l.routeName)) byName.set(l.routeName, { id: byName.size, name: l.routeName, vOffset: 0 });
    l.route = byName.get(l.routeName).id;
  }
  return [...byName.values()];
}

function centroid(members) {
  const n = members.length;
  return [members.reduce((s, m) => s + m.coord[0], 0) / n, members.reduce((s, m) => s + m.coord[1], 0) / n];
}
