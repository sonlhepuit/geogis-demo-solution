// js/app.js - Main orchestrator: 60 UAVs, FIDS Airport Board, Obstacle Radar HUD & BQP Licenses

import {
  createViewer, setBasemap, onPick, flyToLonLat, loadJSON, perfMonitor, fmt, $, $$
} from "./common.js";

import {
  ORIGIN, toLL, fromLL, toC3, dist3D, HUBS, DROP_PODS, AIRSPACE_ZONES, JAMMING_STATIONS, AIR_CORRIDORS,
  URBAN_SECTORS, FLIGHT_LICENSES, DRONE_CLASSES, SENSOR_TOWERS, CELL_TOWERS_5G, WEATHER_SCENARIOS, DroneSimulation
} from "./drone-sim.js";

// ---------------------------------------------------- GLOBAL STATE & SIMULATION
const sim = new DroneSimulation();
let selectedDrone = sim.drones[0];
let selectedHub = HUBS[1]; // Default Hub 02 Cầu Giấy
let inspectorMode = "drone"; // 'drone' or 'hub'
let cameraMode = "overview";
let isPlaying = true;
let isNightMode = false;
let isAudioEnabled = false;
let isLockFollowActive = false;
let isHideOthersActive = false;
let isPlaybackActive = false;
let playbackOffsetSec = 0;
let playbackSpeed = 1;
let isPlaybackPlaying = false;
let simSpeed = 1;
let bldOpacity = 0.75;
let pipCamMode = "fpv";
let activeTierFilter = "all";
let radarSweepAngle = 0;
let showProjectedRoute = true;
let isPicking3DDeliveryPoint = false;
let customPinEntity = null;
let customRoutePreviewEntity = null;

const layerVisibility = {
  drones: true,
  dropPoles: true,
  corridors: true,
  zones: true,
  buildings: true,
  militaryCeiling: true,
  cuasStations: true,
  sensors: true,
  projectedRoute: true,
  noiseHeatmap: true,
  aiDeconfliction: true,
  cellTowers5G: true,
  droneSpotlight: true,
  urbanSectors: true,
};

// ---------------------------------------------------- PROCEDURAL WEB AUDIO SYNTHESIZER (ZERO-DEPENDENCY)
class UTMAudioEngine {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.lastWarnTime = 0;
  }

  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume();
    }
  }

  toggle() {
    this.init();
    this.enabled = !this.enabled;
    return this.enabled;
  }

  playBeep(freq = 880, duration = 0.08, type = "sine") {
    if (!this.enabled || !this.ctx) return;
    try {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
      gain.gain.setValueAtTime(0.08, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + duration);
    } catch (_) {}
  }

  playWarningChime() {
    if (!this.enabled || !this.ctx) return;
    const now = Date.now();
    if (now - this.lastWarnTime < 1200) return; // Throttle to prevent audio stutter
    this.lastWarnTime = now;
    this.playBeep(988, 0.1, "square");
    setTimeout(() => this.playBeep(784, 0.14, "square"), 130);
  }

  playSuccessChime() {
    if (!this.enabled || !this.ctx) return;
    this.playBeep(523, 0.08);
    setTimeout(() => this.playBeep(659, 0.08), 80);
    setTimeout(() => this.playBeep(784, 0.14), 160);
  }

  playLaserSfx() {
    if (!this.enabled || !this.ctx) return;
    try {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(1400, this.ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(180, this.ctx.currentTime + 0.35);
      gain.gain.setValueAtTime(0.12, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.35);
    } catch (_) {}
  }
}
const sfx = new UTMAudioEngine();

// ---------------------------------------------------- INITIALIZE CESIUM VIEWER
const viewer = await createViewer("map", { basemap: "dark", msaa: 4 });
perfMonitor(viewer);

const scene = viewer.scene;
scene.screenSpaceCameraController.enableCollisionDetection = false;
scene.globe.undergroundColor = Cesium.Color.fromCssColorString("#070b10");

const VF = Cesium.PerInstanceColorAppearance.VERTEX_FORMAT;
const colorAttr = (c) => Cesium.ColorGeometryInstanceAttribute.fromColor(c);
const col = (hex, a = 1) => Cesium.Color.fromCssColorString(hex).withAlpha(a);

function frameAlong(x, y, z, headingRad, pitchRad = 0) {
  const enu = Cesium.Transforms.eastNorthUpToFixedFrame(toC3(x, y, z));
  const hRot = Cesium.Matrix3.fromRotationZ(-headingRad);
  const pRot = Cesium.Matrix3.fromRotationX(pitchRad);
  const rot3 = Cesium.Matrix3.multiply(hRot, pRot, new Cesium.Matrix3());
  const rot4 = Cesium.Matrix4.fromRotationTranslation(rot3, Cesium.Cartesian3.ZERO);
  return Cesium.Matrix4.multiply(enu, rot4, new Cesium.Matrix4());
}

// ---------------------------------------------------- LOAD 4,242 HANOI BUILDINGS
const USE_COLOR = {
  off: "#8fa3b8", hot: "#9aa6b6", ret: "#8a96a3", mix: "#9b98ab",
  res: "#a9a291", sch: "#90a99f", hos: "#ad9898", gov: "#97a3b4",
};

let bldPrim = null;
const ctxData = await loadJSON("data/context.json");

{
  const bldInstances = ctxData.buildings.map((b, i) => {
    const [hgt, use, flat, minH] = b;
    const hex = USE_COLOR[use] || "#9aa4ae";
    const degs = [];
    for (let j = 0; j < flat.length; j += 2) {
      degs.push(...toLL(flat[j], flat[j + 1]));
    }
    return new Cesium.GeometryInstance({
      id: "bld:" + i,
      geometry: new Cesium.PolygonGeometry({
        polygonHierarchy: new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(degs)),
        height: minH || 0,
        extrudedHeight: Math.max(hgt, 6),
        vertexFormat: VF,
      }),
      attributes: { color: colorAttr(col(hex, bldOpacity)) },
    });
  });

  bldPrim = scene.primitives.add(
    new Cesium.Primitive({
      geometryInstances: bldInstances,
      allowPicking: false,
      appearance: new Cesium.PerInstanceColorAppearance({ translucent: true, closed: true }),
    })
  );
}

// ---------------------------------------------------- 3D STRATIFICATION & MILITARY CEILING 150M
const polylineCollection = scene.primitives.add(new Cesium.PolylineCollection());
const pointCollection = scene.primitives.add(new Cesium.PointPrimitiveCollection());
const labelCollection = scene.primitives.add(new Cesium.LabelCollection());

// Military Ceiling Mesh
const ceilingLines = [];
{
  const x0 = -6500, x1 = 5800, y0 = -2200, y1 = 2800, alt = 150;
  ceilingLines.push(
    polylineCollection.add({
      positions: [toC3(x0, y0, alt), toC3(x1, y0, alt), toC3(x1, y1, alt), toC3(x0, y1, alt), toC3(x0, y0, alt)],
      width: 2.5,
      material: Cesium.Material.fromType("PolylineGlow", { glowPower: 0.35, color: col("#ff3b30", 0.9) }),
    })
  );

  for (let x = x0; x <= x1; x += 1800) {
    ceilingLines.push(
      polylineCollection.add({
        positions: [toC3(x, y0, alt), toC3(x, y1, alt)],
        width: 1.2,
        material: Cesium.Material.fromType("PolylineDash", { color: col("#ff3b30", 0.35), dashLength: 16 }),
      })
    );
  }
  for (let y = y0; y <= y1; y += 1200) {
    ceilingLines.push(
      polylineCollection.add({
        positions: [toC3(x0, y, alt), toC3(x1, y, alt)],
        width: 1.2,
        material: Cesium.Material.fromType("PolylineDash", { color: col("#ff3b30", 0.35), dashLength: 16 }),
      })
    );
  }

  labelCollection.add({
    position: toC3(2900, 3800, 165),
    text: "🔴 TRẦN KHỐNG CHẾ QUỐC PHÒNG: 150m AGL (CỤC TÁC CHIẾN BQP)\nCẤM MỌI TÀU BAY DÂN DỤNG VƯỢT QUÁ TRẦN",
    font: 'bold 12px "Be Vietnam Pro", sans-serif',
    fillColor: col("#ff3b30"),
    outlineColor: col("#000000"),
    outlineWidth: 4,
    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
    verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
    distanceDisplayCondition: new Cesium.DistanceDisplayCondition(1500, 10000),
  });
}

// ---------------------------------------------------- C-UAS JAMMING STATIONS (BẢO VỆ NỘI BỘ TỪNG VÙNG CẤM)
const cuasPrimitives = [];
JAMMING_STATIONS.forEach((sta) => {
  const mast = new Cesium.GeometryInstance({
    id: "sta:" + sta.id,
    geometry: new Cesium.CylinderGeometry({ length: sta.z, topRadius: 2.5, bottomRadius: 6, slices: 16, vertexFormat: VF }),
    modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(toC3(sta.x, sta.y, sta.z / 2)),
    attributes: { color: colorAttr(col("#475569")) },
  });
  const dome = new Cesium.GeometryInstance({
    id: "dome:" + sta.id,
    geometry: new Cesium.CylinderGeometry({ length: 6, topRadius: 9, bottomRadius: 9, slices: 24, vertexFormat: VF }),
    modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(toC3(sta.x, sta.y, sta.z + 3)),
    attributes: { color: colorAttr(col("#d946ef", 0.85)) },
  });

  const prim = scene.primitives.add(
    new Cesium.Primitive({
      geometryInstances: [mast, dome],
      appearance: new Cesium.PerInstanceColorAppearance({ translucent: true, closed: true }),
    })
  );
  cuasPrimitives.push(prim);

  const ringPts = [];
  for (let a = 0; a <= 360; a += 8) {
    ringPts.push(toC3(sta.x + sta.range * Math.cos((a * Math.PI) / 180), sta.y + sta.range * Math.sin((a * Math.PI) / 180), 2));
  }
  polylineCollection.add({
    positions: ringPts,
    width: 2.0,
    material: Cesium.Material.fromType("PolylineDash", { color: col("#d946ef", 0.5), dashLength: 12 }),
  });

  labelCollection.add({
    position: toC3(sta.x, sta.y, sta.z + 14),
    text: `⚡ ${sta.id} · ${sta.name}\n${sta.power}`,
    font: 'bold 10px "Be Vietnam Pro", sans-serif',
    fillColor: col("#e879f9"),
    outlineColor: col("#050810"),
    outlineWidth: 3,
    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
    verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
    distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 1600),
  });
});

const jammingBeams = [];
for (let b = 0; b < 8; b++) {
  jammingBeams.push(
    polylineCollection.add({
      positions: [Cesium.Cartesian3.ZERO, Cesium.Cartesian3.ZERO],
      width: 6.0,
      material: Cesium.Material.fromType("PolylineGlow", {
        glowPower: 0.65, taperPower: 0.8, color: col("#d946ef", 0.95),
      }),
      show: false,
    })
  );
}

// ---------------------------------------------------- ANIMATED SENSOR TOWERS (VI KHÍ HẬU & QUÉT LIDAR)
class AnimatedSensorTower {
  constructor(tower) {
    this.tower = tower;

    const mast = new Cesium.GeometryInstance({
      id: "twr_mast:" + tower.id,
      geometry: new Cesium.CylinderGeometry({ length: tower.z, topRadius: 1.5, bottomRadius: 4.2, slices: 12, vertexFormat: VF }),
      modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(toC3(tower.x, tower.y, tower.z / 2)),
      attributes: { color: colorAttr(col("#64748b")) },
    });
    const dome = new Cesium.GeometryInstance({
      id: "twr_dome:" + tower.id,
      geometry: new Cesium.CylinderGeometry({ length: 4.0, topRadius: 4.8, bottomRadius: 4.8, slices: 16, vertexFormat: VF }),
      modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(toC3(tower.x, tower.y, tower.z + 2)),
      attributes: { color: colorAttr(col("#00f0ff", 0.9)) },
    });

    this.primitive = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: [mast, dome],
        appearance: new Cesium.PerInstanceColorAppearance({ translucent: true, closed: true }),
      })
    );

    // High-tech Compact Weather Beacon Halo at Mast Top (radius 8m, glowing)
    const topPts = [];
    for (let a = 0; a <= 360; a += 24) {
      topPts.push(toC3(tower.x + 8 * Math.cos((a * Math.PI) / 180), tower.y + 8 * Math.sin((a * Math.PI) / 180), tower.z + 4));
    }
    this.topScanRing = polylineCollection.add({
      positions: topPts,
      width: 2.0,
      material: Cesium.Material.fromType("PolylineGlow", { glowPower: 0.45, color: col("#38bdf8", 0.9) }),
    });

    // Compact Local Ground Pulse Wave Ring (Sóng quét vi khí hậu cục bộ tại chân tháp 10m - 28m)
    const ringPts = [];
    for (let a = 0; a <= 360; a += 18) {
      ringPts.push(toC3(tower.x + 18 * Math.cos((a * Math.PI) / 180), tower.y + 18 * Math.sin((a * Math.PI) / 180), 2));
    }
    this.pulseRing = polylineCollection.add({
      positions: ringPts,
      width: 1.8,
      material: Cesium.Material.fromType("Color", { color: col("#38bdf8", 0.5) }),
    });

    // 3D Status Label with distance display condition
    this.label = labelCollection.add({
      position: toC3(tower.x, tower.y, tower.z + 14),
      text: `📡 ${tower.id} · ${tower.name.split(" - ")[0]}\nGió: ${tower.windSpeedMs} m/s`,
      font: 'bold 9.5px "Be Vietnam Pro", sans-serif',
      fillColor: col("#38bdf8"),
      outlineColor: col("#050810"),
      outlineWidth: 3,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 3200),
    });
  }

  update(timeSec, curTowerData) {
    if (!curTowerData) return;
    const p = (timeSec % 2.0) / 2.0;
    const r = 10 + p * 20;
    const pts = [];
    for (let a = 0; a <= 360; a += 18) {
      pts.push(toC3(this.tower.x + r * Math.cos((a * Math.PI) / 180), this.tower.y + r * Math.sin((a * Math.PI) / 180), 2.2));
    }
    this.pulseRing.positions = pts;

    let statusColor = "#38bdf8";
    if (curTowerData.status === "WARNING" || curTowerData.status === "CRITICAL") statusColor = "#ef4444";
    else if (curTowerData.status === "CAUTION") statusColor = "#f59e0b";

    this.pulseRing.material.uniforms.color = col(statusColor, (1 - p) * 0.7);
    this.topScanRing.material.uniforms.color = col(statusColor, 0.85);

    this.label.text = `📡 ${this.tower.id} · ${this.tower.name.split(" - ")[0]}\nGió: ${curTowerData.windSpeedMs} m/s`;
    this.label.fillColor = col(statusColor);
  }

  setVisible(show) {
    this.primitive.show = show;
    this.topScanRing.show = show;
    this.pulseRing.show = show;
    this.label.show = show;
  }
}

const animatedSensors = sim.sensorTowers.map((t) => new AnimatedSensorTower(t));

// ---------------------------------------------------- 5G BVLOS CELLULAR BTS TOWERS & C2 DATALINK
const btsPrimitives = [];
const btsLabels = [];
const btsCoverageRings = [];

CELL_TOWERS_5G.forEach((twr) => {
  const mast = new Cesium.GeometryInstance({
    id: "bts_mast:" + twr.id,
    geometry: new Cesium.CylinderGeometry({ length: twr.z, topRadius: 1.0, bottomRadius: 3.2, slices: 10, vertexFormat: VF }),
    modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(toC3(twr.x, twr.y, twr.z / 2)),
    attributes: { color: colorAttr(col("#334155")) },
  });
  const head = new Cesium.GeometryInstance({
    id: "bts_head:" + twr.id,
    geometry: new Cesium.BoxGeometry.fromDimensions({ dimensions: new Cesium.Cartesian3(4.5, 4.5, 2.5), vertexFormat: VF }),
    modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(toC3(twr.x, twr.y, twr.z + 1.2)),
    attributes: { color: colorAttr(col("#0284c7")) },
  });

  const prim = scene.primitives.add(
    new Cesium.Primitive({
      geometryInstances: [mast, head],
      appearance: new Cesium.PerInstanceColorAppearance({ translucent: true, closed: true }),
    })
  );
  btsPrimitives.push(prim);

  // 5G Cell coverage circle at ground
  const ringPts = [];
  const r = twr.rangeM * 0.42;
  for (let a = 0; a <= 360; a += 15) {
    const rad = (a * Math.PI) / 180;
    ringPts.push(toC3(twr.x + r * Math.cos(rad), twr.y + r * Math.sin(rad), 2.0));
  }
  const ring = polylineCollection.add({
    positions: ringPts,
    width: 1.6,
    material: Cesium.Material.fromType("PolylineDash", { color: col("#0284c7", 0.5), dashLength: 12 }),
  });
  btsCoverageRings.push(ring);

  const lbl = labelCollection.add({
    position: toC3(twr.x, twr.y, twr.z + 12),
    text: `📶 ${twr.id} · ${twr.name}\n${twr.operator} · ${twr.freq}`,
    font: 'bold 10px "Be Vietnam Pro", sans-serif',
    fillColor: col("#38bdf8"),
    outlineColor: col("#050810"),
    outlineWidth: 3,
    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
    verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
    distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 4800),
  });
  btsLabels.push(lbl);
});

// ---------------------------------------------------- NIGHT OPERATIONS & DRONE SEARCHLIGHT
const spotlightBeam = polylineCollection.add({
  positions: [Cesium.Cartesian3.ZERO, Cesium.Cartesian3.ZERO],
  width: 5.5,
  material: Cesium.Material.fromType("PolylineGlow", {
    glowPower: 0.75,
    color: col("#ffffff", 0.85),
  }),
  show: false,
});

const spotlightGroundPool = polylineCollection.add({
  positions: [Cesium.Cartesian3.ZERO, Cesium.Cartesian3.ZERO],
  width: 3.2,
  material: Cesium.Material.fromType("Color", { color: col("#fef08a", 0.75) }),
  show: false,
});

// Hub Runway Approach Strobe Points (Flashing green/amber perimeter LEDs)
const hubRunwayStrobes = [];
HUBS.forEach((hub) => {
  for (let a = 0; a < 360; a += 45) {
    const rad = (a * Math.PI) / 180;
    const pt = pointCollection.add({
      position: toC3(hub.x + 38 * Math.cos(rad), hub.y + 38 * Math.sin(rad), hub.z + 1.2),
      pixelSize: 6,
      color: col("#10b981", 0.9),
      outlineColor: col("#ffffff"),
      outlineWidth: 1.5,
      show: false,
    });
    hubRunwayStrobes.push({ pt, angle: a });
  }
});

// ---------------------------------------------------- 3D PROJECTED FLIGHT ROUTE (SELECTED UAV)
const projectedRoutePolyline = polylineCollection.add({
  positions: [Cesium.Cartesian3.ZERO, Cesium.Cartesian3.ZERO],
  width: 5.0,
  material: Cesium.Material.fromType("PolylineGlow", {
    glowPower: 0.55,
    color: col("#00f0ff", 0.95),
  }),
  show: false,
});

const projectedDropVector = polylineCollection.add({
  positions: [Cesium.Cartesian3.ZERO, Cesium.Cartesian3.ZERO],
  width: 2.2,
  material: Cesium.Material.fromType("PolylineDash", {
    color: col("#00f0ff", 0.9),
    dashLength: 8,
  }),
  show: false,
});

const destBullseyeRing1 = polylineCollection.add({
  positions: [Cesium.Cartesian3.ZERO, Cesium.Cartesian3.ZERO],
  width: 3.2,
  material: Cesium.Material.fromType("Color", { color: col("#10b981", 0.9) }),
  show: false,
});
const destBullseyeRing2 = polylineCollection.add({
  positions: [Cesium.Cartesian3.ZERO, Cesium.Cartesian3.ZERO],
  width: 2.5,
  material: Cesium.Material.fromType("Color", { color: col("#10b981", 0.7) }),
  show: false,
});

const originRing = polylineCollection.add({
  positions: [Cesium.Cartesian3.ZERO, Cesium.Cartesian3.ZERO],
  width: 2.8,
  material: Cesium.Material.fromType("PolylineDash", { color: col("#f59e0b", 0.85), dashLength: 10 }),
  show: false,
});

function updateProjected3DRoute(timeSec) {
  if (!selectedDrone || !showProjectedRoute || !layerVisibility.projectedRoute) {
    projectedRoutePolyline.show = false;
    projectedDropVector.show = false;
    destBullseyeRing1.show = false;
    destBullseyeRing2.show = false;
    originRing.show = false;
    return;
  }

  const d = selectedDrone;
  const pts = d.flightPath.points;
  projectedRoutePolyline.positions = pts.map((p) => toC3(p[0], p[1], p[2]));
  projectedRoutePolyline.show = true;

  // Drop vector
  projectedDropVector.positions = [toC3(d.pos.x, d.pos.y, d.pos.z), toC3(d.pos.x, d.pos.y, 2.0)];
  projectedDropVector.show = true;

  // Destination Holographic Bullseye
  const target = pts[pts.length - 1];
  const p1 = (timeSec % 1.6) / 1.6;
  const p2 = ((timeSec + 0.8) % 1.6) / 1.6;
  const makeRingPts = (radius) => {
    const ring = [];
    for (let a = 0; a <= 360; a += 15) {
      const rad = (a * Math.PI) / 180;
      ring.push(toC3(target[0] + radius * Math.cos(rad), target[1] + radius * Math.sin(rad), target[2] + 2));
    }
    return ring;
  };

  destBullseyeRing1.positions = makeRingPts(12 + p1 * 30);
  destBullseyeRing1.material.uniforms.color = col("#10b981", (1 - p1) * 0.95);
  destBullseyeRing1.show = true;

  destBullseyeRing2.positions = makeRingPts(12 + p2 * 30);
  destBullseyeRing2.material.uniforms.color = col("#10b981", (1 - p2) * 0.95);
  destBullseyeRing2.show = true;

  // Origin ring
  const orig = pts[0];
  const origPts = [];
  for (let a = 0; a <= 360; a += 15) {
    const rad = (a * Math.PI) / 180;
    origPts.push(toC3(orig[0] + 20 * Math.cos(rad), orig[1] + 20 * Math.sin(rad), orig[2] + 2));
  }
  originRing.positions = origPts;
  originRing.show = true;
}

