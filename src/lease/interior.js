// Leasing Twin: what one only sees from inside a floor: ceiling, lamps and floor finish. Illustrative, not from the drawing.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pointInPolygon } from './plan.js';

export const FINISHES = { carpet: ['Thảm', 'Carpet'], wood: ['Gỗ', 'Wood'], bare: ['Bàn giao thô', 'Bare concrete'] };

function rng(seed) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}
// a small drawing that repeats every `w` x `h` metres
function pattern(w, h, px, draw) {
  const c = document.createElement('canvas');
  c.width = Math.round(w * px);
  c.height = Math.round(h * px);
  const ctx = c.getContext('2d');
  ctx.scale(px, px);
  draw(ctx, rng(41));
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / w, 1 / h);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
const grey = (v) => `rgb(${v[0]},${v[1]},${v[2]})`;
const shade = (c, d) => c.map((x) => Math.max(0, Math.min(255, Math.round(x + d))));
const speckle = (ctx, r, w, h, n, dark, light) => {
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = r() < 0.5 ? dark : light;
    ctx.fillRect(r() * w, r() * h, 0.012, 0.012);
  }
};

const draw = {
  carpet: () =>
    pattern(2, 2, 160, (ctx, r) => {
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 4; j++) {
          ctx.fillStyle = grey(shade([118, 126, 138], (r() - 0.5) * 14 + ((i + j) % 2 ? 4 : -4)));
          ctx.fillRect(i / 2, j / 2, 0.5, 0.5);
        }
      speckle(ctx, r, 2, 2, 9000, 'rgba(40,48,60,.16)', 'rgba(230,236,245,.13)');
      ctx.fillStyle = 'rgba(40,46,56,.22)';
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(i / 2, 0, 0.007, 2);
        ctx.fillRect(0, i / 2, 2, 0.007);
      }
    }),
  wood: () =>
    pattern(1.44, 2.4, 220, (ctx, r) => {
      for (let i = 0; i < 8; i++) {
        const from = r() * 1.2;
        for (let k = -1; k < 2; k++) {
          const y = from + k * 1.2;
          const c = shade([186, 146, 102], (r() - 0.5) * 34);
          for (const dy of [0, k === 1 ? -2.4 : 2.4]) {
            ctx.fillStyle = grey(c);
            ctx.fillRect(i * 0.18, y + dy, 0.18, 1.2);
            ctx.fillStyle = 'rgba(84,54,28,.35)';
            ctx.fillRect(i * 0.18, y + dy, 0.18, 0.005);
          }
        }
        ctx.fillStyle = 'rgba(84,54,28,.3)';
        ctx.fillRect(i * 0.18, 0, 0.005, 2.4);
        for (let g = 0; g < 9; g++) {
          ctx.fillStyle = `rgba(110,72,38,${0.05 + r() * 0.08})`;
          ctx.fillRect(i * 0.18 + r() * 0.17, 0, 0.003 + r() * 0.006, 2.4);
        }
      }
    }),
  bare: () =>
    pattern(4, 4, 96, (ctx, r) => {
      ctx.fillStyle = 'rgb(158,158,154)';
      ctx.fillRect(0, 0, 4, 4);
      for (let i = 0; i < 70; i++) {
        const [x, y, s] = [r() * 4, r() * 4, 0.3 + r() * 0.9];
        for (const dx of [-4, 0, 4])
          for (const dy of [-4, 0, 4]) {
            const g = ctx.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, s);
            g.addColorStop(0, i % 2 ? 'rgba(120,120,116,.16)' : 'rgba(205,205,200,.16)');
            g.addColorStop(1, 'rgba(160,160,156,0)');
            ctx.fillStyle = g;
            ctx.fillRect(x + dx - s, y + dy - s, 2 * s, 2 * s);
          }
      }
      speckle(ctx, r, 4, 4, 5000, 'rgba(70,70,68,.2)', 'rgba(235,235,230,.18)');
    }),
  stone: () =>
    pattern(1.2, 1.2, 160, (ctx, r) => {
      for (let i = 0; i < 2; i++)
        for (let j = 0; j < 2; j++) {
          ctx.fillStyle = grey(shade([214, 209, 200], (r() - 0.5) * 10));
          ctx.fillRect(i * 0.6, j * 0.6, 0.6, 0.6);
        }
      speckle(ctx, r, 1.2, 1.2, 1500, 'rgba(140,132,120,.16)', 'rgba(255,255,255,.22)');
      ctx.fillStyle = 'rgba(120,112,100,.4)';
      for (let i = 0; i < 2; i++) {
        ctx.fillRect(i * 0.6, 0, 0.004, 1.2);
        ctx.fillRect(0, i * 0.6, 1.2, 0.004);
      }
    }),
  ceiling: () =>
    pattern(1.2, 1.2, 160, (ctx, r) => {
      ctx.fillStyle = 'rgb(243,244,243)';
      ctx.fillRect(0, 0, 1.2, 1.2);
      speckle(ctx, r, 1.2, 1.2, 1600, 'rgba(120,124,128,.14)', 'rgba(255,255,255,.4)');
      ctx.fillStyle = 'rgba(150,156,162,.7)';
      for (let i = 0; i < 2; i++) {
        ctx.fillRect(i * 0.6, 0, 0.014, 1.2);
        ctx.fillRect(0, i * 0.6, 1.2, 0.014);
      }
    }),
};
const mats = {};
const material = (k) =>
  (mats[k] ??=
    k === 'ghost'
      ? new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, shadowSide: THREE.DoubleSide })
      : k === 'plaster'
      ? new THREE.MeshBasicMaterial({ color: 0xf1f0ec })
      : k === 'curtain'
      ? new THREE.MeshStandardMaterial({ color: 0xe9e2d6, roughness: 0.95, side: THREE.DoubleSide })
      : k === 'lamp'
      ? new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false })
      : k === 'slab'
      ? new THREE.MeshBasicMaterial({ color: 0xd8dad8, shadowSide: THREE.DoubleSide })
      : k === 'skirting'
      ? new THREE.MeshStandardMaterial({ color: 0x5b636e, roughness: 0.7 })
      : k === 'ceiling'
        ? new THREE.MeshBasicMaterial({ map: draw.ceiling() })
        : new THREE.MeshStandardMaterial({ map: draw[k](), roughness: k === 'wood' ? 0.55 : k === 'stone' ? 0.4 : 0.95 }));

