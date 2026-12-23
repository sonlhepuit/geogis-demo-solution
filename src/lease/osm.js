// Real surroundings from OpenStreetMap: buildings (with heights) and streets around the site, read from
// the OpenFreeMap vector tiles the rest of the site already uses (OpenMapTiles schema). A tiny Mapbox
// Vector Tile decoder keeps three.js free of a second map engine.
// Output is in plan metres (the drawing's own axes), ready for the 3D scene and the sun/shade maths.

const TILEJSON = 'https://tiles.openfreemap.org/planet';
const Z = 14;
const R = 6378137;
const RAD = Math.PI / 180;

// ---------------------------------------------------------------- protobuf + MVT
function reader(buf) {
  let pos = 0;
  const varint = () => {
    let r = 0;
    let s = 0;
    let b;
    do {
      b = buf[pos++];
      r += (b & 0x7f) * 2 ** s;
      s += 7;
    } while (b & 0x80);
    return r;
  };
  return {
    get pos() {
      return pos;
    },
    set pos(v) {
      pos = v;
    },
    varint,
    bytes() {
      const n = varint();
      const out = buf.subarray(pos, pos + n);
      pos += n;
      return out;
    },
    skip(wire) {
      if (wire === 0) varint();
      else if (wire === 1) pos += 8;
      else if (wire === 2) pos += varint();
      else if (wire === 5) pos += 4;
      else throw new Error(`wire type ${wire}`);
    },
  };
}
const td = new TextDecoder();
const zz = (n) => (n % 2 === 1 ? -(n + 1) / 2 : n / 2);

function decodeValue(buf) {
  const r = reader(buf);
  let v = null;
  while (r.pos < buf.length) {
    const tag = r.varint();
    const f = tag >> 3;
    const w = tag & 7;
    if (f === 1) v = td.decode(r.bytes());
    else if (f === 2) {
      v = new DataView(buf.buffer, buf.byteOffset + r.pos, 4).getFloat32(0, true);
      r.pos += 4;
    } else if (f === 3) {
      v = new DataView(buf.buffer, buf.byteOffset + r.pos, 8).getFloat64(0, true);
      r.pos += 8;
    }
    else if (f === 4 || f === 5) v = r.varint();
    else if (f === 6) v = zz(r.varint());
    else if (f === 7) v = !!r.varint();
    else r.skip(w);
  }
  return v;
}

// -> { layerName: { extent, features: [{ type, props, rings: [[[x,y],...]] }] } } for the wanted layers
export function decodeTile(buf, wanted) {
  const out = {};
  const r = reader(buf);
  while (r.pos < buf.length) {
    const tag = r.varint();
    if (tag >> 3 !== 3 || (tag & 7) !== 2) {
      r.skip(tag & 7);
      continue;
    }
    const lb = r.bytes();
    const lr = reader(lb);
    let name = '';
    let extent = 4096;
    const keys = [];
    const values = [];
    const feats = [];
    while (lr.pos < lb.length) {
      const t = lr.varint();
      const f = t >> 3;
      if (f === 1) name = td.decode(lr.bytes());
      else if (f === 2) feats.push(lr.bytes());
      else if (f === 3) keys.push(td.decode(lr.bytes()));
      else if (f === 4) values.push(decodeValue(lr.bytes()));
      else if (f === 5) extent = lr.varint();
      else lr.skip(t & 7);
    }
    if (!wanted.includes(name)) continue;
    const features = [];
    for (const fb of feats) {
      const fr = reader(fb);
      let type = 0;
      let tags = [];
      let geom = [];
      while (fr.pos < fb.length) {
        const t = fr.varint();
        const f = t >> 3;
        if (f === 2 || f === 4) {
          const b = fr.bytes();
          const pr = reader(b);
          const arr = [];
          while (pr.pos < b.length) arr.push(pr.varint());
          if (f === 2) tags = arr;
          else geom = arr;
        } else if (f === 3) type = fr.varint();
        else fr.skip(t & 7);
      }
      const props = {};
      for (let i = 0; i + 1 < tags.length; i += 2) props[keys[tags[i]]] = values[tags[i + 1]];
      const rings = [];
      let x = 0;
      let y = 0;
      let ring = null;
      for (let i = 0; i < geom.length; ) {
        const cmd = geom[i] & 7;
        const count = geom[i] >> 3;
        i++;
        if (cmd === 7) {
          if (ring) ring.closed = true;
          continue;
        }
        for (let k = 0; k < count; k++) {
          x += zz(geom[i++]);
          y += zz(geom[i++]);
          if (cmd === 1) {
            ring = [];
            rings.push(ring);
          }
          ring.push([x, y]);
        }
      }
      features.push({ type, props, rings });
    }
    out[name] = { extent, features };
  }
  return out;
}