// ---------------------------------------------------- RADAR SURVEILLANCE AIRSPACE ZONES (PPI RADAR SCAN & OBSTACLE BOUNDARY)
// ---------------------------------------------------- RADAR SURVEILLANCE AIRSPACE ZONES (V8 NEXT-GEN HOLOGRAPHIC DEFENSE DOME)
class AnimatedRadarSurveillanceZone {
  constructor(zone) {
    this.zone = zone;
    this.sweepAngle = Math.random() * Math.PI * 2;

    const makeCirclePts = (radius, z = 2, stepDeg = 4) => {
      const pts = [];
      for (let a = 0; a <= 360; a += stepDeg) {
        const rad = (a * Math.PI) / 180;
        pts.push(toC3(zone.x + radius * Math.cos(rad), zone.y + radius * Math.sin(rad), z));
      }
      return pts;
    };

    // 1. Concentric Tactical Ground Range Rings (25%, 50%, 75% Radius)
    this.rangeRing25 = polylineCollection.add({
      positions: makeCirclePts(zone.radius * 0.25, 2.2, 8),
      width: 1.2,
      material: Cesium.Material.fromType("PolylineDash", { color: col(zone.color, 0.35), dashLength: 8 }),
    });
    this.rangeRing50 = polylineCollection.add({
      positions: makeCirclePts(zone.radius * 0.5, 2.2, 6),
      width: 1.6,
      material: Cesium.Material.fromType("PolylineGlow", { glowPower: 0.25, color: col(zone.color, 0.5) }),
    });
    this.rangeRing75 = polylineCollection.add({
      positions: makeCirclePts(zone.radius * 0.75, 2.2, 6),
      width: 1.2,
      material: Cesium.Material.fromType("PolylineDash", { color: col(zone.color, 0.4), dashLength: 10 }),
    });

    // 2. Base Outer Perimeter Rim with Intense Cyberpunk Glow
    this.baseOuterRim = polylineCollection.add({
      positions: makeCirclePts(zone.radius, 2.4, 4),
      width: 3.5,
      material: Cesium.Material.fromType("PolylineGlow", {
        glowPower: 0.45,
        color: col(zone.color, 0.95),
      }),
    });
    this.baseOuterRim.id = "zone:" + zone.id;

    // 3. Counter-Rotating Outer Tactical Perimeter Rim (104% radius)
    this.outerTacticalRim = polylineCollection.add({
      positions: makeCirclePts(zone.radius * 1.04, 2.2, 10),
      width: 1.5,
      material: Cesium.Material.fromType("PolylineDash", { color: col(zone.color, 0.6), dashLength: 14 }),
    });

    // 4. 8 Radial Tactical Crosshair Spokes (Connecting center to perimeter)
    this.crosshairSpokes = [];
    for (let deg = 0; deg < 360; deg += 45) {
      const rad = (deg * Math.PI) / 180;
      const x2 = zone.x + zone.radius * Math.cos(rad);
      const y2 = zone.y + zone.radius * Math.sin(rad);
      this.crosshairSpokes.push(
        polylineCollection.add({
          positions: [toC3(zone.x, zone.y, 2.2), toC3(x2, y2, 2.2)],
          width: 1.2,
          material: Cesium.Material.fromType("PolylineDash", { color: col(zone.color, 0.35), dashLength: 12 }),
        })
      );
    }

    // 5. 8 Directional Cardinal & Intercardinal Compass Teeth (N, NE, E, SE, S, SW, W, NW)
    this.compassTicks = [];
    for (let deg = 0; deg < 360; deg += 45) {
      const rad = (deg * Math.PI) / 180;
      const isMajor = deg % 90 === 0;
      const tickLen = isMajor ? 36 : 20;
      const x1 = zone.x + (zone.radius - 10) * Math.cos(rad);
      const y1 = zone.y + (zone.radius - 10) * Math.sin(rad);
      const x2 = zone.x + (zone.radius + tickLen) * Math.cos(rad);
      const y2 = zone.y + (zone.radius + tickLen) * Math.sin(rad);

      this.compassTicks.push(
        polylineCollection.add({
          positions: [toC3(x1, y1, 2.4), toC3(x2, y2, 2.4)],
          width: isMajor ? 2.6 : 1.8,
          material: Cesium.Material.fromType("Color", { color: col(zone.color, isMajor ? 0.95 : 0.7) }),
        })
      );
    }

    // 6. Realistic 14-Ray Phosphor Radar Sweep Sector Fan (Quạt quét radar phosphor 38 độ chân thực)
    this.sweepSectorRays = [];
    const RAY_COUNT = 14;
    for (let i = 0; i < RAY_COUNT; i++) {
      const t = i / (RAY_COUNT - 1);
      const alpha = Math.pow(1 - t, 1.4) * 0.95;
      const width = Math.max(1.2, 3.4 - t * 2.0);
      this.sweepSectorRays.push(
        polylineCollection.add({
          positions: [toC3(zone.x, zone.y, 2.6), toC3(zone.x + zone.radius, zone.y, 2.6)],
          width: width,
          material: Cesium.Material.fromType("PolylineGlow", {
            glowPower: 0.3 + (1 - t) * 0.4,
            color: col(zone.color, alpha),
          }),
        })
      );
    }

    // 7. 3 Expanding Ground Radar Ping Shockwaves (Sóng radar 3 tầng lan tỏa từ tâm)
    this.pingWaves = [
      polylineCollection.add({
        positions: makeCirclePts(10, 2.5),
        width: 1.8,
        material: Cesium.Material.fromType("Color", { color: col(zone.color, 0.7) }),
      }),
      polylineCollection.add({
        positions: makeCirclePts(10, 2.5),
        width: 1.8,
        material: Cesium.Material.fromType("Color", { color: col(zone.color, 0.7) }),
      }),
      polylineCollection.add({
        positions: makeCirclePts(10, 2.5),
        width: 1.8,
        material: Cesium.Material.fromType("Color", { color: col(zone.color, 0.7) }),
      }),
    ];

    // 8. Multi-Strata Volumetric Elevation Rings (Vành cao độ 3D đa tầng: 33%, 66%, 100% trần bay)
    this.strataRing33 = polylineCollection.add({
      positions: makeCirclePts(zone.radius, zone.height * 0.33, 6),
      width: 1.4,
      material: Cesium.Material.fromType("PolylineDash", { color: col(zone.color, 0.45), dashLength: 12 }),
    });

    this.strataRing66 = polylineCollection.add({
      positions: makeCirclePts(zone.radius, zone.height * 0.66, 6),
      width: 1.6,
      material: Cesium.Material.fromType("PolylineDash", { color: col(zone.color, 0.6), dashLength: 14 }),
    });

    this.topCeilingRim = polylineCollection.add({
      positions: makeCirclePts(zone.radius, zone.height, 4),
      width: 3.2,
      material: Cesium.Material.fromType("PolylineGlow", {
        glowPower: 0.45,
        color: col(zone.color, 0.95),
      }),
    });
    this.topCeilingRim.id = "zone:" + zone.id;

    // 9. Dynamic Vertical LiDAR Airspace Scanner Wave (Sóng quét laser quét dọc lên xuống giữa trần và đất)
    this.verticalScanRing = polylineCollection.add({
      positions: makeCirclePts(zone.radius * 0.99, zone.height * 0.5, 4),
      width: 2.8,
      material: Cesium.Material.fromType("PolylineGlow", {
        glowPower: 0.6,
        color: col("#ffffff", 0.9),
      }),
    });

    // 10. 8 Sci-Fi Vertical Energy Guide Pylons with Base & Top Beacons
    this.guidePylons = [];
    this.pylonBaseBeacons = [];
    this.pylonTopBeacons = [];
    for (let deg = 0; deg < 360; deg += 45) {
      const rad = (deg * Math.PI) / 180;
      const px = zone.x + zone.radius * Math.cos(rad);
      const py = zone.y + zone.radius * Math.sin(rad);

      // Vertical Guide Laser
      this.guidePylons.push(
        polylineCollection.add({
          positions: [toC3(px, py, 2.2), toC3(px, py, zone.height)],
          width: 1.6,
          material: Cesium.Material.fromType("PolylineGlow", {
            glowPower: 0.3,
            color: col(zone.color, 0.65),
          }),
        })
      );

      // Ground Emitter Node Point
      this.pylonBaseBeacons.push(
        pointCollection.add({
          position: toC3(px, py, 2.5),
          pixelSize: 7,
          color: col(zone.color, 0.95),
          outlineColor: col("#ffffff"),
          outlineWidth: 1.5,
        })
      );

      // Top Ceiling Node Point
      this.pylonTopBeacons.push(
        pointCollection.add({
          position: toC3(px, py, zone.height),
          pixelSize: 6,
          color: col(zone.color, 0.95),
          outlineColor: col("#ffffff"),
          outlineWidth: 1.2,
        })
      );
    }

    // 11. Center Sky Beacon Pillar & Pinnacle Light Orb
    this.centerPillar = polylineCollection.add({
      positions: [toC3(zone.x, zone.y, 2.0), toC3(zone.x, zone.y, zone.height + 40)],
      width: 2.6,
      material: Cesium.Material.fromType("PolylineGlow", {
        glowPower: 0.65,
        color: col(zone.color, 0.95),
      }),
    });

    this.centerBeaconTopOrb = pointCollection.add({
      position: toC3(zone.x, zone.y, zone.height + 40),
      pixelSize: 10,
      color: col("#ffffff", 0.95),
      outlineColor: col(zone.color),
      outlineWidth: 3,
    });

    this.centerGroundCoreRing = polylineCollection.add({
      positions: makeCirclePts(28, 2.4, 15),
      width: 2.0,
      material: Cesium.Material.fromType("PolylineGlow", { glowPower: 0.4, color: col(zone.color, 0.9) }),
    });

    // 12. Interactive Pickable Military HUD Billboard Label
    this.label = labelCollection.add({
      position: toC3(zone.x, zone.y, zone.height + 18),
      text: `🛡️ ${zone.name.toUpperCase()}\n[${zone.typeLabel.replace(/^[^\s]+\s/, "")} · TRẦN ${zone.height}m · ${zone.requiredLicense}]`,
      font: 'bold 11px "IBM Plex Mono", "Be Vietnam Pro", sans-serif',
      fillColor: col(zone.color),
      outlineColor: col("#030712"),
      outlineWidth: 4,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 9500),
    });
    this.label.id = "zone:" + zone.id;
  }

  update(timeSec) {
    this.sweepAngle = (this.sweepAngle + 0.035) % (Math.PI * 2);
    const r = this.zone.radius;

    // 1. Update 14 Radar Sector Rays (Smooth Phosphor Fan Arc ~38 deg)
    const arcSpan = 0.65;
    this.sweepSectorRays.forEach((ray, i) => {
      const angle = this.sweepAngle - (i / this.sweepSectorRays.length) * arcSpan;
      const sx = this.zone.x + Math.cos(angle) * r;
      const sy = this.zone.y + Math.sin(angle) * r;
      ray.positions = [toC3(this.zone.x, this.zone.y, 2.5), toC3(sx, sy, 2.5)];
    });

    // 2. Animate 3 Expanding Radar Ping Shockwaves
    const period = 2.4;
    this.pingWaves.forEach((wave, idx) => {
      const phase = ((timeSec + (idx * period) / 3) % period) / period;
      const cr = Math.max(10, phase * r);
      const pts = [];
      for (let a = 0; a <= 360; a += 12) {
        const rad = (a * Math.PI) / 180;
        pts.push(toC3(this.zone.x + cr * Math.cos(rad), this.zone.y + cr * Math.sin(rad), 2.5));
      }
      wave.positions = pts;
      wave.material.uniforms.color = col(this.zone.color, (1 - phase) * 0.85);
    });

    // 3. Dynamic Vertical LiDAR Altitude Scanner Wave (Up-and-down laser ring)
    const scanNormalized = 0.5 + 0.5 * Math.sin(timeSec * 1.6);
    const curZ = 3.0 + (this.zone.height - 6.0) * scanNormalized;
    const scanPts = [];
    for (let a = 0; a <= 360; a += 8) {
      const rad = (a * Math.PI) / 180;
      scanPts.push(toC3(this.zone.x + (r * 0.99) * Math.cos(rad), this.zone.y + (r * 0.99) * Math.sin(rad), curZ));
    }
    this.verticalScanRing.positions = scanPts;
    const edgePulse = Math.abs(Math.sin(timeSec * 1.6));
    this.verticalScanRing.material.uniforms.color = col("#ffffff", 0.75 + edgePulse * 0.25);

    // 4. Center Beacon Pulsating Orb
    const orbSize = 8 + Math.sin(timeSec * 6) * 3;
    this.centerBeaconTopOrb.pixelSize = Math.max(6, orbSize);
  }

  setVisible(show) {
    this.rangeRing25.show = show;
    this.rangeRing50.show = show;
    this.rangeRing75.show = show;
    this.baseOuterRim.show = show;
    this.outerTacticalRim.show = show;
    this.crosshairSpokes.forEach((s) => (s.show = show));
    this.compassTicks.forEach((t) => (t.show = show));
    this.sweepSectorRays.forEach((r) => (r.show = show));
    this.pingWaves.forEach((w) => (w.show = show));
    this.strataRing33.show = show;
    this.strataRing66.show = show;
    this.topCeilingRim.show = show;
    this.verticalScanRing.show = show;
    this.guidePylons.forEach((p) => (p.show = show));
    this.pylonBaseBeacons.forEach((b) => (b.show = show));
    this.pylonTopBeacons.forEach((b) => (b.show = show));
    this.centerPillar.show = show;
    this.centerBeaconTopOrb.show = show;
    this.centerGroundCoreRing.show = show;
    this.label.show = show;
  }
}

// Flat 2D Holographic Radar Floor Disks (Mặt đĩa radar bán trong suốt bám địa hình)
const zoneInstances = AIRSPACE_ZONES.map((zone) => {
  const [lon, lat] = toLL(zone.x, zone.y);
  return new Cesium.GeometryInstance({
    id: "zone:" + zone.id,
    geometry: new Cesium.CircleGeometry({
      center: Cesium.Cartesian3.fromDegrees(lon, lat, 1.0),
      radius: zone.radius,
      vertexFormat: VF,
    }),
    attributes: { color: colorAttr(col(zone.color, 0.16)) },
  });
});

const zonePrimitive = scene.primitives.add(
  new Cesium.Primitive({
    geometryInstances: zoneInstances,
    appearance: new Cesium.PerInstanceColorAppearance({ translucent: true, closed: false }),
  })
);

// Translucent Holographic Cylinder Shells (Smooth 48-slice cylinder, ultra-light luminous alpha 0.045)
const cylinderInstances = AIRSPACE_ZONES.map((zone) => {
  return new Cesium.GeometryInstance({
    id: "zone_vol:" + zone.id,
    geometry: new Cesium.CylinderGeometry({
      length: zone.height,
      topRadius: zone.radius,
      bottomRadius: zone.radius,
      slices: 48,
      vertexFormat: VF,
    }),
    modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(toC3(zone.x, zone.y, zone.height / 2)),
    attributes: { color: colorAttr(col(zone.color, 0.045)) },
  });
});

const zoneVolumetricPrimitive = scene.primitives.add(
  new Cesium.Primitive({
    geometryInstances: cylinderInstances,
    appearance: new Cesium.PerInstanceColorAppearance({ translucent: true, closed: false }),
  })
);

const animatedZones = AIRSPACE_ZONES.map((zone) => new AnimatedRadarSurveillanceZone(zone));

// ---------------------------------------------------- HUBS & VERTIPORTS (INTERACTIVE PICKING)
HUBS.forEach((hub) => {
  // Cylindrical Vertipad platform
  scene.primitives.add(
    new Cesium.Primitive({
      geometryInstances: new Cesium.GeometryInstance({
        id: "hub:" + hub.id,
        geometry: new Cesium.CylinderGeometry({ length: 2, topRadius: 40, bottomRadius: 40, slices: 32, vertexFormat: VF }),
        modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(toC3(hub.x, hub.y, hub.z)),
        attributes: { color: colorAttr(col("#5fb645", 0.75)) },
      }),
      appearance: new Cesium.PerInstanceColorAppearance({ translucent: true, closed: true }),
    })
  );

  // Outer safety ring
  polylineCollection.add({
    positions: (() => {
      const pts = [];
      for (let a = 0; a <= 360; a += 10) {
        pts.push(toC3(hub.x + 50 * Math.cos((a * Math.PI) / 180), hub.y + 50 * Math.sin((a * Math.PI) / 180), hub.z + 1));
      }
      return pts;
    })(),
    width: 2,
    material: Cesium.Material.fromType("Color", { color: col("#5fb645", 0.9) }),
  });

  // Pickable Hub Point
  pointCollection.add({
    position: toC3(hub.x, hub.y, hub.z + 2),
    pixelSize: 14,
    color: col("#5fb645"),
    outlineColor: col("#ffffff"),
    outlineWidth: 3,
    id: "hub:" + hub.id,
  });

  labelCollection.add({
    position: toC3(hub.x, hub.y, hub.z + 18),
    text: `🚁 ${hub.code}\n${hub.name}`,
    font: 'bold 12px "Be Vietnam Pro", sans-serif',
    fillColor: col("#fcfcfd"),
    outlineColor: col("#050810"),
    outlineWidth: 3,
    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
    verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
    distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 18000),
  });
});

DROP_PODS.forEach((pod) => {
  pointCollection.add({
    position: toC3(pod.x, pod.y, pod.z + 1),
    pixelSize: 9,
    color: col("#ff9500", 0.9),
    outlineColor: col("#ffffff", 0.9),
    outlineWidth: 2,
  });
});

const corridorPolylines = [];
AIR_CORRIDORS.forEach((cor) => {
  const line = polylineCollection.add({
    positions: cor.points.map(([x, y, z]) => toC3(x, y, z)),
    width: 3.5,
    material: Cesium.Material.fromType("PolylineGlow", {
      glowPower: 0.35, taperPower: 1.0, color: col(cor.color, 0.9),
    }),
  });
  corridorPolylines.push(line);
});

// ---------------------------------------------------- URBAN UTM AIRSPACE SECTORS (SUB-FIR HÀ NỘI)
const sectorPolylines = [];
const sectorLabels = [];
URBAN_SECTORS.forEach((sec) => {
  // Boundary loop
  const line = polylineCollection.add({
    positions: sec.bounds.map(([x, y, z]) => toC3(x, y, z + 5)),
    width: 2.2,
    material: Cesium.Material.fromType("PolylineDash", {
      color: col(sec.color, 0.65),
      dashLength: 16,
    }),
  });
  line.id = "sector:" + sec.id;
  sectorPolylines.push(line);

  // Sector center label
  const lbl = labelCollection.add({
    position: toC3(sec.center[0], sec.center[1], sec.center[2] || 140),
    text: `🌐 ${sec.name.toUpperCase()}\n[${sec.subFir}] · C2: ${sec.c2Freq.split(" · ")[0]}\n⚡ 0 UAVs ĐANG HOẠT ĐỘNG`,
    font: 'bold 11px "IBM Plex Mono", "Be Vietnam Pro", sans-serif',
    fillColor: col(sec.color, 0.95),
    outlineColor: col("#030712"),
    outlineWidth: 4,
    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
    verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
    distanceDisplayCondition: new Cesium.DistanceDisplayCondition(1500, 16000),
  });
  lbl.id = "sector:" + sec.id;
  sectorLabels.push({ sec, lbl });
});

// ---------------------------------------------------- VISUAL DRONES (60 UAVs)
class VisualDrone {
  constructor(drone) {
    this.drone = drone;
    this.trailPositions = [];

    const instances = [];
    const isVtol = drone.classSpec ? drone.classSpec.hasFixedWings : false;

    // Fuselage
    instances.push(
      new Cesium.GeometryInstance({
        geometry: Cesium.BoxGeometry.fromDimensions({ dimensions: new Cesium.Cartesian3(1.4, 1.4, 0.35), vertexFormat: VF }),
        attributes: { color: colorAttr(col(drone.classSpec ? drone.classSpec.color : "#ff0055")) },
      })
    );

    if (isVtol) {
      instances.push(
        new Cesium.GeometryInstance({
          geometry: Cesium.BoxGeometry.fromDimensions({ dimensions: new Cesium.Cartesian3(4.2, 0.45, 0.08), vertexFormat: VF }),
          modelMatrix: Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(0, -0.1, 0.1)),
          attributes: { color: colorAttr(col("#cbd5e1")) },
        })
      );
    } else {
      instances.push(
        new Cesium.GeometryInstance({
          geometry: Cesium.BoxGeometry.fromDimensions({ dimensions: new Cesium.Cartesian3(2.6, 0.16, 0.12), vertexFormat: VF }),
          attributes: { color: colorAttr(col("#475569")) },
        })
      );
      instances.push(
        new Cesium.GeometryInstance({
          geometry: Cesium.BoxGeometry.fromDimensions({ dimensions: new Cesium.Cartesian3(0.16, 2.6, 0.12), vertexFormat: VF }),
          attributes: { color: colorAttr(col("#475569")) },
        })
      );
    }

