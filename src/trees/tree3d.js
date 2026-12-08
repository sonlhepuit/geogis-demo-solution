// Low-poly 3D trees drawn with three.js inside a MapLibre custom layer. Each species gets its
// own crown shape (instanced, so thousands of trees stay smooth). Trees lean by their measured
// tilt, sway with the wind, lie down when they fall and are tinted by risk / species.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { maplibregl } from '../shared/map.js';

export const NATURAL = {
  xacu: '#3d7a3a', sua: '#4f8a43', phuong: '#5c9a3c', bangso: '#3f8040', sau: '#2e6b34',
  bangLang: '#4a8a4a', longnao: '#2f6e3a', muong: '#6a9a3a', lim: '#46803e', dieptay: '#4d8c3a',
};

// ---------- geometry ----------
const hash = (x, y, z) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
};
// blob: low-poly ellipsoid with a little noise so crowns look organic
function blob(cx, cy, cz, rx, ry, rz, detail = 1, rough = 0.12) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const k = 1 + (hash(x + cx * 3, y + cy * 3, z + cz * 3) - 0.5) * 2 * rough;
    p.setXYZ(i, cx + x * rx * k, cy + y * ry * k, cz + z * rz * k);
  }
  return g;
}
function disc(cy, r, h, sides = 9) {
  const g = new THREE.CylinderGeometry(r * 0.82, r, h, sides, 1);
  g.translate(0, cy, 0);
  return g;
}
function cone(cy, r, h, sides = 9) {
  const g = new THREE.ConeGeometry(r, h, sides, 1);
  g.translate(0, cy, 0);
  return g;
}
// Vertex colours: darker underneath, lighter on top, small random variation.
function shade(g, yMin, yMax) {
  const ng = g.index ? g.toNonIndexed() : g;
  const p = ng.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i += 3) {
    const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
    const t = Math.min(1, Math.max(0, (y - yMin) / (yMax - yMin)));
    const j = 0.92 + hash(p.getX(i), y, p.getZ(i)) * 0.16;
    const v = (0.62 + 0.5 * t) * j;
    for (let k = 0; k < 3; k++) col.set([v, v, v], (i + k) * 3);
  }
  ng.setAttribute('color', new THREE.BufferAttribute(col, 3));
  ng.deleteAttribute('uv');
  ng.computeVertexNormals();
  return ng;
}
const merge = (parts) => mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => (g.deleteAttribute('uv'), g)));

// Unit tree: height 1 (scaled per tree). r = relative crown radius for the shadow.
const SHAPES = {
  sau: () => ({ trunk: 0.5, tr: 0.035, r: 0.3, crown: [blob(0, 0.7, 0, 0.3, 0.3, 0.3), blob(0.12, 0.82, 0.05, 0.16, 0.14, 0.16), blob(-0.1, 0.6, -0.08, 0.18, 0.14, 0.18)] }),
  xacu: () => ({ trunk: 0.6, tr: 0.04, r: 0.42, crown: [blob(0.18, 0.78, 0, 0.22, 0.17, 0.2), blob(-0.2, 0.74, 0.08, 0.22, 0.16, 0.2), blob(0, 0.86, -0.18, 0.2, 0.15, 0.2), blob(0.02, 0.9, 0.12, 0.2, 0.13, 0.18), blob(0, 0.72, 0, 0.24, 0.14, 0.24)] }),
  sua: () => ({ trunk: 0.55, tr: 0.032, r: 0.3, crown: [cone(0.5, 0.3, 0.16), cone(0.67, 0.24, 0.15), cone(0.82, 0.17, 0.14), blob(0, 0.95, 0, 0.08, 0.07, 0.08, 0)] }),
  phuong: () => ({ trunk: 0.45, tr: 0.04, r: 0.5, crown: [blob(0, 0.62, 0, 0.5, 0.17, 0.48), blob(0.15, 0.74, 0.1, 0.22, 0.1, 0.22), blob(-0.18, 0.72, -0.05, 0.22, 0.1, 0.2)] }),
  bangso: () => ({ trunk: 0.8, tr: 0.03, r: 0.38, crown: [disc(0.42, 0.38, 0.07), disc(0.6, 0.3, 0.07), disc(0.76, 0.22, 0.07), disc(0.9, 0.13, 0.07), blob(0, 0.98, 0, 0.06, 0.05, 0.06, 0)] }),
  bangLang: () => ({ trunk: 0.5, tr: 0.03, r: 0.27, crown: [blob(0, 0.68, 0, 0.27, 0.3, 0.27), blob(0.08, 0.86, 0.04, 0.14, 0.12, 0.14)] }),
  longnao: () => ({ trunk: 0.45, tr: 0.04, r: 0.4, crown: [blob(0, 0.66, 0, 0.4, 0.3, 0.38), blob(0.15, 0.84, 0.05, 0.2, 0.15, 0.2), blob(-0.16, 0.8, -0.1, 0.2, 0.14, 0.2)] }),
  muong: () => ({ trunk: 0.5, tr: 0.028, r: 0.25, crown: [blob(0, 0.7, 0, 0.25, 0.28, 0.25), blob(-0.07, 0.55, 0.06, 0.15, 0.12, 0.15)] }),
  lim: () => ({ trunk: 0.5, tr: 0.032, r: 0.32, crown: [blob(0.1, 0.72, 0, 0.2, 0.2, 0.2), blob(-0.12, 0.7, 0.06, 0.2, 0.19, 0.2), blob(0, 0.86, -0.06, 0.18, 0.14, 0.18)] }),
  dieptay: () => ({ trunk: 0.5, tr: 0.045, r: 0.55, crown: [blob(0, 0.72, 0, 0.55, 0.16, 0.52), blob(0.22, 0.82, 0.12, 0.25, 0.1, 0.25), blob(-0.22, 0.8, -0.12, 0.25, 0.1, 0.25), blob(0, 0.86, 0, 0.25, 0.1, 0.25)] }),
};
function buildSpecies(key) {
  const s = SHAPES[key]();
  const crown = shade(merge(s.crown), 0.35, 1);
  const tg = new THREE.CylinderGeometry(s.tr * 0.7, s.tr, s.trunk, 6, 1);
  tg.translate(0, s.trunk / 2, 0);
  // two short limbs so the trunk reads as a tree, not a pole
  const l1 = new THREE.CylinderGeometry(s.tr * 0.35, s.tr * 0.5, s.trunk * 0.35, 5, 1);
  l1.rotateZ(0.6);
  l1.translate(0.05, s.trunk * 0.85, 0);
  const l2 = l1.clone();
  l2.rotateY(2.4);
  const trunk = merge([tg, l1, l2]);
  trunk.computeVertexNormals();
  return { crown, trunk, r: s.r };
}

