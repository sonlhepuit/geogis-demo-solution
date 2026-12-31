// Leasing Twin 3D scene: building stack -> floor -> unit, sun and sky, night lights, exploded floors,
// desk fit-out, sun map, 2D drawing overlay.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { signOf } from './demo.js';
import { sunPosition, siteDate, labelPoint, outlineEdges, sightLines, railings, OPENING } from './plan.js';
import { walkGrid, nearestFree, findPath, slide, walkTarget, roomDoor } from './walk.js';
import { buildInterior, interiorSamples, setFinish, setOpen } from './interior.js';
import { makeVisitor } from './avatar.js';

export const WALL_H = 3.0;
const LENS = 42; // degrees; standing inside a room needs a wider one
const LENS_IN = 62;
const LENS_THIRD = 50;
const CHEST = 0.3 + 1.2; // what the camera of the third-person view turns round
const BEHIND = 5.4;
const EYE = 0.3 + 1.6; // above the level of the slab
const AHEAD = 0.03; // the point looked at is this close, so that turning the head does not move the eye
const plain = (s) => String(s).replace(/[<>&"]/g, ''); // names come from drawings and files
const SILL = OPENING.sill;
const HEAD = OPENING.head;
const DOOR_H = OPENING.door;
const RAIL_H = 1.4; // of a balcony; not in the drawing
const RAD = Math.PI / 180;

export const STATUS = {
  vacant: { label: 'Còn trống', color: '#2f9e6b' },
  hold: { label: 'Đang đàm phán', color: '#e0a030' },
  leased: { label: 'Đã thuê', color: '#8d97a8' },
};

const M = {
  wall: new THREE.MeshStandardMaterial({ color: 0xf4f2ee, roughness: 0.92 }),
  wallExt: new THREE.MeshStandardMaterial({ color: 0xd9dee5, roughness: 0.8 }),
  core: new THREE.MeshStandardMaterial({ color: 0x8e98a6, roughness: 0.85 }),
  column: new THREE.MeshStandardMaterial({ color: 0xc9ced6, roughness: 0.75 }),
  slab: new THREE.MeshStandardMaterial({ color: 0xcfd4da, roughness: 0.8 }),
  floor: new THREE.MeshStandardMaterial({ color: 0xd8d1c4, roughness: 0.9 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x9fcbe8, transparent: true, opacity: 0.3, roughness: 0.05, metalness: 0.3, depthWrite: false }),
  door: new THREE.MeshStandardMaterial({ color: 0xa8743f, roughness: 0.7 }),
  deck: new THREE.MeshStandardMaterial({ color: 0xb9ab97, roughness: 0.85 }),
  railGlass: new THREE.MeshStandardMaterial({ color: 0xa9d2e6, transparent: true, opacity: 0.32, roughness: 0.05, metalness: 0.2, depthWrite: false }),
  railOut: new THREE.MeshStandardMaterial({ color: 0x8fb6cc, roughness: 0.2, metalness: 0.3 }),
  mullion: new THREE.MeshStandardMaterial({ color: 0x2f3a46, roughness: 0.45, metalness: 0.6 }),
  podium: new THREE.MeshStandardMaterial({ color: 0xc8bfb0, roughness: 0.85 }),
  podiumGlass: new THREE.MeshStandardMaterial({ color: 0x31475c, roughness: 0.1, metalness: 0.7, emissive: 0x000000 }),
  context: new THREE.MeshStandardMaterial({ color: 0xe2e4e8, roughness: 0.9, emissive: 0x000000 }),
  ground: new THREE.MeshStandardMaterial({ color: 0xd3dbc9, roughness: 1 }),
  plaza: new THREE.MeshStandardMaterial({ color: 0xe6e1d8, roughness: 0.95 }),
  road: new THREE.MeshStandardMaterial({ color: 0x9aa1ab, roughness: 1 }),
  canopy: new THREE.MeshStandardMaterial({ color: 0x6d9a58, roughness: 0.9, flatShading: true }),
  trunk: new THREE.MeshStandardMaterial({ color: 0x7a5c44, roughness: 1 }),
  desk: new THREE.MeshStandardMaterial({ color: 0xeadfce, roughness: 0.6 }),
  chair: new THREE.MeshStandardMaterial({ color: 0x3a4351, roughness: 0.7 }),
  screen: new THREE.MeshStandardMaterial({ color: 0x15191f, roughness: 0.3, metalness: 0.4, emissive: 0x000000 }),
  roomGlass: new THREE.MeshStandardMaterial({ color: 0xbfe3f5, transparent: true, opacity: 0.28, roughness: 0.05, metalness: 0.2, depthWrite: false, side: THREE.DoubleSide }),
  roomFrame: new THREE.MeshStandardMaterial({ color: 0x46505c, roughness: 0.5, metalness: 0.5 }),
  meetFloor: new THREE.MeshStandardMaterial({ color: 0x8fb3d9, roughness: 0.9 }),
  pantryFloor: new THREE.MeshStandardMaterial({ color: 0xe8c48a, roughness: 0.9 }),
  officeFloor: new THREE.MeshStandardMaterial({ color: 0xb9a98f, roughness: 0.9 }),
  rug: new THREE.MeshStandardMaterial({ color: 0xc7d3c4, roughness: 1 }),
  sofa: new THREE.MeshStandardMaterial({ color: 0x4d7c8a, roughness: 0.85 }),
  accent: new THREE.MeshStandardMaterial({ color: 0x2e7dd1, roughness: 0.5 }),
  cabinet: new THREE.MeshStandardMaterial({ color: 0xd9dee5, roughness: 0.6 }),
  leaf: new THREE.MeshStandardMaterial({ color: 0x4f8a4a, roughness: 0.9, flatShading: true }),
  meetTable: new THREE.MeshStandardMaterial({ color: 0x6b4f3a, roughness: 0.5 }),
  car: new THREE.MeshStandardMaterial({ color: 0x9fb2c6, roughness: 0.35, metalness: 0.4 }),
  carB: new THREE.MeshStandardMaterial({ color: 0x3d4a5c, roughness: 0.35, metalness: 0.4 }),
  carC: new THREE.MeshStandardMaterial({ color: 0xb4584a, roughness: 0.35, metalness: 0.4 }),
  paintLine: new THREE.MeshStandardMaterial({ color: 0xf5f3e6, roughness: 0.9 }),
  water: new THREE.MeshStandardMaterial({ color: 0x3fa9d6, roughness: 0.08, metalness: 0.2 }),
  linen: new THREE.MeshStandardMaterial({ color: 0xf1ede4, roughness: 0.95 }),
  goods: new THREE.MeshStandardMaterial({ color: 0xd9a24a, roughness: 0.8 }),
  mat: new THREE.MeshStandardMaterial({ color: 0x77a58c, roughness: 0.95 }),
  realRoad: new THREE.MeshStandardMaterial({ color: 0xa3a9b2, roughness: 1, side: THREE.DoubleSide }),
};
const SHELL = { color: 0x6b9cc2, opacity: 0.62, painted: 0.06 };
const TINT = { retail: 0xd9b48a, room: 0x6fb8ab, apartment: 0xb9a9d6, parking: 0x8b939e, amenity: 0xd39bbd }; // facade by use
const CARS = ['car', 'carB', 'car', 'carC', 'carB'];
const LINE2D = new THREE.LineBasicMaterial({ color: 0x1b4f8a });
const ARC = new THREE.LineBasicMaterial({ color: 0x8a5a2b });
const tileMats = new Map(); // kept: a material that is thrown away takes its shader with it
const tileMat = (c, sel) => {
  const k = `${c}|${sel}`;
  if (!tileMats.has(k)) tileMats.set(k, new THREE.MeshBasicMaterial({ color: c, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  const m = tileMats.get(k);
  m.opacity = sel ? 0.6 : 0.32;
  return m;
};
const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
const lerp = (a, b, k) => a + (b - a) * k;
const mixHex = (a, b, k) => new THREE.Color(a).lerp(new THREE.Color(b), Math.max(0, Math.min(1, k)));

// Meshes that stay put and share a material become one, so a floor takes a few dozen draw calls instead of several hundred.
function bake(group) {
  group.updateMatrixWorld(true);
  const back = group.matrixWorld.clone().invert();
  const sets = new Map();
  group.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh) return;
    const k = [o.material.uuid, o.castShadow, o.receiveShadow, o.renderOrder, !!o.geometry.index].join();
    sets.has(k) ? sets.get(k).push(o) : sets.set(k, [o]);
  });
  for (const list of sets.values()) {
    if (list.length < 2) continue;
    const parts = list.map((o) => o.geometry.clone().applyMatrix4(back.clone().multiply(o.matrixWorld)));
    const merged = mergeGeometries(parts);
    parts.forEach((p) => p.dispose());
    if (!merged) continue;
    const [first] = list;
    const m = new THREE.Mesh(merged, first.material);
    m.castShadow = first.castShadow;
    m.receiveShadow = first.receiveShadow;
    m.renderOrder = first.renderOrder;
    for (const o of list) {
      o.parent.remove(o);
      o.geometry.dispose();
    }
    group.add(m);
  }
  return group;
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A unit that runs all the way round the core is labelled and framed at the middle of the floor.
function ringCentre(poly) {
  if (outlineEdges(poly).length === poly.length) return null;
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

export class LeaseScene {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.debug.checkShaderErrors = false; // the check makes the page wait for every shader
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false; // redrawn only when the sun or a shape moves, see invalidate()
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.append(this.renderer.domElement);
    this.renderer.domElement.addEventListener('webglcontextrestored', () => this.invalidate());
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'lease-labels';
    container.append(this.labels.domElement);

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    this.sky = document.createElement('canvas');
    this.sky.width = 2;
    this.sky.height = 256;
    this.skyTex = new THREE.CanvasTexture(this.sky);
    this.skyTex.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = this.skyTex;
    this.scene.fog = new THREE.Fog(0xe6eef5, 260, 900);

    this.camera = new THREE.PerspectiveCamera(LENS, 1, 0.1, 3000);
    this.camera.position.set(120, 90, 140);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.autoRotateSpeed = 0.6;

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x8f9a8a, 0.9);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);

    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.buildGround();

    this.mode = 'building';
    this.floorObjs = new Map(); // floor number -> group (slab, shell, mullions)
    this.detail = new Map(); // plan key -> {group, walls, lines}
    this.tiles = new THREE.Group();
    this.scene.add(this.tiles);
    this.extras = new THREE.Group(); // desks, sun map
    this.scene.add(this.extras);
    this.onPickFloor = () => {};
    this.onPickUnit = () => {};
    this.onPickRoom = () => {};
    this.onHover = () => {};
    this.onInteract = () => {};
    this.onInside = () => {}; // (inside) someone steps into a room or leaves it
    this.inside = false;
    this.finish = 'carpet';
    this.held = new Set();
    this.third = false; // seen from behind instead of through the visitor's eyes
    this.tilt = 0.86; // of the camera behind the visitor, from the vertical
    this.arrows = [];
    this.onArrow = () => {};
    this.onSettled = () => {};
    this.anims = new Map();
    this.paint = null; // unit -> colour, instead of the status colours
    this.blocks = new Map(); // unit id -> coloured volume inside the building
    this.night = 0;
    this.quality = 1; // share of the full sharpness used while things move
    this.sharp = 1; // …and right now
    this.pace = [];
    this.lastMove = -1e9;
    this.ready = new Promise((ok) => (this.onFirstFrame = ok));
    this.resize();
    this.fitCanvas(); // now, while the graphics card has nothing else to do
    new ResizeObserver(() => this.resize()).observe(container);
    this.wirePointer();
    const loop = (t) => {
      this.frame(t);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  // Something on screen changed: draw once more. `shadows` = a shape or the sun moved as well.
  invalidate(shadows = true) {
    this.dirty = true;
    if (shadows) this.shadowsDirty = true;
  }

  // Nothing is drawn while nothing changes, so an open page costs no graphics power or battery.
  frame(t) {
    let moving = false;
    for (const [k, fn] of this.anims) {
      this.invalidate(k === 'floors' || k === 'grow');
      if (k !== 'pulse' && k !== 'split') moving = true;
      if (fn(t) === true && this.anims.get(k) === fn) this.anims.delete(k);
    }
    if (this.follow(t)) moving = true;
    if (this.controls.update()) {
      this.dirty = true;
      moving = true;
    }
    if (this.hold) return;
    this.adapt(t, moving);
    if (this.dirty) this.draw();
  }

  // Slow graphics: fewer pixels while things move, full sharpness as soon as they stop.
  adapt(t, moving) {
    if (moving) {
      if (this.wasMoving) this.pace.push(t - this.lastFrame > 27);
      if (this.pace.length >= 16) {
        if (this.pace.filter(Boolean).length >= 11) this.quality = Math.max(0.5, this.quality - 0.17);
        this.pace = [];
      }
      this.lastMove = t;
    }
    this.wasMoving = moving;
    this.lastFrame = t;
    const want = t - this.lastMove < 180 ? this.quality : 1;
    if (want === this.sharp) return;
    this.sharp = want;
    this.dirty = true;
  }

  fitCanvas() {
    const ratio = Math.min(2, window.devicePixelRatio) * this.sharp;
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    const [w, h] = this.size;
    const now = this.renderer.getSize(new THREE.Vector2());
    if (now.x !== w || now.y !== h) this.renderer.setSize(w, h);
    if (this.labels.getSize().width !== w || this.labels.getSize().height !== h) this.labels.setSize(w, h);
  }

  draw() {
    this.fitCanvas(); // right before drawing: a canvas goes blank when its size changes
    if (this.shadowsDirty) this.renderer.shadowMap.needsUpdate = true;
    this.dirty = this.shadowsDirty = false;
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
    this.onFirstFrame?.();
    this.onFirstFrame = null;
  }

  // Shaders are prepared beside the page's own work: first those of the opening view, then, once that is on screen,
  // those of what appears later (furniture, unit colours, outlines), so nothing stalls the first time it is shown.
  warmUp() {
    if (this.samples) return;
    this.samples = this.sampleSet();
    this.hold = true;
    const go = () => {
      this.hold = false;
      this.invalidate();
    };
    Promise.race([this.renderer.compileAsync(this.scene, this.camera), new Promise((ok) => setTimeout(ok, 1500))]).then(go, go);
    this.ready.then(async () => {
      for (const o of [...this.samples.children]) {
        await new Promise((ok) => (window.requestIdleCallback ? requestIdleCallback(ok, { timeout: 1500 }) : setTimeout(ok, 60)));
        this.renderer.compile(o, this.camera, this.scene);
      }
    });
  }

  // one small hidden thing per material; kept, because a shader nobody uses is thrown away
  sampleSet() {
    const g = new THREE.Group();
    g.visible = false;
    const box = new THREE.BoxGeometry(0.01, 0.01, 0.01);
    const seg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0.01, 0)]);
    for (const m of Object.values(M)) g.add(new THREE.Mesh(box, m));
    for (const m of [M.desk, M.chair, M.screen, M.mullion]) g.add(new THREE.InstancedMesh(box, m, 1));
    const basic = { transparent: true, depthWrite: false };
    g.add(...interiorSamples(box));
    g.add(new THREE.Mesh(box, tileMat('#ffffff', false)), new THREE.Mesh(box, new THREE.MeshBasicMaterial(basic)));
    g.add(new THREE.Mesh(box, new THREE.MeshBasicMaterial({ ...basic, map: this.skyTex, toneMapped: false })));
    g.add(new THREE.LineSegments(seg, LINE2D), new THREE.LineSegments(seg, new THREE.LineBasicMaterial({ depthTest: false, transparent: true })));
    return g;
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.size = [w, h];
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.invalidate(false);
  }

  // run fn(t) every frame until it returns true; a new animation with the same key replaces the old one
  animate(key, ms, step, done) {
    let t0 = null;
    let first = true;
    this.anims.set(key, (t) => {
      // the clock starts after the first frame: the work around a click must not eat the beginning of the movement
      if (first && !calm.matches) {
        first = false;
        step(0);
        return false;
      }
      t0 ??= t - 16;
      const k = calm.matches ? 1 : Math.min(1, Math.max(0, (t - t0) / ms));
      step(k);
      if (k >= 1) {
        done?.();
        return true;
      }
      return false;
    });
  }

  buildGround() {
    const g = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), M.ground);
    g.rotation.x = -Math.PI / 2;
    g.position.y = -0.06;
    g.receiveShadow = true;
    this.world.add(g);
    this.synth = [];
    const plaza = new THREE.Mesh(new THREE.PlaneGeometry(96, 84), M.plaza);
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.y = -0.04;
    plaza.receiveShadow = true;
    this.world.add(plaza);
    for (const [w, d, x, z] of [[1600, 16, 0, -50], [16, 1600, -62, 0]]) {
      const r = new THREE.Mesh(new THREE.PlaneGeometry(w, d), M.road);
      r.rotation.x = -Math.PI / 2;
      r.position.set(x, -0.03, z);
      r.receiveShadow = true;
      this.world.add(r);
      this.synth.push(r);
    }
    // neighbouring blocks (simulated) so that views and shadows have some context
    const rand = rng(7);
    const ctx = new THREE.Group();
    for (let i = 0; i < 70; i++) {
      const a = rand() * Math.PI * 2;
      const r = 75 + rand() * 330;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (Math.abs(z + 50) < 22 || Math.abs(x + 62) < 22) continue;
      if (x > -10 && z > -10 && r < 220) continue; // keep the default camera view clear
      const w = 14 + rand() * 30;
      const d = 14 + rand() * 30;
      const h = 8 + rand() * rand() * 95;
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M.context);
      b.position.set(x, h / 2, z);
      b.rotation.y = (rand() - 0.5) * 0.3;
      b.castShadow = b.receiveShadow = true;
      ctx.add(b);
    }
    this.world.add(bake(ctx));
    this.synth.push(ctx);
    // street trees
    const spots = [];
    for (let s = -380; s <= 380; s += 11) {
      if (Math.abs(s + 62) > 14) spots.push([s, -50 - 11], [s, -50 + 11]);
      if (Math.abs(s + 50) > 14) spots.push([-62 - 11, s], [-62 + 11, s]);
    }
    for (let s = -40; s <= 40; s += 10) spots.push([s, 40], [46, s]);
    const canopy = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(2.4, 0), M.canopy, spots.length);
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.25, 3, 6), M.trunk, spots.length);
    const m4 = new THREE.Matrix4();
    const tr = rng(11);
    spots.forEach(([x, z], i) => {
      const s = 0.8 + tr() * 0.5;
      m4.compose(new THREE.Vector3(x, 3 + 2.2 * s, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, tr() * 6, 0)), new THREE.Vector3(s, s * 1.15, s));
      canopy.setMatrixAt(i, m4);
      m4.makeTranslation(x, 1.5, z);
      trunk.setMatrixAt(i, m4);
    });
    canopy.castShadow = trunk.castShadow = true;
    this.world.add(canopy, trunk);
    this.synth.push(canopy, trunk);
  }

  // Real surroundings from OpenStreetMap (osm.js loadContext): extruded buildings and street ribbons,
  // replacing the simulated blocks. Coordinates are plan metres.
  setContext(ctx) {
    if (this.real) {
      this.real.forEach((m) => {
        m.geometry.dispose();
        this.world.remove(m);
      });
      this.real = null;
    }
    this.synth.forEach((o) => (o.visible = !ctx));
    if (!ctx) return;
    const [ox, oy] = this.origin || [0, 0];
    const parts = [];
    for (const b of ctx.buildings) {
      const shape = new THREE.Shape(b.poly.map((p) => new THREE.Vector2(p[0] - ox, p[1] - oy)));
      const gm = new THREE.ExtrudeGeometry(shape, { depth: Math.max(1, b.h - b.minH), bevelEnabled: false });
      gm.rotateX(-Math.PI / 2);
      gm.translate(0, b.minH, 0);
      gm.deleteAttribute('uv');
      parts.push(gm);
    }
    const out = [];
    if (parts.length) {
      const merged = mergeGeometries(parts);
      parts.forEach((p) => p.dispose());
      const mesh = new THREE.Mesh(merged, M.context);
      mesh.castShadow = mesh.receiveShadow = true;
      out.push(mesh);
    }
    const pos = [];
    for (const r of ctx.roads) {
      for (let i = 0; i + 1 < r.pts.length; i++) {
        const [ax, ay] = r.pts[i];
        const [bx, by] = r.pts[i + 1];
        const L = Math.hypot(bx - ax, by - ay);
        if (L < 0.01) continue;
        const nx = (-(by - ay) / L) * (r.w / 2);
        const ny = ((bx - ax) / L) * (r.w / 2);
        const y = r.w > 8 ? -0.02 : -0.025;
        // extend each segment by half a width so consecutive segments overlap at bends
        const ex = ((bx - ax) / L) * (r.w / 2);
        const ey = ((by - ay) / L) * (r.w / 2);
        const q = [
          [ax - ex + nx, ay - ey + ny],
          [ax - ex - nx, ay - ey - ny],
          [bx + ex - nx, by + ey - ny],
          [bx + ex + nx, by + ey + ny],
        ].map(([x, yy]) => [x - ox, y, -(yy - oy)]);
        for (const k of [0, 1, 2, 0, 2, 3]) pos.push(...q[k]);
      }
    }
    if (pos.length) {
      const gm = new THREE.BufferGeometry();
      gm.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      gm.computeVertexNormals();
      const mesh = new THREE.Mesh(gm, M.realRoad);
      mesh.receiveShadow = true;
      out.push(mesh);
    }
    out.forEach((m) => this.world.add(m));
    this.real = out;
  }

  // JPEG of the current view (for brochures / share images)
  snapshot(quality = 0.88) {
    this.sharp = 1;
    this.shadowsDirty = true;
    this.draw();
    return this.renderer.domElement.toDataURL('image/jpeg', quality);
  }

  // building = { floors: [{ n, elev, h, key, podium }], plans: { key: plan }, name }
  setBuilding(building) {
    this.anims.clear();
    this.clearExtras();
    this.clearBlocks();
    for (const g of [...[...this.detail.values()].map((d) => d.group), this.building?.root]) {
      if (!g) continue;
      this.scene.remove(g);
      g.traverse((o) => o.geometry?.dispose());
    }
    for (const g of this.floorObjs.values()) g.userData.shell.material.dispose();
    this.detail.clear();
    this.floorObjs.clear();
    this.building = building;
    const root = new THREE.Group();
    this.scene.add(root);
    building.root = root;
    const ref = Object.values(building.plans)[0];
    this.origin = [ref.bbox.cx, ref.bbox.cy];
    const geoCache = new Map();
    const lit = rng(29);
    for (const f of building.floors) {
      const plan = building.plans[f.key];
      if (f.podium) {
        const pod = new THREE.Group();
        const base = new THREE.Mesh(this.footprintGeom(plan, 0, f.h, 4), M.podium);
        const glassBand = new THREE.Mesh(this.footprintGeom(plan, 0.4, f.h * 0.55, 4.05), M.podiumGlass);
        base.castShadow = base.receiveShadow = glassBand.receiveShadow = true;
        pod.add(base, glassBand);
        pod.position.y = f.elev;
        root.add(pod);
        continue;
      }
      if (!geoCache.has(f.key)) {
        geoCache.set(f.key, {
          slab: this.footprintGeom(plan, 0, 0.3, 0.2),
          balcony: this.balconyGeoms(plan),
          shell: this.footprintGeom(plan, 0.3, f.h - 0.3, -0.05),
          mullions: this.perimeter(plan, 1.5),
        });
      }
      const gc = geoCache.get(f.key);
      const g = new THREE.Group();
      const slab = new THREE.Mesh(gc.slab, M.slab);
      slab.castShadow = slab.receiveShadow = true;
      const mat = new THREE.MeshStandardMaterial({ color: TINT[f.use] || SHELL.color, transparent: true, opacity: this.shellOpacity, roughness: 0.06, metalness: 0.55, emissive: 0x000000 });
      const shell = new THREE.Mesh(gc.shell, mat);
      shell.castShadow = true;
      shell.userData.floor = f.n;
      const mul = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, f.h - 0.3, 0.1), M.mullion, gc.mullions.length);
      const m4 = new THREE.Matrix4();
      gc.mullions.forEach(([x, z], i) => {
        m4.makeTranslation(x, 0.3 + (f.h - 0.3) / 2, z);
        mul.setMatrixAt(i, m4);
      });
      g.add(slab, shell, mul);
      if (gc.balcony) {
        const [deck, rail] = [new THREE.Mesh(gc.balcony.deck, M.slab), new THREE.Mesh(gc.balcony.rail, M.railOut)];
        deck.castShadow = true;
        g.add(deck, rail);
      }
      // a wide floor under a narrower one gets a roof terrace
      const next = building.floors[building.floors.indexOf(f) + 1];
      const span = (p) => (p.bbox.maxX - p.bbox.minX) * (p.bbox.maxY - p.bbox.minY);
      if (next && f.elev >= 0 && span(plan) > span(building.plans[next.key]) * 1.2) {
        const deck = new THREE.Mesh(this.footprintGeom(plan, f.h - 0.05, 0.25, 0.15), M.podium);
        deck.castShadow = deck.receiveShadow = true;
        g.add(deck);
      }
      g.position.set(0, f.elev, 0);
      const r = lit();
      g.userData = { floor: f.n, shell, baseY: f.elev, lifted: false, open: 0, lit: f.use === 'parking' ? 0.12 : r < 0.22 ? 0.05 : 0.45 + lit() * 0.6, tint: TINT[f.use] || SHELL.color, hl: false };
      root.add(g);
      this.floorObjs.set(f.n, g);
    }
    const top = building.floors[building.floors.length - 1];
    const crown = new THREE.Mesh(this.footprintGeom(building.plans[top.key], top.elev + top.h, 1.4, 0.15), M.podium);
    const plant = new THREE.Mesh(this.footprintGeom(building.plans[top.key], top.elev + top.h + 1.4, 2.6, -6), M.core);
    crown.castShadow = plant.castShadow = true;
    this.roof = new THREE.Group();
    this.roof.add(crown, plant);
    this.roof.userData.open = 0;
    root.add(this.roof);
    for (const [key, plan] of Object.entries(building.plans)) this.detail.set(key, this.buildDetail(plan));
    this.height = top.elev + top.h + 4;
    this.applyNight();
    this.warmUp();
  }

  // Box geometry following the floor footprint (L/U shapes), from y0 to y0 + h, inflated by `grow` metres.
  footprintGeom(plan, y0, h, grow = 0) {
    const rects = this.rects(plan);
    const parts = rects.map(([ax, ay, bx, by]) => {
      const gm = new THREE.BoxGeometry(Math.max(0.1, bx - ax + 2 * grow), h, Math.max(0.1, by - ay + 2 * grow));
      const [x, z] = this.to3((ax + bx) / 2, (ay + by) / 2);
      gm.translate(x, y0 + h / 2, z);
      return gm;
    });
    const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts);
    if (parts.length > 1) parts.forEach((p) => p.dispose());
    return merged;
  }

  // the balconies of a floor as two shapes: slabs and railings; null without any
  balconyGeoms(plan) {
    if (!plan.balconies?.length) return null;
    const join = (parts) => {
      const m = mergeGeometries(parts);
      parts.forEach((p) => p.dispose());
      return m;
    };
    const deck = plan.balconies.map((b) => {
      const shape = new THREE.Shape(b.poly.map((p) => new THREE.Vector2(p[0] - this.origin[0], p[1] - this.origin[1])));
      return new THREE.ExtrudeGeometry(shape, { depth: 0.2, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, 0.08, 0);
    });
    const rail = plan.balconies.flatMap((b) => railings(plan, b).map(([p, q]) => {
      const [x0, z0] = this.to3(...p);
      const [x1, z1] = this.to3(...q);
      return new THREE.BoxGeometry(Math.hypot(x1 - x0, z1 - z0), RAIL_H, 0.05).rotateY(Math.atan2(-(z1 - z0), x1 - x0)).translate((x0 + x1) / 2, 0.28 + RAIL_H / 2, (z0 + z1) / 2);
    }));
    return rail.length ? { deck: join(deck), rail: join(rail) } : null;
  }

  rects(plan) {
    return plan.footprint?.rects?.length ? plan.footprint.rects : [[plan.bbox.minX, plan.bbox.minY, plan.bbox.maxX, plan.bbox.maxY]];
  }

  // Mullion positions along the outer edge of the footprint, every `step` metres (three.js x/z).
  perimeter(plan, step) {
    const inside = plan.footprint && !plan.footprint.leaked ? plan.footprint.inside : () => false;
    const out = [];
    for (const [ax, ay, bx, by] of this.rects(plan)) {
      const edges = [
        [[ax, ay], [bx, ay], [0, -1]],
        [[bx, ay], [bx, by], [1, 0]],
        [[bx, by], [ax, by], [0, 1]],
        [[ax, by], [ax, ay], [-1, 0]],
      ];
      for (const [p, q, n] of edges) {
        const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const ux = (q[0] - p[0]) / L;
        const uy = (q[1] - p[1]) / L;
        for (let s = step / 2; s < L; s += step) {
          const x = p[0] + ux * s - n[0] * 0.03;
          const y = p[1] + uy * s - n[1] * 0.03;
          if (inside([x + n[0] * 0.4, y + n[1] * 0.4])) continue; // inner edge between two rectangles
          out.push(this.to3(x, y));
        }
      }
    }
    return out;
  }

  to3(x, y) {
    return [x - this.origin[0], -(y - this.origin[1])];
  }

  buildDetail(plan) {
    const group = new THREE.Group();
    group.visible = false;
    const walls = new THREE.Group();
    const flat = new THREE.Group();
    group.add(walls, flat);
    const arcs = [];
    const slab = new THREE.Mesh(this.footprintGeom(plan, -0.3, 0.3, 0.2), M.floor);
    slab.receiveShadow = true;
    flat.add(slab);

    const box = (len, h, t, a, b2, y0, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(len, h, t), mat);
      const [x0, z0] = this.to3(a[0], a[1]);
      const [x1, z1] = this.to3(b2[0], b2[1]);
      m.position.set((x0 + x1) / 2, y0 + h / 2, (z0 + z1) / 2);
      m.rotation.y = Math.atan2(-(z1 - z0), x1 - x0);
      m.castShadow = m.receiveShadow = true;
      return m;
    };
    for (const w of plan.walls) {
      const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      if (L < 0.03) continue;
      walls.add(box(L, WALL_H, w.t, w.a, w.b, 0, w.t >= 0.2 ? M.wallExt : M.wall));
    }
    for (const o of plan.openings) {
      const a = [o.c[0] - (o.u[0] * o.w) / 2, o.c[1] - (o.u[1] * o.w) / 2];
      const b2 = [o.c[0] + (o.u[0] * o.w) / 2, o.c[1] + (o.u[1] * o.w) / 2];
      if (o.leaf) {
        // door to a balcony: glass down to the floor, standing half open
        walls.add(box(o.w, WALL_H - HEAD, o.t, a, b2, HEAD, M.wallExt));
        const pt = (s, k = 0) => [a[0] + o.u[0] * s + o.out[0] * k, a[1] + o.u[1] * s + o.out[1] * k];
        const pane = (p, q) => {
          const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
          const g = box(L, HEAD - 0.1, 0.03, p, q, 0.05, M.glass);
          g.castShadow = false;
          walls.add(g, box(L, 0.05, 0.05, p, q, 0, M.mullion), box(L, 0.05, 0.05, p, q, HEAD - 0.05, M.mullion));
          for (const e of [p, q]) walls.add(box(0.05, HEAD, 0.05, [e[0] - o.u[0] * 0.025, e[1] - o.u[1] * 0.025], [e[0] + o.u[0] * 0.025, e[1] + o.u[1] * 0.025], 0, M.mullion));
        };
        if (o.slide) {
          pane(pt(0.03, -0.04), pt(o.w / 2 + 0.03, -0.04));
          pane(pt(0.12, 0.04), pt(o.w / 2 + 0.12, 0.04));
        } else pane(pt(0.03), pt(0.03, Math.min(0.9, o.w)));
      } else if (o.kind === 'window') {
        walls.add(box(o.w, SILL, o.t, a, b2, 0, M.wallExt));
        walls.add(box(o.w, WALL_H - HEAD, o.t, a, b2, HEAD, M.wallExt));
        const g = box(o.w, HEAD - SILL, Math.max(0.04, o.t * 0.25), a, b2, SILL, M.glass);
        g.castShadow = false;
        walls.add(g);
        const fr = box(0.06, HEAD - SILL, o.t * 0.5, [o.c[0] - o.u[0] * 0.03, o.c[1] - o.u[1] * 0.03], [o.c[0] + o.u[0] * 0.03, o.c[1] + o.u[1] * 0.03], SILL, M.mullion);
        walls.add(fr);
      } else {
        walls.add(box(o.w, WALL_H - DOOR_H, o.t, a, b2, DOOR_H, M.wall));
        const th = box(o.w, 0.02, o.t, a, b2, 0.01, M.door);
        th.castShadow = false;
        flat.add(th);
        if (o.swing) {
          const pts = [];
          const hinge = a;
          const r = o.w > 1 ? o.w / 2 : o.w;
          for (let s = 0; s <= 12; s++) {
            const ang = (s / 12) * (Math.PI / 2);
            const v = [o.u[0] * Math.cos(ang) + o.swing[0] * Math.sin(ang), o.u[1] * Math.cos(ang) + o.swing[1] * Math.sin(ang)];
            const [x, z] = this.to3(hinge[0] + v[0] * r, hinge[1] + v[1] * r);
            pts.push(new THREE.Vector3(x, 0.03, z));
          }
          const [hx, hz] = this.to3(hinge[0], hinge[1]);
          pts.push(new THREE.Vector3(hx, 0.03, hz));
          for (let i = 1; i < pts.length; i++) arcs.push(pts[i - 1], pts[i]);
          // door leaf, open at 90°
          const leafEnd = [hinge[0] + o.swing[0] * r, hinge[1] + o.swing[1] * r];
          walls.add(box(r, 2.1, 0.04, hinge, leafEnd, 0, M.door));
          // handles, so that one can tell which side opens
          const grip = (h, k) => [h[0] + o.swing[0] * (r - 0.1) + o.u[0] * k, h[1] + o.swing[1] * (r - 0.1) + o.u[1] * k];
          walls.add(box(0.16, 0.03, 0.05, grip(hinge, -0.08), grip(hinge, 0.08), 1.0, M.mullion));
          if (o.w > 1) {
            walls.add(box(r, 2.1, 0.04, b2, [b2[0] + o.swing[0] * r, b2[1] + o.swing[1] * r], 0, M.door));
            walls.add(box(0.16, 0.03, 0.05, grip(b2, -0.08), grip(b2, 0.08), 1.0, M.mullion));
          }
        }
      }
    }
    const extrude = (poly, h, mat) => {
      const shape = new THREE.Shape(poly.map((p) => new THREE.Vector2(p[0] - this.origin[0], p[1] - this.origin[1])));
      const m = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false }), mat);
      m.rotation.x = -Math.PI / 2;
      m.castShadow = m.receiveShadow = true;
      return m;
    };
    for (const b of plan.balconies || []) {
      const deck = extrude(b.poly, 0.28, M.deck);
      deck.position.y = -0.3;
      flat.add(deck);
      for (const [p, q] of railings(plan, b)) {
        const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const g = box(L, RAIL_H - 0.1, 0.03, p, q, 0.05, M.railGlass);
        g.castShadow = false;
        walls.add(g, box(L, 0.05, 0.07, p, q, RAIL_H - 0.05, M.mullion));
      }
    }
    for (const c of plan.columns) walls.add(extrude(c, WALL_H, M.column));
    for (const c of plan.cores) walls.add(extrude(c, WALL_H + 0.05, M.core));
    const swings = arcs.length ? new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(arcs), ARC) : null;
    if (swings) flat.add(swings);
    bake(walls);
    bake(flat);

    // the original drawing, used for the 2D view and the "extrude" animation
    const pos = new Float32Array(plan.lines2d.length * 6);
    plan.lines2d.forEach(([p, q], i) => {
      const [x0, z0] = this.to3(p[0], p[1]);
      const [x1, z1] = this.to3(q[0], q[1]);
      pos.set([x0, 0.05, z0, x1, 0.05, z1], i * 6);
    });
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const lines = new THREE.Group();
    if (plan.picture) {
      // a plan read from a photo shows the photo itself
      const { url, x0, y0, x1, y1 } = plan.picture;
      const map = new THREE.TextureLoader().load(url, () => this.invalidate(false));
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      const sheet = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }));
      const [cx, cz] = this.to3((x0 + x1) / 2, (y0 + y1) / 2);
      sheet.rotation.x = -Math.PI / 2;
      sheet.position.set(cx, 0.045, cz);
      sheet.renderOrder = 3;
      lines.add(sheet);
    } else lines.add(new THREE.LineSegments(lg, LINE2D));
    lines.visible = false;
    group.add(lines);
    this.scene.add(group);
    return { group, walls, lines, plan, arcs: swings };
  }

  get shellOpacity() {
    return this.paint ? SHELL.painted : SHELL.opacity;
  }

  // One floor gets its own plan (units split or joined there). `old` is the variant it replaces, if any.
  setFloorPlan(n, key, plan, old = null) {
    const drop = (k) => {
      const d = this.detail.get(k);
      if (!d) return;
      this.scene.remove(d.group);
      d.group.traverse((o) => o.geometry?.dispose());
      this.detail.delete(k);
    };
    if (old) drop(old);
    if (plan && !this.detail.has(key)) this.detail.set(key, this.buildDetail(plan));
    if (this.current?.n === n) this.current = null; // the next showFloor() draws it again
  }

  // Colour every unit inside the building (rent, expiry…); null goes back to glass and status colours.
  setPaint(paint, units = []) {
    this.clearBlocks();
    this.paint = paint;
    if (paint) {
      const geo = new Map();
      const mats = new Map();
      for (const u of units) {
        const f = this.building.floors.find((x) => x.n === u.floor);
        const g = this.floorObjs.get(u.floor);
        if (!f || !g) continue;
        const k = `${u.key}|${u.label}|${f.h}`;
        if (!geo.has(k)) {
          const lp = labelPoint(u.poly);
          const shape = new THREE.Shape(u.poly.map((p) => new THREE.Vector2(lp[0] + (p[0] - lp[0]) * 0.985 - this.origin[0], lp[1] + (p[1] - lp[1]) * 0.985 - this.origin[1])));
          geo.set(k, new THREE.ExtrudeGeometry(shape, { depth: f.h - 0.75, bevelEnabled: false }));
        }
        const c = paint(u);
        if (!mats.has(c)) mats.set(c, new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, emissive: c, emissiveIntensity: 0.18 }));
        const m = new THREE.Mesh(geo.get(k), mats.get(c));
        m.rotation.x = -Math.PI / 2;
        m.position.y = 0.4;
        m.castShadow = true;
        m.userData = { unit: u.id, floor: u.floor };
        g.add(m);
        this.blocks.set(u.id, m);
      }
    }
    for (const g of this.floorObjs.values()) if (!g.userData.lifted) g.userData.shell.material.opacity = this.shellOpacity;
  }
  clearBlocks() {
    const seen = new Set();
    for (const m of this.blocks.values()) {
      m.parent?.remove(m);
      seen.add(m.geometry).add(m.material);
    }
    seen.forEach((x) => x.dispose());
    this.blocks.clear();
    this.hotBlock?.dispose();
    this.hotBlock = null;
  }
  highlightBlock(id) {
    for (const [k, m] of this.blocks) {
      const hot = k === id;
      if (hot === !!m.userData.cold) continue;
      if (hot) {
        m.userData.cold = m.material;
        this.hotBlock?.dispose();
        this.hotBlock = m.material.clone();
        this.hotBlock.emissiveIntensity = 0.75;
        m.material = this.hotBlock;
      } else {
        m.material = m.userData.cold;
        m.userData.cold = null;
      }
    }
  }

  // ---------------------------------------------------------------- modes
  showBuilding() {
    this.mode = 'building';
    this.world.visible = true;
    this.current = null;
    this.clearExtras();
    for (const d of this.detail.values()) d.group.visible = false;
    this.clearTiles();
    this.settleFloors(Infinity);
    this.fitBuilding();
  }

  fitBuilding() {
    const b = Object.values(this.building?.plans || {})[0]?.bbox;
    const size = b ? Math.max(b.maxX - b.minX, b.maxY - b.minY) : 40;
    const h = Math.max(this.height || 60, size * 1.6);
    // on a narrow screen the toolbar takes a third of the picture: aim higher and stand further back
    const [aim, k] = this.camera.aspect < 1.1 ? [0.72, 1.3] : [0.53, 1];
    this.flyTo(new THREE.Vector3(0, (this.height || 60) * aim, 0), new THREE.Vector3(h * 1.42 * k, h * 0.98 * k, h * 1.65 * k));
  }

  // Floors above `n` fly up and fade out ("peeling" the building open); the others come back down.
  // Each floor remembers how far it has flown (open: 0 in place, 1 gone), so a second click during the flight carries on from there.
  settleFloors(n) {
    const moves = [];
    const send = (g, away, y0, dy, show) => {
      const u = g.userData;
      const to = away ? 1 : 0;
      u.lifted = away;
      if (u.open === to) return show(to);
      const from = u.open;
      const [ya, yb] = [g.position.y, away ? y0 + dy : y0]; // dy is infinite when the whole building comes back
      moves.push((k) => {
        u.open = lerp(from, to, k);
        g.position.y = lerp(ya, yb, ease(k));
        show(u.open);
      });
    };
    for (const [fn, g] of this.floorObjs)
      send(g, fn > n, g.userData.baseY, 26 + (fn - n) * 3.2, (open) => {
        g.visible = open < 1 && fn !== this.current?.n;
        g.userData.shell.material.opacity = this.shellOpacity * (1 - open);
        g.children.forEach((c, i) => i !== 1 && !this.blocks.has(c.userData.unit) && (c.visible = open < 0.6));
      });
    // the roof leaves with the upper floors, otherwise it hides the open floor from above
    if (this.roof) send(this.roof, Number.isFinite(n), 0, 80, (open) => (this.roof.visible = open < 0.6));
    if (moves.length) this.animate('floors', 950, (k) => moves.forEach((f) => f(k)));
    else this.anims.delete('floors');
  }

  showFloor(n, units, { fly = true, grow = true } = {}) {
    const f = this.building.floors.find((x) => x.n === n);
    if (!f || f.podium) return;
    const before = this.current;
    const changed = before?.n !== n;
    this.mode = 'floor';
    this.world.visible = f.elev >= 0; // a basement cannot be seen through the ground
    this.current = f;
    this.clearExtras();
    this.grid = null;
    this.settleFloors(n);
    for (const [key, d] of this.detail) {
      d.group.visible = key === f.key;
      d.group.position.y = f.elev + 0.3;
      d.walls.scale.y = 1;
      d.walls.visible = true;
      d.lines.visible = false;
    }
    const d = this.detail.get(f.key);
    if (grow && changed && d) {
      d.walls.scale.y = 0.02;
      this.animate('grow', 750, (k) => (d.walls.scale.y = Math.max(0.02, ease(k))));
    }
    this.setTiles(f, units);
    if (fly) this.fitFloor();
    else if (before && changed) this.ride(f.elev - before.elev);
    else if (this.inside) this.showRoom(); // same floor, other units
  }

  // one floor up or down with the same view: the camera takes the lift too
  ride(dy) {
    const from = this.anims.has('cam') ? this.goal : [this.controls.target, this.camera.position];
    const [target, pos] = from.map((v) => v.clone().setY(v.y + dy));
    if (this.inside) {
      // the other floor may have a wall or a column on this spot
      const p = this.toPlan(pos);
      const [x, z] = this.to3(...(nearestFree(this.ground(), p, 6) || p));
      target.add(new THREE.Vector3(x - pos.x, 0, z - pos.z));
      pos.set(x, pos.y, z);
    }
    this.flyTo(target, pos, 700, this.inside);
  }

  fitFloor() {
    const f = this.current;
    if (!f) return;
    const b = this.building.plans[f.key].bbox;
    const s = Math.max(b.maxX - b.minX, b.maxY - b.minY);
    const y = f.elev;
    this.flyTo(new THREE.Vector3(0, y, 0), new THREE.Vector3(s * 0.55, y + s * 0.85, s * 0.75));
  }

  focusUnit(unit) {
    const f = this.current;
    if (!f) return;
    if (ringCentre(unit.poly)) return this.fitFloor(); // the unit is the floor
    const lp = labelPoint(unit.poly);
    const [x, z] = this.to3(lp[0], lp[1]);
    const xs = unit.poly.map((p) => p[0]);
    const ys = unit.poly.map((p) => p[1]);
    const s = Math.max(12, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    this.flyTo(new THREE.Vector3(x, f.elev, z), new THREE.Vector3(x + s * 0.7, f.elev + s * 1.05, z + s * 0.9), 1100);
  }

  clearTiles() {
    for (const c of [...this.tiles.children]) {
      c.geometry?.dispose();
      c.traverse((o) => o.element?.remove());
      this.tiles.remove(c);
    }
    this.tileById = new Map();
  }

  // units: [{ id, name, poly, status, area }]
  setTiles(f, units, selected = null) {
    this.clearTiles();
    const fresh = this.tilesOf !== f.n; // labels fade in with a new floor, not with every selection
    this.tilesOf = f.n;
    for (const u of units) {
      const shape = new THREE.Shape(u.poly.map((p) => new THREE.Vector2(p[0] - this.origin[0], p[1] - this.origin[1])));
      const sel = u.id === selected;
      const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), tileMat(this.paint ? this.paint(u) : STATUS[u.status].color, sel));
      m.rotation.x = -Math.PI / 2;
      m.position.y = f.elev + 0.34;
      m.userData.unit = u.id;
      m.renderOrder = 2;
      const el = document.createElement('button');
      el.className = `unit-label st-${u.status}${sel ? ' sel' : ''}${fresh ? ' fresh' : ''}`;
      el.dataset.unit = u.id;
      el.innerHTML = signOf(u) ? `<b>${plain(signOf(u))}</b><span>${plain(u.name)} · ${Math.round(u.area)} m²</span>` : `<b>${plain(u.name)}</b><span>${Math.round(u.area)} m²</span>`;
      if (this.paint) el.style.background = `color-mix(in srgb, ${this.paint(u)} 82%, #101820)`;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onPickUnit(u.id);
      });
      const mid = ringCentre(u.poly);
      const [x, z] = this.to3(...(mid || labelPoint(u.poly)));
      const lab = new CSS2DObject(el);
      lab.position.set(x, f.elev + (mid ? 4 : 1.2), z);
      this.tiles.add(m, lab);
      this.tileById.set(u.id, m);
      if (sel) {
        // glowing outline around the selected unit
        const pts = outlineEdges(u.poly).flat().map((p) => {
          const [px, pz] = this.to3(p[0], p[1]);
          return new THREE.Vector3(px, f.elev + 0.4, pz);
        });
        const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x0fd3e0 }));
        this.tiles.add(line);
        const t0 = performance.now();
        this.anims.set('pulse', (t) => {
          if (!line.parent) return true;
          // a few beats to catch the eye, then steady
          const s = (t - t0) / 260;
          m.material.opacity = s < 5 * Math.PI ? 0.42 + 0.2 * Math.sin(s) : 0.42;
          return s >= 5 * Math.PI;
        });
      }
    }
  }

  clearExtras() {
    for (const c of [...this.extras.children]) {
      c.traverse((o) => {
        o.geometry?.dispose();
        o.element?.remove();
        if (o.material?.map) o.material.map.dispose();
      });
      this.extras.remove(c);
    }
    this.furniture = this.fit = this.grid = null;
    this.moving = null;
    this.marks = null;
    this.preview = null;
    this.roomLayer = null;
    this.sunLayer = null;
  }

  dropExtra(name) {
    const g = this[name];
    if (!g) return;
    g.traverse((o) => {
      o.geometry?.dispose();
      o.element?.remove();
      if (o.isInstancedMesh) o.dispose();
      if (['marks', 'preview', 'roomLayer'].includes(name)) o.material?.dispose();
    });
    this.extras.remove(g);
    this[name] = null;
  }

  // furniture of the selected unit: { pairs, rooms, props } from fitOut(), fitForNeed() or the furniture editor
  setDesks(fit) {
    this.dropExtra('furniture');
    this.fit = fit;
    this.grid = null;
    if (!this.current || !fit) return;
    this.furniture = this.buildFurniture(fit, this.current);
    this.extras.add(this.furniture);
  }

  // the block being dragged is a group of its own, so moving it does not rebuild the rest
  setMoving(fit) {
    this.dropExtra('moving');
    if (!this.current || !fit) return;
    this.moving = this.buildFurniture(fit, this.current);
    this.extras.add(this.moving);
  }
  shiftMoving(dx, dy) {
    this.moving?.position.set(dx, 0, -dy);
  }

  // outlines on the floor: [{ rect, h, color, fill }]
  setMarks(list) {
    this.dropExtra('marks');
    if (!this.current || !list?.length) return;
    const g = new THREE.Group();
    const y = this.current.elev + 0.3;
    for (const m of list) {
      const [x0, y0, x1, y1] = m.rect;
      const [cx, cz] = this.to3((x0 + x1) / 2, (y0 + y1) / 2);
      const h = m.h || 0.05;
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(x1 - x0, h, y1 - y0)), new THREE.LineBasicMaterial({ color: m.color, depthTest: false, transparent: true }));
      edges.position.set(cx, y + h / 2 + 0.05, cz);
      edges.renderOrder = 9;
      g.add(edges);
      if (m.fill) {
        const f = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), new THREE.MeshBasicMaterial({ color: m.color, transparent: true, opacity: m.fill, depthWrite: false, depthTest: false }));
        f.rotation.x = -Math.PI / 2;
        f.position.set(cx, y + 0.1, cz);
        f.renderOrder = 8;
        g.add(f);
      }
    }
    this.marks = g;
    this.extras.add(g);
  }

  // Rooms of the selected unit. show: { tags: [{ key, p, html }], room: { rects }, dims: [[a, b, text]], pins: [{ p, y, html, id }] }
  setRooms(show) {
    this.dropExtra('roomLayer');
    if (!this.current || !show) return;
    const g = new THREE.Group();
    const y = this.current.elev + 0.3;
    const label = (cls, html, p, h, data) => {
      const el = document.createElement(data ? 'button' : 'div');
      el.className = cls;
      el.innerHTML = html;
      if (data) {
        Object.assign(el.dataset, data);
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          this.onPickRoom(data);
        });
      }
      const lab = new CSS2DObject(el);
      const [x, z] = this.to3(...p);
      lab.position.set(x, y + h, z);
      g.add(lab);
    };
    for (const [x0, y0, x1, y1] of show.room?.rects || []) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), new THREE.MeshBasicMaterial({ color: 0x0fd3e0, transparent: true, opacity: 0.38, depthWrite: false }));
      const [x, z] = this.to3((x0 + x1) / 2, (y0 + y1) / 2);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, y + 0.09, z);
      m.renderOrder = 4;
      m.visible = !this.inside;
      g.add(m);
    }
    const pts = [];
    for (const [a, b, text] of show.dims || []) {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const n = [(-(b[1] - a[1]) / L) * 0.12, ((b[0] - a[0]) / L) * 0.12];
      for (const [p, q] of [[a, b], [[a[0] - n[0], a[1] - n[1]], [a[0] + n[0], a[1] + n[1]]], [[b[0] - n[0], b[1] - n[1]], [b[0] + n[0], b[1] + n[1]]]]) for (const e of [p, q]) {
        const [x, z] = this.to3(...e);
        pts.push(new THREE.Vector3(x, y + 0.12, z));
      }
      label('room-dim', text, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 0.15);
    }
    if (pts.length) {
      const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x0b3a52, depthTest: false, transparent: true }));
      l.renderOrder = 9;
      g.add(l);
    }
    for (const t of show.tags || []) label('room-tag', t.html, t.p, 1, { room: t.key });
    for (const t of show.pins || []) label(`room-pin ${t.id[0]}${t.on ? ' on' : ''}`, t.html, t.p, t.y, { pin: t.id });
    this.roomLayer = g;
    this.extras.add(g);
    this.invalidate(false);
  }
  // from above, close enough to read one room
  focusRoom([x0, y0, x1, y1]) {
    const f = this.current;
    if (!f) return;
    const [x, z] = this.to3((x0 + x1) / 2, (y0 + y1) / 2);
    const s = Math.max(5, x1 - x0, y1 - y0);
    this.flyTo(new THREE.Vector3(x, f.elev + 0.3, z), new THREE.Vector3(x + s * 0.12, f.elev + s * 2, z + s * 0.42), 900);
  }

  // a partition being considered: tinted halves, the new wall and the doors it needs
  // { parts: [{ poly, color, title, sub, door: { c, u, w, isNew } }], walls: [[p, q]] to be built, gone: [{ a, b }] walls to be removed }
  setPreview(s) {
    this.dropExtra('preview');
    if (!this.current || !s) return;
    if (this.inside) this.fitFloor(); // to be seen from above
    const g = new THREE.Group();
    const y = this.current.elev + 0.3;
    const bar = (a, b, h, t, color, opacity, y0 = 0) => {
      const [x0, z0] = this.to3(a[0], a[1]);
      const [x1, z1] = this.to3(b[0], b[1]);
      const m = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(x1 - x0, z1 - z0), h, t), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
      m.position.set((x0 + x1) / 2, y + y0 + h / 2, (z0 + z1) / 2);
      m.rotation.y = Math.atan2(-(z1 - z0), x1 - x0);
      m.renderOrder = 7;
      g.add(m);
      return m;
    };
    for (const p of s.parts) {
      const shape = new THREE.Shape(p.poly.map((q) => new THREE.Vector2(q[0] - this.origin[0], q[1] - this.origin[1])));
      const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({ color: p.color, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide }));
      m.rotation.x = -Math.PI / 2;
      m.position.y = y + 0.07;
      m.renderOrder = 3;
      g.add(m);
      if (p.door) {
        const half = (k) => [p.door.c[0] + p.door.u[0] * p.door.w * k, p.door.c[1] + p.door.u[1] * p.door.w * k];
        bar(half(-0.5), half(0.5), DOOR_H, 0.24, p.door.isNew ? 0x18a558 : 0x8a5a2b, 0.75);
      }
      const el = document.createElement('div');
      el.className = 'split-label';
      el.style.setProperty('--c', p.color);
      el.innerHTML = `<b>${p.title}</b><span>${p.sub}</span>`;
      const lp = labelPoint(p.poly);
      const [x, z] = this.to3(lp[0], lp[1]);
      const lab = new CSS2DObject(el);
      lab.position.set(x, y + 1.6, z);
      g.add(lab);
    }
    if (s.walls?.length) {
      const ws = s.walls.map(([p, q]) => bar(p, q, WALL_H, 0.2, 0x0fb5c2, 0.7));
      const t0 = performance.now();
      this.anims.set('split', (t) => {
        if (!ws[0].parent?.parent) return true;
        for (const w of ws) w.material.opacity = 0.6 + 0.25 * Math.sin((t - t0) / 300);
        return false;
      });
    }
    for (const c of s.gone || []) bar(c.a, c.b, WALL_H + 0.05, 0.28, 0xd13b3b, 0.55);
    this.preview = g;
    this.extras.add(g);
    // the unit's own label would sit on top of the two new ones
    this.tiles.children.forEach((o) => o.element && (o.element.style.visibility = s.hide?.includes(o.element.dataset.unit) ? 'hidden' : ''));
  }
  clearPreview() {
    this.dropExtra('preview');
    this.tiles.children.forEach((o) => o.element && (o.element.style.visibility = ''));
  }

  buildFurniture(fit, f) {
    const g = new THREE.Group();
    if (fit.pairs?.length) this.addDesks(g, fit.pairs, f);
    const plan = this.building.plans[f.key];
    for (const r of fit.rooms || []) this.addRoom(g, r, f, r.kind === 'phone' ? null : roomDoor(plan, fit, r));
    for (const r of fit.props || []) this.addProp(g, r, f);
    return bake(g);
  }

  // two desks, two chairs, two screens per facing pair
  addDesks(g, pairs, f) {
    const n = pairs.length * 2;
    const top = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.04, 0.7), M.desk, n);
    const leg = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.7, 0.04), M.desk, n);
    const seat = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.08, 0.5), M.chair, n);
    const back = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.5, 0.06), M.chair, n);
    const scr = new THREE.InstancedMesh(new THREE.BoxGeometry(0.56, 0.34, 0.03), M.screen, n);
    const base = f.elev + 0.3;
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    let k = 0;
    for (const p of pairs) {
      for (const side of [1, -1]) {
        // plan offsets across the bench (perpendicular to its axis)
        const off = (d) => (p.horiz ? [p.c[0], p.c[1] + side * d] : [p.c[0] + side * d, p.c[1]]);
        const yaw = (p.horiz ? 0 : Math.PI / 2) + (side > 0 ? 0 : Math.PI);
        q.setFromEuler(new THREE.Euler(0, yaw, 0));
        const put = (mesh, d, y, sx = p.w * 0.96) => {
          const [x, z] = this.to3(...off(d));
          m4.compose(new THREE.Vector3(x, base + y, z), q, new THREE.Vector3(sx, 1, 1));
          mesh.setMatrixAt(k, m4);
        };
        put(top, 0.35, 0.74);
        put(leg, 0.02, 0.37);
        put(scr, 0.16, 0.98, 1);
        put(seat, 0.98, 0.46, 1);
        put(back, 1.22, 0.75, 1);
        k++;
      }
    }
    for (const m of [top, leg, seat, back, scr]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.instanceMatrix.needsUpdate = true;
      g.add(m);
    }
  }

  // glass rooms: meeting rooms of any size, office, pantry, phone booth
  addRoom(g, r, f, door) {
    const base = f.elev + 0.3;
    const [x0, y0, x1, y1] = r.rect;
    const [cx, cz] = this.to3((x0 + x1) / 2, (y0 + y1) / 2);
    const W = x1 - x0;
    const D = y1 - y0;
    const H = r.kind === 'phone' ? 2.3 : 2.7;
    const box = (w, h, d, mat, x, y, z) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(cx + x, base + y, cz + z);
      m.castShadow = true;
      g.add(m);
      return m;
    };
    const meet = ['meeting', 'huddle', 'board'].includes(r.kind);
    const fl = box(W - 0.1, 0.03, D - 0.1, meet ? M.meetFloor : r.kind === 'pantry' ? M.pantryFloor : M.officeFloor, 0, 0.02, 0);
    fl.castShadow = false;
    fl.receiveShadow = true;
    // glass partitions with a slim frame on top
    const pane = (w, h, d, x, y, z) => {
      const gl = box(w, h, d, M.roomGlass, x, y, z);
      gl.castShadow = false;
      gl.renderOrder = 4;
    };
    for (const [px, pz, w, d] of [[0, -D / 2, W, 0.05], [0, D / 2, W, 0.05], [-W / 2, 0, 0.05, D], [W / 2, 0, 0.05, D]]) {
      if (door && Math.sign(px) === door.out[0] && Math.sign(pz) === -door.out[1]) {
        // a doorway with its frame and the leaf standing open into the room
        const flat = w > d;
        const L = flat ? w : d;
        const c = flat ? door.c[0] - (x0 + x1) / 2 : (y0 + y1) / 2 - door.c[1];
        const top = 2.12;
        const part = (from, to, h, y) => to - from > 0.02 && (flat ? pane(to - from, h, d, (from + to) / 2, y, pz) : pane(w, h, to - from, px, y, (from + to) / 2));
        part(-L / 2, c - door.w / 2, H, H / 2);
        part(c + door.w / 2, L / 2, H, H / 2);
        part(c - door.w / 2, c + door.w / 2, H - top, (H + top) / 2);
        const post = (a, wd, h, y) => (flat ? box(wd, h, 0.08, M.roomFrame, a, y, pz) : box(0.08, h, wd, M.roomFrame, px, y, a)).castShadow = false;
        for (const s of [-1, 1]) post(c + (s * door.w) / 2, 0.05, top, top / 2);
        post(c, door.w, 0.06, top);
        const [ix, iz] = [-door.out[0], door.out[1]];
        const hinge = c + (c < 0 ? -1 : 1) * (door.w / 2 - 0.03); // on the side of the nearer corner
        const reach = door.w / 2;
        flat ? box(0.04, 2.08, door.w - 0.08, M.door, hinge, 1.05, pz + iz * reach) : box(door.w - 0.08, 2.08, 0.04, M.door, px + ix * reach, 1.05, hinge);
      } else pane(w, H, d, px, H / 2, pz);
      box(w + 0.04, 0.06, d + 0.04, M.roomFrame, px, H, pz).castShadow = false;
    }
    const long = W >= D;
    // place along the long side (a) and across it (b)
    const at = (a, b) => (long ? [a, b] : [b, a]);
    const LS = Math.max(W, D);
    if (meet) {
      const tl = LS - (r.kind === 'huddle' ? 1.3 : 1.6);
      const tw = r.kind === 'board' ? 1.3 : r.kind === 'huddle' ? 0.8 : 1.0;
      const [tx, tz] = long ? [tl, tw] : [tw, tl];
      box(tx, 0.05, tz, M.meetTable, 0, 0.74, 0);
      const nSide = Math.max(1, Math.round((r.cap || 8) / 2) - (r.kind === 'huddle' ? 0 : 1));
      for (let i = 0; i < nSide; i++)
        for (const side of [-1, 1]) {
          const a = nSide === 1 ? 0 : -tl / 2 + 0.35 + (i * (tl - 0.7)) / (nSide - 1);
          const [x, z] = at(a, side * (tw / 2 + 0.35));
          box(0.45, 0.45, 0.45, M.chair, x, 0.25, z);
        }
      if (r.kind !== 'huddle')
        for (const e of [-1, 1]) {
          const [x, z] = at(e * (tl / 2 + 0.35), 0);
          box(0.45, 0.45, 0.45, M.chair, x, 0.25, z);
        }
    } else if (r.kind === 'pantry') {
      box(long ? W - 0.4 : 0.6, 0.9, long ? 0.6 : D - 0.4, M.desk, long ? 0 : -W / 2 + 0.4, 0.45, long ? -D / 2 + 0.4 : 0);
      const table = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.05, 20), M.meetTable);
      table.position.set(cx + (long ? 0 : 0.4), base + 0.74, cz + (long ? 0.4 : 0));
      g.add(table);
    } else if (r.kind === 'office') {
      const [dx, dz] = long ? [0.8, 1.8] : [1.8, 0.8];
      const [x, z] = at(-0.35, 0);
      box(dx, 0.05, dz, M.meetTable, x, 0.74, z);
      const [sx, sz] = at(-1.1, 0);
      box(0.55, 0.6, 0.55, M.chair, sx, 0.32, sz);
      for (const side of [-0.45, 0.45]) {
        const [gx, gz] = at(0.55, side);
        box(0.45, 0.45, 0.45, M.chair, gx, 0.25, gz);
      }
      const [kx, kz] = at(-LS / 2 + 0.25, 0);
      box(long ? 0.35 : 1.8, 1.1, long ? 1.8 : 0.35, M.cabinet, kx, 0.55, kz);
    } else if (r.kind === 'phone') {
      box(0.9, 0.05, 0.4, M.desk, 0, 1.0, -0.3);
      box(0.4, 0.55, 0.4, M.chair, 0, 0.28, 0.2);
    }
    const el = document.createElement('div');
    el.className = `room-label rl-${r.kind}`; // prefixed: ".phone" is a device frame elsewhere on the site
    el.textContent = r.label || (r.kind === 'meeting' ? `Họp ${r.cap}` : 'Pantry');
    const lab = new CSS2DObject(el);
    lab.position.set(cx, base + H + 0.4, cz);
    g.add(lab);
  }

  // open furniture; local +y of the plan is the front, turned by quarter turns
  addProp(g, r, f) {
    const [x0, y0, x1, y1] = r.rect;
    const [cx, cz] = this.to3((x0 + x1) / 2, (y0 + y1) / 2);
    const o = new THREE.Group();
    o.position.set(cx, f.elev + 0.3, cz);
    o.rotation.y = ((r.r || 0) * Math.PI) / 2;
    const box = (w, h, d, mat, x, y, front) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, -front);
      m.castShadow = m.receiveShadow = true;
      o.add(m);
      return m;
    };
    const plant = (x, front, y = 0) => {
      box(0.28, 0.35, 0.28, M.cabinet, x, y + 0.18, front);
      const l = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32, 0), M.leaf);
      l.position.set(x, y + 0.65, -front);
      l.castShadow = true;
      o.add(l);
    };
    if (r.kind === 'reception') {
      box(2.3, 1.08, 0.12, M.accent, 0, 0.54, 0.62);
      box(2.3, 0.05, 0.4, M.desk, 0, 1.1, 0.55);
      box(2.2, 0.05, 0.6, M.desk, 0, 0.74, 0.25);
      box(0.56, 0.34, 0.03, M.screen, 0.3, 0.96, 0.35);
      box(0.5, 0.5, 0.5, M.chair, 0, 0.28, -0.45);
      plant(-1.0, -0.6);
    } else if (r.kind === 'sofa') {
      box(2.7, 0.02, 2.3, M.rug, 0, 0.02, 0).castShadow = false;
      box(2.1, 0.42, 0.85, M.sofa, 0, 0.22, -0.7);
      box(2.1, 0.4, 0.2, M.sofa, 0, 0.6, -1.02);
      box(1.1, 0.06, 0.6, M.meetTable, 0, 0.4, 0.15);
      box(0.7, 0.42, 0.6, M.sofa, -0.65, 0.22, 0.8);
      box(0.7, 0.42, 0.6, M.sofa, 0.65, 0.22, 0.8);
    } else if (r.kind === 'cabinet') {
      for (const x of [-0.8, 0, 0.8]) box(0.78, 1.15, 0.44, M.cabinet, x, 0.58, 0);
      plant(-0.8, 0, 1.15);
      plant(0.8, 0, 1.15);
    } else {
      // fittings of parking floors, shops, apartments and amenities; W across, D deep in their own directions
      const quarter = (r.r || 0) % 2 === 1;
      const [W, D] = quarter ? [y1 - y0, x1 - x0] : [x1 - x0, y1 - y0];
      if (r.kind === 'car' || r.kind === 'bay') {
        for (const s of [-1, 1]) box(0.08, 0.02, D, M.paintLine, s * 1.26, 0.02, 0).castShadow = false;
        if (r.kind === 'car') {
          const paint = M[CARS[Math.abs(Math.round(x0 * 7 + y0 * 3)) % CARS.length]];
          box(1.8, 0.62, 4.3, paint, 0, 0.6, 0);
          box(1.6, 0.52, 2.2, M.screen, 0, 1.15, -0.2);
          for (const f2 of [-1.35, 1.35]) box(1.84, 0.6, 0.6, M.chair, 0, 0.31, f2);
        }
      } else if (r.kind === 'bike') {
        box(0.16, 0.5, 1.5, M[CARS[Math.abs(Math.round(x0 * 5 + y0)) % CARS.length]], 0, 0.55, 0);
        box(0.12, 0.5, 1.7, M.chair, 0, 0.26, 0);
        box(0.55, 0.05, 0.06, M.chair, 0, 0.98, 0.5);
      } else if (r.kind === 'counter') {
        box(W, 0.95, D, M.accent, 0, 0.48, 0);
        box(W + 0.1, 0.05, D + 0.1, M.desk, 0, 0.97, 0);
        box(0.35, 0.3, 0.05, M.screen, 0.5, 1.15, 0);
      } else if (r.kind === 'shelf') {
        box(W, 1.35, 0.06, M.cabinet, 0, 0.68, 0);
        for (const y of [0.25, 0.65, 1.05]) box(W, 0.04, D, M.cabinet, 0, y, 0);
        for (const [x, y] of [[-0.5, 0.42], [0.35, 0.42], [-0.2, 0.82], [0.55, 0.82], [0, 1.22]]) box(0.4, 0.26, D * 0.8, x < 0 ? M.goods : M.sofa, x, y, 0);
      } else if (r.kind === 'bed') {
        box(W, 0.3, D, M.meetTable, 0, 0.16, 0);
        box(W - 0.06, 0.22, D - 0.1, M.linen, 0, 0.42, 0);
        box(W, 0.95, 0.08, M.meetTable, 0, 0.48, D / 2);
        for (const s of [-0.36, 0.36]) box(0.6, 0.12, 0.38, M.linen, s, 0.58, D / 2 - 0.35);
        box(W - 0.02, 0.06, D * 0.5, M.sofa, 0, 0.55, -D / 4 + 0.05);
      } else if (r.kind === 'toilet') {
        box(W * 0.95, 0.4, D * 0.6, M.linen, 0, 0.2, -D * 0.12);
        box(W, 0.75, D * 0.3, M.linen, 0, 0.38, D * 0.33);
      } else if (r.kind === 'basin') {
        box(W, 0.12, D, M.linen, 0, 0.82, 0);
        box(W * 0.8, 0.7, D * 0.7, M.cabinet, 0, 0.38, 0);
      } else if (r.kind === 'shower') {
        box(W, 0.05, D, M.linen, 0, 0.03, 0);
        box(W, 1.95, 0.02, M.roomGlass, 0, 1.0, -D / 2).castShadow = false;
        box(0.05, 2.05, 0.05, M.roomFrame, W / 2 - 0.08, 1.05, D / 2 - 0.08);
      } else if (r.kind === 'wardrobe') {
        box(W, 2.2, D, M.cabinet, 0, 1.1, 0);
      } else if (r.kind === 'kitchen') {
        box(W, 0.88, D, M.cabinet, 0, 0.44, 0);
        box(W, 0.04, D + 0.02, M.meetTable, 0, 0.9, 0);
        box(0.5, 0.02, 0.4, M.screen, 0.3, 0.93, 0);
      } else if (r.kind === 'dining') {
        box(1.1, 0.05, 0.8, M.meetTable, 0, 0.74, 0);
        box(0.1, 0.72, 0.1, M.meetTable, 0, 0.36, 0);
        for (const [x, f2] of [[-0.3, 0.6], [0.3, 0.6], [-0.3, -0.6], [0.3, -0.6]]) box(0.4, 0.45, 0.4, M.chair, x, 0.23, f2);
      } else if (r.kind === 'couch') {
        box(W, 0.4, D, M.sofa, 0, 0.22, 0);
        box(W, 0.4, 0.2, M.sofa, 0, 0.6, D / 2 - 0.1);
      } else if (r.kind === 'treadmill') {
        box(W, 0.18, D, M.chair, 0, 0.1, 0);
        box(W, 0.06, 0.1, M.chair, 0, 1.2, D / 2 - 0.1);
        for (const s of [-1, 1]) box(0.06, 1.1, 0.06, M.roomFrame, s * (W / 2 - 0.05), 0.65, D / 2 - 0.1);
      } else if (r.kind === 'bench') {
        box(0.35, 0.12, D, M.chair, 0, 0.45, 0);
        box(1.2, 0.05, 0.05, M.roomFrame, 0, 1.05, D / 2 - 0.3);
        for (const s of [-1, 1]) box(0.08, 0.3, 0.3, M.chair, s * 0.6, 1.05, D / 2 - 0.3);
      } else if (r.kind === 'pool') {
        box(W, 0.22, D, M.cabinet, 0, 0.11, 0);
        box(W - 0.6, 0.02, D - 0.6, M.water, 0, 0.24, 0).castShadow = false;
      } else if (r.kind === 'mat') {
        box(W, 0.02, D, M.mat, 0, 0.02, 0).castShadow = false;
        for (let i = 0; i < 5; i++) box(0.7, 0.03, 1.7, i % 2 ? M.sofa : M.accent, -W / 2 + 1.2 + i * 1.6, 0.05, 0).castShadow = false;
      }
    }
    g.add(o);
    if (r.tag) {
      const el = document.createElement('div');
      el.className = 'room-label';
      el.textContent = r.tag;
      const lab = new CSS2DObject(el);
      lab.position.set(cx, f.elev + 2.2, cz);
      g.add(lab);
    }
  }

  // look almost straight down on one unit: for arranging furniture (`low`, `top` = shares of the view covered by toolbars)
  planView(unit, { low = 0.3, top = 0, ms = 900 } = {}) {
    const f = this.current;
    if (!f) return;
    const xs = unit.poly.map((p) => p[0]);
    const ys = unit.poly.map((p) => p[1]);
    const [w, h] = [Math.max(...xs) - Math.min(...xs) + 2, Math.max(...ys) - Math.min(...ys) + 2];
    const [x, z] = this.to3((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2);
    const t = Math.tan((LENS * RAD) / 2);
    const dist = Math.max(h / (2 * t * Math.max(0.25, 1 - low - top)), w / (2 * t * this.camera.aspect)) * 1.06 + 3;
    const dz = dist * t * (low - top);
    this.flyTo(new THREE.Vector3(x, f.elev + 0.3, z + dz), new THREE.Vector3(x, f.elev + 0.3 + dist * 0.96, z + dz + dist * 0.28), ms);
  }

  // sun map from sunMap(): coloured texture laid on the floor
  setSunMap(map) {
    if (this.sunLayer) {
      this.sunLayer.geometry.dispose();
      this.sunLayer.material.map.dispose();
      this.extras.remove(this.sunLayer);
      this.sunLayer = null;
    }
    const f = this.current;
    if (!f || !map) return;
    const data = new Uint8Array(map.nx * map.ny * 4);
    const stops = [
      [0.5, [255, 240, 160, 120]],
      [2, [255, 196, 70, 165]],
      [4, [246, 120, 40, 190]],
      [7, [214, 50, 40, 210]],
    ];
    const col = (h) => {
      if (h <= 0) return [120, 150, 200, 34];
      if (h <= stops[0][0]) return stops[0][1];
      for (let i = 1; i < stops.length; i++) {
        if (h <= stops[i][0]) {
          const k = (h - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]);
          return stops[i][1].map((v, j) => lerp(stops[i - 1][1][j], v, k));
        }
      }
      return stops[stops.length - 1][1];
    };
    for (let i = 0; i < map.nx * map.ny; i++) {
      const c = map.inside[i] ? col(map.hours[i]) : [0, 0, 0, 0];
      data.set(c.map(Math.round), i * 4);
    }
    const tex = new THREE.DataTexture(data, map.nx, map.ny, THREE.RGBAFormat);
    tex.magFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    const W = map.nx * map.step;
    const H = map.ny * map.step;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }));
    mesh.rotation.x = -Math.PI / 2;
    const [x, z] = this.to3(map.minX + W / 2, map.minY + H / 2);
    mesh.position.set(x, f.elev + 0.37, z);
    mesh.renderOrder = 3;
    this.sunLayer = mesh;
    this.extras.add(mesh);
  }

  setOverlay2D(on) {
    const d = this.current && this.detail.get(this.current.key);
    if (!d) return;
    if (on && this.inside) this.fitFloor();
    d.lines.visible = on;
    d.walls.visible = !on;
  }

  // drawing -> walls rising up
  playExtrude(done) {
    if (this.inside) this.fitFloor();
    const d = this.current && this.detail.get(this.current.key);
    if (!d) return;
    d.lines.visible = true;
    d.walls.visible = true;
    d.walls.scale.y = 0.001;
    let t0 = null;
    this.anims.set('grow', (t) => {
      t0 ??= t + 600;
      const k = Math.min(1, Math.max(0, (t - t0) / 1800));
      d.walls.scale.y = Math.max(0.001, 1 - Math.pow(1 - k, 3));
      // a photo stays a moment longer, so that the walls can be compared with it
      if (k >= 1 && t - t0 > (d.plan.picture ? 3400 : 0)) {
        d.lines.visible = false;
        done?.();
        return true;
      }
      return false;
    });
  }

  // Standing at `spot` (plan metres) and looking along `look`. The point turned around is an arm's length ahead, so
  // dragging turns the head instead of carrying the visitor through walls.
  insideView(unit, look, spot = labelPoint(unit.poly)) {
    const [x, z] = this.to3(...(nearestFree(this.ground(), spot, 3) || spot));
    if (this.third) {
      const at = new THREE.Vector3(x, this.current.elev + CHEST, z);
      const flat = Math.sin(this.tilt) * BEHIND;
      this.bearing = Math.atan2(look[1], look[0]);
      this.flyTo(at, at.clone().add(new THREE.Vector3(-look[0] * flat, Math.cos(this.tilt) * BEHIND, look[1] * flat)), 1100, true);
      return;
    }
    const y = this.current.elev + EYE;
    this.flyTo(new THREE.Vector3(x + look[0] * AHEAD, y - AHEAD * 0.1, z - look[1] * AHEAD), new THREE.Vector3(x, y, z), 1100, true);
  }

  // Inside a room dragging pulls the picture along, the wheel works like a zoom lens and one may look up a little.
  lookAround(on) {
    const changed = this.inside !== on;
    this.inside = on;
    if (!on) this.third = false;
    const eyes = on && !this.third;
    this.range ??= [this.controls.minDistance, this.controls.maxDistance];
    [this.controls.minDistance, this.controls.maxDistance] = this.third ? [0, 14] : this.range;
    this.controls.rotateSpeed = eyes ? -0.4 : 1;
    this.controls.enableZoom = !eyes;
    this.controls.enablePan = !on;
    this.controls.maxPolarAngle = Math.PI * (eyes ? 0.62 : this.third ? 0.47 : 0.495);
    if (!on) this.setArrows([]);
    if (this.roomLayer) for (const o of this.roomLayer.children) if (!o.isCSS2DObject) o.visible = !on;
    this.showRoom();
    if (!changed) return;
    this.anims.delete('walk');
    this.held.clear();
    this.point(null);
    if (this.sunAt) this.setSun(...this.sunAt);
    this.onInside(on);
  }

  // Ceiling, lamps and floor finish of the floor one stands on; unit colours and labels make way for them.
  showRoom() {
    const d = this.inside && this.current ? this.detail.get(this.current.key) : null;
    for (const x of this.detail.values()) {
      if (x.room) x.room.visible = x === d;
      if (x.arcs) x.arcs.visible = x !== d;
    }
    this.tiles.visible = !d;
    for (const k of ['meetFloor', 'pantryFloor', 'officeFloor']) M[k].visible = !d; // colours that mark rooms on the plan
    this.labels.domElement.classList.toggle('inside', !!d);
    if (!d) return;
    if (!d.room) d.group.add((d.room = buildInterior(d.plan, { rects: this.rects(d.plan), origin: this.origin, height: WALL_H, finish: this.finish, home: this.current.use === 'apartment' })));
    setFinish(d.room, this.finishPicked ? this.finish : this.current.use === 'apartment' ? 'wood' : this.finish);
    setOpen(d.room, this.third);
  }
  setFinish(k) {
    this.finish = k;
    this.finishPicked = true;
    this.showRoom();
  }

  // ---- walking
  toPlan(v) {
    return [v.x + this.origin[0], this.origin[1] - v.z];
  }
  // where the visitor stands and looks, in plan terms
  here() {
    const d = this.controls.target.clone().sub(this.camera.position);
    const l = Math.hypot(d.x, d.z) || 1;
    return { p: this.toPlan(this.third ? this.controls.target : this.camera.position), dir: [d.x / l, -d.z / l] };
  }
  // Eyes or third person, staying where one is.
  setThird(on) {
    if (!this.inside || this.third === on) return;
    const { p, dir } = this.here();
    this.third = on;
    this.insideView(null, dir, p);
  }
  // Turn slowly towards a plan angle.
  face(angle, ms = 0) {
    const { dir } = this.here();
    const from = Math.atan2(dir[1], dir[0]);
    const by = Math.atan2(Math.sin(angle - from), Math.cos(angle - from));
    this.bearing = angle;
    if (Math.abs(by) < 0.02) return;
    let done = 0;
    this.animate('walk', ms || 300 + Math.abs(by) * 380, (k) => {
      const s = k * k * (3 - 2 * k);
      const { dir: d } = this.here();
      this.turn(Math.atan2(d[1], d[0]) + by * (s - done), 1);
      done = s;
    });
  }
  // Every frame: the figure stands where the visitor is, strides while moving, and the camera behind rises over walls.
  follow(t) {
    const busy = this.anims.has('cam') || this.anims.has('walk') || this.anims.has('keys');
    if (this.inside && this.wasBusy && !busy) this.onSettled();
    this.wasBusy = busy;
    const show = this.inside && this.third && !!this.current;
    if (!show) {
      if (this.visitor?.visible) {
        this.visitor.visible = false;
        this.dirty = true;
      }
      return false;
    }
    if (!this.visitor) {
      this.visitor = makeVisitor();
      this.scene.add(this.visitor);
    }
    const v = this.visitor;
    const at = this.controls.target;
    const [dx, dz] = [at.x - v.position.x, at.z - v.position.z];
    const step = Math.hypot(dx, dz);
    const dt = Math.min(60, t - (this.followAt ?? t));
    this.followAt = t;
    if (!v.visible) this.dirty = true;
    v.visible = true;
    v.position.set(at.x, this.current.elev + 0.3, at.z);
    let moving = false;
    if (step > 0.002 && step < 0.6 && !this.anims.has('cam')) {
      this.bearing = Math.atan2(-dz, dx);
      this.stride = (this.stride || 0) + step * 4.4;
      v.userData.stride(this.stride);
      moving = this.striding = true;
    } else if (this.striding) {
      this.striding = false;
      v.userData.stride(null);
      this.dirty = true;
    }
    const want = this.bearing || 0;
    const off = Math.atan2(Math.sin(want - v.rotation.y), Math.cos(want - v.rotation.y));
    if (Math.abs(off) > 0.01) {
      v.rotation.y += off * (1 - Math.exp(-dt / 120));
      moving = true;
    }
    if (!this.anims.has('cam') && !this.gripped) {
      const s = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(at));
      const { p, dir } = this.here();
      // a doorway straight behind is no way to look through: its lintel and jambs count, so look to both sides as well
      const back = Math.atan2(-dir[1], -dir[0]);
      const wall = Math.min(...[-0.42, -0.21, 0, 0.21, 0.42].map((a) => this.sightOf()(p, [Math.cos(back + a), Math.sin(back + a)])[0] * Math.cos(a)));
      // as low as wished while the feet still show over that wall
      let phi = this.tilt;
      while (phi > 0.1 && Math.sin(phi) * s.radius > wall - 0.05 && ((CHEST - 0.3 + Math.cos(phi) * s.radius) * wall) / (Math.sin(phi) * s.radius) < WALL_H + 0.1) phi -= 0.03;
      if (Math.abs(phi - s.phi) > 0.004) {
        s.phi += (phi - s.phi) * (1 - Math.exp(-dt / 170));
        this.camera.position.setFromSpherical(s).add(at);
        this.camera.lookAt(at);
        moving = true;
      }
    }
    if (moving) this.dirty = true;
    return moving;
  }
  sightOf() {
    const plan = this.building.plans[this.current.key];
    this.sight = this.sight?.plan === plan ? this.sight : { plan, look: sightLines(plan).look };
    return this.sight.look;
  }
  // Arrows on the floor that lead on: [{ id, p, dir, name }]
  setArrows(list) {
    if (!list.length && !this.arrows.length) return;
    this.arrowLayer?.removeFromParent();
    this.arrowLayer?.traverse((o) => o.isCSS2DObject && o.element.remove());
    this.arrows = list;
    this.arrowLayer = null;
    this.invalidate(false);
    if (!list.length || !this.current) return;
    if (!this.arrowGeo) {
      const s = new THREE.Shape([[-0.2, 0.34], [0.02, 0.34], [0.3, 0], [0.02, -0.34], [-0.2, -0.34], [0.08, 0]].map((q) => new THREE.Vector2(...q)));
      this.arrowGeo = new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2);
      this.arrowMat = [new THREE.MeshBasicMaterial({ color: 0xffffff, depthWrite: false, transparent: true }), new THREE.MeshBasicMaterial({ color: 0x0b2e3c, opacity: 0.45, depthWrite: false, transparent: true })];
    }
    const g = new THREE.Group();
    for (const a of list) {
      const [x, z] = this.to3(...a.p);
      for (const [k, y, size] of [[1, 0.345, 1.22], [0, 0.35, 1]]) {
        const m = new THREE.Mesh(this.arrowGeo, this.arrowMat[k]);
        m.position.set(x, this.current.elev + y, z);
        m.rotation.y = Math.atan2(a.dir[1], a.dir[0]);
        m.scale.setScalar(size);
        m.renderOrder = 6 - k;
        g.add(m);
      }
      const el = document.createElement('button');
      el.className = 'floor-go';
      el.textContent = a.name;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onArrow(a.id);
      });
      const lab = new CSS2DObject(el);
      lab.position.set(x + a.dir[0] * 0.55, this.current.elev + 0.42, z - a.dir[1] * 0.55);
      g.add(lab);
    }
    this.arrowLayer = g;
    this.scene.add(g);
  }
  ground() {
    return (this.grid ??= walkGrid(this.building.plans[this.current.key], this.fit));
  }
  // `face`: turn towards where one is going (for goals picked on the little map). Returns false when there is no way.
  walkTo(goal, { face = false, then = null, pace = 3.4 } = {}) {
    if (!this.inside || this.anims.has('cam')) return false;
    const g = this.ground();
    const { p } = this.here();
    const start = nearestFree(g, p) || p;
    const to = nearestFree(g, goal, 1.5);
    if (!to) return false;
    const path = findPath(g, start, to);
    const [cam, aim] = [this.camera.position, this.controls.target];
    if (!path) {
      // a part of the floor without a door in the drawing: over there in one go
      const [x, z] = this.to3(...to);
      const [px, pz] = this.to3(...p);
      const by = new THREE.Vector3(x - px, 0, z - pz);
      this.flyTo(aim.clone().add(by), cam.clone().add(by), 700, true);
      return true;
    }
    path[0] = p;
    this.setArrows([]);
    let [lx, lz] = this.to3(...p);
    const marks = [0];
    for (let i = 1; i < path.length; i++) marks.push(marks[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    const total = marks.at(-1);
    let last = performance.now();
    this.point(to);
    this.animate(
      'walk',
      Math.max(450, Math.min(pace < 3.4 ? 9000 : 5200, (total / pace) * 1000 + 250)),
      (k) => {
        const s = total * (k * k * (3 - 2 * k));
        const i = Math.max(1, marks.findIndex((m) => m >= s - 1e-9));
        const f = (s - marks[i - 1]) / (marks[i] - marks[i - 1] || 1);
        const [x, z] = this.to3(lerp(path[i - 1][0], path[i][0], f), lerp(path[i - 1][1], path[i][1], f));
        const by = new THREE.Vector3(x - lx, 0, z - lz);
        [lx, lz] = [x, z];
        cam.add(by);
        aim.add(by);
        const now = performance.now();
        if ((face || this.third) && total > 0.6) this.turn(Math.atan2(path[i][1] - path[i - 1][1], path[i][0] - path[i - 1][0]), k >= 1 && !this.third && then === null ? 1 : 1 - Math.exp(-(now - last) / (this.third ? 620 : 260)));
        last = now;
      },
      () => {
        this.point(null);
        if (face && then === null && !this.third) this.faceOpen();
      },
    );
    return true;
  }
  // nobody wants to end up with the nose against a wall: turn to where one can see furthest, to a window if there is one
  faceOpen() {
    const { p, dir } = this.here();
    if (this.sightOf()(p, dir)[0] > 3) return;
    const from = Math.atan2(dir[1], dir[0]);
    let best = null;
    for (let i = 0; i < 24; i++) {
      const by = ((i > 12 ? i - 24 : i) * Math.PI) / 12;
      const [far, glass] = this.sight.look(p, [Math.cos(from + by), Math.sin(from + by)]);
      const score = Math.min(far, 9) + (glass ? 2 : 0) - Math.abs(by) * 0.4;
      if (!best || score > best.score) best = { by, score };
    }
    let done = 0;
    this.animate('walk', 300 + Math.abs(best.by) * 220, (k) => {
      const s = k * k * (3 - 2 * k);
      const { dir: d } = this.here();
      this.turn(Math.atan2(d[1], d[0]) + best.by * (s - done), 1);
      done = s;
    });
  }
  // straight ahead, up to what is in the way
  walkAhead(d) {
    const { p, dir } = this.here();
    const to = walkTarget(this.ground(), p, dir, d);
    return to ? this.walkTo(to) : false;
  }
  // turn the head towards a plan angle by the share `k`
  turn(angle, k) {
    const off = this.controls.target.clone().sub(this.camera.position);
    const now = Math.atan2(-off.z, off.x);
    const by = Math.atan2(Math.sin(angle - now), Math.cos(angle - now)) * k;
    off.applyAxisAngle(new THREE.Vector3(0, 1, 0), by);
    if (this.third) this.camera.position.copy(this.controls.target).sub(off);
    else this.controls.target.copy(this.camera.position).add(off);
  }
  // keys held down: ahead, back, left, right, turnLeft, turnRight
  walkKey(what, down) {
    if (!down) return this.held.delete(what);
    if (!this.inside || this.anims.has('cam')) return;
    this.anims.delete('walk');
    this.point(null);
    this.setArrows([]);
    this.held.add(what);
    if (this.anims.has('keys')) return;
    let last = null;
    this.anims.set('keys', (t) => {
      if (!this.inside || !this.held.size) return true;
      const dt = last === null ? 0.016 : Math.min(0.06, (t - last) / 1000);
      last = t;
      const on = (k) => (this.held.has(k) ? 1 : 0);
      const { p, dir } = this.here();
      const spin = on('turnLeft') - on('turnRight');
      if (spin) this.turn(Math.atan2(dir[1], dir[0]) + spin * 1.7 * dt, 1);
      const [a, b] = [on('ahead') - on('back'), on('right') - on('left')];
      if (!a && !b) return false;
      const step = ((on('fast') ? 4.4 : 2.4) * dt) / Math.hypot(a, b);
      const g = this.ground();
      const from = nearestFree(g, p) || p;
      const q = slide(g, from, [(dir[0] * a + dir[1] * b) * step, (dir[1] * a - dir[0] * b) * step]);
      const by = new THREE.Vector3(q[0] - p[0], 0, p[1] - q[1]);
      this.camera.position.add(by);
      this.controls.target.add(by);
      return false;
    });
  }
  // ring on the floor where a click leads to
  point(p) {
    if (!p && !this.ring?.visible) return;
    if (!this.ring) {
      this.ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.27, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x12b5c4, transparent: true, depthWrite: false }));
      this.ring.renderOrder = 5;
      this.scene.add(this.ring);
    }
    this.ring.visible = !!p;
    if (p) {
      const [x, z] = this.to3(...p);
      this.ring.position.set(x, this.current.elev + 0.34, z);
    }
    this.invalidate(false);
  }
  lens(fov) {
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  // The camera swings round its target the short way and closes in evenly, instead of cutting straight through the building.
  flyTo(target, pos, ms = 1000, inside = false) {
    this.anims.delete('zoom');
    this.anims.delete('walk');
    this.lookAround(inside);
    const lens = [this.camera.fov, inside ? (this.third ? LENS_THIRD : LENS_IN) : LENS];
    this.goal = [target, pos];
    const fromT = this.controls.target.clone();
    const a = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(fromT));
    const b = new THREE.Spherical().setFromVector3(pos.clone().sub(target));
    a.radius = Math.max(0.01, a.radius);
    const turn = b.theta - a.theta - Math.round((b.theta - a.theta) / (2 * Math.PI)) * 2 * Math.PI;
    const s = new THREE.Spherical();
    this.animate('cam', ms, (k) => {
      const e = ease(k);
      this.controls.target.lerpVectors(fromT, target, e);
      s.set(a.radius * Math.pow(b.radius / a.radius, e), lerp(a.phi, b.phi, e), a.theta + turn * e);
      this.camera.position.setFromSpherical(s).add(this.controls.target);
      if (lens[0] !== lens[1]) this.lens(lerp(lens[0], lens[1], e));
    });
  }

  // The wheel sets a distance to reach and the camera glides there.
  zoomBy(pixels, fine) {
    if (this.inside && this.anims.has('cam')) return; // on the way in
    this.anims.delete('cam');
    if (this.inside && !this.third) {
      const at = this.anims.has('zoom') ? this.zoomGoal : this.camera.fov;
      this.zoomGoal = Math.max(24, Math.min(78, at * Math.exp(Math.max(-240, Math.min(240, pixels)) * (fine ? 0.006 : 0.0008))));
      return this.animate('zoom', 260, (k) => this.lens(lerp(this.camera.fov, this.zoomGoal, k)));
    }
    const off = this.camera.position.clone().sub(this.controls.target);
    const from = this.anims.has('zoom') ? this.zoomGoal : off.length();
    this.zoomGoal = Math.max(Math.min(this.third ? 2.2 : 1.5, from), Math.min(this.third ? 13 : 900, from * Math.exp(Math.max(-240, Math.min(240, pixels)) * (fine ? 0.008 : 0.0011))));
    let last = null;
    this.anims.set('zoom', (t) => {
      const dt = last === null ? 16 : Math.min(60, t - last);
      last = t;
      off.copy(this.camera.position).sub(this.controls.target);
      const d = this.zoomGoal + (off.length() - this.zoomGoal) * Math.exp(-dt / 75);
      const done = calm.matches || Math.abs(d - this.zoomGoal) < this.zoomGoal * 0.002;
      this.camera.position.copy(this.controls.target).add(off.setLength(done ? this.zoomGoal : d));
      return done;
    });
  }

  // true-north bearing of where the camera looks, for the compass overlay
  headingTrue(north) {
    const d = new THREE.Vector3();
    this.camera.getWorldDirection(d);
    const drawing = Math.atan2(d.x, -d.z) / RAD;
    return (((drawing - north) % 360) + 360) % 360;
  }

  setSun(day, hour, north) {
    const s = sunPosition(siteDate(day, hour));
    const b = (s.az + north) * RAD; // drawing bearing of the sun
    const el = Math.max(s.el, -5) * RAD;
    const dir = new THREE.Vector3(Math.sin(b) * Math.cos(el), Math.sin(el), -Math.cos(b) * Math.cos(el));
    const focus = this.current ? new THREE.Vector3(0, this.current.elev, 0) : new THREE.Vector3(0, (this.height || 60) * 0.4, 0);
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(dir, 260);
    const span = this.current ? 42 : 140;
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -span;
    cam.right = cam.top = span;
    cam.near = 1;
    cam.far = 600;
    cam.updateProjectionMatrix();

    const day01 = Math.max(0, Math.min(1, s.el / 14));
    const dusk = Math.max(0, 1 - Math.abs(s.el - 3) / 9); // golden hour around sunrise / sunset
    this.sun.intensity = 2.6 * day01;
    this.sun.color = mixHex(0xfff1dc, 0xffa060, dusk * 0.8);
    this.hemi.intensity = lerp(0.09, 0.95, day01) + (this.current ? lerp(0.35, 0.25, day01) : 0) + (this.inside ? lerp(1.5, 1.35, day01) : 0); // the lamps are on
    this.scene.environmentIntensity = lerp(this.inside ? 0.2 : 0.03, 0.55, day01);
    this.sunAt = [day, hour, north];
    // sky gradient
    const night = Math.max(0, Math.min(1, (2 - s.el) / 8));
    const top = mixHex(mixHex(0x6fa6dc, 0x4d5d8f, dusk), 0x070d1c, night);
    const hor = mixHex(mixHex(0xe7eff6, 0xf5b37a, dusk), 0x18233a, night);
    const ctx = this.sky.getContext('2d');
    const gr = ctx.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, `#${top.getHexString()}`);
    gr.addColorStop(0.62, `#${hor.getHexString()}`);
    gr.addColorStop(1, `#${hor.getHexString()}`);
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, 2, 256);
    this.skyTex.needsUpdate = true;
    this.scene.fog.color.copy(hor);
    this.night = Math.max(0, Math.min(1, (6 - s.el) / 10));
    this.applyNight();
    return s;
  }

  // office floors light up after sunset (brightness varies per floor)
  applyNight() {
    const k = this.night || 0;
    for (const g of this.floorObjs.values()) {
      const mat = g.userData.shell.material;
      if (g.userData.hl) continue;
      mat.emissive.setHex(0xffd08a).multiplyScalar(k * g.userData.lit * 1.15);
      mat.color.setHex(g.userData.tint).multiplyScalar(1 - 0.8 * k);
    }
    M.podiumGlass.emissive.setHex(0xffc88a).multiplyScalar(k * 0.7);
    M.context.emissive.setHex(0x2a3550).multiplyScalar(k * 0.6);
    M.screen.emissive.setHex(0x6aa8ff).multiplyScalar(0.15 + k * 0.6);
  }

  // ---------------------------------------------------------------- picking
  wirePointer() {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const el = this.renderer.domElement;
    let down = null;
    let hover = null;
    let hotUnit = null;
    const shells = () => [...this.floorObjs.values()].filter((g) => g.visible && !g.userData.lifted).map((g) => g.userData.shell);
    const pick = (e) => {
      const r = el.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      if (this.mode === 'building') {
        if (this.paint) {
          const b = ray.intersectObjects([...this.blocks.values()].filter((m) => m.parent.visible && !m.parent.userData.lifted), false)[0];
          if (b) return { unit: b.object.userData.unit, floor: b.object.userData.floor };
        }
        const hit = ray.intersectObjects(shells(), false)[0];
        return hit ? { floor: hit.object.userData.floor } : null;
      }
      const hit = ray.intersectObjects([...this.tileById.values()], false)[0];
      if (hit) return { unit: hit.object.userData.unit };
      const h2 = ray.intersectObjects(shells(), false)[0];
      return h2 ? { floor: h2.object.userData.floor } : null;
    };
    // furniture editor: this.furnish = { boxes(), onDown(id, p), onMove(p), onUp(), onEmpty() }
    const plane = new THREE.Plane();
    const box = new THREE.Box3();
    const hitP = new THREE.Vector3();
    const aim = (e) => {
      const r = el.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
    };
    this.planPoint = (e, y = 0) => {
      aim(e);
      plane.set(new THREE.Vector3(0, 1, 0), -(this.current.elev + 0.3 + y));
      return ray.ray.intersectPlane(plane, hitP) ? [hitP.x + this.origin[0], this.origin[1] - hitP.z] : null;
    };
    // where a click inside a room leads to
    const aimWalk = (e) => {
      const at = this.planPoint(e);
      const { p } = this.here();
      if (this.third) return at && nearestFree(this.ground(), at, 1.2, nearestFree(this.ground(), p) || p);
      const d = [ray.ray.direction.x, -ray.ray.direction.z];
      const l = Math.hypot(...d);
      return l < 1e-3 ? null : walkTarget(this.ground(), p, [d[0] / l, d[1] / l], at ? Math.hypot(at[0] - p[0], at[1] - p[1]) : Infinity);
    };
    el.addEventListener('pointerleave', () => this.inside && !this.anims.has('walk') && this.point(null));
    const pickBox = (e) => {
      aim(e);
      let best = null;
      const y0 = this.current.elev + 0.3;
      for (const b of this.furnish.boxes()) {
        const [ax, az] = this.to3(b.rect[0], b.rect[1]);
        const [bx, bz] = this.to3(b.rect[2], b.rect[3]);
        box.min.set(Math.min(ax, bx), y0, Math.min(az, bz));
        box.max.set(Math.max(ax, bx), y0 + b.h, Math.max(az, bz));
        if (!ray.ray.intersectBox(box, hitP)) continue;
        const d = hitP.distanceTo(ray.ray.origin);
        if (!best || d < best.d) best = { d, id: b.id, y: hitP.y - y0 };
      }
      return best;
    };
    // capture phase: a press on a block must not start turning the camera
    this.container.addEventListener(
      'pointerdown',
      (e) => {
        if (!this.furnish || this.drag || e.button || e.target !== el) return;
        const hit = pickBox(e);
        if (!hit) return;
        e.stopPropagation();
        this.drag = { pid: e.pointerId, y: hit.y };
        this.furnish.onDown(hit.id, this.planPoint(e, hit.y));
      },
      true,
    );
    window.addEventListener('pointermove', (e) => {
      if (!this.drag || e.pointerId !== this.drag.pid || !this.furnish) return;
      const p = this.planPoint(e, this.drag.y);
      if (p) this.furnish.onMove(p);
    });
    const end = (e) => {
      if (!this.drag || e.pointerId !== this.drag.pid) return;
      this.drag = null;
      this.furnish?.onUp();
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);

    this.controls.addEventListener('start', () => (this.gripped = true));
    this.controls.addEventListener('end', () => {
      this.gripped = false;
      if (this.third) this.tilt = Math.max(0.1, Math.min(1.45, this.controls.getPolarAngle()));
    });
    el.addEventListener('pointerdown', (e) => {
      down = [e.clientX, e.clientY];
      // whoever takes hold of the model has it: no flight goes on against the hand (stepping inside is finished first)
      if (!this.inside) this.anims.delete('cam');
      this.anims.delete('zoom');
      this.anims.delete('walk');
      this.point(null);
      this.onInteract();
    });
    // in place of the stepwise zoom of OrbitControls (pinching on a touch screen stays with it)
    this.container.addEventListener(
      'wheel',
      (e) => {
        if (e.target !== el && !this.labels.domElement.contains(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        this.onInteract();
        this.zoomBy(e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1), e.ctrlKey);
      },
      { capture: true, passive: false },
    );
    el.addEventListener('pointerup', (e) => {
      const click = !this.drag && down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) <= 5;
      down = null;
      if (!click) return;
      if (this.furnish) return this.furnish.onEmpty();
      if (this.inside) {
        const at = this.planPoint(e);
        const go = at && this.arrows.find((a) => Math.hypot(a.p[0] - at[0], a.p[1] - at[1]) < 0.42);
        if (go) return this.onArrow(go.id);
        const to = aimWalk(e);
        return to && this.walkTo(to);
      }
      const p = pick(e);
      if (p?.unit) this.onPickUnit(p.unit);
      else if (p?.floor) this.onPickFloor(p.floor);
    });
    el.addEventListener('pointermove', (e) => {
      if (e.buttons) return;
      if (this.furnish) {
        el.style.cursor = pickBox(e) ? 'grab' : '';
        return;
      }
      if (this.inside) {
        if (e.pointerType !== 'mouse' || this.anims.has('walk') || this.anims.has('cam')) return;
        const to = aimWalk(e);
        this.point(to);
        el.style.cursor = to ? 'pointer' : '';
        return;
      }
      const p = this.mode === 'building' ? pick(e) : null;
      if (this.paint) {
        const id = p?.unit ?? null;
        if (id !== hotUnit) {
          hotUnit = id;
          this.highlightBlock(id);
          el.style.cursor = id ? 'pointer' : '';
        }
        this.onHover(p?.floor ?? null, e, id);
        return;
      }
      const f = p?.floor ?? null;
      if (f === hover) return;
      if (hover != null) this.highlightFloor(hover, false);
      hover = f;
      if (f != null) this.highlightFloor(f, true);
      el.style.cursor = f != null ? 'pointer' : '';
      this.onHover(f, e);
    });
  }

  highlightFloor(n, on) {
    const g = this.floorObjs.get(n);
    if (!g) return;
    g.userData.hl = on;
    const mat = g.userData.shell.material;
    if (on) {
      mat.color.setHex(0x22c7d4);
      mat.emissive.setHex(0x0a6d75);
    } else this.applyNight();
  }

  setFloorHighlight(floors) {
    for (const [n] of this.floorObjs) this.highlightFloor(n, floors.has(n));
  }
}

// Every call that changes the picture asks for a new frame. The second list changes nothing that throws a shadow.
const watch = (names, shadows) => {
  for (const k of names) {
    const f = LeaseScene.prototype[k];
    LeaseScene.prototype[k] = function (...a) {
      this.invalidate(shadows);
      return f.apply(this, a);
    };
  }
};
watch(['setContext', 'setBuilding', 'setFloorPlan', 'setPaint', 'showBuilding', 'showFloor', 'setDesks', 'setMoving', 'shiftMoving', 'dropExtra', 'clearExtras', 'setOverlay2D', 'playExtrude', 'setSun'], true);
watch(['setFinish', 'setTiles', 'clearTiles', 'setMarks', 'setPreview', 'clearPreview', 'setSunMap', 'highlightFloor', 'highlightBlock'], false);