    // Payload box
    instances.push(
      new Cesium.GeometryInstance({
        geometry: Cesium.BoxGeometry.fromDimensions({ dimensions: new Cesium.Cartesian3(0.65, 0.65, 0.5), vertexFormat: VF }),
        modelMatrix: Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(0, 0, -0.38)),
        attributes: { color: colorAttr(col("#ff9500")) },
      })
    );

    // Rotors
    [[1.1, 1.1], [-1.1, 1.1], [1.1, -1.1], [-1.1, -1.1]].forEach(([rx, ry]) => {
      instances.push(
        new Cesium.GeometryInstance({
          geometry: new Cesium.CylinderGeometry({ length: 0.05, topRadius: 0.55, bottomRadius: 0.55, slices: 16, vertexFormat: VF }),
          modelMatrix: Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(rx, ry, 0.2)),
          attributes: { color: colorAttr(col("#00f0ff", 0.5)) },
        })
      );
    });

    this.primitive = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: instances,
        asynchronous: false,
        appearance: new Cesium.PerInstanceColorAppearance({ translucent: true, closed: true }),
      })
    );

    this.point = pointCollection.add({
      position: toC3(drone.pos.x, drone.pos.y, drone.pos.z),
      pixelSize: 8,
      color: col(drone.classSpec.color),
      outlineColor: col("#ffffff"),
      outlineWidth: 2,
      id: "drone:" + drone.id,
    });

    this.label = labelCollection.add({
      position: toC3(drone.pos.x, drone.pos.y, drone.pos.z + 3.8),
      text: `${drone.id}\n${Math.round(drone.pos.z)}m`,
      font: 'bold 11px "IBM Plex Mono", monospace',
      fillColor: col(drone.classSpec.color),
      outlineColor: col("#050810"),
      outlineWidth: 2,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 4800),
    });

    this.trail = polylineCollection.add({
      positions: [toC3(drone.pos.x, drone.pos.y, drone.pos.z)],
      width: 2.0,
      material: Cesium.Material.fromType("Color", { color: col(drone.classSpec.color, 0.45) }),
    });

    this.dropPole = polylineCollection.add({
      positions: [toC3(drone.pos.x, drone.pos.y, drone.pos.z), toC3(drone.pos.x, drone.pos.y, 0)],
      width: 1.2,
      material: Cesium.Material.fromType("PolylineDash", { color: col("#ffffff", 0.35), dashLength: 8 }),
    });

    this.groundShadow = pointCollection.add({
      position: toC3(drone.pos.x, drone.pos.y, 0.4),
      pixelSize: 6,
      color: col("#050810", 0.7),
      outlineColor: col(drone.classSpec.color, 0.6),
      outlineWidth: 1.5,
    });

    // 1. Acoustic Noise Footprint Ring on Ground
    const initNoisePts = [];
    for (let a = 0; a <= 360; a += 24) {
      initNoisePts.push(toC3(drone.pos.x + 20 * Math.cos((a * Math.PI) / 180), drone.pos.y + 20 * Math.sin((a * Math.PI) / 180), 0.8));
    }
    this.noiseRing = polylineCollection.add({
      positions: initNoisePts,
      width: 1.6,
      material: Cesium.Material.fromType("Color", { color: col("#10b981", 0.35) }),
      show: false,
    });

    // 2. Tether Winch Cable Line & Payload Point
    this.winchLine = polylineCollection.add({
      positions: [toC3(drone.pos.x, drone.pos.y, drone.pos.z), toC3(drone.pos.x, drone.pos.y, drone.pos.z)],
      width: 2.2,
      material: Cesium.Material.fromType("Color", { color: col("#00f0ff", 0.85) }),
      show: false,
    });
    this.winchPayload = pointCollection.add({
      position: toC3(drone.pos.x, drone.pos.y, drone.pos.z),
      pixelSize: 8,
      color: col("#ff9500"),
      outlineColor: col("#ffffff"),
      outlineWidth: 2,
      show: false,
    });

    // 3. AI Dynamic Deconfliction Detour Trajectory Line
    this.deconflictLine = polylineCollection.add({
      positions: [toC3(drone.pos.x, drone.pos.y, drone.pos.z), toC3(drone.pos.x, drone.pos.y, drone.pos.z)],
      width: 3.2,
      material: Cesium.Material.fromType("PolylineGlow", {
        glowPower: 0.45,
        color: col("#10b981", 0.9),
      }),
      show: false,
    });
  }

  update() {
    const d = this.drone;
    const curPos = (playbackOffsetSec > 0) ? sim.getPlaybackDronePosition(d, playbackOffsetSec) : d.pos;
    const currentC3 = toC3(curPos.x, curPos.y, curPos.z);
    const groundC3 = toC3(curPos.x, curPos.y, 0);

    this.primitive.modelMatrix = frameAlong(curPos.x, curPos.y, curPos.z, curPos.heading !== undefined ? curPos.heading : d.pos.heading, curPos.pitch !== undefined ? curPos.pitch : d.pos.pitch);
    this.point.position = currentC3;
    this.label.position = toC3(curPos.x, curPos.y, curPos.z + 4.0);

    let statusColor = d.classSpec ? d.classSpec.color : "#ff0055";
    if (d.isSar) {
      const isRed = Math.sin(Date.now() / 140) > 0;
      statusColor = isRed ? "#ef4444" : "#3b82f6";
      this.label.text = `🚨 ${d.id} · CỨU NẠN SAR\n${Math.round(d.pos.z)}m | ${fmt.kmh(d.speed)}`;
    } else if (d.isJammed) {
      statusColor = "#d946ef";
      this.label.text = `🚨 ${d.id} · C-UAS JAMMED\n${Math.round(d.pos.z)}m | MẤT LÁI GPS`;
    } else if (d.authorizedBypass) {
      statusColor = "#10b981";
      this.label.text = `🛡️ ${d.id} · LICENSED\n${Math.round(d.pos.z)}m | ${d.license.code}`;
    } else if (d.inConflict) {
      statusColor = "#ff3b30";
      this.label.text = `⚠️ ${d.id} · CD&R\n${Math.round(d.pos.z)}m | ${d.resolutionAdvisory || "CONFLICT"}`;
    } else {
      if (d.state === "delivering") statusColor = "#ff9500";
      else if (d.state === "returning") statusColor = "#3b82f6";
      else if (d.state === "charging") statusColor = "#10b981";
      this.label.text = `${d.id} · ${d.parcel.icon}\n${Math.round(d.pos.z)}m | ${fmt.kmh(d.speed)}`;
    }

    this.point.color = col(statusColor);
    this.label.fillColor = col(statusColor);

    this.dropPole.positions = [currentC3, groundC3];
    this.groundShadow.position = groundC3;

    // Update Acoustic Noise Footprint Ring on Ground
    if (layerVisibility.noiseHeatmap && d.pos.z > 5) {
      const noiseR = Math.max(12, (d.noiseDba || 58) * 0.42);
      const noisePts = [];
      for (let a = 0; a <= 360; a += 24) {
        const rad = (a * Math.PI) / 180;
        noisePts.push(toC3(d.pos.x + noiseR * Math.cos(rad), d.pos.y + noiseR * Math.sin(rad), 0.8));
      }
      this.noiseRing.positions = noisePts;
      let nCol = "#10b981";
      if (d.noiseDba > 68) nCol = "#ef4444";
      else if (d.noiseDba > 58) nCol = "#f59e0b";
      this.noiseRing.material.uniforms.color = col(nCol, 0.45);
      this.noiseRing.show = true;
    } else {
      this.noiseRing.show = false;
    }

    // Update Winch Cable Drop
    if (d.winchActive && d.winchLength > 0) {
      const winchZ = Math.max(0.6, d.pos.z - d.winchLength);
      this.winchLine.positions = [currentC3, toC3(d.pos.x, d.pos.y, winchZ)];
      this.winchLine.show = true;
      this.winchPayload.position = toC3(d.pos.x, d.pos.y, winchZ);
      this.winchPayload.show = true;
    } else {
      this.winchLine.show = false;
      this.winchPayload.show = false;
    }

    // Update AI 4D Deconfliction Line
    if (layerVisibility.aiDeconfliction && d.aiResolved && d.deconfliction && d.deconfliction.active) {
      const cp = d.deconfliction.conflictPt;
      const dp = d.deconfliction.detourPt;
      this.deconflictLine.positions = [toC3(cp[0], cp[1], cp[2]), toC3(dp[0], dp[1], dp[2])];
      this.deconflictLine.show = true;
    } else {
      this.deconflictLine.show = false;
    }

    this.trailPositions.push(currentC3);
    if (this.trailPositions.length > 22) this.trailPositions.shift();
    if (this.trailPositions.length >= 2) this.trail.positions = this.trailPositions;

    let matchesTier = true;
    if (activeTierFilter === "tier1") matchesTier = d.pos.z <= 62;
    else if (activeTierFilter === "tier2") matchesTier = d.pos.z > 62 && d.pos.z <= 98;
    else if (activeTierFilter === "tier3") matchesTier = d.pos.z > 98;

    const isIsolated = isHideOthersActive ? (d === selectedDrone) : true;
    const show = layerVisibility.drones && matchesTier && isIsolated;
    this.primitive.show = show;
    this.point.show = show;
    this.label.show = show;
    this.trail.show = show;
    this.dropPole.show = layerVisibility.dropPoles && show;
    this.groundShadow.show = layerVisibility.dropPoles && show;
  }
}

let visualDrones = sim.drones.map((d) => new VisualDrone(d));

function syncVisualDrones() {
  sim.drones.forEach((d) => {
    if (!visualDrones.some((vd) => vd.drone === d)) {
      visualDrones.push(new VisualDrone(d));
    }
  });
}

// ---------------------------------------------------- CONFLICT LINES & JAMMING BEAMS
const conflictLines = [];
const conflictLabels = [];
for (let c = 0; c < 10; c++) {
  conflictLines.push(
    polylineCollection.add({
      positions: [Cesium.Cartesian3.ZERO, Cesium.Cartesian3.ZERO],
      width: 3.0,
      material: Cesium.Material.fromType("PolylineGlow", { glowPower: 0.5, taperPower: 1.0, color: col("#ff3b30", 0.95) }),
      show: false,
    })
  );
  conflictLabels.push(
    labelCollection.add({
      position: Cesium.Cartesian3.ZERO,
      text: "⚠️ CONFLICT",
      font: 'bold 11px "IBM Plex Mono", monospace',
      fillColor: col("#ff3b30"),
      outlineColor: col("#000000"),
      outlineWidth: 3,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      show: false,
    })
  );
}

function updateEngagements() {
  const jams = sim.activeJammingEngagements;
  jammingBeams.forEach((beam, idx) => {
    if (idx < jams.length) {
      const j = jams[idx];
      beam.positions = [toC3(j.station.x, j.station.y, j.station.z + 5), toC3(j.drone.pos.x, j.drone.pos.y, j.drone.pos.z)];
      beam.show = true;
    } else {
      beam.show = false;
    }
  });

  const cuasStatus = $("#topbar-cuas-status");
  if (cuasStatus) {
    if (jams.length > 0) {
      cuasStatus.className = "badge jammed";
      cuasStatus.textContent = `🚨 C-UAS JAMMING IN PROGRESS (${jams.length} UAVs)`;
    } else {
      cuasStatus.className = "badge danger";
      cuasStatus.textContent = `⚡ C-UAS DEFENSE: ACTIVE`;
    }
  }

  const confs = sim.conflicts;
  conflictLines.forEach((l, idx) => {
    if (idx < confs.length) {
      const c = confs[idx];
      l.positions = [toC3(c.d1.pos.x, c.d1.pos.y, c.d1.pos.z), toC3(c.d2.pos.x, c.d2.pos.y, c.d2.pos.z)];
      l.show = true;

      const midC3 = toC3((c.d1.pos.x + c.d2.pos.x) / 2, (c.d1.pos.y + c.d2.pos.y) / 2, (c.d1.pos.z + c.d2.pos.z) / 2 + 5);
      conflictLabels[idx].position = midC3;
      conflictLabels[idx].text = `⚠️ CONFLICT: ${c.distance}m\nCD&R RESOLVING`;
      conflictLabels[idx].show = true;
    } else {
      l.show = false;
      conflictLabels[idx].show = false;
    }
  });

  const topConflict = $("#topbar-conflict-status");
  if (topConflict) {
    if (confs.length > 0) {
      topConflict.className = "badge conflict";
      topConflict.textContent = `⚠️ ${confs.length} CONFLICTS · CD&R ACTIVE`;
    } else {
      topConflict.className = "badge ok";
      topConflict.textContent = `● SEPARATION CLEAR (60 UAVs)`;
    }
  }
}

// ---------------------------------------------------- CAMERA LOGIC & VIEWS
const VIEWS = {
  overview: () => flyToLonLat(viewer, 105.790, 21.038, { height: 7500, pitch: -48, heading: 0 }),
  "hub-cg": () => flyToLonLat(viewer, 105.785, 21.039, { height: 600, pitch: -30, heading: 60 }),
  "jam-badinh": () => flyToLonLat(viewer, 105.825, 21.045, { height: 950, pitch: -35, heading: 120 }),
  "hub-hn": () => flyToLonLat(viewer, 105.841, 21.024, { height: 700, pitch: -35, heading: 290 }),
  "nfz-badinh": () => flyToLonLat(viewer, 105.832, 21.058, { height: 1550, pitch: -28, heading: 175 }),
  keangnam: () => flyToLonLat(viewer, 105.783, 21.018, { height: 750, pitch: -28, heading: 45 }),
};

VIEWS.overview();

function selectDrone(drone) {
  selectedDrone = drone;
  inspectorMode = "drone";
  updateInspectorTabUI();
  updateInspector();
  renderBottomChips();

  if (cameraMode === "follow") snapFollowCamera();
}

function selectHub(hub) {
  selectedHub = hub;
  inspectorMode = "hub";
  updateInspectorTabUI();
  renderHubView();
}

function updateInspectorTabUI() {
  if (inspectorMode === "drone") {
    $("#tab-drone-view").classList.add("active");
    $("#tab-hub-view").classList.remove("active");
    $("#view-drone-content").classList.remove("hidden");
    $("#view-hub-content").classList.add("hidden");
  } else {
    $("#tab-drone-view").classList.remove("active");
    $("#tab-hub-view").classList.add("active");
    $("#view-drone-content").classList.add("hidden");
    $("#view-hub-content").classList.remove("hidden");
  }
}

function snapFollowCamera() {
  if (!selectedDrone) return;
  const d = selectedDrone;
  const curPos = (playbackOffsetSec > 0) ? sim.getPlaybackDronePosition(d, playbackOffsetSec) : d.pos;
  const targetC3 = toC3(curPos.x, curPos.y, curPos.z);
  const headingRad = curPos.heading || d.pos.heading || 0;
  viewer.camera.lookAt(targetC3, new Cesium.HeadingPitchRange(headingRad, Cesium.Math.toRadians(-18), 38));
  viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
}

function snapCockpitCamera() {
  if (!selectedDrone) return;
  const d = selectedDrone;
  const curPos = (playbackOffsetSec > 0) ? sim.getPlaybackDronePosition(d, playbackOffsetSec) : d.pos;
  const headingRad = curPos.heading || d.pos.heading || 0;
  const eyeC3 = toC3(curPos.x, curPos.y, curPos.z + 0.5);
  viewer.camera.lookAt(eyeC3, new Cesium.HeadingPitchRange(headingRad, Cesium.Math.toRadians(-8), 0.1));
  viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
}

// Click detection for Drones, Hubs AND Airspace Zones (with Cartesian fallback)!
onPick(viewer, (picked, cart, e) => {
  if (isPicking3DDeliveryPoint) {
    let pickCart = cart;
    if (e && e.position) {
      pickCart = viewer.scene.pickPosition(e.position) || cart;
    }
    if (pickCart) {
      handle3DDeliveryPointPicked(pickCart);
      return;
    }
  }

  const idStr = String(picked?.id?.id || picked?.id || picked?.primitive?.id || "");
  if (idStr.startsWith("drone:")) {
    const droneId = idStr.replace("drone:", "");
    const target = sim.drones.find((d) => d.id === droneId);
    if (target) selectDrone(target);
    return;
  } else if (idStr.startsWith("hub:")) {
    const hubId = idStr.replace("hub:", "");
    const hub = HUBS.find((h) => h.id === hubId);
    if (hub) selectHub(hub);
    return;
  } else if (idStr.startsWith("zone:")) {
    const zoneId = idStr.replace("zone:", "");
    const zone = AIRSPACE_ZONES.find((z) => z.id === zoneId);
    if (zone) showZoneDetailModal(zone);
    return;
  } else if (idStr.startsWith("sector:")) {
    const secId = idStr.replace("sector:", "");
    const sec = URBAN_SECTORS.find((s) => s.id === secId);
    if (sec) {
      const stats = sim.getSectorStats()[sec.id];
      showActionToast(`🌐 ${sec.name} (${sec.subFir}): ${stats?.count || 0} UAVs đang bay · C2: ${sec.c2Freq}`);
    }
    return;
  }

  // Fallback: If clicked on terrain within any airspace zone radius
  if (cart) {
    const cCarto = Cesium.Cartographic.fromCartesian(cart);
    const cLon = Cesium.Math.toDegrees(cCarto.longitude);
    const cLat = Cesium.Math.toDegrees(cCarto.latitude);
    const [cx, cy] = fromLL(cLon, cLat);
    const clickedZone = AIRSPACE_ZONES.find((z) => Math.hypot(cx - z.x, cy - z.y) <= z.radius);
    if (clickedZone) {
      showZoneDetailModal(clickedZone);
    }
  }
});

// ---------------------------------------------------- ZONE DETAIL MODAL
function showZoneDetailModal(zone) {
  if (!zone) return;
  const modal = $("#zone-detail-modal");
  if (!modal) return;

  $("#zone-modal-title").innerHTML = `⛔ THÔNG TIN VÙNG QUẢN LÝ KHÔNG PHẬN (${zone.typeLabel || zone.type})`;
  $("#zone-modal-title").style.color = zone.color || "#ff3b30";
  $("#zone-modal-name").textContent = zone.name;

  const badgeEl = $("#zone-modal-badge");
  badgeEl.textContent = zone.typeLabel || zone.type;
  badgeEl.style.backgroundColor = zone.color ? `${zone.color}22` : "rgba(255,59,48,0.2)";
  badgeEl.style.color = zone.color || "#ff3b30";
  badgeEl.style.borderColor = zone.color || "#ff3b30";

  $("#zone-modal-sec-level").textContent = zone.securityLevel || "MỨC ĐỘ BẢO VỆ ĐẶC BIỆT · KIỂM SOÁT TỰ ĐỘNG C-UAS";
  $("#zone-modal-sec-level").style.color = zone.color || "#ff3b30";
  $("#zone-modal-desc").textContent = zone.desc || "Vùng không phận kiểm soát nghiêm ngặt theo quy định quản lý UTM.";

  $("#zone-modal-auth").textContent = zone.authority || "Bộ Quốc Phòng (Cục Tác Chiến)";
  $("#zone-modal-license").textContent = zone.requiredLicense || "LIC-BQP-SPECIAL";
  $("#zone-modal-radius").textContent = `${zone.radius}m (Đường kính ${zone.radius * 2}m)`;
  $("#zone-modal-height").textContent = `${zone.height}m AGL`;
  $("#zone-modal-cuas").textContent = zone.defenseStation || "Trạm Tác Chiến Điện Tử Tự Động";
  $("#zone-modal-legal").textContent = zone.legalBasis || "Nghị định 36/2008/NĐ-CP & Thông tư 19/BQP";

  // Actions
  const btnZoom = $("#btn-zone-zoom");
  btnZoom.onclick = () => {
    const targetLonLat = toLL(zone.x, zone.y);
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(targetLonLat[0], targetLonLat[1] - 0.012, zone.height + 650),
      orientation: {
        heading: Cesium.Math.toRadians(0),
        pitch: Cesium.Math.toRadians(-40),
        roll: 0,
      },
      duration: 1.5,
    });
    modal.classList.add("hidden");
  };

  const btnSimBreach = $("#btn-zone-sim-breach");
  btnSimBreach.onclick = () => {
    modal.classList.add("hidden");
    const rogue = sim.triggerRogueIntrusion();
    rogue.flightPath = {
      points: [
        [zone.x - 700, zone.y - 700, 110],
        [zone.x, zone.y, 110],
        [zone.x + 700, zone.y + 700, 110],
      ],
      length: 1980,
    };
    rogue.currentDist = 0;
    rogue.pos = { x: zone.x - 650, y: zone.y - 650, z: 110, heading: 0.78, pitch: 0 };
    rogue.isJammed = false;
    rogue.speed = 65;
    selectDrone(rogue);
    showActionToast(`🚨 CẢNH BÁO TÁC CHIẾN: UAV Xâm Phạm Không Phép đang tiến vào ${zone.name}! Trạm C-UAS chuẩn bị kích hoạt!`, true);
  };

  modal.classList.remove("hidden");
}

$("#btn-close-zone-modal")?.addEventListener("click", () => {
  $("#zone-detail-modal")?.classList.add("hidden");
});
$("#btn-close-zone-modal-2")?.addEventListener("click", () => {
  $("#zone-detail-modal")?.classList.add("hidden");
});

// ---------------------------------------------------- FLIGHT DETAIL MODAL (FIDS ROW CLICK)
function showFlightDetailModal(flight) {
  if (!flight) return;
  const modal = $("#flight-detail-modal");
  if (!modal) return;

  $("#flight-modal-no").textContent = flight.flightNo || "VN-DR00";
  $("#flight-modal-drone").textContent = `${flight.model || "AeroDrop Drone"} · ${flight.droneId || ""}`;

  const badgeEl = $("#flight-modal-badge");
  badgeEl.textContent = flight.status || "ĐANG VẬN HÀNH";
  badgeEl.className = `badge ${flight.statusClass || "info"}`;

  $("#flight-modal-origin").textContent = flight.origin || (selectedHub ? selectedHub.name : "Hub Xuất Phát");
  $("#flight-modal-dest").textContent = flight.destination || (selectedHub ? selectedHub.name : "Hub Tiếp Nhận");

  let typeText = "Xuất phát đi giao hàng";
  if (flight.type === "arrivals" || (!flight.type && flight.status?.includes("VỀ"))) {
    typeText = "Đang bay tới tiếp nhận tại Vertiport";
  } else if (flight.type === "history" || flight.status === "ĐÃ TIẾP NHẬN") {
    typeText = "Đã tiếp nhận & hoàn tất hành trình an toàn";
  }
  $("#flight-modal-type").textContent = typeText;

  $("#flight-modal-gate").textContent = flight.gate || "PAD-01";
  $("#flight-modal-dep").textContent = flight.depTime || "09:15";
  $("#flight-modal-arr").textContent = flight.etaTime || flight.actualLandTime || "09:30";

  const cargoText = typeof flight.cargo === "string"
    ? flight.cargo
    : (flight.parcel?.name ? `${flight.parcel.name} (${flight.parcel.weight} kg)` : "Kiện hàng thương mại điện tử");
  $("#flight-modal-cargo").textContent = cargoText;

  const licenseCode = flight.license?.code || flight.license || "LIC-BQP-GEN-01";
  const licenseName = flight.license?.name ? ` · ${flight.license.name}` : "";
  $("#flight-modal-license").textContent = `${licenseCode}${licenseName}`;

  $("#flight-modal-telemetry").textContent = `${flight.avgSpeed || "75 km/h"} · Pin: ${flight.batteryRemaining || "85%"}`;
  $("#flight-modal-dist").textContent = `${flight.totalDistKm || "4.5 km"} · ${flight.tierLevel || "Tầng 2 (80m)"}`;

  // Action button: Track on 3D Map
  const btnTrack = $("#btn-flight-track-3d");
  btnTrack.onclick = () => {
    modal.classList.add("hidden");
    const targetDrone = sim.drones.find((d) => d.id === flight.droneId || d.flightNo === flight.flightNo) || flight.droneRef;
    if (targetDrone) {
      selectDrone(targetDrone);
      snapFollowCamera();
      showActionToast(`🎯 Đã định vị UAV ${targetDrone.flightNo} (${targetDrone.id}) trên bản đồ 3D!`);
    } else {
      if (selectedHub) {
        flyToLonLat(viewer, toLL(selectedHub.x, selectedHub.y)[0], toLL(selectedHub.x, selectedHub.y)[1], {
          height: 500, pitch: -30, heading: 45,
        });
      }
      showActionToast(`ℹ️ Chuyến bay ${flight.flightNo} (${flight.droneId}) đã hoàn tất hành trình an toàn.`);
    }
  };

  modal.classList.remove("hidden");
}

$("#btn-close-flight-modal")?.addEventListener("click", () => {
  $("#flight-detail-modal")?.classList.add("hidden");
});
$("#btn-close-flight-modal-2")?.addEventListener("click", () => {
  $("#flight-detail-modal")?.classList.add("hidden");
});

function renderPipHUD() {
  return;
}

// ---------------------------------------------------- OBSTACLE RADAR SCANNER IN DRONE DETAIL
const detailRadarCanvas = $("#detail-radar-canvas");
const detailRadarCtx = detailRadarCanvas ? detailRadarCanvas.getContext("2d") : null;
let detailRadarAngle = 0;

