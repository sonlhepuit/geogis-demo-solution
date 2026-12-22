// Leasing Twin 3D scene: building stack -> floor -> unit, sun light, 2D drawing overlay.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { sunPosition, siteDate, labelPoint } from './plan.js';

export const WALL_H = 3.0;
const SILL = 0.6;
const HEAD = 2.7;
const DOOR_H = 2.25;
const RAD = Math.PI / 180;

export const STATUS = {
  vacant: { label: 'Còn trống', color: '#2f9e6b' },
  hold: { label: 'Đang đàm phán', color: '#e0a030' },
  leased: { label: 'Đã thuê', color: '#8d97a8' },
};

const M = {
  wall: new THREE.MeshStandardMaterial({ color: 0xf3f1ec, roughness: 0.9 }),
  wallExt: new THREE.MeshStandardMaterial({ color: 0xdfe3e8, roughness: 0.8 }),
  core: new THREE.MeshStandardMaterial({ color: 0x9aa4b2, roughness: 0.9 }),
  column: new THREE.MeshStandardMaterial({ color: 0xc7ccd4, roughness: 0.8 }),
  slab: new THREE.MeshStandardMaterial({ color: 0xe9ecef, roughness: 0.95 }),
  floor: new THREE.MeshStandardMaterial({ color: 0xd9d4c9, roughness: 0.95 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x8fc4e8, transparent: true, opacity: 0.35, roughness: 0.1, metalness: 0.1, depthWrite: false }),
  door: new THREE.MeshStandardMaterial({ color: 0xa8743f, roughness: 0.7 }),
  shell: new THREE.MeshStandardMaterial({ color: 0x7fb2d6, transparent: true, opacity: 0.55, roughness: 0.2, metalness: 0.2 }),
  shellHover: new THREE.MeshStandardMaterial({ color: 0x0fb5c2, transparent: true, opacity: 0.8, roughness: 0.2, emissive: 0x05434a }),
  podium: new THREE.MeshStandardMaterial({ color: 0xcfc8bb, roughness: 0.9 }),
  context: new THREE.MeshStandardMaterial({ color: 0xe4e6ea, roughness: 0.95 }),
  ground: new THREE.MeshStandardMaterial({ color: 0xdde3d6, roughness: 1 }),
  road: new THREE.MeshStandardMaterial({ color: 0xb9bec6, roughness: 1 }),
};
const LINE2D = new THREE.LineBasicMaterial({ color: 0x1b4f8a });
const ARC = new THREE.LineBasicMaterial({ color: 0x8a5a2b });
const tileMat = (c, sel) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: sel ? 0.75 : 0.42, depthWrite: false, side: THREE.DoubleSide });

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

