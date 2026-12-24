// Reads a picture of a floor plan off the main thread (imgplan.js). The page sends the picture once, then asks.
import { toGrey, straighten, fromCorners, drawingBox, readPicture, view, applyM } from './imgplan.js';

const st = { rgba: null, grey: null, rect: null, box: null };

// the straightened drawing in colour, small enough to show and to lay on the floor in 3D
function shot() {
  const [x0, y0, x1, y1] = st.box;
  const step = Math.max(1, Math.max(x1 - x0, y1 - y0) / 2000);
  const W = Math.max(2, Math.round((x1 - x0) / step));
  const H = Math.max(2, Math.round((y1 - y0) / step));
  const v = view(st.rgba, st.rect.M, x0, y0, step, W, H, 4);
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p) => applyM(st.rect.M, p));
  return { w: W, h: H, d: v.d, box: st.box, flat: !!st.rect.flat, angle: st.rect.angle || 0, tilt: st.rect.tilt || 0, corners };
}

export const jobs = {
  open({ d, w, h }) {
    st.rgba = { w, h, d };
    st.grey = toGrey(d, w, h);
    st.rect = straighten(st.grey);
    st.box = drawingBox(st.grey, st.rect);
    return shot();
  },
  corners({ q }) {
    const M = fromCorners(q, st.grey);
    if (!M) return { error: 'corners' };
    st.rect = { M, flat: false, angle: 0, tilt: 0, byHand: true };
    st.box = drawingBox(st.grey, st.rect);
    return shot();
  },
  read({ width, depth, bias }) {
    const r = readPicture(st.grey, { width, depth, bias, rect: st.rect, box: st.box });
    if (r.error) return { error: r.error };
    // the footprint holds a function, which cannot be sent; finalizePlan() makes it again in the page
    return { plan: { ...r.plan, footprint: null }, size: r.size, map: r.map };
  },
};

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope)
  self.onmessage = ({ data }) => {
    try {
      const out = jobs[data.do](data);
      self.postMessage({ id: data.id, out }, out.d ? [out.d.buffer] : []);
    } catch (err) {
      self.postMessage({ id: data.id, out: { error: 'crash', message: String(err?.message || err) } });
    }
  };