function renderDetailRadar() {
  if (!detailRadarCtx || inspectorMode !== "drone" || !selectedDrone) return;

  const d = selectedDrone;
  const w = detailRadarCanvas.width;
  const h = detailRadarCanvas.height;
  const cx = w / 2;
  const cy = h / 2 - 4;
  const maxRangeM = 300;
  const maxRadiusPx = 76;

  detailRadarCtx.clearRect(0, 0, w, h);

  // Background scope
  detailRadarCtx.fillStyle = "rgba(4, 9, 20, 0.92)";
  detailRadarCtx.beginPath();
  detailRadarCtx.arc(cx, cy, maxRadiusPx, 0, Math.PI * 2);
  detailRadarCtx.fill();
  detailRadarCtx.strokeStyle = "rgba(0, 240, 255, 0.4)";
  detailRadarCtx.lineWidth = 1.2;
  detailRadarCtx.stroke();

  // Range rings (100m, 200m, 300m)
  [100, 200, 300].forEach((rangeM) => {
    const rPx = (rangeM / maxRangeM) * maxRadiusPx;
    detailRadarCtx.strokeStyle = "rgba(0, 240, 255, 0.22)";
    detailRadarCtx.beginPath();
    detailRadarCtx.arc(cx, cy, rPx, 0, Math.PI * 2);
    detailRadarCtx.stroke();

    detailRadarCtx.fillStyle = "rgba(0, 240, 255, 0.55)";
    detailRadarCtx.font = '8.5px "IBM Plex Mono", monospace';
    detailRadarCtx.fillText(`${rangeM}m`, cx + rPx - 16, cy - 3);
  });

  // Cross axes
  detailRadarCtx.strokeStyle = "rgba(0, 240, 255, 0.2)";
  detailRadarCtx.beginPath();
  detailRadarCtx.moveTo(cx - maxRadiusPx, cy); detailRadarCtx.lineTo(cx + maxRadiusPx, cy);
  detailRadarCtx.moveTo(cx, cy - maxRadiusPx); detailRadarCtx.lineTo(cx, cy + maxRadiusPx);
  detailRadarCtx.stroke();

  // Rotating sweep beam
  detailRadarAngle = (detailRadarAngle + 0.05) % (Math.PI * 2);
  const sweepGrad = detailRadarCtx.createRadialGradient(cx, cy, 5, cx, cy, maxRadiusPx);
  sweepGrad.addColorStop(0, "rgba(0, 240, 255, 0.45)");
  sweepGrad.addColorStop(1, "rgba(0, 240, 255, 0.0)");

  detailRadarCtx.save();
  detailRadarCtx.beginPath();
  detailRadarCtx.moveTo(cx, cy);
  detailRadarCtx.arc(cx, cy, maxRadiusPx, detailRadarAngle - 0.4, detailRadarAngle);
  detailRadarCtx.closePath();
  detailRadarCtx.fillStyle = sweepGrad;
  detailRadarCtx.fill();
  detailRadarCtx.restore();

  // Center Drone icon (triangle pointing in heading)
  const dHeading = d.pos.heading || 0;
  detailRadarCtx.save();
  detailRadarCtx.translate(cx, cy);
  detailRadarCtx.rotate(-dHeading);
  detailRadarCtx.fillStyle = d.isJammed ? "#d946ef" : "#00f0ff";
  detailRadarCtx.beginPath();
  detailRadarCtx.moveTo(0, -7);
  detailRadarCtx.lineTo(5, 5);
  detailRadarCtx.lineTo(-5, 5);
  detailRadarCtx.closePath();
  detailRadarCtx.fill();
  detailRadarCtx.restore();

  // Find nearby targets
  let closestDist = Infinity;
  let closestTarget = null;
  let closestAngleDeg = 0;

  // Nearby Drones
  sim.drones.forEach((other) => {
    if (other === d) return;
    const dx = other.pos.x - d.pos.x;
    const dy = other.pos.y - d.pos.y;
    const dist2D = Math.hypot(dx, dy);

    if (dist2D < maxRangeM) {
      const angle = Math.atan2(dy, dx) - dHeading - Math.PI / 2;
      const rPx = (dist2D / maxRangeM) * maxRadiusPx;
      const bx = cx + rPx * Math.cos(angle);
      const by = cy + rPx * Math.sin(angle);

      const isClose = dist2D < 120;
      detailRadarCtx.fillStyle = isClose ? "#ef4444" : "#00f0ff";
      detailRadarCtx.beginPath();
      detailRadarCtx.arc(bx, by, isClose ? 4 : 2.8, 0, Math.PI * 2);
      detailRadarCtx.fill();

      if (isClose) {
        detailRadarCtx.strokeStyle = "rgba(239, 68, 68, 0.7)";
        detailRadarCtx.lineWidth = 1;
        detailRadarCtx.beginPath();
        detailRadarCtx.arc(bx, by, 7, 0, Math.PI * 2);
        detailRadarCtx.stroke();
      }

      if (dist2D < closestDist) {
        closestDist = dist2D;
        closestTarget = other;
        closestAngleDeg = Math.round((angle * 180) / Math.PI);
      }
    }
  });

  // Nearby Sensor Towers (▲)
  sim.sensorTowers.forEach((twr) => {
    const dx = twr.x - d.pos.x;
    const dy = twr.y - d.pos.y;
    const dist2D = Math.hypot(dx, dy);
    if (dist2D < maxRangeM) {
      const angle = Math.atan2(dy, dx) - dHeading - Math.PI / 2;
      const rPx = (dist2D / maxRangeM) * maxRadiusPx;
      const bx = cx + rPx * Math.cos(angle);
      const by = cy + rPx * Math.sin(angle);

      detailRadarCtx.fillStyle = "#ffcc00";
      detailRadarCtx.beginPath();
      detailRadarCtx.moveTo(bx, by - 4);
      detailRadarCtx.lineTo(bx + 4, by + 3);
      detailRadarCtx.lineTo(bx - 4, by + 3);
      detailRadarCtx.closePath();
      detailRadarCtx.fill();
    }
  });

  // Nearby Restricted Zones (■)
  AIRSPACE_ZONES.forEach((zone) => {
    const dx = zone.x - d.pos.x;
    const dy = zone.y - d.pos.y;
    const distCenter = Math.hypot(dx, dy);
    const distEdge = distCenter - zone.radius;
    if (distEdge < maxRangeM) {
      const angle = Math.atan2(dy, dx) - dHeading - Math.PI / 2;
      const rPx = Math.min(maxRadiusPx, (Math.max(10, distCenter) / maxRangeM) * maxRadiusPx);
      const bx = cx + rPx * Math.cos(angle);
      const by = cy + rPx * Math.sin(angle);

      detailRadarCtx.fillStyle = zone.color;
      detailRadarCtx.fillRect(bx - 3, by - 3, 6, 6);
    }
  });

  // Update Readout Text
  const readoutEl = $("#detail-radar-readout");
  if (readoutEl) {
    if (closestTarget) {
      const isWarn = closestDist < 120;
      readoutEl.innerHTML = isWarn
        ? `<b style="color: #ef4444;">⚠️ TIẾP CẬN NGUY HIỂM: ${closestTarget.flightNo} cách ${Math.round(closestDist)}m!</b>`
        : `Mục tiêu gần: <b>${closestTarget.flightNo}</b> (Cách ${Math.round(closestDist)}m · Góc ${closestAngleDeg}°) · AN TOÀN`;
    } else {
      readoutEl.innerHTML = `Quét 360° cự ly 300m: <b>Không có vật cản gần</b> · AN TOÀN`;
    }
  }
}

// ---------------------------------------------------- FLIGHT ITINERARY STEPPER IN DRONE DETAIL
function renderDroneItinerary() {
  if (!selectedDrone) return;
  const itin = sim.getDroneFlightItinerary(selectedDrone.id);
  if (!itin) return;

  const bar = $("#itinerary-progress-bar");
  if (bar) bar.style.width = `${itin.progressPct}%`;
  const flownEl = $("#itinerary-flown");
  if (flownEl) flownEl.textContent = `Đã bay: ${itin.flownKm} km`;
  const pctEl = $("#itinerary-percent");
  if (pctEl) pctEl.textContent = `${itin.progressPct}%`;
  const remEl = $("#itinerary-remaining");
  if (remEl) remEl.textContent = `Còn: ${itin.remainingKm} km (${itin.remainingTimeText})`;

  const stepperEl = $("#itinerary-stepper");
  if (stepperEl) {
    stepperEl.innerHTML = itin.waypoints.map((wp) => {
      const statusText = wp.status === "completed" ? "✓ ĐÃ QUA" : (wp.status === "active" ? "● HIỆN TẠI" : "⏳ TIẾP THEO");
      return `
        <div class="itinerary-step ${wp.status}">
          <div class="itinerary-step-title">
            <span style="font-weight: 600;">${wp.name}</span>
            <span style="font-family: var(--mono); font-size: 9.5px; color: ${wp.status === "active" ? "var(--drone-cyan)" : (wp.status === "completed" ? "#10b981" : "var(--muted)")};">${statusText}</span>
          </div>
          <div class="itinerary-step-sub">${wp.sub}</div>
        </div>
      `;
    }).join("");
  }
}

// ---------------------------------------------------- UI SYNCHRONIZATION: DRONE & HUB VIEWS
function updateInspector() {
  if (inspectorMode === "drone") {
    renderDroneView();
  } else {
    renderHubView();
  }
}

function renderDroneView() {
  if (!selectedDrone) return;
  const d = selectedDrone;

  $("#ins-title").textContent = `${d.id} · ${d.flightNo}`;
  $("#ins-model").textContent = `${d.model} (${d.tierLevel})`;

  const catBadge = $("#ins-category-badge");
  catBadge.textContent = d.category;
  catBadge.className = `badge ${d.classSpec && d.classSpec.hasFixedWings ? "vtol" : "enroute"}`;

  const badge = $("#ins-badge");
  if (d.isJammed) {
    badge.className = "badge jammed";
    badge.textContent = "🚨 JAMMED";
  } else if (d.inConflict) {
    badge.className = "badge conflict";
    badge.textContent = "⚠️ CD&R";
  } else {
    badge.className = `badge ${d.state}`;
    badge.textContent = d.state.toUpperCase();
  }

  // Official Military License Certificate Box
  $("#ins-cert-code").textContent = d.license.code;
  $("#ins-cert-auth").textContent = `${d.license.name} (${d.license.classType})`;
  $("#ins-cert-exempt").textContent = d.license.exemptZones.length > 0 ? `MIỄN TRỪ: ${d.license.exemptZones.join(", ")}` : "TUÂN THỦ MỌI VÙNG CẤM";
  $("#ins-cert-hash").textContent = d.license.hash;

  // Jamming & Conflict Banners
  const jamBox = $("#ins-jammed-box");
  if (d.isJammed) jamBox.classList.remove("hidden");
  else jamBox.classList.add("hidden");

  const confBox = $("#ins-conflict-box");
  if (d.inConflict) {
    confBox.classList.remove("hidden");
    const matched = sim.conflicts.find((c) => c.d1 === d || c.d2 === d);
    $("#ins-conflict-dist").textContent = matched ? `${matched.distance}m` : "XUNG ĐỘT";
  } else {
    confBox.classList.add("hidden");
  }

  const bypassBox = $("#ins-bypass-box");
  if (d.authorizedBypass) {
    bypassBox.classList.remove("hidden");
    $("#ins-bypass-code").textContent = d.license.code;
  } else {
    bypassBox.classList.add("hidden");
  }

  // Gauges
  $("#ins-speed").innerHTML = `${fmt.n(d.speed, 1)} <small>km/h</small>`;
  $("#ins-altitude").innerHTML = `${fmt.n(d.pos.z, 0)} <small>m</small>`;

  const batEl = $("#ins-battery");
  const batBar = $("#ins-battery-bar");
  batEl.textContent = `${Math.round(d.battery)}%`;
  batBar.style.width = `${Math.round(d.battery)}%`;

  // Electrical metrics
  $("#ins-elec-v").textContent = `${d.voltage}V`;
  $("#ins-elec-a").textContent = `${d.currentAmps}A`;
  $("#ins-elec-kwh").textContent = `${d.energyKwhKm} kWh/km`;

  // Urban Noise & Whisper Mode metrics
  const noiseEl = $("#ins-noise-dba");
  const noiseLbl = $("#ins-noise-label");
  if (noiseEl) noiseEl.textContent = (d.noiseDba || 58.4).toFixed(1);
  if (noiseLbl) {
    if (d.whisperMode) {
      noiseLbl.textContent = "🤫 Whisper (-14dB)";
      noiseLbl.className = "badge ok";
    } else if (d.noiseDba > 68) {
      noiseLbl.textContent = "⚠️ Vượt Chuẩn";
      noiseLbl.className = "badge danger";
    } else {
      noiseLbl.textContent = "Êm Ái";
      noiseLbl.className = "badge ok";
    }
  }
  const btnWhisper = $("#btn-toggle-whisper");
  if (btnWhisper) {
    btnWhisper.textContent = d.whisperMode ? "🔇 Whisper: BẬT (-14dB)" : "🔇 Whisper Mode (-14dB)";
    btnWhisper.style.background = d.whisperMode ? "rgba(16, 185, 129, 0.25)" : "transparent";
    btnWhisper.style.borderColor = d.whisperMode ? "#10b981" : "#38bdf8";
  }

  // 5G BVLOS C2 Datalink Telemetry
  if (d.c2) {
    const sigEl = $("#ins-c2-signal");
    const pingEl = $("#ins-c2-ping");
    const statEl = $("#ins-c2-status");
    const twrEl = $("#ins-c2-tower");
    if (sigEl) {
      sigEl.textContent = `${d.c2.rsrpDbm} dBm`;
      sigEl.style.color = d.c2.rsrpDbm > -85 ? "#10b981" : (d.c2.rsrpDbm > -98 ? "#f59e0b" : "#ef4444");
    }
    if (pingEl) pingEl.textContent = `${d.c2.pingMs}ms`;
    if (statEl) {
      statEl.textContent = d.c2.type.includes("SATCOM") ? "SATCOM" : d.c2.status;
      statEl.className = `badge ${d.c2.status === "EXCELLENT" ? "ok" : (d.c2.status === "GOOD" ? "vtol" : "danger")}`;
    }
    if (twrEl) twrEl.textContent = `${d.c2.tower?.id || "BTS-CG01"} (${d.c2.distanceM}m)`;
  }

  // Mission table
  $("#ins-flight-no").textContent = d.flightNo;
  $("#ins-dep-time").textContent = d.depTime;
  const remainingDistKm = Math.max(0, (d.flightPath.length - d.currentDist) / 1000).toFixed(1);
  const remainingMin = Math.round(remainingDistKm / (d.speed / 60));
  $("#ins-eta-time").textContent = `${d.etaTime} (Còn ${remainingMin}' · ${remainingDistKm}km)`;
  $("#ins-assigned-pad").textContent = d.assignedPad;
  $("#ins-route").textContent = `${d.originHub.code} → ${d.targetPod.name}`;
  $("#ins-parcel").textContent = `${d.parcel.icon} ${d.parcel.name} (${d.parcel.weight} kg)`;

  // Flightradar24 Style Quick Action Buttons Sync
  const btnLockFollow = $("#btn-lock-follow");
  if (btnLockFollow) {
    btnLockFollow.classList.toggle("active", isLockFollowActive);
    btnLockFollow.textContent = isLockFollowActive ? "🎯 Đang Khóa Bám Sát" : "🎯 Khóa Bám Sát (Follow)";
  }
  const btnHideOthers = $("#btn-hide-others");
  if (btnHideOthers) {
    btnHideOthers.classList.toggle("active-orange", isHideOthersActive);
    btnHideOthers.textContent = isHideOthersActive ? "👁️ Đang Ẩn UAV Khác" : "👁️ Ẩn Tàu Bay Khác";
  }

  // Registration Badge
  const regBadge = $("#ins-reg-badge");
  if (regBadge) {
    regBadge.textContent = d.flightNo.replace("VN-DR", "VN-D2").replace("VN-QY", "VN-QY");
  }

  // Flightradar24 Dual-End Progress Bar
  const depCode = $("#fr24-dep-code");
  const depName = $("#fr24-dep-name");
  const depTime = $("#fr24-dep-time");
  const arrCode = $("#fr24-arr-code");
  const arrName = $("#fr24-arr-name");
  const arrTime = $("#fr24-arr-time");
  if (depCode) depCode.textContent = d.originHub.code || d.originHub.id;
  if (depName) depName.textContent = d.originHub.name.split(" · ")[1] || d.originHub.name;
  if (depTime) depTime.textContent = d.depTime;
  if (arrCode) arrCode.textContent = d.targetPod.id;
  if (arrName) arrName.textContent = d.targetPod.name.split(" ")[0] || d.targetPod.name;
  if (arrTime) arrTime.textContent = d.etaTime;

  const totalDist = d.flightPath.length;
  const currentDist = d.currentDist;
  const pct = Math.min(100, Math.max(0, Math.round((currentDist / totalDist) * 100)));
  const flownKm = (currentDist / 1000).toFixed(1);
  const remainingKm = Math.max(0, (totalDist - currentDist) / 1000).toFixed(1);
  const estRemainingMin = Math.round((totalDist - currentDist) / ((d.speed * 1000) / 60));
  const estSec = Math.round(((totalDist - currentDist) / ((d.speed * 1000) / 3600)) % 60);

  const progFill = $("#fr24-progress-fill");
  const planeMarker = $("#fr24-plane-marker");
  if (progFill) progFill.style.width = `${pct}%`;
  if (planeMarker) planeMarker.style.left = `${pct}%`;

  const statFlown = $("#fr24-stat-flown");
  const statRem = $("#fr24-stat-rem");
  if (statFlown) statFlown.textContent = `${flownKm} km (${pct}%)`;
  if (statRem) statRem.textContent = `Còn ${remainingKm} km (${estRemainingMin}'${String(estSec).padStart(2, "0")}")`;

  // Flightradar24 Aviation Telemetry Grid
  const headingDeg = Math.round(((d.pos.heading || 0) * 180) / Math.PI + 360) % 360;
  const directions = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const dirStr = directions[Math.round(headingDeg / 45) % 8];

  const squawkEl = $("#fr24-squawk");
  const icaoHexEl = $("#fr24-icao-hex");
  const vspeedEl = $("#fr24-vspeed");
  const trackEl = $("#fr24-track");
  const operEl = $("#fr24-operator");
  const sectorEl = $("#fr24-sector");
  const c2TypeEl = $("#fr24-c2-type");
  const windEl = $("#fr24-wind");

  if (squawkEl) squawkEl.textContent = d.squawk || "7014";
  if (icaoHexEl) icaoHexEl.textContent = d.icaoHex || "888A01";
  if (vspeedEl) vspeedEl.textContent = (d.verticalSpeedMs >= 0 ? `+${(d.verticalSpeedMs || 0).toFixed(1)}` : `${(d.verticalSpeedMs || 0).toFixed(1)}`) + " m/s";
  if (trackEl) trackEl.textContent = `${headingDeg}° ${dirStr}`;
  if (operEl) operEl.textContent = d.operator || "Viettel Post Drone";

  const sec = sim.getSectorForPos(d.pos.x, d.pos.y);
  if (sectorEl) sectorEl.textContent = sec ? sec.code : "SEC-Alpha";
  if (c2TypeEl) c2TypeEl.textContent = d.c2?.type || "5G SA L2";
  if (windEl) windEl.textContent = `${sim.currentWeather.windSpeedMs} m/s ${sim.currentWeather.windDir || "NE"}`;

  drawAltitudeChart(d);
  renderDroneItinerary();
}

