import '../shared/styles.css';
import '../lighting/lighting.css';
import './shm.css';
import * as THREE from 'three';
import { mountChrome, packagePanelHTML, wireTabs, toast, downloadBlob, esc, fmt, lockedButton, interactionGuard } from '../shared/layout.js';
import { Viewer } from '../ifc/viewer.js';
import { createIfcApi, loadIfc } from '../ifc/loader.js';
import { SHMSim, TYPES, STATUS, TODAY, dayLabel } from './sim.js';

mountChrome({ active: 'shm' });
const $ = (id) => document.getElementById(id);
const showTab = wireTabs(document.querySelector('.side'));
$('collapse').addEventListener('click', () => $('app').classList.toggle('side-collapsed'));

const SAMPLE_URL = new URL('../../samples/demo-tower.ifc', location.href).href;
const viewer = new Viewer($('viewer'));
let api;
let modelID = null;
let model = null;
let sim = null;
let sensors = [];
let selected = null;
let viewDay = TODAY;
let playing = false;
let speed = 0.33;
let deform = false;
let showLabels = true;
const statusMats = STATUS.map((s) => new THREE.MeshLambertMaterial({ color: s.color, emissive: new THREE.Color(s.color).multiplyScalar(0.25), side: THREE.DoubleSide }));
const sphereMats = STATUS.map((s) => new THREE.MeshBasicMaterial({ color: s.color }));
const selMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

// building + sensors live in one pivot group so they can be tilted together
const pivot = new THREE.Group();
const inner = new THREE.Group();
viewer.scene.remove(viewer.root);
inner.add(viewer.root);
pivot.add(inner);
viewer.scene.add(pivot);
const sensorGroup = new THREE.Group();
inner.add(sensorGroup);
let heat = null;
let geo = null; // building extents

const setLoading = (t) => {
  $('loading').hidden = !t;
  if (t) $('loading-text').textContent = t;
};

async function init() {
  api = await createIfcApi();
  const bytes = new Uint8Array(await (await fetch(SAMPLE_URL)).arrayBuffer());
  open(bytes, 'demo-tower.ifc (mẫu tổng hợp)');
}

function open(bytes, name) {
  setLoading('Đang đọc IFC và đặt cảm biến…');
  setTimeout(() => {
    try {
      const r = loadIfc(api, viewer, bytes, modelID);
      modelID = r.modelID;
      model = r.model;
      placeSensors();
      sim = new SHMSim(sensors);
      viewDay = sim.day;
      buildHeat();
      viewer.fit();
      $('model-info').innerHTML = `<b>${esc(name)}</b> · ${fmt(model.elements.size)} cấu kiện · ${sensors.length} cảm biến tự đặt lên cột, tường, sàn. Số liệu quan trắc là mô phỏng.`;
      buildPanels();
      selectSensor(sensors.find((s) => s.type === 'settle' && s.south > 0.9) || sensors[0], false);
      refresh(true);
      setLoading(null);
    } catch (err) {
      console.error(err);
      setLoading(null);
      toast('Không đọc được file IFC này.', 'error');
    }
  }, 30);
}

