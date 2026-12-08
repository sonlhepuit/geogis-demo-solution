// Small road router built from the vector-tile road network: snap vertices, Dijkstra, and a
// nearest-neighbour + 2-opt tour for technicians with several jobs. Demo-grade, not navigation.
import { distanceM } from '../shared/map.js';

const ROUTABLE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'track', 'path']);
const SNAP = 2e-5; // ~2 m

export function buildRouter(map, bbox, pad = 0.004) {
  const nodes = []; // [lon, lat]
  const adj = []; // array of [neighbour, metres]
  const index = new Map();
  const box = [bbox[0] - pad, bbox[1] - pad, bbox[2] + pad, bbox[3] + pad];
  const key = (p) => `${Math.round(p[0] / SNAP)}:${Math.round(p[1] / SNAP)}`;
  const node = (p) => {
    const k = key(p);
    let id = index.get(k);
    if (id === undefined) {
      id = nodes.length;
      nodes.push(p);
      adj.push([]);
      index.set(k, id);
    }
    return id;
  };
  const edge = (a, b) => {
    if (a === b) return;
    const d = distanceM(nodes[a], nodes[b]);
    if (!adj[a].some((e) => e[0] === b)) adj[a].push([b, d]);
    if (!adj[b].some((e) => e[0] === a)) adj[b].push([a, d]);
  };
  for (const f of map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' })) {
    if (!ROUTABLE.has(f.properties.class)) continue;
    const g = f.geometry;
    const parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const line of parts) {
      let prev = null;
      for (const p of line) {
        const inside = p[0] >= box[0] && p[0] <= box[2] && p[1] >= box[1] && p[1] <= box[3];
        if (!inside) {
          prev = null;
          continue;
        }
        const id = node(p);
        if (prev !== null) edge(prev, id);
        prev = id;
      }
    }
  }
  // Join dangling ends left by tile clipping to a close node.
  const CELL = 1e-4;
  const grid = new Map();
  nodes.forEach((p, i) => {
    const k = `${Math.floor(p[0] / CELL)}:${Math.floor(p[1] / CELL)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  });
  const near = (p, maxD, exclude = -1) => {
    const cx = Math.floor(p[0] / CELL);
    const cy = Math.floor(p[1] / CELL);
    let best = -1;
    let bd = maxD;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const i of grid.get(`${cx + dx}:${cy + dy}`) || []) {
          if (i === exclude) continue;
          const d = distanceM(p, nodes[i]);
          if (d < bd) {
            bd = d;
            best = i;
          }
        }
    return best;
  };
  // Tile clipping leaves dangling ends in the middle of the neighbouring tile's copy of the
  // same road. Join each dangling end to the closest point on any nearby edge (splitting it).
  const ECELL = 2e-4;
  const egrid = new Map();
  const edgeKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const seen = new Set();
  adj.forEach((list, a) => {
    for (const [b] of list) {
      const k = edgeKey(a, b);
      if (seen.has(k)) continue;
      seen.add(k);
      const pa = nodes[a];
      const pb = nodes[b];
      const x0 = Math.floor(Math.min(pa[0], pb[0]) / ECELL);
      const x1 = Math.floor(Math.max(pa[0], pb[0]) / ECELL);
      const y0 = Math.floor(Math.min(pa[1], pb[1]) / ECELL);
      const y1 = Math.floor(Math.max(pa[1], pb[1]) / ECELL);
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++) {
          const gk = `${x}:${y}`;
          if (!egrid.has(gk)) egrid.set(gk, []);
          egrid.get(gk).push([a, b]);
        }
    }
  });
  const kx = Math.cos(((bbox[1] + bbox[3]) / 2) * (Math.PI / 180));
  const project = (p, a, b) => {
    const ax = a[0] * kx, ay = a[1], bx = b[0] * kx, by = b[1], px = p[0] * kx, py = p[1];
    const dx = bx - ax, dy = by - ay;
    const L = dx * dx + dy * dy || 1e-18;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L));
    return { t, q: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
  };
  const dangling = [];
  adj.forEach((list, i) => list.length === 1 && dangling.push(i));
  for (const i of dangling) {
    const p = nodes[i];
    const gx = Math.floor(p[0] / ECELL);
    const gy = Math.floor(p[1] / ECELL);
    let best = null;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const [a, b] of egrid.get(`${gx + dx}:${gy + dy}`) || []) {
          if (a === i || b === i || adj[i].some((e) => e[0] === a || e[0] === b)) continue;
          const { t, q } = project(p, nodes[a], nodes[b]);
          const d = distanceM(p, q);
          if (d < 10 && (!best || d < best.d)) best = { a, b, t, q, d };
        }
    if (!best) continue;
    if (best.t < 0.02) edge(i, best.a);
    else if (best.t > 0.98) edge(i, best.b);
    else {
      const m = node(best.q);
      edge(best.a, m);
      edge(m, best.b);
      edge(i, m);
    }
  }

  // Keep routing on the largest connected piece of the network.
  const comp = new Int32Array(nodes.length).fill(-1);
  const sizes = [];
  for (let s0 = 0; s0 < nodes.length; s0++) {
    if (comp[s0] !== -1) continue;
    const id = sizes.length;
    let n = 0;
    const stack = [s0];
    comp[s0] = id;
    while (stack.length) {
      const u = stack.pop();
      n++;
      for (const [v] of adj[u]) if (comp[v] === -1) {
        comp[v] = id;
        stack.push(v);
      }
    }
    sizes.push(n);
  }
  const main = sizes.indexOf(Math.max(...sizes));
  const inMain = (i) => comp[i] === main;

  const nearestNode = (p) => {
    let j = -1;
    {
      const cx = Math.floor(p[0] / CELL);
      const cy = Math.floor(p[1] / CELL);
      let bd = 60;
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const i of grid.get(`${cx + dx}:${cy + dy}`) || []) {
            if (!inMain(i)) continue;
            const d = distanceM(p, nodes[i]);
            if (d < bd) {
              bd = d;
              j = i;
            }
          }
    }
    if (j < 0) {
      // slow path
      let bd = Infinity;
      nodes.forEach((q, i) => {
        if (!inMain(i)) return;
        const d = distanceM(p, q);
        if (d < bd) {
          bd = d;
          j = i;
        }
      });
    }
    return j;
  };

  // cost(aCoord, bCoord, metres) lets callers penalise or forbid edges (e.g. flooded streets)
  function dijkstra(src, dst, cost = null) {
    const dist = new Float64Array(nodes.length).fill(Infinity);
    const prev = new Int32Array(nodes.length).fill(-1);
    const heap = [[0, src]];
    dist[src] = 0;
    while (heap.length) {
      const [d, u] = pop(heap);
      if (u === dst) break;
      if (d > dist[u]) continue;
      for (const [v, w0] of adj[u]) {
        const w = cost ? cost(nodes[u], nodes[v], w0) : w0;
        if (!Number.isFinite(w)) continue;
        const nd = d + w;
        if (nd < dist[v]) {
          dist[v] = nd;
          prev[v] = u;
          push(heap, [nd, v]);
        }
      }
    }
    if (!Number.isFinite(dist[dst])) return null;
    const path = [];
    for (let u = dst; u !== -1; u = prev[u]) path.push(nodes[u]);
    return { coords: path.reverse(), length: dist[dst] };
  }

  // Route between two arbitrary points; falls back to a straight line when the graph is split.
  function route(from, to, opts = {}) {
    const a = nearestNode(from);
    const b = nearestNode(to);
    const r = a >= 0 && b >= 0 ? dijkstra(a, b, opts.cost || null) : null;
    if (!r && opts.cost) return null; // no safe path
    if (!r) return { coords: [from, to], length: distanceM(from, to), straight: true };
    const coords = [from, ...r.coords, to];
    return { coords, length: r.length + distanceM(from, r.coords[0]) + distanceM(r.coords[r.coords.length - 1], to), straight: false };
  }

  // Visiting order for several stops (nearest neighbour, then 2-opt on route lengths).
  function tour(start, stops) {
    const pts = [start, ...stops];
    const n = pts.length;
    const D = Array.from({ length: n }, () => new Array(n).fill(0));
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) D[i][j] = D[j][i] = route(pts[i], pts[j]).length;
    const order = [0];
    const left = new Set(stops.map((_, i) => i + 1));
    while (left.size) {
      const last = order[order.length - 1];
      let best = null;
      for (const j of left) if (best === null || D[last][j] < D[last][best]) best = j;
      order.push(best);
      left.delete(best);
    }
    const len = (o) => o.slice(1).reduce((s, v, i) => s + D[o[i]][v], 0);
    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 1; i < order.length - 1; i++)
        for (let k = i + 1; k < order.length; k++) {
          const cand = [...order.slice(0, i), ...order.slice(i, k + 1).reverse(), ...order.slice(k + 1)];
          if (len(cand) + 0.5 < len(order)) {
            order.splice(0, order.length, ...cand);
            improved = true;
          }
        }
    }
    return { order: order.slice(1).map((i) => i - 1), length: len(order) };
  }

  // Single-source road distances up to maxD metres (for drive-time catchments / isochrones).
  function reach(from, maxD) {
    const src = nearestNode(from);
    const dist = new Map();
    if (src < 0) return { dist, src };
    const heap = [[0, src]];
    dist.set(src, 0);
    while (heap.length) {
      const [d, u] = pop(heap);
      if (d > (dist.get(u) ?? Infinity)) continue;
      for (const [v, w] of adj[u]) {
        const nd = d + w;
        if (nd > maxD) continue;
        if (nd < (dist.get(v) ?? Infinity)) {
          dist.set(v, nd);
          push(heap, [nd, v]);
        }
      }
    }
    return { dist, src };
  }
  // Road edges inside a catchment, each tagged with the farther end's distance.
  function reachEdges(dist) {
    const out = [];
    for (const [u, du] of dist) {
      for (const [v] of adj[u]) {
        if (v < u) continue;
        const dv = dist.get(v);
        if (dv === undefined) continue;
        out.push({ a: nodes[u], b: nodes[v], d: Math.max(du, dv) });
      }
    }
    return out;
  }

  return { route, tour, nearestNode, reach, reachEdges, nodeCount: nodes.length, nodeAt: (i) => nodes[i] };
}

function push(h, x) {
  h.push(x);
  let i = h.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (h[p][0] <= h[i][0]) break;
    [h[p], h[i]] = [h[i], h[p]];
    i = p;
  }
}
function pop(h) {
  const top = h[0];
  const last = h.pop();
  if (h.length) {
    h[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < h.length && h[l][0] < h[m][0]) m = l;
      if (r < h.length && h[r][0] < h[m][0]) m = r;
      if (m === i) break;
      [h[m], h[i]] = [h[i], h[m]];
      i = m;
    }
  }
  return top;
}

// Point at a distance along a polyline with cumulative lengths.
export function along(coords, cum, d) {
  if (d <= 0) return coords[0];
  for (let i = 1; i < coords.length; i++) {
    if (cum[i] >= d) {
      const f = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
      return [coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * f, coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * f];
    }
  }
  return coords[coords.length - 1];
}
export function cumulative(coords) {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + distanceM(coords[i - 1], coords[i]));
  return cum;
}
