// Shared IFC loading: opens bytes with web-ifc, streams meshes into a Viewer, extracts data.
import * as W from 'web-ifc';
import wasmUrl from 'web-ifc/web-ifc.wasm?url';
import { extractModel } from './extract.js';

export async function createIfcApi() {
  const api = new W.IfcAPI();
  await api.Init((path) => (path.endsWith('.wasm') ? wasmUrl : path), true);
  return api;
}

export function loadIfc(api, viewer, bytes, prevModelID = null) {
  if (prevModelID !== null) api.CloseModel(prevModelID);
  viewer.clear();
  const modelID = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: true });
  const add = (mesh, isSpace) => {
    const geoms = mesh.geometries;
    for (let i = 0; i < geoms.size(); i++) {
      const pg = geoms.get(i);
      if (pg.geomType !== undefined && pg.geomType !== 0) continue;
      const g = api.GetGeometry(modelID, pg.geometryExpressID);
      const v = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
      const idx = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
      const m = pg.flatTransformation;
      const n = v.length / 6;
      const pos = new Float32Array(n * 3);
      const nor = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) {
        const x = v[k * 6], y = v[k * 6 + 1], z = v[k * 6 + 2];
        const nx = v[k * 6 + 3], ny = v[k * 6 + 4], nz = v[k * 6 + 5];
        pos[k * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
        pos[k * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
        pos[k * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
        nor[k * 3] = m[0] * nx + m[4] * ny + m[8] * nz;
        nor[k * 3 + 1] = m[1] * nx + m[5] * ny + m[9] * nz;
        nor[k * 3 + 2] = m[2] * nx + m[6] * ny + m[10] * nz;
      }
      viewer.addMesh(mesh.expressID, pos, nor, new Uint32Array(idx), pg.color, isSpace);
      g.delete();
    }
  };
  api.StreamAllMeshes(modelID, (mesh) => add(mesh, false));
  const model = extractModel(api, modelID);
  return { modelID, model };
}