// ---------- sensor placement ----------
function boxOf(id) {
  const b = new THREE.Box3();
  for (const m of viewer.byId.get(id) || []) {
    m.geometry.computeBoundingBox();
    b.union(m.geometry.boundingBox);
  }
  return b;
}
function placeSensors() {
  sensorGroup.clear();
  sensors = [];
  const all = new THREE.Box3();
  for (const ms of viewer.byId.values()) for (const m of ms) {
    m.geometry.computeBoundingBox();
    all.union(m.geometry.boundingBox);
  }
  geo = { box: all, minY: all.min.y, zN: all.min.z, zS: all.max.z, depth: Math.max(1, all.max.z - all.min.z), width: Math.max(1, all.max.x - all.min.x) };
  const order = new Map(model.storeys.map((s, i) => [s.id, i]));
  const els = [...model.elements.values()].filter((e) => viewer.byId.has(e.id));
  const storeyIdx = (e) => order.get(e.storeyId) ?? 0;
  const southOf = (p) => (p.z - geo.zN) / geo.depth; // 0 north → 1 south (IFC +Y is north, three.js −Z)
  const cols = els.filter((e) => e.category === 'column').map((e) => ({ e, b: boxOf(e.id) }));
  const minSt = Math.min(...cols.map((c) => storeyIdx(c.e)), 99);
  const maxSt = Math.max(...cols.map((c) => storeyIdx(c.e)), 0);
  const ground = cols.filter((c) => storeyIdx(c.e) === minSt);
  const top = cols.filter((c) => storeyIdx(c.e) === maxSt);
  let seed = 1;
  const add = (type, host, pos, extra = {}) => {
    const n = sensors.filter((s) => s.type === type).length + 1;
    const prefix = { settle: 'SP', tilt: 'TL', crack: 'CR', vib: 'VB', gw: 'GW' }[type];
    const s = { id: sensors.length, code: `${prefix}-${String(n).padStart(2, '0')}`, type, host, pos, south: Math.max(0, Math.min(1, southOf(pos))), seed: seed++, ...extra };
    s.hostName = host !== null ? model.elements.get(host)?.name ?? '' : 'Ngoài công trình';
    s.storey = host !== null ? model.storeys.find((x) => x.id === model.elements.get(host)?.storeyId)?.name ?? '' : '';
    sensors.push(s);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.42, 18, 12), sphereMats[0]);
    mesh.position.copy(pos);
    mesh.userData = { expressID: host ?? -1, base: sphereMats[0], isSpace: false, sensor: s.id };
    sensorGroup.add(mesh);
    s.mesh = mesh;
    return s;
  };
  // settlement marks: perimeter ground columns, spread around the footprint
  const perim = ground
    .map((c) => ({ ...c, cx: (c.b.min.x + c.b.max.x) / 2, cz: (c.b.min.z + c.b.max.z) / 2 }))
    .filter((c) => c.cx <= geo.box.min.x + 1 || c.cx >= geo.box.max.x - 1 || c.cz <= geo.box.min.z + 1 || c.cz >= geo.box.max.z - 1);
  const mid = new THREE.Vector3();
  all.getCenter(mid);
  perim.sort((a, b) => Math.atan2(a.cz - mid.z, a.cx - mid.x) - Math.atan2(b.cz - mid.z, b.cx - mid.x));
  const step = Math.max(1, Math.floor(perim.length / 8));
  perim.filter((_, i) => i % step === 0).slice(0, 8).forEach((c, i) => add('settle', c.e.id, new THREE.Vector3(c.cx, c.b.min.y + 0.4, c.cz), { a: 3.6 + (i % 3) * 0.9 }));
  // inclinometers on top-storey corner columns
  const corners = [
    [geo.box.min.x, geo.box.max.z], [geo.box.max.x, geo.box.max.z], [geo.box.min.x, geo.box.min.z], [geo.box.max.x, geo.box.min.z],
  ];
  for (const [x, z] of corners) {
    const c = top.reduce((best, k) => {
      const d = Math.hypot((k.b.min.x + k.b.max.x) / 2 - x, (k.b.min.z + k.b.max.z) / 2 - z);
      return !best || d < best.d ? { k, d } : best;
    }, null)?.k;
    if (c && !sensors.some((s) => s.host === c.e.id)) add('tilt', c.e.id, new THREE.Vector3((c.b.min.x + c.b.max.x) / 2, c.b.max.y - 0.5, (c.b.min.z + c.b.max.z) / 2), { a: 4, depth: geo.depth, k: 0.85 + Math.random() * 0.3 });
  }
  // crack gauges on the southern walls of the two lowest storeys
  const walls = els
    .filter((e) => e.category === 'wall' && storeyIdx(e) <= minSt + 1)
    .map((e) => ({ e, b: boxOf(e.id) }))
    .sort((a, b) => b.b.max.z - a.b.max.z)
    .slice(0, 4);
  walls.forEach((w, i) => add('crack', w.e.id, new THREE.Vector3((w.b.min.x + w.b.max.x) / 2, (w.b.min.y + w.b.max.y) / 2, w.b.max.z + 0.1), { w0: 0.06 + i * 0.02 }));
  // vibration: lowest and highest slab
  const slabs = els.filter((e) => e.category === 'slab').map((e) => ({ e, b: boxOf(e.id) })).sort((a, b) => a.b.min.y - b.b.min.y);
  if (slabs.length) {
    const lo = slabs[0];
    add('vib', lo.e.id, new THREE.Vector3(geo.box.max.x - 3, lo.b.max.y + 0.3, geo.box.max.z - 3), { k: 1.0 });
    const hi = slabs[slabs.length - 1];
    if (hi !== lo) add('vib', hi.e.id, new THREE.Vector3(mid.x, hi.b.max.y + 0.3, mid.z), { k: 0.55 });
  }
  // groundwater well just outside the south façade
  add('gw', null, new THREE.Vector3(mid.x, geo.minY + 0.3, geo.box.max.z + 4));
}