function drawAltitudeChart(drone) {
  const canvas = $("#altitude-chart");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;

  ctx.clearRect(0, 0, w, h);

  // Background Grid Lines
  ctx.strokeStyle = "rgba(255, 255, 255, 0.06)";
  ctx.lineWidth = 1;
  for (let y = 15; y < h - 15; y += 18) {
    ctx.beginPath();
    ctx.moveTo(30, y);
    ctx.lineTo(w - 30, y);
    ctx.stroke();
  }

  // Dual Axis Labels
  ctx.fillStyle = "rgba(0, 240, 255, 0.85)";
  ctx.font = '8.5px "IBM Plex Mono", monospace';
  ctx.fillText("ALT (m)", 6, 12);

  ctx.fillStyle = "rgba(245, 158, 11, 0.85)";
  ctx.textAlign = "right";
  ctx.fillText("SPD (km/h)", w - 4, 12);
  ctx.textAlign = "left";

  // Military Ceiling Line at 150m
  const maxAlt = 170;
  const maxSpd = 120;
  const ceilY = h - (150 / maxAlt) * (h - 32) - 14;
  ctx.strokeStyle = "rgba(255, 59, 48, 0.75)";
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(30, ceilY);
  ctx.lineTo(w - 30, ceilY);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "#ff6b6b";
  ctx.font = '8px "IBM Plex Mono", monospace';
  ctx.fillText("TRẦN BQP 150M", 34, ceilY - 3);

  // 1. Draw Altitude Curve (Cyan)
  const pts = drone.flightPath.points;
  ctx.beginPath();
  pts.forEach((pt, i) => {
    const x = (i / (pts.length - 1)) * (w - 70) + 35;
    const y = h - (pt[2] / maxAlt) * (h - 32) - 14;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = drone.isJammed ? "#d946ef" : "rgba(0, 240, 255, 0.75)";
  ctx.lineWidth = 2;
  ctx.stroke();

  // 2. Draw Speed Curve (Amber dotted profile)
  ctx.beginPath();
  pts.forEach((pt, i) => {
    const x = (i / (pts.length - 1)) * (w - 70) + 35;
    let factor = 1.0;
    if (i === 0 || i === pts.length - 1) factor = 0.2;
    else if (i === 1 || i === pts.length - 2) factor = 0.65;
    const spd = (drone.speed || 80) * factor;
    const y = h - (spd / maxSpd) * (h - 32) - 14;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = "rgba(245, 158, 11, 0.65)";
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.setLineDash([]);

  // Live Position Marker
  const progressRatio = Math.min(1, Math.max(0, drone.currentDist / drone.flightPath.length));
  const curX = progressRatio * (w - 70) + 35;
  const curY = h - (drone.pos.z / maxAlt) * (h - 32) - 14;

  ctx.fillStyle = drone.isJammed ? "#d946ef" : (drone.inConflict ? "#ff3b30" : "#00f0ff");
  ctx.beginPath();
  ctx.arc(curX, curY, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Live readout tags
  ctx.fillStyle = "#ffffff";
  ctx.font = 'bold 9px "IBM Plex Mono", monospace';
  ctx.fillText(`${Math.round(drone.pos.z)}m`, Math.min(curX + 6, w - 60), curY - 4);
  ctx.fillStyle = "#fde68a";
  ctx.fillText(`${Math.round(drone.speed)}kph`, Math.min(curX + 6, w - 60), curY + 8);
}

function renderHubView() {
  if (!selectedHub) return;
  const hub = selectedHub;

  $("#hub-name").textContent = `${hub.name} (${hub.code})`;
  $("#hub-address").textContent = hub.address;
  $("#hub-pads-metric").innerHTML = `${hub.activePads} <small>/ ${hub.pads} Docks</small>`;
  $("#hub-cap-metric").innerHTML = `${hub.capacityPerHour} <small>lượt/h</small>`;
  $("#hub-inv-metric").innerHTML = `${hub.inventoryCount} <small>kiện</small>`;

  // Render Vertiport Flight Operations Table (FIDS)
  const schedule = sim.getHubFlightSchedule(hub.id);

  // Update tab badge counts
  const depCountEl = $("#count-fids-dep");
  const arrCountEl = $("#count-fids-arr");
  const histCountEl = $("#count-fids-hist");
  if (depCountEl) depCountEl.textContent = schedule.departures.length;
  if (arrCountEl) arrCountEl.textContent = schedule.arrivals.length;
  if (histCountEl) histCountEl.textContent = schedule.history.length;

  const thead = $("#fids-table-head");
  const tbody = $("#fids-active-body");
  if (!tbody || !thead) return;

  tbody.innerHTML = "";

  if (currentFidsTab === "departures") {
    thead.innerHTML = `
      <tr>
        <th>CHUYẾN / UAV</th>
        <th>ĐÍCH ĐẾN</th>
        <th>GIỜ BAY</th>
        <th>BÃI</th>
        <th>TRẠNG THÁI</th>
      </tr>
    `;
    schedule.departures.forEach((row) => {
      const tr = document.createElement("tr");
      tr.className = "fids-clickable-row";
      tr.title = "Click để xem chi tiết & giấy phép chuyến bay";
      tr.innerHTML = `
        <td style="font-weight: 600; color: var(--fids-yellow); font-family: var(--mono);">${row.flightNo} <small style="color:var(--muted); font-size:10px;">${row.droneId}</small></td>
        <td>${row.destination.slice(0, 15)}</td>
        <td style="font-family: var(--mono);">${row.depTime}</td>
        <td style="font-family: var(--mono); font-weight: 600;">${row.gate}</td>
        <td class="fids-status-${row.statusClass}">${row.status}</td>
      `;
      tr.onclick = () => showFlightDetailModal({ ...row, type: "departures" });
      tbody.appendChild(tr);
    });
  } else if (currentFidsTab === "arrivals") {
    thead.innerHTML = `
      <tr>
        <th>CHUYẾN / UAV</th>
        <th>NƠI CẤT CÁNH</th>
        <th>ETA ĐẾN</th>
        <th>BÃI</th>
        <th>TRẠNG THÁI</th>
      </tr>
    `;
    schedule.arrivals.forEach((row) => {
      const tr = document.createElement("tr");
      tr.className = "fids-clickable-row";
      tr.title = "Click để xem chi tiết & giấy phép chuyến bay";
      tr.innerHTML = `
        <td style="font-weight: 600; color: var(--drone-cyan); font-family: var(--mono);">${row.flightNo} <small style="color:var(--muted); font-size:10px;">${row.droneId}</small></td>
        <td>${row.origin.slice(0, 15)}</td>
        <td style="font-family: var(--mono); color: var(--fids-yellow);">${row.etaTime}</td>
        <td style="font-family: var(--mono); font-weight: 600;">${row.gate}</td>
        <td class="fids-status-inbound">${row.status}</td>
      `;
      tr.onclick = () => showFlightDetailModal({ ...row, type: "arrivals" });
      tbody.appendChild(tr);
    });
  } else if (currentFidsTab === "history") {
    thead.innerHTML = `
      <tr>
        <th>CHUYẾN / UAV</th>
        <th>LỘ TRÌNH</th>
        <th>TIẾP NHẬN</th>
        <th>BÃI</th>
        <th>KẾT QUẢ</th>
      </tr>
    `;
    schedule.history.forEach((row) => {
      const tr = document.createElement("tr");
      tr.className = "fids-clickable-row";
      tr.title = "Click để xem chi tiết lịch sử hoàn tất hành trình";
      tr.innerHTML = `
        <td style="font-weight: 600; color: #10b981; font-family: var(--mono);">${row.flightNo} <small style="color:var(--muted); font-size:10px;">${row.droneId}</small></td>
        <td>${row.origin.slice(0, 15)}</td>
        <td style="font-family: var(--mono); color: #10b981;">${row.actualLandTime}</td>
        <td style="font-family: var(--mono); font-weight: 600;">${row.gate}</td>
        <td class="fids-status-ok" style="font-weight: 600;">ĐÃ TIẾP NHẬN</td>
      `;
      tr.onclick = () => showFlightDetailModal({ ...row, type: "history" });
      tbody.appendChild(tr);
    });
  }
}

// Wire up FIDS tab clicks
$$(".fids-tab-btn").forEach((btn) => {
  btn.onclick = () => {
    $$(".fids-tab-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    currentFidsTab = btn.getAttribute("data-fids") || "departures";
    renderHubView();
  };
});

function renderBottomChips() {
  const host = $("#flight-chips-container");
  host.innerHTML = "";

  sim.drones.forEach((d) => {
    const chip = document.createElement("div");
    let chipStateClass = "";
    if (d.isJammed) chipStateClass = "is-jammed";
    else if (d.inConflict) chipStateClass = "in-conflict";

    chip.className = `flight-chip ${d === selectedDrone ? "selected" : ""} ${chipStateClass}`;
    const progressPct = Math.round((d.currentDist / d.flightPath.length) * 100);

    let badgeText = d.state.toUpperCase();
    if (d.isJammed) badgeText = "🚨 JAMMED";
    else if (d.inConflict) badgeText = "CD&R";

    chip.innerHTML = `
      <div class="chip-top">
        <span class="chip-name">${d.flightNo} · ${d.parcel.icon}</span>
        <span class="badge ${d.isJammed ? "jammed" : (d.inConflict ? "conflict" : d.state)}" style="font-size: 8.5px; padding: 1px 4px;">
          ${badgeText}
        </span>
      </div>
      <div style="font-size: 11px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
        ${d.license.code} · ${Math.round(d.pos.z)}m
      </div>
      <div class="chip-progress-bar">
        <div class="chip-progress-fill" style="width: ${progressPct}%; background: ${d.isJammed ? "#d946ef" : (d.classSpec ? d.classSpec.color : "#00f0ff")};"></div>
      </div>
    `;

    chip.onclick = () => selectDrone(d);
    host.appendChild(chip);
  });
}

function renderLicensesModal() {
  const container = $("#licenses-list-container");
  container.innerHTML = "";

  FLIGHT_LICENSES.forEach((lic) => {
    const card = document.createElement("div");
    card.className = "license-card";
    card.innerHTML = `
      <div class="license-header">
        <div class="license-name">${lic.code} · ${lic.name}</div>
        <span class="badge" style="background: ${lic.color}22; color: ${lic.color}; border: 1px solid ${lic.color}88;">
          ${lic.classType}
        </span>
      </div>
      <div class="license-meta">
        <div><b>Cơ quan cấp phép:</b> ${lic.authority}</div>
        <div><b>Mã xác thực số:</b> <code style="color: var(--drone-cyan);">${lic.hash}</code></div>
        <div><b>Trần độ cao tối đa:</b> ${lic.maxAltitude}m AGL</div>
        <div><b>Vùng được miễn trừ:</b> ${lic.exemptZones.length > 0 ? lic.exemptZones.join(", ") : "Không có (Tuân thủ mọi vùng cấm)"}</div>
        <div style="color: var(--muted); font-size: 11px; margin-top: 4px;">${lic.description}</div>
      </div>
    `;
    container.appendChild(card);
  });
}

// ---------------------------------------------------- V7 ADVANCED MODAL RENDERERS & COCKPIT HUD
const cockpitCanvas = $("#cockpit-hud-canvas");
const cockpitCtx = cockpitCanvas ? cockpitCanvas.getContext("2d") : null;

function renderCockpitHUD(d) {
  if (!cockpitCtx || !d) return;
  const w = cockpitCanvas.width;
  const h = cockpitCanvas.height;
  const cx = w / 2;
  const cy = h / 2;

  cockpitCtx.clearRect(0, 0, w, h);

  const pitchDeg = (d.pos.pitch || 0) * (180 / Math.PI);
  const headingDeg = Math.round(((d.pos.heading || 0) * (180 / Math.PI) + 360) % 360);
  const alt = Math.round(d.pos.z || 0);
  const spd = Math.round(d.speed || 0);

  cockpitCtx.save();

  // 1. Center Artificial Horizon & Pitch Ladder
  cockpitCtx.translate(cx, cy);
  const pitchOffsetPx = pitchDeg * 4.0;
  cockpitCtx.translate(0, pitchOffsetPx);

  // Artificial horizon line
  cockpitCtx.strokeStyle = "rgba(0, 240, 255, 0.75)";
  cockpitCtx.lineWidth = 2.0;
  cockpitCtx.beginPath();
  cockpitCtx.moveTo(-160, 0);
  cockpitCtx.lineTo(-40, 0);
  cockpitCtx.moveTo(40, 0);
  cockpitCtx.lineTo(160, 0);
  cockpitCtx.stroke();

  // Pitch rungs (-20, -10, +10, +20)
  [-20, -10, 10, 20].forEach((ang) => {
    const py = -ang * 4.0;
    cockpitCtx.strokeStyle = "rgba(0, 240, 255, 0.5)";
    cockpitCtx.lineWidth = 1.5;
    cockpitCtx.beginPath();
    cockpitCtx.moveTo(-50, py);
    cockpitCtx.lineTo(-20, py);
    cockpitCtx.moveTo(20, py);
    cockpitCtx.lineTo(50, py);
    cockpitCtx.stroke();

    cockpitCtx.fillStyle = "rgba(0, 240, 255, 0.75)";
    cockpitCtx.font = '10px "IBM Plex Mono", monospace';
    cockpitCtx.textAlign = "right";
    cockpitCtx.fillText(`${ang}°`, -55, py + 3);
    cockpitCtx.textAlign = "left";
    cockpitCtx.fillText(`${ang}°`, 55, py + 3);
  });

  cockpitCtx.restore();

  // 2. Flight Path Marker / Reticle at Center
  cockpitCtx.strokeStyle = "#10b981";
  cockpitCtx.lineWidth = 2;
  cockpitCtx.beginPath();
  cockpitCtx.arc(cx, cy, 14, 0, Math.PI * 2);
  cockpitCtx.moveTo(cx - 26, cy);
  cockpitCtx.lineTo(cx - 14, cy);
  cockpitCtx.moveTo(cx + 14, cy);
  cockpitCtx.lineTo(cx + 26, cy);
  cockpitCtx.moveTo(cx, cy - 26);
  cockpitCtx.lineTo(cx, cy - 14);
  cockpitCtx.stroke();

  // 3. Heading Compass Tape (Top)
  const compY = 60;
  cockpitCtx.fillStyle = "rgba(5, 8, 16, 0.65)";
  cockpitCtx.fillRect(cx - 220, compY - 26, 440, 36);
  cockpitCtx.strokeStyle = "rgba(0, 240, 255, 0.5)";
  cockpitCtx.lineWidth = 1.5;
  cockpitCtx.strokeRect(cx - 220, compY - 26, 440, 36);

  cockpitCtx.fillStyle = "#ffcc00";
  cockpitCtx.beginPath();
  cockpitCtx.moveTo(cx, compY + 10);
  cockpitCtx.lineTo(cx - 6, compY + 18);
  cockpitCtx.lineTo(cx + 6, compY + 18);
  cockpitCtx.closePath();
  cockpitCtx.fill();

  cockpitCtx.fillStyle = "#00f0ff";
  cockpitCtx.font = 'bold 12px "IBM Plex Mono", monospace';
  cockpitCtx.textAlign = "center";
  cockpitCtx.fillText(`HDG ${headingDeg}°`, cx, compY - 6);

  // 4. Airspeed Tape (Left: cx - 280)
  const tapeLeftX = cx - 280;
  cockpitCtx.fillStyle = "rgba(5, 8, 16, 0.65)";
  cockpitCtx.fillRect(tapeLeftX - 60, cy - 120, 70, 240);
  cockpitCtx.strokeStyle = "rgba(0, 240, 255, 0.4)";
  cockpitCtx.strokeRect(tapeLeftX - 60, cy - 120, 70, 240);

  cockpitCtx.fillStyle = "#00f0ff";
  cockpitCtx.font = '10px "IBM Plex Mono", monospace';
  cockpitCtx.textAlign = "center";
  cockpitCtx.fillText("SPD (KM/H)", tapeLeftX - 25, cy - 128);

  cockpitCtx.fillStyle = "#10b981";
  cockpitCtx.font = 'bold 16px "IBM Plex Mono", monospace';
  cockpitCtx.fillText(String(spd), tapeLeftX - 25, cy + 6);

  // 5. Altitude Tape (Right: cx + 280)
  const tapeRightX = cx + 280;
  cockpitCtx.fillStyle = "rgba(5, 8, 16, 0.65)";
  cockpitCtx.fillRect(tapeRightX - 10, cy - 120, 70, 240);
  cockpitCtx.strokeStyle = "rgba(0, 240, 255, 0.4)";
  cockpitCtx.strokeRect(tapeRightX - 10, cy - 120, 70, 240);

  cockpitCtx.fillStyle = "#00f0ff";
  cockpitCtx.font = '10px "IBM Plex Mono", monospace';
  cockpitCtx.textAlign = "center";
  cockpitCtx.fillText("ALT (M AGL)", tapeRightX + 25, cy - 128);

  cockpitCtx.fillStyle = "#10b981";
  cockpitCtx.font = 'bold 16px "IBM Plex Mono", monospace';
  cockpitCtx.fillText(String(alt), tapeRightX + 25, cy + 6);

  // 6. 4-Quadrant Building LiDAR Proximity Detection
  const highRises = [
    { name: "Landmark 72", x: -1850, y: -1450, h: 350, r: 80 },
    { name: "Lotte Center", x: 1600, y: -700, h: 272, r: 65 },
    { name: "EVN Twin Towers", x: 3800, y: 1200, h: 147, r: 50 },
  ];

  let nearestWarning = null;
  for (const bld of highRises) {
    const dist2D = Math.hypot(d.pos.x - bld.x, d.pos.y - bld.y) - bld.r;
    if (dist2D < 55 && d.pos.z < bld.h) {
      if (!nearestWarning || dist2D < nearestWarning.dist) {
        nearestWarning = { name: bld.name, dist: Math.max(8, dist2D) };
      }
    }
  }

  const proxBanner = $("#cockpit-building-proximity-banner");
  if (proxBanner) {
    if (nearestWarning) {
      proxBanner.textContent = `⚠️ CẢNH BÁO TIẾP CẬN TÒA NHÀ: CÁCH ${nearestWarning.name.toUpperCase()} ${Math.round(nearestWarning.dist)}M!`;
      proxBanner.classList.remove("hidden");
      if (!renderCockpitHUD._lastWarnTime || performance.now() - renderCockpitHUD._lastWarnTime > 2000) {
        renderCockpitHUD._lastWarnTime = performance.now();
        sfx.playWarningChime();
      }
    } else {
      proxBanner.classList.add("hidden");
    }
  }
}

function renderBatterySwapModal() {
  const bs = sim.batterySwap;
  if (!bs) return;

  $("#swap-drone-id").textContent = `${bs.droneId} (${bs.hubId})`;
  $("#swap-countdown").innerHTML = `${Math.ceil(bs.countdown)}<small style="font-size: 14px;">s</small>`;
  const progressPct = Math.round(((90 - bs.countdown) / 90) * 100);
  $("#swap-progress-bar").style.width = `${progressPct}%`;

  const stages = [
    { name: "1. Khóa Càng Đỗ & Nhận Diện RFID", done: bs.countdown < 85 },
    { name: "2. Tháo Chốt Cơ Khí & Rút Pack Cạn", done: bs.countdown < 65 },
    { name: "3. Tay Gắp Robot Đưa Pack Mới Vào Khay", done: bs.countdown < 35 },
    { name: "4. Khóa Chốt An Toàn & Test Điện Áp 24.8V", done: bs.countdown < 12 },
    { name: "5. Bắt Tay Telemetry & Sẵn Sàng Cất Cánh", done: bs.countdown <= 0 },
  ];
  const activeStage = stages.find((s) => !s.done) || stages[stages.length - 1];
  $("#swap-stage-text").textContent = activeStage.name;

  const grid = $("#battery-swap-grid");
  if (grid) {
    grid.innerHTML = bs.bays.map((bay) => {
      let stateClass = "ready";
      if (bay.status.includes("DEPLETED")) stateClass = "depleted";
      else if (bay.status.includes("CHARGING")) stateClass = "charging";
      return `
        <div class="battery-bay-card ${stateClass}">
          <div style="font-size: 9px; color: var(--muted);">${bay.id}</div>
          <div style="font-size: 12px; font-weight: 700; margin: 2px 0;">${bay.soc}%</div>
          <div style="font-size: 8.5px; text-transform: uppercase;">${bay.status}</div>
        </div>
      `;
    }).join("");
  }
}

function renderPodReceiptModal(receipt) {
  const r = receipt || (sim.deliveryReceipts.length > 0 ? sim.deliveryReceipts[0] : null);
  if (!r) return;

  $("#pod-modal-id").textContent = r.id || r.podId || "POD-2026-001";
  $("#pod-recipient").textContent = r.recipient || "Người nhận";
  $("#pod-location").textContent = r.dropLocation || r.podName || "Điểm giao nhận";
  $("#pod-timestamp").textContent = `${r.timestamp || ""} ${r.date ? `· ${r.date}` : ""}`;
  $("#pod-flight-drone").textContent = `${r.flightNo || "VN-DR04"} (${r.droneId || "DR-04"})`;
  $("#pod-cargo").textContent = r.cargo || "Kiện hàng tiêu chuẩn";

  const gpsText = r.gpsCoord || (r.coordinates ? `${r.coordinates[1].toFixed(4)}°N, ${r.coordinates[0].toFixed(4)}°E` : "21.0185°N, 105.7892°E");
  $("#pod-gps").textContent = gpsText;
  $("#pod-crypto-sign").textContent = r.signature || r.cryptoSign || "SHA256:8f9b4c2e71d0e5a8f23491cba09e13f4b3a1";

  const qrCanvas = $("#pod-qr-canvas");
  if (qrCanvas) {
    const ctx = qrCanvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 72, 72);
    ctx.fillStyle = "#050810";
    const drawFinder = (x, y) => {
      ctx.fillRect(x, y, 20, 20);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x + 3, y + 3, 14, 14);
      ctx.fillStyle = "#050810";
      ctx.fillRect(x + 6, y + 6, 8, 8);
    };
    drawFinder(2, 2);
    drawFinder(50, 2);
    drawFinder(2, 50);
    const seed = (r.id || r.podId || "POD").length;
    for (let i = 0; i < 64; i++) {
      const rx = 4 + (i % 8) * 8;
      const ry = 4 + Math.floor(i / 8) * 8;
      if (Math.sin(i * 13 + seed) > 0) {
        ctx.fillRect(rx, ry, 5, 5);
      }
    }
  }
}

function renderViolationsModal() {
  const vios = sim.violations || [];
  $("#kpi-total-violations").innerHTML = `${vios.length} <small>vụ</small>`;
  const totalFine = vios.reduce((sum, v) => {
    const val = typeof v.fineVnd === "number" ? v.fineVnd : parseInt(String(v.penaltyVND || "").replace(/\D/g, ""), 10) || 0;
    return sum + val;
  }, 0);
  $("#kpi-total-fines").innerHTML = `${(totalFine / 1000000).toFixed(1)} <small>triệu VNĐ</small>`;

  const tbody = $("#violations-tbody");
  if (!tbody) return;
  tbody.innerHTML = vios.map((v) => {
    const fineNum = typeof v.fineVnd === "number" ? v.fineVnd : parseInt(String(v.penaltyVND || "").replace(/\D/g, ""), 10) || 5000000;
    const timeStr = v.time || v.timestamp || "10:00:00";
    const offenseStr = v.offense || v.type || "Vi phạm quy chế bay";
    const statusText = v.status || "CHỜ XỬ LÝ";
    const isPaid = statusText === "PAID" || statusText.includes("ĐÃ NỘP");
    return `
      <tr class="fids-clickable-row" data-vio-id="${v.id}">
        <td style="font-family: var(--mono); font-weight: 600; color: #ef4444;">${v.id}</td>
        <td style="font-family: var(--mono);">${timeStr}</td>
        <td style="font-family: var(--mono); font-weight: 600;">${v.droneId || v.flightNo}</td>
        <td style="font-weight: 500;">${offenseStr}</td>
        <td style="font-family: var(--mono); color: #f59e0b; font-weight: 600;">${fineNum.toLocaleString("vi-VN")} đ</td>
        <td><span class="badge ${isPaid ? "ok" : "danger"}">${statusText}</span></td>
      </tr>
    `;
  }).join("");

  $$("#violations-tbody tr").forEach((row) => {
    row.onclick = () => {
      const vid = row.getAttribute("data-vio-id");
      const v = vios.find((item) => item.id === vid);
      if (v) showViolationTicket(v);
    };
  });
}

function showViolationTicket(v) {
  const card = $("#violation-ticket-card");
  if (!card) return;
  card.classList.remove("hidden");
  $("#ticket-header").textContent = `QUYẾT ĐỊNH XỬ PHẠT VI PHẠM SỐ #${v.id}`;
  $("#ticket-severity").textContent = `MỨC ĐỘ: ${v.severity || "NGHIÊM TRỌNG"}`;

  const fineNum = typeof v.fineVnd === "number" ? v.fineVnd : parseInt(String(v.penaltyVND || "").replace(/\D/g, ""), 10) || 5000000;
  const offenseStr = v.offense || v.type || "Vi phạm quy chế bay";
  const detailsStr = v.details || `Độ cao ${v.telemetry?.alt || 164}m AGL | Tốc độ ${v.telemetry?.speed || 68} km/h`;
  const locationText = v.location || (v.locationLonLat ? `${v.locationLonLat[1].toFixed(4)}°N, ${v.locationLonLat[0].toFixed(4)}°E` : "Khu vực Cầu Giấy");

  $("#ticket-body").innerHTML = `
    <div><b>Phương tiện vi phạm:</b> ${v.droneId || "DR-07"} (${v.operator || "Hãng vận tải"})</div>
    <div><b>Hành vi:</b> <span style="color: #ef4444; font-weight: 600;">${offenseStr}</span></div>
    <div><b>Thông số ghi nhận từ Hộp Đen:</b> ${detailsStr} · Vị trí: ${locationText}</div>
    <div><b>Căn cứ pháp lý:</b> ${v.legalRef || "Nghị định 162/2018/NĐ-CP"}</div>
    <div style="margin-top: 6px;"><b>Hình thức xử phạt:</b> Phạt tiền <b>${fineNum.toLocaleString("vi-VN")} VNĐ</b> & Tạm đình chỉ giấy phép bay 15 ngày.</div>
  `;

  $("#btn-locate-violation-3d").onclick = () => {
    const coords = v.locationLonLat || [105.785, 21.039];
    flyToLonLat(viewer, coords[0], coords[1], { height: 450, pitch: -30, heading: 45 });
    $("#violations-modal").classList.add("hidden");
  };
}

// ---------------------------------------------------- SIMULATION LOOP HOOK
let lastTime = performance.now();
scene.preRender.addEventListener(() => {
  const now = performance.now();
  const dt = Math.min(0.1, (now - lastTime) / 1000);
  lastTime = now;
  const timeSec = now / 1000;

  if (isPlaying) {
    sim.update(dt, simSpeed);
    visualDrones.forEach((vd) => vd.update());
    animatedZones.forEach((az) => az.update(timeSec));
    updateEngagements();
  }

  // Update animated sensor towers LiDAR & Doppler sweep
  if (layerVisibility.sensors) {
    animatedSensors.forEach((as) => {
      const curData = sim.sensorTowers.find((t) => t.id === as.tower.id);
      as.update(timeSec, curData);
    });
  }

  // Update 3D Projected Route for selected drone
  updateProjected3DRoute(timeSec);

  // Dynamic Night Operations: Drone Spotlight Beam & Hub Runway Approach Strobes
  if (isNightMode && layerVisibility.droneSpotlight && selectedDrone && selectedDrone.state !== "docked") {
    spotlightBeam.show = true;
    spotlightGroundPool.show = true;
    const dronePos = toC3(selectedDrone.pos.x, selectedDrone.pos.y, selectedDrone.pos.z);
    const hdg = selectedDrone.pos.heading || 0;
    const groundPos = toC3(
      selectedDrone.pos.x + 4 * Math.cos(hdg),
      selectedDrone.pos.y + 4 * Math.sin(hdg),
      1.5
    );
    spotlightBeam.positions = [dronePos, groundPos];

    // Pulsating ground illuminated pool
    const poolR = 7.0 + Math.sin(timeSec * 5) * 0.8;
    const poolPts = [];
    for (let a = 0; a <= 360; a += 30) {
      const rad = (a * Math.PI) / 180;
      poolPts.push(
        toC3(
          selectedDrone.pos.x + poolR * Math.cos(rad),
          selectedDrone.pos.y + poolR * Math.sin(rad),
          2.0
        )
      );
    }
    spotlightGroundPool.positions = poolPts;
  } else {
    spotlightBeam.show = false;
    spotlightGroundPool.show = false;
  }

  // Hub Runway Strobes Flashing Sequence
  if (isNightMode) {
    hubRunwayStrobes.forEach((strobe) => {
      strobe.pt.show = true;
      const flash = Math.sin(timeSec * 6 + (strobe.angle * Math.PI) / 180);
      strobe.pt.color = flash > 0.3 ? col("#10b981", 0.95) : col("#065f46", 0.3);
      strobe.pt.pixelSize = flash > 0.3 ? 7 : 4;
    });
  } else {
    hubRunwayStrobes.forEach((strobe) => (strobe.pt.show = false));
  }

  // Update live obstacle radar inside drone detail panel
  renderDetailRadar();

  // Handle Historical Playback Replay
  if (isPlaybackPlaying && playbackOffsetSec > 0) {
    playbackOffsetSec = Math.max(0, playbackOffsetSec - 0.016 * simSpeed * playbackSpeed);
    const slider = $("#playback-time-slider");
    if (slider) slider.value = Math.round(playbackOffsetSec);
    const min = Math.floor(playbackOffsetSec / 60);
    const sec = Math.floor(playbackOffsetSec % 60);
    const clockText = $("#playback-clock-text");
    if (clockText) {
      clockText.textContent = playbackOffsetSec === 0 ? "HIỆN TẠI (00:00 · REALTIME)" : `LÙI -${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")} (PLAYBACK)`;
    }
    const now = new Date(Date.now() - playbackOffsetSec * 1000);
    const actEl = $("#playback-actual-time");
    if (actEl) actEl.textContent = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
  }

  // Update Urban Sector Active Drone Counts
  if (layerVisibility.urbanSectors) {
    const secStats = sim.getSectorStats();
    sectorLabels.forEach(({ sec, lbl }) => {
      const stat = secStats[sec.id];
      const count = stat ? stat.count : 0;
      lbl.text = `🌐 ${sec.name.toUpperCase()}\n[${sec.subFir}] · C2: ${sec.c2Freq.split(" · ")[0]}\n⚡ ${count} UAVs ĐANG HOẠT ĐỘNG`;
    });
  }

  if (isLockFollowActive || cameraMode === "follow") {
    snapFollowCamera();
    $("#cockpit-hud-container")?.classList.add("hidden");
  } else if (cameraMode === "cockpit") {
    snapCockpitCamera();
    if (selectedDrone) {
      $("#cockpit-hud-container")?.classList.remove("hidden");
      renderCockpitHUD(selectedDrone);
    }
  } else {
    $("#cockpit-hud-container")?.classList.add("hidden");
  }

  // Live update battery swap modal if open
  if (!$("#battery-swap-modal")?.classList.contains("hidden")) {
    renderBatterySwapModal();
  }
});

setInterval(() => {
  const vnDate = new Date(Date.now() + 7 * 3600 * 1000);
  $("#live-clock").textContent = `Hà Nội: ${vnDate.toISOString().slice(11, 19)}`;

  const activeCount = sim.drones.filter((d) => d.state === "enroute" || d.state === "delivering").length;
  $("#kpi-active-drones").innerHTML = `${activeCount} <small>/ ${sim.drones.length}</small>`;
  $("#kpi-completed").textContent = sim.completedCount;
  $("#kpi-conflicts").textContent = sim.conflictsResolvedCount;
  $("#kpi-intrusions").textContent = sim.securityIntrusionsStopped;

  updateInspector();
  renderBottomChips();
}, 300);

// ---------------------------------------------------- TOAST NOTIFICATION HELPER
function showActionToast(msg, isWarn = false) {
  const toast = $("#drone-action-toast");
  if (!toast) return;
  toast.classList.remove("hidden");
  toast.style.borderColor = isWarn ? "#ef4444" : "var(--drone-cyan)";
  toast.style.color = isWarn ? "#fca5a5" : "#e0f2fe";
  toast.textContent = msg;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.add("hidden"), 5000);
}

// ---------------------------------------------------- WEATHER SCENARIOS HANDLER
function applyWeatherScenario(weatherKey) {
  const w = sim.setWeather(weatherKey);

  $("#weather-badge").textContent = w.badge;
  $("#weather-badge").className = `badge ${w.badgeClass}`;
  $("#weather-desc").textContent = w.description;
  $("#weather-wind").textContent = `${w.windSpeedMs} m/s`;
  $("#weather-gust").textContent = `${w.windGustMs} m/s`;
  $("#weather-vis").textContent = w.visibilityM > 1000 ? `>${(w.visibilityM / 1000).toFixed(0)} km` : `${w.visibilityM} m`;

  const alertBanner = $("#weather-alert-banner");
  if (w.warningText) {
    alertBanner.textContent = w.warningText;
    alertBanner.classList.remove("hidden");
  } else {
    alertBanner.classList.add("hidden");
  }

  // Cesium Atmosphere / Fog Adjustments
  if (weatherKey === "fog") {
    scene.fog.enabled = true;
    scene.fog.density = 0.00065;
    scene.globe.lighting = false;
  } else if (weatherKey === "rainstorm") {
    scene.fog.enabled = true;
    scene.fog.density = 0.00035;
    scene.globe.lighting = true;
  } else if (weatherKey === "windshear") {
    scene.fog.enabled = true;
    scene.fog.density = 0.0002;
    scene.globe.lighting = true;
  } else {
    scene.fog.enabled = false;
    scene.globe.lighting = true;
  }

  $("#wind-status").textContent = `🍃 Gió: ${(w.windSpeedMs * 3.6).toFixed(1)} km/h · ${w.windDirection}`;
}

$$("#weather-controls button").forEach((btn) => {
  btn.onclick = () => {
    $$("#weather-controls button").forEach((b) => b.classList.remove("on"));
    btn.classList.add("on");
    applyWeatherScenario(btn.dataset.weather);
  };
});

// ---------------------------------------------------- EVENT LISTENERS
// Inspector Tabs: Drone View vs Hub View
$("#tab-drone-view").onclick = () => {
  inspectorMode = "drone";
  updateInspectorTabUI();
  renderDroneView();
};

$("#tab-hub-view").onclick = () => {
  inspectorMode = "hub";
  updateInspectorTabUI();
  renderHubView();
};

$("#select-active-hub").onchange = (e) => {
  const hub = HUBS.find((h) => h.id === e.target.value);
  if (hub) selectHub(hub);
};

$("#btn-focus-hub-cam").onclick = () => {
  if (selectedHub) {
    flyToLonLat(viewer, toLL(selectedHub.x, selectedHub.y)[0], toLL(selectedHub.x, selectedHub.y)[1], {
      height: 500, pitch: -30, heading: 45,
    });
  }
};

// Stratification Tier Slicer
$$("#tier-controls button").forEach((btn) => {
  btn.onclick = () => {
    $$("#tier-controls button").forEach((b) => b.classList.remove("on"));
    btn.classList.add("on");
    activeTierFilter = btn.dataset.tier;
  };
});

// Interactive Scenarios: Rogue Intrusion & Medical Bypass
$("#btn-sim-rogue").onclick = () => {
  const rogue = sim.triggerRogueIntrusion();
  if (!visualDrones.find((vd) => vd.drone === rogue)) {
    const vd = new VisualDrone(rogue);
    visualDrones.push(vd);
  }
  selectDrone(rogue);
  flyToLonLat(viewer, 105.826, 21.042, { height: 900, pitch: -35, heading: 110 });
};

$("#btn-sim-medical-bypass").onclick = () => {
  const medDrone = sim.triggerLicensedMedicalFlight();
  selectDrone(medDrone);
  flyToLonLat(viewer, 105.805, 21.031, { height: 850, pitch: -30, heading: 130 });
};

$("#btn-sim-conflict").onclick = () => {
  const d1 = sim.drones[0];
  const d2 = sim.drones[1];
  d1.pos.x = -455; d1.pos.y = 220; d1.pos.z = 85;
  d2.pos.x = -365; d2.pos.y = 220; d2.pos.z = 86;
  d1.state = "enroute"; d2.state = "enroute";
  selectDrone(d1);
  flyToLonLat(viewer, toLL(-410, 220)[0], toLL(-410, 220)[1], { height: 450, pitch: -28 });
};

// Camera Presets
$$(".camera-grid .btn").forEach((btn) => {
  btn.onclick = () => {
    $$(".camera-grid .btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    cameraMode = "custom";
    const camKey = btn.dataset.cam;
    if (VIEWS[camKey]) VIEWS[camKey]();
  };
});

$("#btn-follow-drone").onclick = () => {
  cameraMode = cameraMode === "follow" ? "custom" : "follow";
  $("#btn-follow-drone").classList.toggle("orange", cameraMode === "follow");
  $("#btn-cockpit-drone").classList.remove("orange");
};

$("#btn-cockpit-drone").onclick = () => {
  cameraMode = cameraMode === "cockpit" ? "custom" : "cockpit";
  $("#btn-cockpit-drone").classList.toggle("orange", cameraMode === "cockpit");
  $("#btn-follow-drone").classList.remove("orange");
};

// Emergency Action Buttons for Drone
$("#btn-emergency-hover").onclick = () => {
  if (!selectedDrone) return;
  const res = sim.emergencyHover(selectedDrone.id);
  showActionToast(res.msg, res.mode === "hover");
  $("#btn-emergency-hover").textContent = res.mode === "hover" ? "▶ Tiếp Tục Bay" : "🛑 Dừng Khẩn (Hover)";
  updateInspector();
};

$("#btn-emergency-land").onclick = () => {
  if (!selectedDrone) return;
  const res = sim.emergencyLand(selectedDrone.id);
  showActionToast(res.msg, true);
  updateInspector();
};

$("#btn-rth").onclick = () => {
  if (!selectedDrone) return;
  const res = sim.returnToNearestHub(selectedDrone.id);
  showActionToast(res.msg, false);
  updateInspector();
};

$("#btn-resume-flight").onclick = () => {
  if (!selectedDrone) return;
  const res = sim.resumeFlight(selectedDrone.id);
  showActionToast(res.msg, false);
  $("#btn-emergency-hover").textContent = "🛑 Dừng Khẩn (Hover)";
  updateInspector();
};

$("#btn-toggle-flight-route").onclick = () => {
  showProjectedRoute = !showProjectedRoute;
  $("#btn-toggle-flight-route").textContent = showProjectedRoute ? "👁️ Đường Bay 3D: BẬT" : "👁️ Đường Bay 3D: TẮT";
};

// Licenses Modal
const licModal = $("#licenses-modal");
$("#btn-open-licenses").onclick = () => {
  renderLicensesModal();
  licModal.classList.remove("hidden");
};
$("#btn-close-licenses").onclick = () => licModal.classList.add("hidden");

// Layer Toggles
$("#layer-military-ceiling").onchange = (e) => ceilingLines.forEach((l) => (l.show = e.target.checked));
$("#layer-cuas-stations").onchange = (e) => cuasPrimitives.forEach((p) => (p.show = e.target.checked));
$("#layer-sensors").onchange = (e) => {
  layerVisibility.sensors = e.target.checked;
  animatedSensors.forEach((as) => as.setVisible(e.target.checked));
};
$("#layer-projected-route").onchange = (e) => {
  layerVisibility.projectedRoute = e.target.checked;
};
$("#layer-zones").onchange = (e) => {
  const show = e.target.checked;
  zonePrimitive.show = show;
  if (typeof zoneVolumetricPrimitive !== "undefined") zoneVolumetricPrimitive.show = show;
  animatedZones.forEach((az) => az.setVisible(show));
};
$("#layer-corridors").onchange = (e) => corridorPolylines.forEach((l) => (l.show = e.target.checked));
$("#layer-drop-poles").onchange = (e) => (layerVisibility.dropPoles = e.target.checked);
$("#layer-buildings").onchange = (e) => (bldPrim.show = e.target.checked);

// Playback Controls
$("#btn-play-pause").onclick = () => {
  isPlaying = !isPlaying;
  $("#btn-play-pause").textContent = isPlaying ? "❚❚ Tạm dừng" : "▶ Tiếp tục";
};

$$("#speed-controls button").forEach((btn) => {
  btn.onclick = () => {
    $$("#speed-controls button").forEach((b) => b.classList.remove("on"));
    btn.classList.add("on");
    simSpeed = parseInt(btn.dataset.speed, 10);
  };
});

// Modal Dispatch
const modal = $("#dispatch-modal");
$("#btn-open-dispatch").onclick = () => modal.classList.remove("hidden");
$("#btn-close-dispatch").onclick = () => modal.classList.add("hidden");
$("#btn-cancel-dispatch").onclick = () => modal.classList.add("hidden");

$("#btn-confirm-dispatch").onclick = () => {
  const hubId = $("#disp-hub").value;
  const targetId = $("#disp-target").value;
  const cargoType = $("#disp-cargo").value;

  const dispatchedDrone = sim.dispatchCustomMission(hubId, targetId, cargoType);
  selectDrone(dispatchedDrone);
  modal.classList.add("hidden");
};

// ---------------------------------------------------- V7 ADVANCED FEATURE EVENT LISTENERS
// 1. Noise Heatmap & AI Deconfliction Layer Toggles
$("#layer-noise-heatmap")?.addEventListener("change", (e) => {
  layerVisibility.noiseHeatmap = e.target.checked;
});
$("#layer-ai-deconfliction")?.addEventListener("change", (e) => {
  layerVisibility.aiDeconfliction = e.target.checked;
});

// 2. Whisper Mode & Winch Drop
$("#btn-toggle-whisper")?.addEventListener("click", () => {
  if (!selectedDrone) return;
  const res = sim.toggleWhisperMode(selectedDrone.id);
  showActionToast(res.msg, false);
  renderDroneView();
});

$("#btn-trigger-winch")?.addEventListener("click", () => {
  if (!selectedDrone) return;
  const res = sim.triggerWinchDrop(selectedDrone.id);
  showActionToast(res.msg, false);
  renderDroneView();
});

// 3. FLIR Thermal Vision
$("#btn-toggle-flir")?.addEventListener("click", () => {
  document.body.classList.toggle("thermal-flir-active");
  const isActive = document.body.classList.contains("thermal-flir-active");
  $("#btn-toggle-flir")?.classList.toggle("active", isActive);
  showActionToast(isActive ? "🔥 ĐÃ BẬT CHẾ ĐỘ ẢNH NHIỆT FLIR HỒNG NGOẠI" : "Đã tắt chế độ ảnh nhiệt FLIR");
});

// 4. Urban SAR Emergency Swarm
$("#btn-sim-sar-emergency")?.addEventListener("click", () => {
  const res = sim.triggerUrbanRescueScenario();
  syncVisualDrones();
  $("#sar-emergency-banner")?.classList.remove("hidden");
  $("#btn-sim-sar-emergency")?.classList.add("hidden");
  $("#btn-reset-sar")?.classList.remove("hidden");
  showActionToast("🚨 KÍCH HOẠT NHIỆM VỤ CỨU HỘ KHẨN CẤP (SAR): 4 UAV XUẤT KÍCH", true);
  if (res.sarDrones && res.sarDrones.length > 0) selectDrone(res.sarDrones[0]);
  flyToLonLat(viewer, 105.783, 21.018, { height: 600, pitch: -30, heading: 45 });
});

$("#btn-reset-sar")?.addEventListener("click", () => {
  sim.resetUrbanRescueScenario();
  $("#sar-emergency-banner")?.classList.add("hidden");
  $("#btn-sim-sar-emergency")?.classList.remove("hidden");
  $("#btn-reset-sar")?.classList.add("hidden");
  showActionToast("Đã kết thúc chiến dịch cứu nạn SAR.");
});

// 5. Coordinated Swarm Intrusion (C-UAS Defense)
$("#btn-sim-swarm-intrusion")?.addEventListener("click", () => {
  const res = sim.triggerSwarmIntrusion();
  syncVisualDrones();
  showActionToast("🚨 BÁO ĐỘNG ĐỎ: PHÁT HIỆN 4 UAV TÁC CHIẾN BẦY ĐÀN ĐỘT NHẬP BA ĐÌNH!", true);
  if (res.rogues && res.rogues.length > 0) selectDrone(res.rogues[0]);
  flyToLonLat(viewer, 105.828, 21.042, { height: 1100, pitch: -35, heading: 130 });
});

// 6. Automated Battery Swap Modal
const batterySwapModal = $("#battery-swap-modal");
$("#btn-open-battery-swap")?.addEventListener("click", () => {
  renderBatterySwapModal();
  batterySwapModal?.classList.remove("hidden");
});
$("#btn-hub-battery-swap")?.addEventListener("click", () => {
  renderBatterySwapModal();
  batterySwapModal?.classList.remove("hidden");
});
$("#btn-close-battery-swap")?.addEventListener("click", () => batterySwapModal?.classList.add("hidden"));
$("#btn-close-battery-swap-2")?.addEventListener("click", () => batterySwapModal?.classList.add("hidden"));
$("#btn-trigger-new-swap")?.addEventListener("click", () => {
  const targetDrone = selectedDrone ? selectedDrone.id : "DR-02";
  const targetHub = selectedHub ? selectedHub.id : "HUB-02";
  sim.startBatterySwap(targetHub, targetDrone);
  renderBatterySwapModal();
  showActionToast(`Đã kích hoạt chu kỳ đổi pin robot 90s cho ${targetDrone}`);
});

// 7. Proof-of-Delivery (PoD) Receipts Modal
const podModal = $("#pod-receipt-modal");
$("#btn-open-pod-receipts")?.addEventListener("click", () => {
  renderPodReceiptModal();
  podModal?.classList.remove("hidden");
});
$("#btn-close-pod")?.addEventListener("click", () => podModal?.classList.add("hidden"));
$("#btn-close-pod-2")?.addEventListener("click", () => podModal?.classList.add("hidden"));

// 8. UTM Blackbox Violations Modal
const viosModal = $("#violations-modal");
$("#btn-open-violations")?.addEventListener("click", () => {
  renderViolationsModal();
  viosModal?.classList.remove("hidden");
});
$("#btn-close-violations")?.addEventListener("click", () => viosModal?.classList.add("hidden"));
$("#btn-close-violations-2")?.addEventListener("click", () => viosModal?.classList.add("hidden"));

// 9. 5G BVLOS Cell Towers & Drone Spotlight Layer Toggles
$("#layer-5g-cells")?.addEventListener("change", (e) => {
  layerVisibility.cellTowers5G = e.target.checked;
  btsPrimitives.forEach((p) => (p.show = e.target.checked));
  btsCoverageRings.forEach((r) => (r.show = e.target.checked));
  btsLabels.forEach((l) => (l.show = e.target.checked));
});

$("#layer-drone-spotlight")?.addEventListener("change", (e) => {
  layerVisibility.droneSpotlight = e.target.checked;
});

// 10. Night Operations (Night Mode) Toggle
$("#btn-toggle-night-mode")?.addEventListener("click", () => {
  isNightMode = !isNightMode;
  document.body.classList.toggle("night-ops-active", isNightMode);
  const btn = $("#btn-toggle-night-mode");
  if (btn) {
    btn.textContent = isNightMode ? "☀️ Chế Độ Ngày" : "🌙 Bay Đêm";
    btn.style.background = isNightMode ? "rgba(234, 179, 8, 0.2)" : "rgba(99, 102, 241, 0.15)";
    btn.style.borderColor = isNightMode ? "#eab308" : "#6366f1";
    btn.style.color = isNightMode ? "#fef08a" : "#c7d2fe";
  }

  scene.globe.baseColor = isNightMode ? col("#020408") : col("#0a0f1d");
  scene.globe.enableLighting = isNightMode;
  showActionToast(isNightMode ? "🌙 ĐÃ KÍCH HOẠT CHẾ ĐỘ QUẢN LÝ BAY ĐÊM (NIGHT OPS)" : "Đã chuyển về chế độ ban ngày");
  if (isAudioEnabled) sfx.playLaserSfx();
});

// 11. Procedural Web Audio Engine Toggle
$("#btn-toggle-audio")?.addEventListener("click", () => {
  isAudioEnabled = !isAudioEnabled;
  sfx.enabled = isAudioEnabled;
  if (isAudioEnabled) {
    sfx.init();
    sfx.playBeep(880, 0.1);
  }
  const btn = $("#btn-toggle-audio");
  if (btn) {
    btn.textContent = isAudioEnabled ? "🔊 Âm Thanh: BẬT" : "🔇 Âm Thanh: TẮT";
    btn.style.background = isAudioEnabled ? "rgba(16, 185, 129, 0.2)" : "rgba(56, 189, 248, 0.15)";
    btn.style.borderColor = isAudioEnabled ? "#10b981" : "#38bdf8";
    btn.style.color = isAudioEnabled ? "#a7f3d0" : "#bae6fd";
  }
  showActionToast(isAudioEnabled ? "🔊 Đã kích hoạt hệ thống âm thanh buồng lái & GPWS" : "🔇 Đã tắt âm thanh mô phỏng");
});

// ---------------------------------------------------- BQP AUTOMATED FLIGHT CLEARANCE & APPROVAL WORKFLOW
const clearanceModal = $("#flight-clearance-modal");
let currentFplVerification = null;
let currentApprovedFpl = null;

function populateClearanceSelects() {
  const originSelect = $("#fpl-origin");
  const targetSelect = $("#fpl-target");
  if (!originSelect || !targetSelect) return;

  if (originSelect.children.length === 0) {
    HUBS.forEach((hub) => {
      const opt = document.createElement("option");
      opt.value = hub.id;
      opt.textContent = `${hub.id} · ${hub.name} (${hub.pads} bãi đáp)`;
      originSelect.appendChild(opt);
    });
    originSelect.value = HUBS[1] ? HUBS[1].id : HUBS[0].id;
  }

  if (targetSelect.children.length === 0) {
    DROP_PODS.forEach((pod) => {
      const opt = document.createElement("option");
      opt.value = pod.id;
      opt.textContent = `${pod.id} · ${pod.name} (Tầng ${pod.height}m)`;
      targetSelect.appendChild(opt);
    });
    targetSelect.value = DROP_PODS[3] ? DROP_PODS[3].id : DROP_PODS[0].id;
  }
}

function setClearanceStage(stageNum) {
  for (let i = 1; i <= 3; i++) {
    const stageEl = $(`#clearance-stage-${i}`);
    if (stageEl) stageEl.classList.toggle("hidden", i !== stageNum);
    const stepEl = $(`#wstep-${i}`);
    if (stepEl) {
      stepEl.classList.toggle("active", i === stageNum);
      stepEl.classList.toggle("done", i < stageNum);
    }
    const lineEl = $(`#wline-${i}`);
    if (lineEl) {
      lineEl.classList.toggle("active", i < stageNum);
    }
  }
  const step4El = $("#wstep-4");
  if (step4El) step4El.classList.toggle("active", stageNum === 4);
}

function openClearanceModal() {
  populateClearanceSelects();
  setClearanceStage(1);
  clearanceModal?.classList.remove("hidden");
}

function closeClearanceModal() {
  clearanceModal?.classList.add("hidden");
}

function runFplVerification() {
  const operator = $("#fpl-operator").value;
  const missionType = $("#fpl-mission").value;
  const droneModel = $("#fpl-model").value;
  const pilot = $("#fpl-pilot").value;
  const originHubId = $("#fpl-origin").value;
  const targetPodId = $("#fpl-target").value;
  const altitude = Number($("#fpl-altitude").value) || 110;
  const prioritySel = $("#fpl-priority");
  const priority = prioritySel.value;
  const payloadWeight = prioritySel.options[prioritySel.selectedIndex]?.dataset?.weight || "1.5";

  const fpl = {
    operator,
    missionType,
    droneModel,
    pilot,
    originHubId,
    targetPodId,
    altitude,
    priority,
    payloadWeight,
  };

  currentApprovedFpl = fpl;
  setClearanceStage(2);

  const fillEl = $("#ai-scan-bar-fill");
  const pctEl = $("#ai-scan-pct");
  const statusEl = $("#ai-scan-status-text");

  if (fillEl && pctEl && statusEl) {
    fillEl.style.width = "0%";
    pctEl.textContent = "0%";
    statusEl.textContent = "⚡ KHỞI ĐỘNG HỆ THỐNG QUÉT 4D SPATIO-TEMPORAL...";

    let pct = 0;
    const interval = setInterval(() => {
      pct += 25;
      fillEl.style.width = `${pct}%`;
      pctEl.textContent = `${pct}%`;
      if (pct === 25) statusEl.textContent = "🛡️ ĐANG QUÉT GEOFENCE VÀ RÌA VÙNG BẢO VỆ NFZ...";
      else if (pct === 50) statusEl.textContent = "✈️ ĐANG ĐỐI SOÁT MA TRẬN PHÂN CÁCH 60 TÀU BAY ĐANG HOẠT ĐỘNG...";
      else if (pct === 75) statusEl.textContent = "🌤️ ĐANG THẨM ĐỊNH KHÍ TƯỢNG VÀ ĐƯỜNG TRUYỀN 5G BVLOS...";
      else if (pct >= 100) {
        clearInterval(interval);
        statusEl.textContent = "✅ HOÀN TẤT THẨM ĐỊNH AI 4D: TOÀN BỘ CHỈ SỐ ĐẠT YÊU CẦU!";
        renderClearanceCheckResults(fpl);
      }
    }, 120);
  } else {
    renderClearanceCheckResults(fpl);
  }
}

function renderClearanceCheckResults(fpl) {
  const result = sim.verifyFlightPlan(fpl);
  currentFplVerification = result;

  // 1. Geofence Card
  const cardGeo = $("#card-geofence");
  const badgeGeo = $("#badge-geofence");
  const textGeo = $("#text-geofence");
  if (cardGeo && badgeGeo && textGeo) {
    const badinhCheck = result.nfzChecks.find((c) => c.zone.id === "badinh");
    badgeGeo.textContent = result.hasBadinhViolation ? "CẢNH BÁO" : "ĐẠT (PASS)";
    badgeGeo.className = `badge ${result.hasBadinhViolation ? "danger" : "ok"}`;
    cardGeo.className = `clearance-check-card ${result.hasBadinhViolation ? "critical" : "pass"}`;

    textGeo.innerHTML = `
      <div>• Ba Đình (NFZ-01): <b style="color:#10b981;">Cách ${badinhCheck?.distance || 1840}m</b> (An toàn)</div>
      <div>• BV Phụ Sản (NFZ-02): <span style="color:#38bdf8;">Áp dụng quyền cấp cứu LIC-BQP-MED</span></div>
      <div>• TBA 220kV (NFZ-03): <span style="color:var(--text);">Độ cao ${fpl.altitude}m vượt trần nhiễu 60m</span></div>
    `;
  }

  // 2. Separation Card
  const cardSep = $("#card-separation");
  const badgeSep = $("#badge-separation");
  const textSep = $("#text-separation");
  if (cardSep && badgeSep && textSep) {
    const s = result.separation;
    badgeSep.textContent = s.pass ? "ĐẠT (CLEAR)" : "ĐIỀU CHỈNH";
    badgeSep.className = `badge ${s.pass ? "ok" : "orange"}`;
    cardSep.className = `clearance-check-card ${s.pass ? "pass" : "warn"}`;

    textSep.innerHTML = `
      <div>• Phân cách ngang nhỏ nhất: <b style="color:#10b981;">${s.minHorizontalM}m</b> (Quy định ≥ 60m)</div>
      <div>• Phân cách đứng nhỏ nhất: <b style="color:#10b981;">${s.minVerticalM}m</b> (Quy định ≥ 20m)</div>
      <div>• Khuyến nghị: <span style="color:#f59e0b;">${s.slotRecommendation}</span></div>
    `;
  }

  // 3. Weather Card
  const cardWea = $("#card-weather");
  const badgeWea = $("#badge-weather");
  const textWea = $("#text-weather");
  if (cardWea && badgeWea && textWea) {
    const w = result.weather;
    badgeWea.textContent = w.pass ? "ĐẠT (VMC)" : "CẢNH BÁO";
    badgeWea.className = `badge ${w.pass ? "ok" : "danger"}`;
    cardWea.className = `clearance-check-card ${w.pass ? "pass" : "warn"}`;

    textWea.innerHTML = `
      <div>• Kịch bản khí tượng: <b>${w.name}</b></div>
      <div>• Gió: <b>${w.windSpeedMs} m/s</b> · Gió giật: <b>${w.windGustMs} m/s</b> (Giới hạn ≤ 12m/s)</div>
      <div>• Tầm nhìn khí tượng: <b>>${(w.visibilityM / 1000).toFixed(1)} km</b> (Đạt VMC/IFR)</div>
    `;
  }

  // 4. 5G BVLOS C2 Card
  const cardC2 = $("#card-c2");
  const badgeC2 = $("#badge-c2");
  const textC2 = $("#text-c2");
  if (cardC2 && badgeC2 && textC2) {
    const c = result.c2Link;
    badgeC2.textContent = c.pass ? "ĐẠT (EXCELLENT)" : "CẢNH BÁO";
    badgeC2.className = `badge ${c.pass ? "ok" : "danger"}`;
    cardC2.className = `clearance-check-card ${c.pass ? "pass" : "warn"}`;

    textC2.innerHTML = `
      <div>• Độ trễ mạng 5G SA: <b style="color:#10b981;">${c.latencyMs} ms</b> (Giới hạn < 25ms)</div>
      <div>• Cường độ RSRP: <b>${c.rsrpDbm} dBm</b> · Sóng ổn định</div>
      <div>• Độ chính xác vệ tinh PDOP: <b>${c.gnssPdop}</b> (Tiêu chuẩn < 2.0)</div>
    `;
  }
}

function prepareCommandApproval() {
  if (!currentApprovedFpl) return;
  const fpl = currentApprovedFpl;
  setClearanceStage(3);

  const originHub = HUBS.find((h) => h.id === fpl.originHubId) || HUBS[0];
  const targetPod = DROP_PODS.find((p) => p.id === fpl.targetPodId) || DROP_PODS[3];

  const permitCodeNum = Math.floor(1000 + Math.random() * 9000);
  const permitNo = `GP-BQP/2026/HN-${permitCodeNum}`;
  const callsign = `VN-QY0${(sim.drones.length % 9) + 1}`;
  const transponder = `C2-BVLOS-5G-${permitCodeNum}`;
  const cryptoToken = "SHA256:" + Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");

  $("#cert-permit-no").textContent = permitNo;
  $("#cert-callsign").textContent = callsign;
  $("#cert-model").textContent = fpl.droneModel;
  $("#cert-operator").textContent = fpl.operator;
  $("#cert-route").textContent = `${originHub.name} ➔ ${targetPod.name}`;
  $("#cert-alt").textContent = `${fpl.altitude}m AGL (FL-${String(fpl.altitude).padStart(3, "0")})`;
  $("#cert-mission").textContent = `${fpl.missionType} (${fpl.priority})`;

  const now = new Date();
  const timeStart = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
  const endHour = (now.getHours() + 2) % 24;
  const timeEnd = `${String(endHour).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
  $("#cert-validity").textContent = `${now.toLocaleDateString("vi-VN")} ${timeStart} → ${timeEnd} (120 phút)`;

  $("#cert-officer").textContent = "Đại tá Trần Hùng Sơn - Trực ban Tác chiến BQP";
  $("#cert-transponder").textContent = transponder;
  $("#cert-crypto").textContent = cryptoToken;
  $("#bqp-seal-code").textContent = `HN-${permitCodeNum}`;

  currentApprovedFpl.permitNo = permitNo;
  currentApprovedFpl.callsign = callsign;
  currentApprovedFpl.transponder = transponder;
  currentApprovedFpl.cryptoToken = cryptoToken;
  currentApprovedFpl.originHub = originHub;
  currentApprovedFpl.targetPod = targetPod;

  if (isAudioEnabled) sfx.playLaserSfx();
}

function activateSpawnSortie() {
  if (!currentApprovedFpl) return;
  const fpl = currentApprovedFpl;

  const newDrone = sim.createApprovedSortie({
    callsign: fpl.callsign,
    permitNo: fpl.permitNo,
    cryptoToken: fpl.cryptoToken,
    transponder: fpl.transponder,
    originHub: fpl.originHub,
    targetPod: fpl.targetPod,
    altitude: fpl.altitude,
    operator: fpl.operator,
    pilot: fpl.pilot,
    missionType: fpl.missionType,
    priority: fpl.priority,
    payloadWeight: fpl.payloadWeight,
  });

  syncVisualDrones();
  selectDrone(newDrone);
  closeClearanceModal();

  showProjectedRoute = true;
  updateProjectedRoute();
  const routeBtn = $("#btn-toggle-flight-route");
  if (routeBtn) routeBtn.textContent = "👁️ Đường Bay 3D: BẬT";

  const [lon, lat] = toLL(newDrone.originHub.x, newDrone.originHub.y);
  flyToLonLat(viewer, lon, lat, {
    height: 480,
    pitch: -28,
    heading: 35,
  });

  if (isAudioEnabled) {
    sfx.playSuccessChime();
  }

  showActionToast(`🎖️ XUẤT KÍCH THÀNH CÔNG! Chuyến bay ${newDrone.flightNo} đã được Cục Tác Chiến BQP cấp phép (${newDrone.bqpPermit}) và đã cất cánh từ ${newDrone.originHub.name}!`, false);

  renderBottomChips();
  renderDroneView();
}

// Wire up clearance modal buttons
$("#btn-open-clearance")?.addEventListener("click", openClearanceModal);
$("#btn-sim-flight-clearance")?.addEventListener("click", openClearanceModal);
$("#btn-close-clearance")?.addEventListener("click", closeClearanceModal);
$("#btn-cancel-clearance")?.addEventListener("click", closeClearanceModal);

$("#btn-fpl-verify")?.addEventListener("click", runFplVerification);
$("#btn-back-stage-1")?.addEventListener("click", () => setClearanceStage(1));
$("#btn-goto-stage-3")?.addEventListener("click", prepareCommandApproval);
$("#btn-back-stage-2")?.addEventListener("click", () => setClearanceStage(2));
$("#btn-activate-sortie")?.addEventListener("click", activateSpawnSortie);

// ---------------------------------------------------- FLIGHTRADAR24 UPGRADES: QUICK ACTIONS & LAYERS
// Urban Sectors layer toggle
$("#layer-urban-sectors")?.addEventListener("change", (e) => {
  layerVisibility.urbanSectors = e.target.checked;
  sectorPolylines.forEach((l) => (l.show = e.target.checked));
  sectorLabels.forEach(({ lbl }) => (lbl.show = e.target.checked));
});

// Quick Action: Lock & Follow
$("#btn-lock-follow")?.addEventListener("click", () => {
  isLockFollowActive = !isLockFollowActive;
  if (isLockFollowActive && !selectedDrone && sim.drones.length > 0) {
    selectDrone(sim.drones[0]);
  }
  renderDroneView();
  if (isAudioEnabled) sfx.playBeep(isLockFollowActive ? 880 : 440, 0.08);
  showActionToast(
    isLockFollowActive
      ? `🎯 KHÓA BÁM SÁT: Đang bám đuổi ${selectedDrone ? selectedDrone.flightNo : "UAV"} theo thời gian thực`
      : "🔓 ĐÃ HỦY KHÓA CAMERA: Trở về góc nhìn tự do"
  );
});

// Quick Action: Hide Others (Declutter Mode)
$("#btn-hide-others")?.addEventListener("click", () => {
  isHideOthersActive = !isHideOthersActive;
  renderDroneView();
  if (isAudioEnabled) sfx.playBeep(isHideOthersActive ? 750 : 500, 0.08);
  showActionToast(
    isHideOthersActive
      ? `👁️ CHẾ ĐỘ CÔ LẬP (DECLUTTER): Đang ẩn toàn bộ UAV khác, chỉ hiển thị ${selectedDrone ? selectedDrone.flightNo : "UAV được chọn"}`
      : "🌐 ĐÃ HIỂN THỊ TOÀN BỘ KHÔNG PHẬN"
  );
});

// ---------------------------------------------------- PROPOSAL 3: UNIVERSAL SEARCH BAR
function setupUniversalSearch() {
  const searchInput = $("#universal-search-input");
  const searchDropdown = $("#search-dropdown");
  const searchClear = $("#search-clear-btn");
  const searchWrap = $("#universal-search-wrap");
  if (!searchInput || !searchDropdown) return;

  function closeDropdown() {
    searchDropdown.classList.add("hidden");
    searchDropdown.innerHTML = "";
  }

  function doSearch(q) {
    const raw = q.trim().toLowerCase();
    if (!raw) {
      closeDropdown();
      if (searchClear) searchClear.classList.add("hidden");
      return;
    }
    if (searchClear) searchClear.classList.remove("hidden");

    const results = [];

    // 1. Drones
    sim.drones.forEach((d) => {
      const matchScore = [
        d.flightNo,
        d.droneModel,
        d.operator,
        d.parcel?.name || "",
        d.originHub?.name || "",
        d.targetPod?.name || "",
        d.bqpPermit || "",
        d.squawk || "",
        d.icaoHex || "",
      ].some((txt) => (txt || "").toLowerCase().includes(raw));

      if (matchScore) {
        results.push({
          type: "drone",
          title: d.flightNo,
          badge: d.operator,
          badgeClass: "badge-cyan",
          sub: `${d.droneModel} · SQ: ${d.squawk || "7014"} · Tuyến: ${d.originHub.code} ➔ ${d.targetPod.name}`,
          icon: "🚁",
          action: () => {
            selectDrone(d);
            const [lon, lat] = toLL(d.pos.x, d.pos.y);
            flyToLonLat(viewer, lon, lat, { height: 350, pitch: -30, heading: 45 });
            showActionToast(`🚁 Đã chuyển góc nhìn đến chuyến bay: ${d.flightNo} (${d.operator})`);
          },
        });
      }
    });

    // 2. Hubs
    HUBS.forEach((h) => {
      if (h.id.toLowerCase().includes(raw) || h.name.toLowerCase().includes(raw) || h.code.toLowerCase().includes(raw)) {
        results.push({
          type: "hub",
          title: `${h.code} · ${h.name}`,
          badge: "Trung Tâm UTM",
          badgeClass: "badge-blue",
          sub: `20 bãi đáp · Phân khu: ${h.cityZone || "Hà Nội"}`,
          icon: "🏢",
          action: () => {
            selectHub(h);
            const [lon, lat] = toLL(h.x, h.y);
            flyToLonLat(viewer, lon, lat, { height: 600, pitch: -32, heading: 60 });
            showActionToast(`🏢 Đã chọn Trung tâm Drone Hub: ${h.name}`);
          },
        });
      }
    });

    // 3. Drop Pods
    DROP_PODS.forEach((p) => {
      if (p.id.toLowerCase().includes(raw) || p.name.toLowerCase().includes(raw)) {
        results.push({
          type: "pod",
          title: `${p.id} · ${p.name}`,
          badge: "Điểm Đáp Pod",
          badgeClass: "badge-green",
          sub: `Độ cao đỗ tiếp nhận: ${p.z}m AGL`,
          icon: "🎯",
          action: () => {
            const [lon, lat] = toLL(p.x, p.y);
            flyToLonLat(viewer, lon, lat, { height: 320, pitch: -35, heading: 45 });
            showActionToast(`🎯 Điểm đáp Drop Pod: ${p.name} (${p.id})`);
          },
        });
      }
    });

    // 4. Airspace NFZ Zones
    AIRSPACE_ZONES.forEach((z) => {
      if (z.id.toLowerCase().includes(raw) || z.name.toLowerCase().includes(raw) || (z.authority && z.authority.toLowerCase().includes(raw))) {
        results.push({
          type: "zone",
          title: `${z.id} · ${z.name}`,
          badge: "Vùng Cấm Bay",
          badgeClass: "badge-red",
          sub: `Trần bay: ${z.ceiling}m · Bán kính: ${z.radius}m · ${z.authority || "Bộ Quốc Phòng"}`,
          icon: "⛔",
          action: () => {
            const [lon, lat] = toLL(z.x, z.y);
            flyToLonLat(viewer, lon, lat, { height: 1200, pitch: -45, heading: 0 });
            showActionToast(`⛔ Vùng cấm/hạn chế bay: ${z.name}`);
          },
        });
      }
    });

    // 5. Urban Sectors
    URBAN_SECTORS.forEach((s) => {
      if (s.id.toLowerCase().includes(raw) || s.code.toLowerCase().includes(raw) || s.name.toLowerCase().includes(raw) || s.subFir.toLowerCase().includes(raw)) {
        results.push({
          type: "sector",
          title: `${s.code} · ${s.name}`,
          badge: s.subFir,
          badgeClass: "badge-amber",
          sub: `Trực ban: ${s.atcStation} · C2 Freq: ${s.c2Freq}`,
          icon: "🌐",
          action: () => {
            const [lon, lat] = toLL(s.center[0], s.center[1]);
            flyToLonLat(viewer, lon, lat, { height: 4500, pitch: -50, heading: 0 });
            showActionToast(`🌐 Phân khu không lưu đô thị: ${s.name} (${s.code})`);
          },
        });
      }
    });

    if (results.length === 0) {
      searchDropdown.innerHTML = `<div style="padding: 10px; color: var(--muted); text-align: center; font-size: 11px;">Không tìm thấy kết quả nào cho "${raw}"</div>`;
      searchDropdown.classList.remove("hidden");
      return;
    }

    const maxResults = results.slice(0, 8);
    searchDropdown.innerHTML = maxResults
      .map(
        (item, idx) => `
        <div class="search-result-item" data-idx="${idx}">
          <div style="flex: 1; min-width: 0;">
            <div class="search-item-primary">
              <span>${item.icon}</span>
              <span style="font-weight: 600; color: #fff;">${item.title}</span>
              <span class="badge ${item.badgeClass || "ok"}" style="font-size: 10px; padding: 1px 6px;">${item.badge}</span>
            </div>
            <div class="search-item-sub">${item.sub}</div>
          </div>
        </div>
      `
      )
      .join("");

    $$(".search-result-item", searchDropdown).forEach((el) => {
      el.addEventListener("click", () => {
        const idx = parseInt(el.dataset.idx, 10);
        const item = maxResults[idx];
        if (item && item.action) {
          item.action();
          closeDropdown();
          if (searchInput) searchInput.value = item.title;
        }
      });
    });

    searchDropdown.classList.remove("hidden");
  }

  searchInput.addEventListener("input", (e) => doSearch(e.target.value));
  searchInput.addEventListener("focus", (e) => {
    if (e.target.value.trim()) doSearch(e.target.value);
  });

  if (searchClear) {
    searchClear.addEventListener("click", () => {
      searchInput.value = "";
      closeDropdown();
      searchClear.classList.add("hidden");
      searchInput.focus();
    });
  }

  // Ctrl+K or Cmd+K shortcut
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    } else if (e.key === "Escape") {
      closeDropdown();
      searchInput.blur();
    }
  });

  // Close when clicking outside
  document.addEventListener("click", (e) => {
    if (searchWrap && !searchWrap.contains(e.target)) {
      closeDropdown();
    }
  });
}

// ---------------------------------------------------- PROPOSAL 5: HISTORICAL PLAYBACK TIME-MACHINE
function setupPlaybackEngine() {
  const container = $("#playback-bar-container");
  const toggleBtn = $("#btn-toggle-playback");
  const closeBtn = $("#btn-close-playback");
  const slider = $("#playback-time-slider");
  const playBtn = $("#btn-playback-toggle-play");
  const stepBackBtn = $("#btn-playback-step-back");
  const stepFwdBtn = $("#btn-playback-step-fwd");
  const liveBtn = $("#btn-playback-live-btn");
  const clockText = $("#playback-clock-text");
  const actEl = $("#playback-actual-time");
  const speedBtns = $$("[data-pb-speed]");

  function updateUI() {
    if (slider) slider.value = Math.round(playbackOffsetSec);
    const min = Math.floor(playbackOffsetSec / 60);
    const sec = Math.floor(playbackOffsetSec % 60);

    if (clockText) {
      if (playbackOffsetSec === 0) {
        clockText.textContent = "HIỆN TẠI (00:00 · REALTIME)";
        clockText.style.background = "rgba(16, 185, 129, 0.2)";
        clockText.style.borderColor = "#10b981";
        clockText.style.color = "#a7f3d0";
      } else {
        clockText.textContent = `LÙI -${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")} (${playbackSpeed}x PLAY)`;
        clockText.style.background = "rgba(168, 85, 247, 0.25)";
        clockText.style.borderColor = "#a855f7";
        clockText.style.color = "#e9d5ff";
      }
    }

    const now = new Date(Date.now() - playbackOffsetSec * 1000);
    if (actEl) {
      actEl.textContent = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
    }

    if (playBtn) {
      playBtn.textContent = isPlaybackPlaying ? "❚❚ Tạm dừng" : "▶ Phát";
      playBtn.classList.toggle("active", isPlaybackPlaying);
    }
  }

  toggleBtn?.addEventListener("click", () => {
    isPlaybackActive = !isPlaybackActive;
    if (container) container.classList.toggle("hidden", !isPlaybackActive);
    if (isPlaybackActive) {
      updateUI();
      showActionToast("⏪ ĐÃ BẬT TIME-MACHINE PLAYBACK: Kéo thanh trượt để tua lại lịch sử không phận!");
    } else {
      playbackOffsetSec = 0;
      isPlaybackPlaying = false;
      updateUI();
    }
  });

  closeBtn?.addEventListener("click", () => {
    isPlaybackActive = false;
    playbackOffsetSec = 0;
    isPlaybackPlaying = false;
    if (container) container.classList.add("hidden");
    updateUI();
    showActionToast("🔴 ĐÃ QUAY LẠI THỜI GIAN THỰC (LIVE)");
  });

  slider?.addEventListener("input", (e) => {
    playbackOffsetSec = parseInt(e.target.value, 10);
    updateUI();
  });

  playBtn?.addEventListener("click", () => {
    if (playbackOffsetSec === 0 && !isPlaybackPlaying) {
      playbackOffsetSec = 60; // Auto rewind 1 min so it has content to replay forward
    }
    isPlaybackPlaying = !isPlaybackPlaying;
    updateUI();
  });

  stepBackBtn?.addEventListener("click", () => {
    playbackOffsetSec = Math.min(600, playbackOffsetSec + 30);
    updateUI();
  });

  stepFwdBtn?.addEventListener("click", () => {
    playbackOffsetSec = Math.max(0, playbackOffsetSec - 30);
    if (playbackOffsetSec === 0) isPlaybackPlaying = false;
    updateUI();
  });

  liveBtn?.addEventListener("click", () => {
    playbackOffsetSec = 0;
    isPlaybackPlaying = false;
    updateUI();
    showActionToast("🔴 ĐÃ CHUYỂN SANG TRỰC TIẾP (LIVE AIRSPACE)");
  });

  speedBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      speedBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      playbackSpeed = parseFloat(btn.getAttribute("data-pb-speed")) || 1;
      updateUI();
    });
  });
}