// ---------------------------------------------------------------- tiles around the site
const lon2tile = (lon, z) => ((lon + 180) / 360) * 2 ** z;
const lat2tile = (lat, z) => ((1 - Math.log(Math.tan(lat * RAD) + 1 / Math.cos(lat * RAD)) / Math.PI) / 2) * 2 ** z;
const tile2lon = (x, z) => (x / 2 ** z) * 360 - 180;
const tile2lat = (y, z) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / RAD;

const ringArea = (r) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return a / 2;
};

const ROAD_W = { motorway: 22, trunk: 20, primary: 16, secondary: 13, tertiary: 10, minor: 7, service: 4.5, track: 3, path: 2 };

// Lon/lat -> plan metres. The site point is the plan centre; plan.north is the drawing bearing of true north.
export function makeProjector(site, plan) {
  const N = (plan.north || 0) * RAD;
  const cx = plan.bbox.cx;
  const cy = plan.bbox.cy;
  const kx = Math.cos(site.lat * RAD) * R * RAD;
  const ky = R * RAD;
  return ([lon, lat]) => {
    const e = (lon - site.lon) * kx;
    const n = (lat - site.lat) * ky;
    return [cx + e * Math.cos(N) + n * Math.sin(N), cy - e * Math.sin(N) + n * Math.cos(N)];
  };
}

let tileUrl = null;
async function tileTemplate() {
  if (!tileUrl) tileUrl = (await (await fetch(TILEJSON)).json()).tiles[0];
  return tileUrl;
}

// Buildings and streets within `radius` metres of the site, in plan coordinates.
// Buildings that touch the site (the plan footprint plus `clear` metres) are dropped: our tower replaces them.
export async function loadContext(site, plan, { radius = 380, clear = 8, signal } = {}) {
  const tpl = await tileTemplate();
  const dLat = radius / (R * RAD);
  const dLon = radius / (Math.cos(site.lat * RAD) * R * RAD);
  const x0 = Math.floor(lon2tile(site.lon - dLon, Z));
  const x1 = Math.floor(lon2tile(site.lon + dLon, Z));
  const y0 = Math.floor(lat2tile(site.lat + dLat, Z));
  const y1 = Math.floor(lat2tile(site.lat - dLat, Z));
  const jobs = [];
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++)
      jobs.push(
        fetch(tpl.replace('{z}', Z).replace('{x}', x).replace('{y}', y), { signal })
          .then((r) => (r.ok ? r.arrayBuffer() : null))
          .then((b) => (b ? { x, y, layers: decodeTile(new Uint8Array(b), ['building', 'transportation']) } : null)),
      );
  const tiles = (await Promise.all(jobs)).filter(Boolean);
  const P = makeProjector(site, plan);
  const bb = plan.bbox;
  const nearSite = (p) => p[0] > bb.minX - clear && p[0] < bb.maxX + clear && p[1] > bb.minY - clear && p[1] < bb.maxY + clear;
  const within = (p) => Math.hypot(p[0] - bb.cx, p[1] - bb.cy) < radius;
  const buildings = [];
  const roads = [];
  const seen = new Set();
  for (const t of tiles) {
    const toPlan = (ext) => ([gx, gy]) => P([tile2lon(t.x + gx / ext, Z), tile2lat(t.y + gy / ext, Z)]);
    const B = t.layers.building;
    if (B) {
      const f2p = toPlan(B.extent);
      for (const f of B.features) {
        if (f.type !== 3 || f.props.hide_3d) continue;
        for (const ring of f.rings) {
          if (ring.length < 3 || ringArea(ring) <= 0) continue; // exterior rings only (positive area, clockwise in tile space)
          // tiles overlap in their buffer: skip parts entirely outside this tile
          const inTile = ring.some(([gx, gy]) => gx >= 0 && gy >= 0 && gx <= B.extent && gy <= B.extent);
          if (!inTile) continue;
          const poly = ring.map(f2p);
          const c = poly.reduce((s, p) => [s[0] + p[0] / poly.length, s[1] + p[1] / poly.length], [0, 0]);
          if (!within(c) || poly.some(nearSite) || nearSite(c)) continue;
          const key = `${Math.round(c[0] * 2)}:${Math.round(c[1] * 2)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const h = Number(f.props.render_height) || 9;
          const minH = Number(f.props.render_min_height) || 0;
          buildings.push({ poly, h: Math.max(3, Math.min(320, h)), minH: Math.max(0, Math.min(h - 1, minH)) });
        }
      }
    }
    const T = t.layers.transportation;
    if (T) {
      const f2p = toPlan(T.extent);
      for (const f of T.features) {
        if (f.type !== 2) continue;
        const w = ROAD_W[f.props.class];
        if (!w || f.props.brunnel === 'tunnel') continue;
        for (const line of f.rings) {
          const pts = line.map(f2p);
          if (pts.some(within)) roads.push({ pts, w, cls: f.props.class });
        }
      }
    }
  }
  return { buildings, roads, tiles: tiles.length, radius };
}