// settlement contour on the ground (inverse-distance weighting between marks)
function buildHeat() {
  if (heat) {
    viewer.scene.remove(heat);
    heat.geometry.dispose();
  }
  const pad = 6;
  const g = new THREE.PlaneGeometry(geo.width + pad * 2, geo.depth + pad * 2, 48, 32);
  g.rotateX(-Math.PI / 2);
  const c = new THREE.Vector3();
  geo.box.getCenter(c);
  g.translate(c.x, geo.minY - 0.08, c.z);
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3));
  heat = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
  viewer.scene.add(heat); // stays flat when the building is tilted
}
const ramp = (v) => {
  // 0 → green, 15 → orange, 25+ → red
  const t = Math.min(1, v / 25);
  const c0 = new THREE.Color('#2f9e6b');
  const c1 = new THREE.Color('#f2c14e');
  const c2 = new THREE.Color('#ff3b3b');
  return t < 0.6 ? c0.lerp(c1, t / 0.6) : c1.lerp(c2, (t - 0.6) / 0.4);
};
function paintHeat() {
  if (!heat) return;
  const marks = sensors.filter((s) => s.type === 'settle').map((s) => ({ x: s.pos.x, z: s.pos.z, v: sim.value(s, viewDay) }));
  const pos = heat.geometry.attributes.position;
  const col = heat.geometry.attributes.color;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    let wsum = 0, vsum = 0;
    for (const m of marks) {
      const w = 1 / ((x - m.x) ** 2 + (z - m.z) ** 2 + 4);
      wsum += w;
      vsum += w * m.v;
    }
    const cc = ramp(vsum / wsum);
    col.setXYZ(i, cc.r, cc.g, cc.b);
  }
  col.needsUpdate = true;
}

// ---------- refresh ----------
let lastStatus = new Map();
function refresh(full = false) {
  if (!sim) return;
  const day = viewDay;
  // element colours from their sensors
  for (const ms of viewer.byId.values()) for (const m of ms) if (m.userData.sensor === undefined) m.material = m.userData.base;
  for (const s of sensors) {
    const st = sim.status(s, day);
    s.st = st;
    s.v = sim.value(s, day);
    if (s.host !== null) for (const m of viewer.byId.get(s.host) || []) if (m.userData.sensor === undefined) m.material = st ? statusMats[st] : m.userData.base;
    s.mesh.material = selected === s ? selMat : sphereMats[st];
    // live alarms only while time is moving forward
    const prev = lastStatus.get(s.id) ?? 0;
    if (!full && day >= sim.day - 0.01 && st > prev) pushFeed(s, st);
    lastStatus.set(s.id, st);
  }
  for (const s of sensors) if (s.host !== null && s.mesh) {
    // hosts with sensors keep the worst status of their sensors
    const worst = Math.max(...sensors.filter((x) => x.host === s.host).map((x) => x.st));
    for (const m of viewer.byId.get(s.host) || []) if (m.userData.sensor === undefined) m.material = worst ? statusMats[worst] : m.userData.base;
  }
  paintHeat();
  // exaggerated tilt from the inclinometers
  const tilts = sensors.filter((s) => s.type === 'tilt');
  const tiltPm = tilts.length ? tilts.reduce((a, s) => a + s.v, 0) / tilts.length : 0;
  pivot.position.set(0, geo.minY, geo.zS);
  inner.position.set(0, -geo.minY, -geo.zS);
  pivot.rotation.x = deform ? (tiltPm / 1000) * 100 : 0;
  $('day').textContent = dayLabel(day);
  $('day-sub').textContent = `ngày ${Math.floor(day)}${day < sim.day - 0.5 ? ' · đang xem lịch sử' : ''}`;
  $('history').max = Math.floor(sim.day);
  if (day >= sim.day - 0.5) $('history').value = Math.floor(sim.day);
  updatePanels();
}