export class LeaseScene {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.append(this.renderer.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'lease-labels';
    container.append(this.labels.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdbe7f2);
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 3000);
    this.camera.position.set(120, 90, 140);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x9aa59a, 1.3);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff3df, 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);

    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.buildGround();

    this.mode = 'building';
    this.floorObjs = new Map(); // floor number -> shell mesh
    this.detail = new Map(); // plan key -> {group, walls, lines}
    this.tiles = new THREE.Group();
    this.scene.add(this.tiles);
    this.onPickFloor = () => {};
    this.onPickUnit = () => {};
    this.onHover = () => {};
    this.anim = null;
    this.resize();
    new ResizeObserver(() => this.resize()).observe(container);
    this.wirePointer();
    const loop = (t) => {
      if (this.anim) this.anim(t);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.labels.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  buildGround() {
    const g = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), M.ground);
    g.rotation.x = -Math.PI / 2;
    g.position.y = -0.05;
    g.receiveShadow = true;
    this.world.add(g);
    for (const [w, d, x, z] of [[900, 16, 0, -48], [16, 900, -60, 0]]) {
      const r = new THREE.Mesh(new THREE.PlaneGeometry(w, d), M.road);
      r.rotation.x = -Math.PI / 2;
      r.position.set(x, -0.02, z);
      r.receiveShadow = true;
      this.world.add(r);
    }
    // neighbouring blocks (simulated) so that views and shadows have some context
    const rand = rng(7);
    const ctx = new THREE.Group();
    for (let i = 0; i < 46; i++) {
      const a = rand() * Math.PI * 2;
      const r = 70 + rand() * 230;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (Math.abs(z + 48) < 20 || Math.abs(x + 60) < 20) continue;
      if (x > -10 && z > -10 && r < 200) continue; // keep the default camera view clear
      const w = 14 + rand() * 30;
      const d = 14 + rand() * 30;
      const h = 8 + rand() * rand() * 90;
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M.context);
      b.position.set(x, h / 2, z);
      b.rotation.y = (rand() - 0.5) * 0.3;
      b.castShadow = b.receiveShadow = true;
      ctx.add(b);
    }
    this.world.add(ctx);
  }

  // building = { floors: [{ n, elev, h, key, podium }], plans: { key: plan }, name }
  setBuilding(building) {
    for (const o of [...this.floorObjs.values()]) o.parent?.remove(o);
    this.floorObjs.clear();
    for (const d of this.detail.values()) this.scene.remove(d.group);
    this.detail.clear();
    this.building?.root && this.scene.remove(this.building.root);
    this.building = building;
    const root = new THREE.Group();
    this.scene.add(root);
    building.root = root;
    const ref = Object.values(building.plans)[0];
    this.origin = [ref.bbox.cx, ref.bbox.cy];
    const geoCache = new Map();
    for (const f of building.floors) {
      const plan = building.plans[f.key];
      const b = plan.bbox;
      const W = b.maxX - b.minX;
      const D = b.maxY - b.minY;
      const [x, z] = this.to3(b.cx, b.cy);
      if (f.podium) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(W + 8, f.h, D + 8), M.podium);
        m.position.set(x, f.elev + f.h / 2, z);
        m.castShadow = m.receiveShadow = true;
        root.add(m);
        continue;
      }
      const g = new THREE.Group();
      if (!geoCache.has(f.key)) geoCache.set(f.key, { slab: this.footprintGeom(plan, 0, 0.3, 0.2), shell: this.footprintGeom(plan, 0.3, f.h - 0.3, -0.05) });
      const gc = geoCache.get(f.key);
      const slab = new THREE.Mesh(gc.slab, M.slab);
      slab.castShadow = slab.receiveShadow = true;
      const shell = new THREE.Mesh(gc.shell, M.shell);
      shell.castShadow = true;
      shell.userData.floor = f.n;
      g.add(slab, shell);
      g.position.set(0, f.elev, 0);
      g.userData = { floor: f.n, shell };
      root.add(g);
      this.floorObjs.set(f.n, g);
    }
    const top = building.floors[building.floors.length - 1];
    const crown = new THREE.Mesh(this.footprintGeom(building.plans[top.key], top.elev + top.h, 1.2, 0.1), M.podium);
    crown.castShadow = true;
    root.add(crown);
    for (const [key, plan] of Object.entries(building.plans)) this.detail.set(key, this.buildDetail(plan));
    this.height = top.elev + top.h + 3;
  }

  // Box geometry following the floor footprint (L/U shapes), from y0 to y0 + h, inflated by `grow` metres.
  footprintGeom(plan, y0, h, grow = 0) {
    const rects = plan.footprint?.rects?.length ? plan.footprint.rects : [[plan.bbox.minX, plan.bbox.minY, plan.bbox.maxX, plan.bbox.maxY]];
    const parts = rects.map(([ax, ay, bx, by]) => {
      const gm = new THREE.BoxGeometry(bx - ax + 2 * grow, h, by - ay + 2 * grow);
      const [x, z] = this.to3((ax + bx) / 2, (ay + by) / 2);
      gm.translate(x, y0 + h / 2, z);
      return gm;
    });
    const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts);
    if (parts.length > 1) parts.forEach((p) => p.dispose());
    return merged;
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
    const b = plan.bbox;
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
      walls.add(box(L, WALL_H, w.t, w.a, w.b, 0, w.t >= 0.25 ? M.wallExt : M.wall));
    }
    for (const o of plan.openings) {
      const a = [o.c[0] - (o.u[0] * o.w) / 2, o.c[1] - (o.u[1] * o.w) / 2];
      const b2 = [o.c[0] + (o.u[0] * o.w) / 2, o.c[1] + (o.u[1] * o.w) / 2];
      if (o.kind === 'window') {
        walls.add(box(o.w, SILL, o.t, a, b2, 0, M.wallExt));
        walls.add(box(o.w, WALL_H - HEAD, o.t, a, b2, HEAD, M.wallExt));
        const g = box(o.w, HEAD - SILL, Math.max(0.04, o.t * 0.25), a, b2, SILL, M.glass);
        g.castShadow = false;
        walls.add(g);
      } else {
        walls.add(box(o.w, WALL_H - DOOR_H, o.t, a, b2, DOOR_H, M.wall));
        const th = box(o.w, 0.02, o.t, a, b2, 0.01, M.door);
        th.castShadow = false;
        flat.add(th);
        if (o.swing) {
          // swing arc on the floor, like the plan symbol
          const pts = [];
          const hinge = a;
          for (let s = 0; s <= 12; s++) {
            const ang = (s / 12) * (Math.PI / 2);
            const v = [o.u[0] * Math.cos(ang) + o.swing[0] * Math.sin(ang), o.u[1] * Math.cos(ang) + o.swing[1] * Math.sin(ang)];
            const r = o.w > 1 ? o.w / 2 : o.w;
            const [x, z] = this.to3(hinge[0] + v[0] * r, hinge[1] + v[1] * r);
            pts.push(new THREE.Vector3(x, 0.03, z));
          }
          const [hx, hz] = this.to3(hinge[0], hinge[1]);
          pts.push(new THREE.Vector3(hx, 0.03, hz));
          flat.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), ARC));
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
    for (const c of plan.columns) walls.add(extrude(c, WALL_H, M.column));
    for (const c of plan.cores) walls.add(extrude(c, WALL_H + 0.05, M.core));

    // the original drawing, used for the 2D view and the "extrude" animation
    const pos = new Float32Array(plan.lines2d.length * 6);
    plan.lines2d.forEach(([p, q], i) => {
      const [x0, z0] = this.to3(p[0], p[1]);
      const [x1, z1] = this.to3(q[0], q[1]);
      pos.set([x0, 0.05, z0, x1, 0.05, z1], i * 6);
    });
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const lines = new THREE.LineSegments(lg, LINE2D);
    lines.visible = false;
    group.add(lines);
    this.scene.add(group);
    return { group, walls, lines, plan };
  }

  // ---------------------------------------------------------------- modes
  showBuilding() {
    this.mode = 'building';
    this.current = null;
    for (const [, g] of this.floorObjs) {
      g.visible = true;
      g.userData.shell.visible = true;
      g.userData.shell.material = M.shell;
    }
    for (const d of this.detail.values()) d.group.visible = false;
    this.clearTiles();
    this.fitBuilding();
  }

  fitBuilding() {
    const b = Object.values(this.building?.plans || {})[0]?.bbox;
    const size = b ? Math.max(b.maxX - b.minX, b.maxY - b.minY) : 40;
    const h = Math.max(this.height || 60, size * 1.6);
    this.flyTo(new THREE.Vector3(0, (this.height || 60) * 0.42, 0), new THREE.Vector3(h * 1.25, h * 0.8, h * 1.45));
  }

  showFloor(n, units, { fly = true } = {}) {
    const f = this.building.floors.find((x) => x.n === n);
    if (!f || f.podium) return;
    this.mode = 'floor';
    this.current = f;
    for (const [fn, g] of this.floorObjs) {
      g.visible = fn < n;
      g.userData.shell.material = M.shell;
    }
    for (const [key, d] of this.detail) {
      d.group.visible = key === f.key;
      d.group.position.y = f.elev + 0.3;
      d.walls.scale.y = 1;
    }
    this.setTiles(f, units);
    if (fly) this.fitFloor();
  }

  fitFloor() {
    const f = this.current;
    if (!f) return;
    const b = this.building.plans[f.key].bbox;
    const s = Math.max(b.maxX - b.minX, b.maxY - b.minY);
    const y = f.elev;
    this.flyTo(new THREE.Vector3(0, y, 0), new THREE.Vector3(s * 0.55, y + s * 0.85, s * 0.75));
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
    for (const u of units) {
      const shape = new THREE.Shape(u.poly.map((p) => new THREE.Vector2(p[0] - this.origin[0], p[1] - this.origin[1])));
      const sel = u.id === selected;
      const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), tileMat(STATUS[u.status].color, sel));
      m.rotation.x = -Math.PI / 2;
      m.position.y = f.elev + 0.34;
      m.userData.unit = u.id;
      m.renderOrder = 2;
      const el = document.createElement('button');
      el.className = `unit-label st-${u.status}${sel ? ' sel' : ''}`;
      el.innerHTML = `<b>${u.name}</b><span>${Math.round(u.area)} m²</span>`;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onPickUnit(u.id);
      });
      const lp = labelPoint(u.poly);
      const [x, z] = this.to3(lp[0], lp[1]);
      const lab = new CSS2DObject(el);
      lab.position.set(x, f.elev + 1.2, z);
      this.tiles.add(m, lab);
      this.tileById.set(u.id, m);
    }
  }

  setOverlay2D(on) {
    const d = this.current && this.detail.get(this.current.key);
    if (!d) return;
    d.lines.visible = on;
    d.walls.visible = !on;
  }

  // drawing -> walls rising up
  playExtrude(done) {
    const d = this.current && this.detail.get(this.current.key);
    if (!d) return;
    d.lines.visible = true;
    d.walls.visible = true;
    d.walls.scale.y = 0.001;
    const t0 = performance.now() + 600;
    this.anim = (t) => {
      const k = Math.min(1, Math.max(0, (t - t0) / 1800));
      d.walls.scale.y = Math.max(0.001, 1 - Math.pow(1 - k, 3));
      if (k >= 1) {
        this.anim = null;
        d.lines.visible = false;
        done?.();
      }
    };
  }

  insideView(unit, look) {
    const f = this.current;
    const lp = labelPoint(unit.poly);
    const [x, z] = this.to3(lp[0], lp[1]);
    const eye = new THREE.Vector3(x - look[0] * 2, f.elev + 0.3 + 1.6, z + look[1] * 2);
    const target = new THREE.Vector3(x + look[0] * 3, f.elev + 0.3 + 1.4, z - look[1] * 3);
    this.flyTo(target, eye, 900);
  }

  flyTo(target, pos, ms = 1000) {
    const t0 = performance.now();
    const fromT = this.controls.target.clone();
    const fromP = this.camera.position.clone();
    this.anim = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      this.controls.target.lerpVectors(fromT, target, e);
      this.camera.position.lerpVectors(fromP, pos, e);
      if (k >= 1) this.anim = null;
    };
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
    this.sun.position.copy(focus).addScaledVector(dir, 220);
    const span = this.current ? 40 : 130;
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -span;
    cam.right = cam.top = span;
    cam.near = 1;
    cam.far = 500;
    cam.updateProjectionMatrix();
    const day01 = Math.max(0, Math.min(1, s.el / 12));
    this.sun.intensity = 2.6 * day01;
    this.hemi.intensity = 0.35 + 1.0 * Math.max(0.15, day01);
    this.scene.background.setRGB(0.1 + 0.76 * day01, 0.14 + 0.77 * day01, 0.22 + 0.73 * day01);
    return s;
  }

  // ---------------------------------------------------------------- picking
  wirePointer() {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const el = this.renderer.domElement;
    let down = null;
    let hover = null;
    const pick = (e) => {
      const r = el.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      if (this.mode === 'building') {
        const shells = [...this.floorObjs.values()].filter((g) => g.visible).map((g) => g.userData.shell);
        const hit = ray.intersectObjects(shells, false)[0];
        return hit ? { floor: hit.object.userData.floor } : null;
      }
      const tiles = [...this.tileById.values()];
      const hit = ray.intersectObjects(tiles, false)[0];
      if (hit) return { unit: hit.object.userData.unit };
      const shells = [...this.floorObjs.values()].filter((g) => g.visible).map((g) => g.userData.shell);
      const h2 = ray.intersectObjects(shells, false)[0];
      return h2 ? { floor: h2.object.userData.floor } : null;
    };
    el.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
    el.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
      const p = pick(e);
      if (p?.unit) this.onPickUnit(p.unit);
      else if (p?.floor) this.onPickFloor(p.floor);
    });
    el.addEventListener('pointermove', (e) => {
      if (e.buttons) return;
      const p = this.mode === 'building' ? pick(e) : null;
      const f = p?.floor ?? null;
      if (f === hover) return;
      if (hover != null) this.floorObjs.get(hover)?.userData.shell && (this.floorObjs.get(hover).userData.shell.material = M.shell);
      hover = f;
      if (f != null) this.floorObjs.get(f).userData.shell.material = M.shellHover;
      el.style.cursor = f != null ? 'pointer' : '';
      this.onHover(f, e);
    });
  }

  setFloorHighlight(floors) {
    for (const [n, g] of this.floorObjs) g.userData.shell.material = floors.has(n) ? M.shellHover : M.shell;
  }
}
