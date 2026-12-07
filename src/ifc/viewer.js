import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Small three.js viewer: one mesh per placed geometry, grouped by IFC express ID.
export class Viewer {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    container.append(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
    this.camera.position.set(40, 30, 40);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a96a8, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(30, 60, 20);
    this.scene.add(sun);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.byId = new Map();
    this.materials = new Map();
    this.hlMat = new THREE.MeshLambertMaterial({ color: 0x0fb5c2, emissive: 0x064e55, side: THREE.DoubleSide });
    this.selMat = new THREE.MeshLambertMaterial({ color: 0xffb020, emissive: 0x7a4a00, side: THREE.DoubleSide });
    this.ghostMat = new THREE.MeshLambertMaterial({ color: 0xc8d0da, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide });
    this.highlight = new Set();
    this.selected = null;
    this.visibleFilter = () => true;
    this.showSpaces = false;
    this.onPick = () => {};
    this.resize();
    new ResizeObserver(() => this.resize()).observe(container);
    this.wirePicking();
    const loop = () => {
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(loop);
    };
    loop();
  }

  resize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  material(r, g, b, a) {
    const key = `${r.toFixed(3)},${g.toFixed(3)},${b.toFixed(3)},${a.toFixed(2)}`;
    if (!this.materials.has(key)) {
      this.materials.set(
        key,
        new THREE.MeshLambertMaterial({
          color: new THREE.Color(r, g, b),
          transparent: a < 1,
          opacity: a,
          depthWrite: a >= 1,
          side: THREE.DoubleSide,
        }),
      );
    }
    return this.materials.get(key);
  }

  clear() {
    for (const child of [...this.root.children]) {
      child.geometry?.dispose();
      this.root.remove(child);
    }
    this.byId.clear();
    this.highlight.clear();
    this.selected = null;
  }

  addMesh(expressID, positions, normals, indices, color, isSpace) {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geom.setIndex(new THREE.BufferAttribute(indices, 1));
    const mat = isSpace ? this.material(0.35, 0.75, 0.55, 0.16) : this.material(color.x, color.y, color.z, color.w);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.userData = { expressID, base: mat, isSpace };
    this.root.add(mesh);
    if (!this.byId.has(expressID)) this.byId.set(expressID, []);
    this.byId.get(expressID).push(mesh);
  }

  setHighlight(ids) {
    this.highlight = new Set(ids);
    this.refresh();
  }

  select(id) {
    this.selected = id;
    this.refresh();
  }

  refresh() {
    const anyHl = this.highlight.size > 0;
    for (const mesh of this.root.children) {
      const id = mesh.userData.expressID;
      const inFilter = this.visibleFilter(id);
      const hl = this.highlight.has(id);
      mesh.visible = inFilter && (!mesh.userData.isSpace || this.showSpaces || hl);
      if (id === this.selected) mesh.material = this.selMat;
      else if (hl) mesh.material = this.hlMat;
      else if (anyHl) mesh.material = mesh.userData.isSpace ? mesh.userData.base : this.ghostMat;
      else mesh.material = mesh.userData.base;
    }
  }

  fit(ids = null) {
    const box = new THREE.Box3();
    const meshes = ids ? ids.flatMap((id) => this.byId.get(id) || []) : this.root.children.filter((m) => m.visible);
    for (const m of meshes) {
      m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox);
    }
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3()).length();
    const center = box.getCenter(new THREE.Vector3());
    const dir = new THREE.Vector3(1, 0.75, 1.1).normalize();
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, Math.max(size * 1.35, 6));
    this.camera.near = Math.max(0.05, size / 1000);
    this.camera.far = size * 50 + 100;
    this.camera.updateProjectionMatrix();
  }

  wirePicking() {
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let down = null;
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
    el.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
      const r = el.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const hit = ray
        .intersectObjects(this.root.children.filter((m) => m.visible && m.material !== this.ghostMat), false)
        .find((h) => !h.object.userData.isSpace || this.showSpaces);
      this.onPick(hit ? hit.object.userData.expressID : null);
    });
  }
}