// ---------- labels ----------
function frameLabels() {
  const host = $('labels');
  if (!showLabels || !sensors.length) {
    host.innerHTML = '';
  } else {
    const w = viewer.container.clientWidth;
    const h = viewer.container.clientHeight;
    if (host.children.length !== sensors.length) host.innerHTML = sensors.map((s) => `<div class="slabel" data-s="${s.id}"></div>`).join('');
    const v = new THREE.Vector3();
    sensors.forEach((s, i) => {
      const el = host.children[i];
      s.mesh.getWorldPosition(v);
      v.project(viewer.camera);
      const visible = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      el.style.display = visible ? '' : 'none';
      if (!visible) return;
      el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px)`;
      const T = TYPES[s.type];
      el.className = `slabel st${s.st ?? 0}${selected === s ? ' sel' : ''}`;
      el.textContent = `${s.code} ${fmt(s.v ?? 0, T.dec)}${T.unit}`;
    });
  }
  // pulse alarmed sensors
  const k = 1 + 0.35 * Math.abs(Math.sin(performance.now() / 260));
  for (const s of sensors) s.mesh?.scale.setScalar(s.st === 2 ? k : 1);
  requestAnimationFrame(frameLabels);
}
requestAnimationFrame(frameLabels);
$('labels').addEventListener('click', (e) => {
  const el = e.target.closest('[data-s]');
  if (el) selectSensor(sensors[Number(el.dataset.s)]);
});

viewer.onPick = (id) => {
  const s = sensors.find((x) => x.host === id && x.type !== 'vib') || sensors.find((x) => x.host === id);
  if (s) selectSensor(s);
  else if (id !== null) {
    const e = model.elements.get(id);
    if (e) toast(`${e.name}: chưa gắn cảm biến.`, 'info', 2000);
  }
};
function selectSensor(s, openTab = true) {
  selected = s;
  if (openTab) showTab('chart');
  refresh(true);
}

// ---------- time ----------
let lastTs = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = (now - lastTs) / 1000;
  lastTs = now;
  if (!sim || !playing) return;
  sim.day += speed * dt;
  viewDay = sim.day;
  refresh();
}, 250);
$('play').addEventListener('click', () => {
  playing = !playing;
  $('play').textContent = playing ? '⏸' : '▶';
  if (playing) viewDay = sim.day;
});
$('speed').addEventListener('click', (e) => {
  const b = e.target.closest('[data-speed]');
  if (!b) return;
  speed = Number(b.dataset.speed);
  document.querySelectorAll('#speed button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
});
document.querySelector('#speed button').setAttribute('aria-pressed', 'true');
$('history').addEventListener('input', (e) => {
  viewDay = Number(e.target.value);
  playing = false;
  $('play').textContent = '▶';
  refresh(true);
});
$('btn-deform').addEventListener('click', (e) => {
  deform = !deform;
  e.currentTarget.setAttribute('aria-pressed', String(deform));
  refresh(true);
  if (deform) toast('Độ nghiêng được phóng đại 100 lần quanh mép móng phía Nam để dễ quan sát.', 'info', 4500);
});
$('btn-heat').addEventListener('click', (e) => {
  heat.visible = !heat.visible;
  e.currentTarget.setAttribute('aria-pressed', String(heat.visible));
});
$('btn-labels').addEventListener('click', (e) => {
  showLabels = !showLabels;
  e.currentTarget.setAttribute('aria-pressed', String(showLabels));
});
$('btn-fit').addEventListener('click', () => viewer.fit());

function pushFeed(s, st) {
  const T = TYPES[s.type];
  const feed = $('feed');
  const el = document.createElement('div');
  el.className = `feed-item ${st === 2 ? 'critical' : ''}`;
  el.style.setProperty('--c', STATUS[st].color);
  el.innerHTML = `<span class="dot" style="background:${STATUS[st].color}"></span><div style="flex:1"><b>${STATUS[st].label}: ${T.label}</b>${esc(s.code)} · ${fmt(s.v, T.dec)} ${T.unit} · ${esc(s.hostName)} · ${dayLabel(sim.day)}</div>`;
  el.onclick = () => {
    selectSensor(s);
    el.remove();
  };
  feed.prepend(el);
  while (feed.children.length > 4) feed.lastChild.remove();
  setTimeout(() => el.remove(), 9000);
  sim.log.unshift({ day: sim.day, text: `${STATUS[st].label} ${T.label.toLowerCase()} tại ${s.code} (${s.hostName}): ${fmt(s.v, T.dec)} ${T.unit}.` });
}

// ---------- panels ----------
const SCEN = [
  { id: 'exc2', icon: '🏗', name: 'Đào sâu giai đoạn 2', desc: 'Hố móng liền kề phía Nam đào thêm xuống −14 m. Lún và nghiêng tăng nhanh ở phía Nam.', ev: { kind: 'excavation', mag: 16, label: 'Hố móng liền kề đào giai đoạn 2 (−14 m)' } },
  { id: 'pile', icon: '🔨', name: 'Ép / đóng cọc gần công trình', desc: '7 ngày thi công cọc cách 15 m: rung vượt ngưỡng ở tầng trệt.', ev: { kind: 'piling', mag: 12, end: null, label: 'Thi công cọc cách công trình 15 m trong 7 ngày' } },
  { id: 'rain', icon: '🌧', name: 'Mưa lớn kéo dài', desc: 'Mực nước ngầm dâng, đất yếu đi, lún tăng nhẹ đều toàn công trình.', ev: { kind: 'rain', label: 'Mưa lớn kéo dài 10 ngày' } },
  { id: 'fix', icon: '🛠', name: 'Gia cố: neo vách, bơm vữa', desc: 'Nhà thầu liền kề tăng chống vách, bơm vữa gia cố nền: tốc độ lún giảm mạnh.', ev: { kind: 'fix', label: 'Gia cố vách hố đào và bơm vữa gia cố nền' } },
];
const busy = interactionGuard(document.querySelector('.side'));
let lastPanel = 0;
function buildPanels() {
  $('p-overview').innerHTML = `
    <div class="block kpis" id="kpis"></div>
    <div class="block card-s" id="advice"></div>
    <div class="block"><h3>Theo loại cảm biến</h3><div id="by-type"></div></div>
    <div class="block"><h3>Sự kiện công trường</h3><ul class="list" id="events"></ul></div>
    <div class="block"><h3>Nhật ký cảnh báo</h3><ul class="list" id="alog"></ul></div>`;
  $('p-sensors').innerHTML = `<div class="row gap-s block"><button class="btn btn-primary btn-sm" id="csv">⬇ Xuất báo cáo quan trắc (CSV)</button></div><div id="sensor-table"></div>`;
  $('p-chart').innerHTML = `<div class="block"><select id="sel"></select></div><div class="block card-s" id="chart-info"></div><svg id="chart" viewBox="0 0 380 200" style="width:100%;height:auto;display:block"></svg><p class="small muted" id="chart-note"></p>`;
  $('p-scenario').innerHTML = `
    <div class="notice">Mỗi kịch bản bắt đầu từ ngày hiện tại. Bấm ▶ (hoặc “Tua nhanh”) để thời gian chạy và xem cảm biến phản ứng.</div>
    <div class="scen-grid block">${SCEN.map((s) => `<button class="scen" data-scen="${s.id}"><span class="ic">${s.icon}</span><b>${esc(s.name)}</b><span>${esc(s.desc)}</span></button>`).join('')}</div>
    <div class="row gap-s wrap block"><button class="btn btn-ghost btn-sm" data-ff="7">⏩ Tua 7 ngày</button><button class="btn btn-ghost btn-sm" data-ff="30">⏩ Tua 30 ngày</button></div>
    <div class="block card-s"><b>Mở IFC của bạn</b><p class="small muted" style="margin:4px 0 8px">Hệ thống tự đề xuất vị trí cảm biến trên cột chân công trình, cột tầng mái, tường phía Nam và sàn. File đọc trên trình duyệt, không tải lên máy chủ.</p><label class="btn btn-ghost btn-sm" style="display:inline-flex">📂 Chọn file .ifc<input type="file" id="file" accept=".ifc" hidden></label></div>
    <div class="block locked-stack" id="locked"></div>`;
  $('locked').innerHTML = '<h3 class="small muted" style="margin:14px 0 4px">CÓ TRONG PoC / TRIỂN KHAI</h3>';
  $('locked').append(
    lockedButton('Kết nối datalogger, cảm biến không dây, máy toàn đạc tự động', { solution: 'shm' }),
    lockedButton('Ngưỡng theo thiết kế dự án, so sánh với mô hình tính toán', { solution: 'shm' }),
    lockedButton('Báo cáo định kỳ theo mẫu chủ đầu tư, chữ ký số', { solution: 'shm', tier: 'enterprise' }),
    lockedButton('Nhiều công trình, cảnh báo SMS/email, phân quyền nhà thầu', { solution: 'shm', tier: 'enterprise' }),
  );
  $('pkg').innerHTML = packagePanelHTML('shm');
  $('sel').innerHTML = sensors.map((s) => `<option value="${s.id}">${s.code} · ${TYPES[s.type].label} · ${esc(s.hostName)}</option>`).join('');
  $('sel').addEventListener('change', (e) => selectSensor(sensors[Number(e.target.value)], false));
  $('csv').addEventListener('click', exportCsv);
  $('file').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (f.size > 60 * 1048576) return toast('File vượt 60 MB của bản demo.', 'warn');
    open(new Uint8Array(await f.arrayBuffer()), f.name);
  });
  document.querySelector('.side').onclick = (e) => {
    const sc = e.target.closest('[data-scen]');
    const ff = e.target.closest('[data-ff]');
    const row = e.target.closest('[data-sensor]');
    if (sc) {
      const s = SCEN.find((x) => x.id === sc.dataset.scen);
      const ev = { ...s.ev };
      if (ev.kind === 'piling') ev.end = sim.day + 7;
      sim.add(ev);
      sim.log.unshift({ day: sim.day, text: `Sự kiện: ${ev.label}.` });
      toast(`${s.icon} ${s.name}. Bấm ▶ hoặc Tua nhanh để xem diễn biến.`, 'warn', 4500);
      viewDay = sim.day;
      refresh();
    }
    if (ff) {
      const n = Number(ff.dataset.ff);
      for (let i = 0; i < n * 4; i++) {
        sim.day += 0.25;
        viewDay = sim.day;
        refresh();
      }
    }
    if (row) selectSensor(sensors[Number(row.dataset.sensor)]);
  };
  document.querySelectorAll('.side [data-tab]').forEach((b) => b.addEventListener('click', () => setTimeout(() => updatePanels(true), 0)));
}

function updatePanels(force = false) {
  if (!sim || !$('kpis')) return;
  const now = performance.now();
  if (!force && (now - lastPanel < 500 || busy())) return;
  lastPanel = now;
  const day = viewDay;
  const vis = (id) => !document.querySelector(`[data-panel="${id}"]`).hidden;
  const counts = [0, 0, 0];
  sensors.forEach((s) => counts[s.st]++);
  $('badge-al').textContent = counts[1] + counts[2] || '';
  const max = (type) => Math.max(...sensors.filter((s) => s.type === type).map((s) => s.v));
  if (vis('overview')) {
    $('kpis').innerHTML = `
      <div class="kpi"><b>${sensors.length}</b><span>Cảm biến đang đo</span></div>
      <div class="kpi"><b style="color:${counts[2] ? 'var(--danger)' : counts[1] ? 'var(--warn)' : 'var(--ok)'}">${counts[2]} / ${counts[1]}</b><span>Báo động / cảnh báo</span></div>
      <div class="kpi"><b>${fmt(max('settle'), 1)} mm</b><span>Lún lớn nhất (ngưỡng ${TYPES.settle.alert}/${TYPES.settle.alarm})</span></div>
      <div class="kpi"><b>${fmt(max('tilt'), 2)} ‰</b><span>Nghiêng lớn nhất (≈ 1/${Math.round(1000 / Math.max(0.01, max('tilt')))})</span></div>
      <div class="kpi"><b>${fmt(max('crack'), 2)} mm</b><span>Nứt rộng nhất</span></div>
      <div class="kpi"><b>${fmt(max('vib'), 1)} mm/s</b><span>Rung lớn nhất hôm nay</span></div>`;
    $('advice').innerHTML = advice(day);
    $('by-type').innerHTML = `<table class="data-table"><thead><tr><th>Loại</th><th class="num">Số</th><th class="num">Cảnh báo</th><th class="num">Báo động</th></tr></thead><tbody>${Object.entries(TYPES)
      .map(([k, T]) => {
        const ss = sensors.filter((s) => s.type === k);
        return ss.length ? `<tr><td>${T.icon} ${T.label}</td><td class="num">${ss.length}</td><td class="num" style="color:${ss.some((s) => s.st === 1) ? 'var(--warn)' : ''}">${ss.filter((s) => s.st === 1).length}</td><td class="num" style="color:${ss.some((s) => s.st === 2) ? 'var(--danger)' : ''}">${ss.filter((s) => s.st === 2).length}</td></tr>` : '';
      })
      .join('')}</tbody></table>`;
    $('events').innerHTML = [...sim.events].sort((a, b) => b.start - a.start).map((e) => `<li><span class="dot" style="background:#7fb6ff"></span><div><div class="small muted">${dayLabel(e.start)}</div>${esc(e.label)}</div></li>`).join('');
    $('alog').innerHTML = sim.log.slice(0, 10).map((l) => `<li><span class="dot" style="background:#ff8c42"></span><div><div class="small muted">${dayLabel(l.day)}</div>${esc(l.text)}</div></li>`).join('') || '<li class="muted small">Chưa có cảnh báo mới trong phiên.</li>';
  }
  if (vis('sensors')) {
    $('sensor-table').innerHTML = Object.entries(TYPES)
      .map(([k, T]) => {
        const ss = sensors.filter((s) => s.type === k);
        if (!ss.length) return '';
        return `<h3 style="margin-top:12px">${T.icon} ${T.label} <span class="muted small" style="text-transform:none;letter-spacing:0">${T.desc} · ngưỡng ${T.alert} / ${T.alarm} ${T.unit}</span></h3>
          <table class="data-table"><tbody>${ss
            .map((s) => {
              const tr = sim.trend(s, day);
              return `<tr class="clickable" data-sensor="${s.id}"><td><b>${s.code}</b><div class="small muted">${esc(s.hostName)}${s.storey ? ` · ${esc(s.storey)}` : ''}</div></td><td class="num"><b style="color:${STATUS[s.st].color}">${fmt(s.v, T.dec)}</b> ${T.unit}<div class="small muted">${tr.slope >= 0 ? '+' : ''}${fmt(tr.slope * 7, T.dec)}/tuần</div></td><td class="num"><span class="pill" style="--c:${STATUS[s.st].color}">${STATUS[s.st].label}</span></td></tr>`;
            })
            .join('')}</tbody></table>`;
      })
      .join('');
  }
  if (vis('chart') && selected) drawChart(selected, day);
}

function advice(day) {
  const worst = [...sensors].sort((a, b) => b.st - a.st || b.v - a.v)[0];
  const tilt = sensors.filter((s) => s.type === 'tilt');
  const settleAl = sensors.filter((s) => s.type === 'settle' && s.st >= 1);
  const lines = [];
  if (sensors.some((s) => s.st === 2)) lines.push('Có cảm biến vượt ngưỡng báo động: dừng thi công liền kề, kiểm tra hiện trường trong 24 giờ, họp các bên.');
  if (settleAl.length) lines.push(`${settleAl.length} mốc lún vượt ngưỡng cảnh báo, tập trung phía Nam: tăng tần suất đo lên hằng ngày, yêu cầu nhà thầu liền kề kiểm tra hệ chống vách.`);
  if (tilt.some((s) => s.st >= 1)) lines.push('Độ nghiêng vượt ngưỡng cảnh báo: kiểm tra khe lún, cửa đi kẹt, vết nứt góc cửa sổ.');
  if (sensors.some((s) => s.type === 'vib' && s.st >= 1)) lines.push('Rung vượt ngưỡng: giới hạn giờ thi công cọc, chuyển sang ép cọc thay vì đóng.');
  if (!lines.length) lines.push('Các chỉ số trong giới hạn. Duy trì tần suất đo hằng tuần.');
  const tr = sim.trend(worst, day);
  return `<b>Khuyến nghị tự động</b><ul style="margin:6px 0 0;padding-left:18px;font-size:13px">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>${tr.toAlarm && tr.toAlarm < 120 && worst.st < 2 ? `<p class="small" style="margin:8px 0 0">Theo xu hướng 14 ngày, <b>${esc(worst.code)}</b> có thể chạm ngưỡng báo động sau khoảng <b>${Math.round(tr.toAlarm)} ngày</b>.</p>` : ''}`;
}

function drawChart(s, day) {
  const T = TYPES[s.type];
  $('sel').value = s.id;
  const pts = sim.series(s, 0, Math.floor(day));
  const tr = sim.trend(s, day);
  const fc = [];
  for (let k = 0; k <= 30; k += 3) fc.push([Math.floor(day) + k, s.v + tr.slope * k]);
  const W = 380, H = 200, L = 38, R = 8, Tp = 12, B = 24;
  const xs = [0, Math.floor(day) + 30];
  const vals = [...pts.map((p) => p[1]), ...fc.map((p) => p[1]), T.alert, T.alarm];
  let y0 = Math.min(...vals);
  let y1 = Math.max(...vals);
  if (T.lowerIsWorse) y0 = Math.min(y0, T.alarm - 0.5);
  const padY = (y1 - y0) * 0.1 || 1;
  y0 -= padY;
  y1 += padY;
  const x = (d) => L + ((d - xs[0]) / (xs[1] - xs[0])) * (W - L - R);
  const y = (v) => Tp + (1 - (v - y0) / (y1 - y0)) * (H - Tp - B);
  const path = (arr) => arr.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
  const evs = sim.events.filter((e) => e.start <= day).map((e) => `<line x1="${x(e.start)}" x2="${x(e.start)}" y1="${Tp}" y2="${H - B}" stroke="#7fb6ff" stroke-dasharray="2 3"/>`).join('');
  $('chart').innerHTML = `
    <rect x="${L}" y="${Tp}" width="${W - L - R}" height="${H - Tp - B}" fill="var(--surface-2)" rx="4"/>
    ${evs}
    <line x1="${L}" x2="${W - R}" y1="${y(T.alert)}" y2="${y(T.alert)}" stroke="#ff8c42" stroke-dasharray="4 3"/><text x="${W - R}" y="${y(T.alert) - 3}" text-anchor="end" font-size="9" fill="#ff8c42">Cảnh báo ${T.alert}</text>
    <line x1="${L}" x2="${W - R}" y1="${y(T.alarm)}" y2="${y(T.alarm)}" stroke="#ff3b3b" stroke-dasharray="4 3"/><text x="${W - R}" y="${y(T.alarm) - 3}" text-anchor="end" font-size="9" fill="#ff3b3b">Báo động ${T.alarm}</text>
    <path d="${path(pts)}" fill="none" stroke="#a26bdb" stroke-width="2"/>
    <path d="${path(fc)}" fill="none" stroke="#a26bdb" stroke-width="2" stroke-dasharray="4 4" opacity=".7"/>
    <circle cx="${x(day)}" cy="${y(s.v)}" r="4" fill="${STATUS[s.st].color}" stroke="#fff" stroke-width="1.5"/>
    <text x="${L - 4}" y="${y(y1 - padY) + 3}" text-anchor="end" font-size="9" fill="var(--muted)">${fmt(y1 - padY, T.dec)}</text>
    <text x="${L - 4}" y="${y(y0 + padY) + 3}" text-anchor="end" font-size="9" fill="var(--muted)">${fmt(y0 + padY, T.dec)}</text>
    <text x="${L}" y="${H - 8}" font-size="9" fill="var(--muted)">${dayLabel(0)}</text>
    ${x(day) < W - R - 60 && x(day) > L + 40 ? `<text x="${x(day)}" y="${H - 8}" font-size="9" text-anchor="middle" fill="var(--muted)">${dayLabel(day)}</text>` : ''}
    <text x="${W - R}" y="${H - 8}" font-size="9" text-anchor="end" fill="var(--muted)">+30 ngày</text>`;
  const maxV = Math.max(...pts.map((p) => p[1]));
  $('chart-info').innerHTML = `<div class="row between"><b>${s.code} · ${T.label}</b><span class="pill" style="--c:${STATUS[s.st].color}">${STATUS[s.st].label}</span></div>
    <div class="small muted">${esc(s.hostName)}${s.storey ? ` · ${esc(s.storey)}` : ''} · ${T.desc}</div>
    <div class="mini-kpis"><div><b>${fmt(s.v, T.dec)}</b>${T.unit} hiện tại</div><div><b>${fmt(maxV, T.dec)}</b>lớn nhất</div><div><b>${tr.slope >= 0 ? '+' : ''}${fmt(tr.slope * 7, T.dec)}</b>${T.unit}/tuần</div><div><b>${tr.toAlarm && tr.toAlarm < 365 ? Math.round(tr.toAlarm) : '–'}</b>ngày tới báo động</div></div>`;
  $('chart-note').textContent = 'Đường nét đứt: dự báo 30 ngày theo xu hướng 14 ngày gần nhất. Vạch xanh: sự kiện công trường.';
}

function exportCsv() {
  const day = viewDay;
  const head = ['code', 'type', 'unit', 'element', 'globalId', 'storey', 'value', 'max_to_date', 'alert', 'alarm', 'status', 'trend_per_week', 'days_to_alarm', 'date'];
  const rows = sensors.map((s) => {
    const T = TYPES[s.type];
    const e = s.host !== null ? model.elements.get(s.host) : null;
    const tr = sim.trend(s, day);
    const maxV = Math.max(...sim.series(s, 0, Math.floor(day)).map((p) => p[1]));
    return [s.code, T.label, T.unit, e?.name ?? 'Ngoài công trình', e?.globalId ?? '', s.storey, s.v.toFixed(3), maxV.toFixed(3), T.alert, T.alarm, STATUS[s.st].label, (tr.slope * 7).toFixed(3), tr.toAlarm ? Math.round(tr.toAlarm) : '', dayLabel(day)];
  });
  const cell = (v) => (/[",;\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  downloadBlob(`﻿${[head, ...rows].map((r) => r.map(cell).join(',')).join('\n')}`, `bao-cao-quan-trac-${dayLabel(day).replace('/', '-')}.csv`, 'text/csv;charset=utf-8');
  toast('Đã xuất báo cáo quan trắc (mở được bằng Excel).', 'ok');
}

$('legend').innerHTML = `<div class="small" style="font-weight:700;margin-bottom:4px">Trạng thái</div>${STATUS.map((s) => `<div class="legend-row"><span class="dot" style="background:${s.color};margin:0"></span>${s.label}</div>`).join('')}<div class="small muted" style="margin-top:6px">Bản đồ lún dưới móng:<br>xanh 0 → vàng 15 → đỏ 25 mm</div>`;

init().catch((err) => {
  console.error(err);
  setLoading('Không khởi tạo được bộ đọc IFC. Trình duyệt cần hỗ trợ WebAssembly và WebGL.');
});