// Initialize New FR24 Features
setupUniversalSearch();
setupPlaybackEngine();

// ---------------------------------------------------- INTERACTIVE 5-STEP ORDER & MISSION DISPATCH WIZARD
const orderWizardModal = $("#order-dispatch-modal");
const orderWizardState = {
  currentStage: 1,
  orderId: `ORD-2026-${Math.floor(1000 + Math.random() * 9000)}`,
  customer: "Bệnh viện Bạch Mai - Trung tâm Máu Quốc gia",
  category: "med_blood",
  parcelName: "Mẫu máu & Tế bào gốc lạnh",
  parcelIcon: "🩸",
  payloadWeight: 1.5,
  priority: "Tối khẩn",
  originHub: HUBS[1], // Hub 02 Cầu Giấy
  targetPod: DROP_PODS[0], // Keangnam SkyPad
  customTargetPoint: null,
  droneClass: DRONE_CLASSES.find((c) => c.model.includes("SkyCourier")) || DRONE_CLASSES[0],
  recommendedDrone: null,
  cruiseAlt: 85,
  flightPath: null,
  routeAvoidance: null,
  license: FLIGHT_LICENSES[1],
  permitNo: null,
  callsign: null,
  squawk: null,
  icaoHex: null,
  cryptoToken: null,
};

