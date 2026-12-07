// js/common.js - Cesium viewer, basemaps & UI utilities for Hanoi Drone UTM POC

export const ESRI = "https://services.arcgisonline.com/ArcGIS/rest/services";
export const CESIUM_BASE = "https://cdn.jsdelivr.net/npm/cesium@1.122.0/Build/Cesium/";

export const BASEMAPS = {
  dark: {
    url: `${ESRI}/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`,
    max: 16,
    credit: "Esri, HERE, Garmin, © OpenStreetMap contributors",
  },
  light: {
    url: `${ESRI}/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`,
    max: 16,
    credit: "Esri, HERE, Garmin, © OpenStreetMap contributors",
  },
  imagery: {
    url: `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`,
    max: 19,
    credit: "Esri, Maxar, Earthstar Geographics",
  },
  streets: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    max: 19,
    credit: "© OpenStreetMap contributors",
  },
};

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function basemapLayer(name = "dark") {
  const b = BASEMAPS[name] || BASEMAPS.dark;
  return new Cesium.ImageryLayer(
    new Cesium.UrlTemplateImageryProvider({
      url: b.url,
      maximumLevel: b.max,
      credit: new Cesium.Credit(b.credit),
    })
  );
}

export function setBasemap(viewer, name) {
  const layers = viewer.imageryLayers;
  const old = layers.get(0);
  layers.add(basemapLayer(name), 0);
  if (old) layers.remove(old, true);
}

export async function createViewer(container = "map", opts = {}) {
  window.CESIUM_BASE_URL ??= CESIUM_BASE;
  const viewer = new Cesium.Viewer(container, {
    baseLayer: basemapLayer(opts.basemap || "dark"),
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: false,
    navigationHelpButton: false,
    animation: false,
    timeline: false,
    fullscreenButton: false,
    infoBox: false,
    selectionIndicator: false,
    shadows: false,
    msaaSamples: opts.msaa ?? 4,
    terrainProvider: new Cesium.EllipsoidTerrainProvider(),
    requestRenderMode: false,
    maximumRenderTimeChange: Infinity,
  });

  const scene = viewer.scene;
  scene.globe.baseColor = Cesium.Color.fromCssColorString("#050810");
  scene.globe.depthTestAgainstTerrain = false;
  scene.highDynamicRange = false;
  scene.fog.enabled = true;
  scene.skyAtmosphere.show = true;
  scene.globe.showGroundAtmosphere = false;
  if (scene.postProcessStages?.fxaa) scene.postProcessStages.fxaa.enabled = true;

  if (viewer.cesiumWidget.creditContainer) {
    viewer.cesiumWidget.creditContainer.style.display = "none";
  }

  // Remove default double-click tracking behavior
  viewer.cesiumWidget.screenSpaceEventHandler.removeInputAction(
    Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK
  );

  return viewer;
}

export function flyToLonLat(viewer, lon, lat, { height = 1200, heading = 0, pitch = -35, range, duration = 1.6 } = {}) {
  const target = Cesium.Cartesian3.fromDegrees(lon, lat, 0);
  const sphere = new Cesium.BoundingSphere(target, 1);
  return new Promise((resolve) =>
    viewer.camera.flyToBoundingSphere(sphere, {
      offset: new Cesium.HeadingPitchRange(
        Cesium.Math.toRadians(heading),
        Cesium.Math.toRadians(pitch),
        range ?? height
      ),
      duration,
      complete: resolve,
      cancel: resolve,
    })
  );
}

export function onPick(viewer, fn, type = Cesium.ScreenSpaceEventType.LEFT_CLICK) {
  const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
  handler.setInputAction((e) => {
    const pos = e.position || e.endPosition;
    const picked = viewer.scene.pick(pos);
    const cart = viewer.camera.pickEllipsoid(pos, viewer.scene.globe.ellipsoid);
    fn(picked, cart, e);
  }, type);
  return handler;
}

export async function loadJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

export function perfMonitor(viewer) {
  const badge = $("#fps-counter");
  let frames = 0,
    t0 = performance.now();
  viewer.scene.postRender.addEventListener(() => {
    frames++;
    const now = performance.now();
    if (now - t0 >= 1000) {
      const fps = (frames * 1000) / (now - t0);
      frames = 0;
      t0 = now;
      if (badge) badge.textContent = `${Math.round(fps)} FPS`;
    }
  });
}

export const fmt = {
  n: (v, d = 0) => Number(v ?? 0).toLocaleString("vi-VN", { maximumFractionDigits: d, minimumFractionDigits: d }),
  kmh: (v) => `${fmt.n(v, 1)} km/h`,
  m: (v) => `${fmt.n(v, 0)} m`,
  kg: (v) => `${fmt.n(v, 1)} kg`,
  pct: (v) => `${Math.round(v)}%`,
};