// one of each, so that the shaders can be prepared before anyone walks in
export function interiorSamples(geometry) {
  const lamp = new THREE.InstancedMesh(geometry, material('lamp'), 1);
  const floor = new THREE.Mesh(geometry, material('stone'));
  floor.receiveShadow = true;
  return [new THREE.Mesh(geometry, material('ceiling')), new THREE.Mesh(geometry, material('slab')), floor, lamp];
}

// rects: outline of the floor as rectangles; `at` turns plan metres into scene x / z
export function buildInterior(plan, { rects, origin, height, finish, home = false }) {
  const g = new THREE.Group();
  const top = (g.userData.top = []);
  g.userData.slabs = [];
  const flat = (shape, mat, y, down = false) => {
    const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat);
    m.rotation.x = down ? Math.PI / 2 : -Math.PI / 2;
    m.position.y = y;
    g.add(m);
    return m;
  };
  const outline = (pts, down = false) => new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0] - origin[0], (p[1] - origin[1]) * (down ? -1 : 1))));
  for (const [x0, y0, x1, y1] of rects) {
    const box = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    flat(outline(box), material('stone'), 0.008).receiveShadow = true;
    top.push(flat(outline(box, true), material(home ? 'plaster' : 'ceiling'), height - 0.002, true));
    // the slab above keeps the sun out; its thickness leaves no slit of light along the walls
    const slab = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 + 0.2, 0.3, y1 - y0 + 0.2).translate((x0 + x1) / 2 - origin[0], height + 0.15, origin[1] - (y0 + y1) / 2), material('slab'));
    slab.castShadow = true;
    g.userData.slabs.push(slab);
    g.add(slab);
  }
  g.userData.floors = plan.areas.map((a) => {
    const m = flat(outline(a.poly), material(finish), 0.014);
    m.receiveShadow = true;
    return m;
  });
  // skirting boards make the foot of plain walls readable
  const boards = [];
  const feet = [
    ...plan.walls,
    ...plan.openings.filter((o) => o.kind === 'window' && !o.leaf).map((o) => ({ a: [0, 1].map((i) => o.c[i] - (o.u[i] * o.w) / 2), b: [0, 1].map((i) => o.c[i] + (o.u[i] * o.w) / 2), t: o.t })),
    ...plan.cores.flatMap((c) => c.map((q, i) => ({ a: q, b: c[(i + 1) % c.length], t: 0 }))),
  ];
  for (const w of feet) {
    const [dx, dy] = [w.b[0] - w.a[0], w.b[1] - w.a[1]];
    const len = Math.hypot(dx, dy);
    if (len < 0.05) continue;
    boards.push(new THREE.BoxGeometry(len, 0.09, w.t + 0.024).rotateY(Math.atan2(dy, dx)).translate((w.a[0] + w.b[0]) / 2 - origin[0], 0.045, origin[1] - (w.a[1] + w.b[1]) / 2));
  }
  if (boards.length) {
    const m = new THREE.Mesh(mergeGeometries(boards), material('skirting'));
    m.receiveShadow = true;
    g.add(m);
  }
  boards.forEach((b) => b.dispose());
  // homes get curtains beside the glass
  if (home) {
    const cloth = [];
    for (const o of plan.openings.filter((x) => x.kind === 'window')) {
      const side = plan.footprint.inside([o.c[0] - o.u[1] * 0.5, o.c[1] + o.u[0] * 0.5]) ? 1 : -1;
      const n = [-o.u[1] * side, o.u[0] * side];
      for (const k of [-1, 1]) {
        const w = 0.34;
        const c = [0, 1].map((i) => o.c[i] + o.u[i] * k * (o.w / 2 + 0.02) + n[i] * (o.t / 2 + 0.09));
        const geo = new THREE.PlaneGeometry(w, height - 0.12, 28, 1);
        const q = geo.attributes.position;
        for (let i = 0; i < q.count; i++) q.setZ(i, Math.sin((q.getX(i) / w) * Math.PI * 9) * 0.035);
        geo.computeVertexNormals();
        cloth.push(geo.rotateY(Math.atan2(o.u[1], o.u[0])).translate(c[0] - origin[0], (height - 0.12) / 2 + 0.04, origin[1] - c[1]));
      }
    }
    if (cloth.length) g.add(new THREE.Mesh(mergeGeometries(cloth), material('curtain')));
    cloth.forEach((x) => x.dispose());
  }
  // lamps take whole ceiling tiles (0.6 m), one every 2.4 m
  const spots = [];
  for (const [x0, y0, x1, y1] of rects)
    for (let i = Math.ceil((x0 - origin[0]) / 2.4); i * 2.4 + 0.3 < x1 - origin[0] - 0.4; i++)
      for (let j = Math.ceil((y0 - origin[1]) / 2.4); j * 2.4 + 0.3 < y1 - origin[1] - 0.4; j++) {
        const p = [i * 2.4 + 0.3, j * 2.4 + 0.3];
        const q = [p[0] + origin[0], p[1] + origin[1]];
        if (![...plan.cores, ...plan.columns].some((c) => pointInPolygon(q, c))) spots.push(p);
      }
  const lamps = new THREE.InstancedMesh((home ? new THREE.CircleGeometry(0.075, 20) : new THREE.PlaneGeometry(0.58, 0.58)).rotateX(Math.PI / 2), material('lamp'), Math.max(1, spots.length));
  lamps.count = spots.length;
  const m4 = new THREE.Matrix4();
  spots.forEach(([x, y], i) => lamps.setMatrixAt(i, m4.makeTranslation(x, height - 0.012, -y)));
  lamps.frustumCulled = false;
  top.push(lamps);
  g.add(lamps);
  return g;
}
export const setFinish = (group, finish) => group.userData.floors.forEach((m) => (m.material = material(finish)));
// without its ceiling one can look in from above; the slab goes on keeping the sun out
export function setOpen(group, open) {
  for (const m of group.userData.top) m.visible = !open;
  for (const m of group.userData.slabs) m.material = material(open ? 'ghost' : 'slab');
}