function handle3DDeliveryPointPicked(cartPos) {
  if (!cartPos) return;
  const carto = Cesium.Cartographic.fromCartesian(cartPos);
  const lon = Cesium.Math.toDegrees(carto.longitude);
  const lat = Cesium.Math.toDegrees(carto.latitude);
  const height = Math.max(25, Math.round(carto.height));
  const [simX, simY] = fromLL(lon, lat);

  const customPod = {
    id: `DP-CUSTOM-${Math.floor(100 + Math.random() * 900)}`,
    name: `Điểm Ghim 3D (${lon.toFixed(3)}°E, ${lat.toFixed(3)}°N)`,
    x: simX,
    y: simY,
    z: height,
    isCustom: true,
  };

  orderWizardState.customTargetPoint = customPod;
  orderWizardState.targetPod = customPod;

  // Add or update 3D Pin Marker in Cesium
  if (!customPinEntity) {
    customPinEntity = viewer.entities.add({
      position: toC3(simX, simY, height + 6),
      point: {
        pixelSize: 14,
        color: Cesium.Color.fromCssColorString("#00f0ff"),
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 2,
        heightReference: Cesium.HeightReference.NONE,
      },
      label: {
        text: `📍 ĐIỂM GIAO GHIM 3D (${height}m AGL)`,
        font: "bold 12px sans-serif",
        fillColor: Cesium.Color.fromCssColorString("#00f0ff"),
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -14),
      },
    });
  } else {
    customPinEntity.position = toC3(simX, simY, height + 6);
    customPinEntity.label.text = `📍 ĐIỂM GIAO GHIM 3D (${height}m AGL)`;
    customPinEntity.show = true;
  }

  isPicking3DDeliveryPoint = false;
  $("#click-to-drop-banner")?.classList.add("hidden");
  $("#order-dispatch-modal")?.classList.remove("hidden");

  // Update target dropdown display text
  const podSelect = $("#ord-target-pod");
  if (podSelect) {
    let customOpt = podSelect.querySelector("option[value='custom']");
    if (!customOpt) {
      customOpt = document.createElement("option");
      customOpt.value = "custom";
      podSelect.prepend(customOpt);
    }
    customOpt.textContent = `📍 ${customPod.name} (Tầng ${height}m AGL)`;
    podSelect.value = "custom";
  }

  updateOrderStage1UI();
  showActionToast(`🎯 Đã ghim thành công điểm giao hàng trên bản đồ 3D! Cao độ tiếp nhận: ${height}m AGL.`);
}

