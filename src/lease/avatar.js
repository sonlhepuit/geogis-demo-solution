// Leasing Twin: the visitor seen from behind in the third-person view. A plain figure of 1.7 m, so rooms get a scale.
import * as THREE from 'three';

export function makeVisitor() {
  const g = new THREE.Group();
  const mat = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.75 });
  const [skin, shirt, trousers, hair, shoe] = [0xd9a47e, 0x12939f, 0x2c3a4e, 0x2a211c, 0xf2f2f0].map(mat);
  const add = (parent, geo, m, x, y, z) => {
    const o = new THREE.Mesh(geo, m);
    o.position.set(x, y, z);
    parent.add(o);
    return o;
  };
  // looks along +x
  const body = add(g, new THREE.CapsuleGeometry(0.155, 0.32, 6, 16), shirt, 0, 1.13, 0);
  body.scale.set(0.78, 1, 1.18);
  add(g, new THREE.CylinderGeometry(0.05, 0.055, 0.1, 12), skin, 0, 1.45, 0);
  add(g, new THREE.SphereGeometry(0.115, 20, 16), skin, 0.01, 1.57, 0).scale.set(0.95, 1.12, 0.88);
  add(g, new THREE.SphereGeometry(0.122, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.56), hair, -0.018, 1.59, 0).scale.set(0.98, 1.1, 0.92);
  const limb = (z, y, r, len, m, end) => {
    const p = new THREE.Group();
    p.position.set(0, y, z);
    add(p, new THREE.CapsuleGeometry(r, len, 4, 12), m, 0, -len / 2, 0);
    if (end) add(p, new THREE.SphereGeometry(r * 1.05, 12, 8), end, end === shoe ? 0.045 : 0, -len - r * 0.5, 0).scale.set(end === shoe ? 1.7 : 1, end === shoe ? 0.7 : 1, 1);
    g.add(p);
    return p;
  };
  const legs = [limb(-0.09, 0.86, 0.072, 0.72, trousers, shoe), limb(0.09, 0.86, 0.072, 0.72, trousers, shoe)];
  const arms = [limb(-0.225, 1.36, 0.043, 0.5, shirt, skin), limb(0.225, 1.36, 0.043, 0.5, shirt, skin)];
  const blob = add(g, new THREE.CircleGeometry(0.34, 28).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x0a1420, transparent: true, opacity: 0.18, depthWrite: false }), 0, 0.028, 0);
  blob.renderOrder = 3;
  // phase of the stride in radians; null = standing
  g.userData.stride = (a) => {
    const s = a === null ? 0 : Math.sin(a);
    legs[0].rotation.z = s * 0.52;
    legs[1].rotation.z = -s * 0.52;
    arms[0].rotation.z = -s * 0.42;
    arms[1].rotation.z = s * 0.42;
    body.position.y = 1.13 + (a === null ? 0 : Math.abs(Math.cos(a)) * 0.018);
  };
  return g;
}