// ---------- layer ----------
export function createTreeLayer(map, trees, { minZoom = 15 } = {}) {
  const lat0 = trees.reduce((a, t) => a + t.coord[1], 0) / trees.length;
  const lon0 = trees.reduce((a, t) => a + t.coord[0], 0) / trees.length;
  const origin = maplibregl.MercatorCoordinate.fromLngLat([lon0, lat0], 0);
  const s = origin.meterInMercatorCoordinateUnits();
  const local = (t) => {
    const m = maplibregl.MercatorCoordinate.fromLngLat(t.coord, 0);
    return [(m.x - origin.x) / s, (m.y - origin.y) / s];
  };
  const groups = {};
  for (const t of trees) {
    (groups[t.species] ||= []).push(t);
    const [x, z] = local(t);
    t._p = [x, z];
    t._yaw = hash(t.id, 1, 2) * Math.PI * 2;
    t._phase = hash(t.id, 3, 4) * Math.PI * 2;
    t._leanDir = hash(t.id, 5, 6) * Math.PI * 2;
    t._fallDir = t._leanDir;
  }
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xdff2ff, 0x3a3326, 1.7));
  const sun = new THREE.DirectionalLight(0xfff4e0, 2.2);
  sun.position.set(-0.5, 1, 0.35);
  scene.add(sun);
  const crownMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x6b4a2b, flatShading: true });
  const shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false });
  const shadowGeo = new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2);
  const meshes = [];
  for (const [key, list] of Object.entries(groups)) {
    const g = buildSpecies(key);
    const crown = new THREE.InstancedMesh(g.crown, crownMat, list.length);
    const trunk = new THREE.InstancedMesh(g.trunk, trunkMat, list.length);
    const shadow = new THREE.InstancedMesh(shadowGeo, shadowMat, list.length);
    for (const m of [crown, trunk, shadow]) {
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    }
    shadow.renderOrder = -1;
    scene.add(shadow, trunk, crown);
    meshes.push({ key, list, crown, trunk, shadow, r: g.r });
  }

  const st = { colorFor: () => '#4c9d58', wind: 3, windDir: 0, sel: null, visible: true, lastMatrix: null };
  const M = new THREE.Matrix4();
  const Q = new THREE.Quaternion();
  const Qy = new THREE.Quaternion();
  const axis = new THREE.Vector3();
  const P = new THREE.Vector3();
  const Sc = new THREE.Vector3();
  const C = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0);
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);

  function placeAll(time) {
    const bf = st.wind;
    const sway = Math.max(0, bf - 3);
    for (const g of meshes) {
      g.list.forEach((t, i) => {
        const h = t.height;
        const w = t.pruned ? 0.72 : 1;
        // lean: measured tilt + wind bend + sway
        let lean = (t.tilt * Math.PI) / 180;
        let dir = t._leanDir;
        if (t.fallen) {
          lean = Math.PI / 2 - 0.06;
          dir = t._fallDir;
        } else if (sway > 0) {
          const bend = (sway * 0.9 + Math.sin(time * (1.4 + sway * 0.25) + t._phase) * sway * 0.75) * (Math.PI / 180) * (0.6 + t.crown * 0.6);
          const wx = Math.cos(dir) * lean + Math.cos(st.windDir) * bend;
          const wz = Math.sin(dir) * lean + Math.sin(st.windDir) * bend;
          lean = Math.hypot(wx, wz);
          dir = Math.atan2(wz, wx);
        }
        axis.set(Math.sin(dir), 0, -Math.cos(dir)).normalize();
        Q.setFromAxisAngle(axis, lean);
        Qy.setFromAxisAngle(up, t._yaw);
        Q.multiply(Qy);
        P.set(t._p[0], t.fallen ? h * 0.04 : 0, t._p[1]);
        Sc.set(h * w, h * (t.pruned ? 0.92 : 1), h * w);
        M.compose(P, Q, Sc);
        g.crown.setMatrixAt(i, M);
        Sc.set(h, h, h);
        M.compose(P, Q, Sc);
        g.trunk.setMatrixAt(i, M);
        if (t.fallen) g.shadow.setMatrixAt(i, zero);
        else {
          const r = g.r * h * w;
          M.compose(P.set(t._p[0] + 0.12 * h, 0.05, t._p[1] + 0.06 * h), Qy.identity(), Sc.set(r, 1, r));
          g.shadow.setMatrixAt(i, M);
        }
      });
      g.crown.instanceMatrix.needsUpdate = true;
      g.trunk.instanceMatrix.needsUpdate = true;
      g.shadow.instanceMatrix.needsUpdate = true;
    }
  }
  function recolor() {
    for (const g of meshes) {
      g.list.forEach((t, i) => {
        if (t.fallen) C.set(t.cleared ? '#9a8f7a' : '#8b6d45');
        else C.set(st.colorFor(t));
        if (st.sel === t.id) C.lerp(new THREE.Color('#ffffff'), 0.45);
        g.crown.setColorAt(i, C);
      });
      g.crown.instanceColor.needsUpdate = true;
    }
  }

  let renderer;
  let camera;
  let animating = false;
  const layer = {
    id: 'trees-3d',
    type: 'custom',
    renderingMode: '3d',
    onAdd(m, gl) {
      camera = new THREE.Camera();
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      placeAll(0);
      recolor();
    },
    render(gl, args) {
      if (!st.visible || map.getZoom() < minZoom) return;
      const time = performance.now() / 1000;
      if (st.wind > 3) {
        placeAll(time);
        animating = true;
      } else if (animating) {
        placeAll(0);
        animating = false;
      }
      const main = new THREE.Matrix4().fromArray(args.defaultProjectionData?.mainMatrix ?? args.modelViewProjectionMatrix);
      const l = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z).scale(new THREE.Vector3(s, -s, s)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
      camera.projectionMatrix = main.clone().multiply(l);
      st.lastMatrix = camera.projectionMatrix;
      renderer.resetState();
      renderer.render(scene, camera);
      if (st.wind > 3) map.triggerRepaint();
    },
  };

  // Screen position of a tree's crown centre (for clicks in pitched views).
  const tmp = new THREE.Vector4();
  const crownR = new Map(meshes.flatMap((g) => g.list.map((t) => [t.id, g.r])));
  function screen(x, y, z, W, H) {
    tmp.set(x, y, z, 1).applyMatrix4(st.lastMatrix);
    if (tmp.w <= 0) return null;
    return [((tmp.x / tmp.w + 1) / 2) * W, ((1 - tmp.y / tmp.w) / 2) * H];
  }
  function pick(point) {
    if (!st.lastMatrix || map.getZoom() < minZoom) return null;
    const cv = map.getCanvas();
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    let best = null;
    let bs = 1.15;
    for (const t of trees) {
      if (t.fallen) continue;
      const cy = t.height * 0.68;
      const c = screen(t._p[0], cy, t._p[1], W, H);
      if (!c || c[0] < -50 || c[1] < -50 || c[0] > W + 50 || c[1] > H + 50) continue;
      const e = screen(t._p[0] + crownR.get(t.id) * t.height, cy, t._p[1], W, H);
      const rpx = Math.max(8, e ? Math.hypot(e[0] - c[0], e[1] - c[1]) : 12);
      // crown or trunk below it
      const base = screen(t._p[0], 0, t._p[1], W, H);
      let d = Math.hypot(c[0] - point.x, c[1] - point.y) / rpx;
      if (base) {
        const vx = c[0] - base[0];
        const vy = c[1] - base[1];
        const L = vx * vx + vy * vy || 1;
        const f = Math.max(0, Math.min(1, ((point.x - base[0]) * vx + (point.y - base[1]) * vy) / L));
        d = Math.min(d, Math.hypot(base[0] + vx * f - point.x, base[1] + vy * f - point.y) / Math.max(5, rpx * 0.35));
      }
      if (d < bs) {
        bs = d;
        best = t;
      }
    }
    return best;
  }

  return {
    layer,
    setColor(fn) {
      st.colorFor = fn;
      recolor();
      map.triggerRepaint();
    },
    update() {
      placeAll(performance.now() / 1000);
      recolor();
      map.triggerRepaint();
    },
    setWind(bf, dirRad = st.windDir) {
      st.wind = bf;
      st.windDir = dirRad;
      map.triggerRepaint();
    },
    select(id) {
      st.sel = id;
      recolor();
      map.triggerRepaint();
    },
    setVisible(v) {
      st.visible = v;
      map.triggerRepaint();
    },
    pick,
    minZoom,
  };
}