function updateOrderStage1UI() {
  const codeEl = $("#ord-display-code");
  if (codeEl) codeEl.textContent = `Mã: ${orderWizardState.orderId}`;

  const target = orderWizardState.targetPod;
  const origin = orderWizardState.originHub;
  const distM = Math.hypot(target.x - origin.x, target.y - origin.y);
  const distKm = (distM / 1000).toFixed(2);
  const estMin = Math.max(1.5, (distM / ((60 * 1000) / 60)).toFixed(1));

  $("#ord-sum-name").textContent = target.name;
  $("#ord-sum-alt").textContent = `${target.z}m AGL`;
  $("#ord-sum-dist").textContent = `${distKm} km`;
  $("#ord-sum-eta").textContent = `~${estMin} phút`;

  const pinBadge = $("#ord-pin-badge");
  if (pinBadge) {
    pinBadge.textContent = target.isCustom ? "📍 Điểm ghim 3D tùy chọn" : "🏢 Điểm đáp Drop Pod cố định";
    pinBadge.style.color = target.isCustom ? "var(--drone-cyan)" : "var(--muted)";
  }
}

function updateOrderStage2UI() {
  const target = orderWizardState.targetPod;
  const origin = orderWizardState.originHub;
  const distKm = Math.hypot(target.x - origin.x, target.y - origin.y) / 1000;
  const weight = orderWizardState.payloadWeight;
  const isMed = orderWizardState.category.includes("med") || orderWizardState.priority === "Tối khẩn";

  let recommended = DRONE_CLASSES[0];
  if (isMed) {
    recommended = DRONE_CLASSES.find((c) => c.model.includes("MedAir")) || DRONE_CLASSES[0];
  } else if (weight > 3.0) {
    recommended = DRONE_CLASSES.find((c) => c.model.includes("HexaLift")) || DRONE_CLASSES[1];
  } else if (distKm > 5.0) {
    recommended = DRONE_CLASSES.find((c) => c.model.includes("AeroDrop")) || DRONE_CLASSES[0];
  } else {
    recommended = DRONE_CLASSES.find((c) => c.model.includes("SkyCourier")) || DRONE_CLASSES[2];
  }

  orderWizardState.recommendedDrone = recommended;
  if (!orderWizardState.droneClass) {
    orderWizardState.droneClass = recommended;
  }

  const recBox = $("#ord-ai-recommend-box");
  if (recBox) {
    recBox.innerHTML = `⭐ <b>AI KHUYẾN NGHỊ:</b> <span>Phù hợp nhất: <b>${recommended.model}</b> (${recommended.category}) cho bưu phẩm ${weight}kg, cự ly ${distKm.toFixed(1)}km.</span>`;
  }

  const container = $("#ord-drone-cards-container");
  if (container) {
    container.innerHTML = DRONE_CLASSES.map((cls) => {
      const isSelected = orderWizardState.droneClass.model === cls.model;
      const isRec = recommended.model === cls.model;
      return `
        <div class="drone-card ${isSelected ? "selected" : ""}" data-model="${cls.model}">
          ${isRec ? '<span class="recommended-tag">⭐ AI KHUYÊN DÙNG</span>' : ""}
          <div class="drone-card-title">
            <span style="color: ${cls.color}; font-size: 16px;">🚁</span>
            <span>${cls.model}</span>
          </div>
          <div class="drone-card-sub">${cls.category} · ${cls.tierLevel}</div>
          <div class="drone-card-specs">
            <div>Tải Tối Đa: <b>${cls.maxPayload} kg</b></div>
            <div>Tốc Độ: <b>${cls.cruiseSpeed} km/h</b></div>
            <div>Trạng Thái: <b style="color:#10b981;">PAD-01 Sẵn sàng</b></div>
            <div>Pin Tại Hub: <b style="color:#38bdf8;">${cls.model.includes("Sky") ? "96%" : (cls.model.includes("Hexa") ? "92%" : "98%")}</b></div>
          </div>
        </div>
      `;
    }).join("");

    $$(".drone-card", container).forEach((card) => {
      card.addEventListener("click", () => {
        const modelName = card.dataset.model;
        const found = DRONE_CLASSES.find((c) => c.model === modelName);
        if (found) {
          orderWizardState.droneClass = found;
          updateOrderStage2UI();
        }
      });
    });
  }
}

function updateOrderStage3UI() {
  const origin = orderWizardState.originHub;
  const target = orderWizardState.targetPod;
  const cruiseAlt = orderWizardState.cruiseAlt;
  const exemptList = orderWizardState.license ? orderWizardState.license.exemptZones : [];

  const pathResult = sim.createSmartAvoidancePath(origin, target, cruiseAlt, { exemptZones: exemptList });
  orderWizardState.flightPath = pathResult;
  orderWizardState.routeAvoidance = pathResult;

  const lenKm = (pathResult.length / 1000).toFixed(2);
  $("#ord-route-length-text").textContent = `${lenKm} km`;
  $("#ord-route-waypoints-text").textContent = `${pathResult.points.length} điểm 3D`;

  let corridorName = "Skyway Alpha (FL-085)";
  if (cruiseAlt <= 55) corridorName = "Hành Lang Cục Bộ Đô Thị (FL-045)";
  else if (cruiseAlt >= 110) corridorName = "Skyway Gamma Express (FL-120/125)";
  $("#ord-route-corridor-text").textContent = corridorName;

  const alertBox = $("#ord-avoidance-status-box");
  const alertIcon = $("#ord-avoidance-icon");
  const alertMsg = $("#ord-avoidance-msg");

  if (pathResult.avoidanceDetected && pathResult.avoidedZones.length > 0) {
    const zoneNames = pathResult.avoidedZones.map((z) => z.name).join(", ");
    if (alertBox) alertBox.className = "avoidance-alert-box";
    if (alertIcon) alertIcon.textContent = "🛡️";
    if (alertMsg) alertMsg.innerHTML = `<b>PHÁT HIỆN VÙNG CẤM:</b> Tuyến bay thẳng cắt qua <b>${zoneNames}</b>. Thuật toán AI đã tự động uốn cong lộ trình tạo hành lang né an toàn +200m!`;
  } else {
    if (alertBox) alertBox.className = "avoidance-alert-box safe";
    if (alertIcon) alertIcon.textContent = "✅";
    if (alertMsg) alertMsg.textContent = "Đường bay an toàn, thông thoáng, tuân thủ nghiêm ngặt hành lang Skyway và cách xa mọi vùng cấm quân sự.";
  }

  // Update Altitude Tier selection cards
  $$("#ord-tier-cards-container .tier-card").forEach((card) => {
    const alt = parseInt(card.dataset.alt, 10);
    const isSelected = alt === orderWizardState.cruiseAlt;
    card.classList.toggle("selected", isSelected);
  });

  // Render or update 3D preview polyline in Cesium
  render3DRoutePreview(pathResult.points);
}

function render3DRoutePreview(points) {
  if (!points || points.length === 0) return;
  const flatCoords = [];
  points.forEach((p) => {
    const [lon, lat] = toLL(p[0], p[1]);
    flatCoords.push(lon, lat, p[2]);
  });

  if (!customRoutePreviewEntity) {
    customRoutePreviewEntity = viewer.entities.add({
      polyline: {
        positions: Cesium.Cartesian3.fromDegreesArrayHeights(flatCoords),
        width: 4,
        material: new Cesium.PolylineGlowMaterialProperty({
          glowPower: 0.35,
          color: Cesium.Color.fromCssColorString("#00f0ff"),
        }),
      },
    });
  } else {
    customRoutePreviewEntity.polyline.positions = Cesium.Cartesian3.fromDegreesArrayHeights(flatCoords);
    customRoutePreviewEntity.show = true;
  }
}

function updateOrderStage4UI() {
  const isMed = orderWizardState.category.includes("med") || orderWizardState.priority === "Tối khẩn";
  const cruiseAlt = orderWizardState.cruiseAlt;

  let matchedLicense = FLIGHT_LICENSES[2]; // Default LIC-BQP-LOG
  if (isMed) {
    matchedLicense = FLIGHT_LICENSES[1]; // LIC-BQP-MED
  } else if (cruiseAlt <= 55) {
    matchedLicense = FLIGHT_LICENSES[3]; // LIC-BQP-URB
  } else if (cruiseAlt > 100) {
    matchedLicense = FLIGHT_LICENSES[0]; // LIC-BQP-DEF
  }
  orderWizardState.license = matchedLicense;

  $("#ord-lic-name").textContent = `${matchedLicense.name} (${matchedLicense.code})`;
  $("#ord-lic-desc").textContent = `Thẩm quyền phê duyệt: ${matchedLicense.authority} · Hạng: ${matchedLicense.classType}`;
}

function updateOrderStage5UI() {
  const permitCodeNum = Math.floor(1000 + Math.random() * 9000);
  const permitNo = `GP-BQP/2026/HN-${permitCodeNum}`;
  const nextDroneNum = String(sim.drones.length + 1).padStart(2, "0");
  const callsign = `VN-DR${nextDroneNum}`;
  const squawk = `70${String((sim.drones.length % 70) + 10).padStart(2, "0")}`;
  const icaoHex = `888A${nextDroneNum}`;
  const cryptoToken = "SHA256:" + Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");

  orderWizardState.permitNo = permitNo;
  orderWizardState.callsign = callsign;
  orderWizardState.squawk = squawk;
  orderWizardState.icaoHex = icaoHex;
  orderWizardState.cryptoToken = cryptoToken;

  $("#ord-cert-permit-no").textContent = permitNo;
  $("#ord-cert-callsign").textContent = callsign;
  $("#ord-cert-squawk").textContent = `${squawk} (URBAN-VFR)`;
  $("#ord-cert-icao").textContent = icaoHex;
  $("#ord-cert-model").textContent = `${orderWizardState.droneClass.model} (${orderWizardState.droneClass.category})`;
  $("#ord-cert-route").textContent = `${orderWizardState.originHub.name} ➔ ${orderWizardState.targetPod.name}`;
  $("#ord-cert-alt").textContent = `${orderWizardState.cruiseAlt}m AGL (FL-0${orderWizardState.cruiseAlt})`;
  $("#ord-cert-cargo").textContent = `${orderWizardState.parcelIcon} ${orderWizardState.parcelName} (${orderWizardState.payloadWeight} kg)`;
  $("#ord-cert-crypto").textContent = cryptoToken.slice(0, 24) + "...";
  $("#ord-seal-code").textContent = `HN-${permitCodeNum}`;
}

function setOrderStage(stageNum) {
  orderWizardState.currentStage = stageNum;

  for (let i = 1; i <= 5; i++) {
    const stepEl = $(`#owstep-${i}`);
    const lineEl = $(`#owline-${i}`);
    const stageContent = $(`#order-stage-${i}`);

    if (stepEl) {
      stepEl.classList.toggle("active", i === stageNum);
      stepEl.classList.toggle("done", i < stageNum);
    }
    if (lineEl) {
      lineEl.classList.toggle("active", i < stageNum);
    }
    if (stageContent) {
      stageContent.classList.toggle("hidden", i !== stageNum);
    }
  }

  if (stageNum === 1) updateOrderStage1UI();
  else if (stageNum === 2) updateOrderStage2UI();
  else if (stageNum === 3) updateOrderStage3UI();
  else if (stageNum === 4) updateOrderStage4UI();
  else if (stageNum === 5) updateOrderStage5UI();
}

function openOrderWizardModal() {
  orderWizardState.orderId = `ORD-2026-${Math.floor(1000 + Math.random() * 9000)}`;
  setOrderStage(1);

  // Populate Hubs & Pods if not yet populated
  const hubSelect = $("#ord-origin-hub");
  if (hubSelect && hubSelect.children.length === 0) {
    HUBS.forEach((hub) => {
      const opt = document.createElement("option");
      opt.value = hub.id;
      opt.textContent = `${hub.code} · ${hub.name}`;
      hubSelect.appendChild(opt);
    });
    hubSelect.value = HUBS[1] ? HUBS[1].id : HUBS[0].id;
    orderWizardState.originHub = HUBS[1] || HUBS[0];
  }

  const podSelect = $("#ord-target-pod");
  if (podSelect && podSelect.children.length === 0) {
    DROP_PODS.forEach((pod) => {
      const opt = document.createElement("option");
      opt.value = pod.id;
      opt.textContent = `${pod.id} · ${pod.name} (Tầng ${pod.z}m)`;
      podSelect.appendChild(opt);
    });
    podSelect.value = DROP_PODS[0].id;
    orderWizardState.targetPod = DROP_PODS[0];
  }

  orderWizardModal?.classList.remove("hidden");
  updateOrderStage1UI();
}

function closeOrderWizardModal() {
  orderWizardModal?.classList.add("hidden");
  isPicking3DDeliveryPoint = false;
  $("#click-to-drop-banner")?.classList.add("hidden");
  if (customRoutePreviewEntity) {
    customRoutePreviewEntity.show = false;
  }
}

function launchOrderMission() {
  const st = orderWizardState;
  const newDrone = sim.createApprovedSortie({
    callsign: st.callsign,
    permitNo: st.permitNo,
    cryptoToken: st.cryptoToken,
    transponder: `C2-BVLOS-5G-${Math.floor(10000 + Math.random() * 90000)}`,
    originHub: st.originHub,
    targetPod: st.targetPod,
    altitude: st.cruiseAlt,
    flightPath: st.flightPath,
    droneClass: st.droneClass,
    operator: "Viettel Post Drone Logistics & UTM",
    pilot: "Cpt. Vũ Thành Nam (BVLOS Cert #BQP-8824)",
    missionType: st.parcelName,
    priority: st.priority,
    payloadWeight: st.payloadWeight,
    orderId: st.orderId,
    customer: st.customer,
    squawk: st.squawk,
    icaoHex: st.icaoHex,
    customDestination: !!st.customTargetPoint,
  });

  syncVisualDrones();
  selectDrone(newDrone);
  closeOrderWizardModal();

  // Activate Camera Lock & Follow
  isLockFollowActive = true;
  renderDroneView();

  // Fly to Drone at Origin Hub
  const [lon, lat] = toLL(newDrone.originHub.x, newDrone.originHub.y);
  flyToLonLat(viewer, lon, lat, {
    height: 380,
    pitch: -26,
    heading: 45,
  });

  if (isAudioEnabled) {
    sfx.playSuccessChime();
  }

  showActionToast(`🚀 XUẤT KÍCH THÀNH CÔNG! Đơn hàng ${st.orderId} đang được vận chuyển bởi ${newDrone.flightNo} (${newDrone.model})! Camera đã khóa bám sát!`, false);
  renderBottomChips();
}

function setupOrderDispatchWizard() {
  $("#btn-open-order-wizard")?.addEventListener("click", openOrderWizardModal);
  $("#btn-close-order-wizard")?.addEventListener("click", closeOrderWizardModal);
  $("#btn-cancel-order")?.addEventListener("click", closeOrderWizardModal);

  // Stage 1 listeners
  $("#ord-customer")?.addEventListener("input", (e) => {
    orderWizardState.customer = e.target.value;
  });

  $("#ord-category")?.addEventListener("change", (e) => {
    const opt = e.target.selectedOptions[0];
    orderWizardState.category = e.target.value;
    orderWizardState.parcelName = opt.getAttribute("data-name") || "Bưu kiện chuyển phát";
    orderWizardState.parcelIcon = opt.getAttribute("data-icon") || "📦";
    orderWizardState.priority = opt.getAttribute("data-priority") || "Tiêu chuẩn";
    const weight = parseFloat(opt.getAttribute("data-weight")) || 1.5;
    orderWizardState.payloadWeight = weight;
    const slider = $("#ord-weight-slider");
    if (slider) slider.value = weight;
    const text = $("#ord-weight-text");
    if (text) text.textContent = `${weight} kg`;
    updateOrderStage1UI();
  });

  $("#ord-weight-slider")?.addEventListener("input", (e) => {
    const val = parseFloat(e.target.value);
    orderWizardState.payloadWeight = val;
    const text = $("#ord-weight-text");
    if (text) text.textContent = `${val.toFixed(1)} kg`;
    updateOrderStage1UI();
  });

  $("#ord-origin-hub")?.addEventListener("change", (e) => {
    const hub = HUBS.find((h) => h.id === e.target.value);
    if (hub) {
      orderWizardState.originHub = hub;
      updateOrderStage1UI();
    }
  });

  $("#ord-target-pod")?.addEventListener("change", (e) => {
    if (e.target.value === "custom" && orderWizardState.customTargetPoint) {
      orderWizardState.targetPod = orderWizardState.customTargetPoint;
    } else {
      const pod = DROP_PODS.find((p) => p.id === e.target.value);
      if (pod) {
        orderWizardState.targetPod = pod;
        orderWizardState.customTargetPoint = null;
      }
    }
    updateOrderStage1UI();
  });

  $("#btn-pick-3d-point")?.addEventListener("click", () => {
    isPicking3DDeliveryPoint = true;
    orderWizardModal?.classList.add("hidden");
    $("#click-to-drop-banner")?.classList.remove("hidden");
    showActionToast("📍 HÃY NHẤP CHUỘT VÀO BẤT KỲ TÒA NHÀ HOẶC VỊ TRÍ NÀO TRÊN BẢN ĐỒ 3D ĐỂ CHẤM ĐIỂM GIAO HÀNG!");
  });

  $("#btn-cancel-click-to-drop")?.addEventListener("click", () => {
    isPicking3DDeliveryPoint = false;
    $("#click-to-drop-banner")?.classList.add("hidden");
    orderWizardModal?.classList.remove("hidden");
  });

  // Navigation Buttons
  $("#btn-ord-goto-stage-2")?.addEventListener("click", () => setOrderStage(2));
  $("#btn-ord-back-stage-1")?.addEventListener("click", () => setOrderStage(1));

  $("#btn-ord-goto-stage-3")?.addEventListener("click", () => setOrderStage(3));
  $("#btn-ord-back-stage-2")?.addEventListener("click", () => setOrderStage(2));

  $("#btn-ord-goto-stage-4")?.addEventListener("click", () => setOrderStage(4));
  $("#btn-ord-back-stage-3")?.addEventListener("click", () => setOrderStage(3));

  $("#btn-ord-goto-stage-5")?.addEventListener("click", () => setOrderStage(5));
  $("#btn-ord-back-stage-4")?.addEventListener("click", () => setOrderStage(4));

  $("#btn-ord-launch-sortie")?.addEventListener("click", launchOrderMission);

  // Tier cards click
  $$("#ord-tier-cards-container .tier-card").forEach((card) => {
    card.addEventListener("click", () => {
      const alt = parseInt(card.dataset.alt, 10);
      orderWizardState.cruiseAlt = alt;
      updateOrderStage3UI();
    });
  });

  // Toggle route preview
  $("#btn-toggle-route-preview-map")?.addEventListener("click", () => {
    if (customRoutePreviewEntity) {
      customRoutePreviewEntity.show = !customRoutePreviewEntity.show;
      showActionToast(customRoutePreviewEntity.show ? "👁️ Đã hiển thị đường bay 3D xem trước" : "Đã ẩn đường bay 3D xem trước");
    }
  });
}

// Initialize Interactive Delivery Wizard
setupOrderDispatchWizard();

renderBottomChips();
renderDroneView();
