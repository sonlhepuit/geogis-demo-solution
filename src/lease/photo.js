// Leasing Twin: the screen that turns a photo or scan of a floor plan into a plan. The reading itself is in
// imgplan.js and runs in a worker; the picture never leaves the browser.
import './photo.css';
import { finalizePlan, labelPoint } from './plan.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nf = (v, d = 1) => v.toLocaleString('vi-VN', { maximumFractionDigits: d });
const MAX_SIDE = 4000;
const TINT = ['#2a78d6', '#d9731a', '#0a9a7c', '#6a4ce2', '#c98500', '#d0457a'];

// file, blob, image or canvas -> canvas no larger than the reader needs; phone photos come out upright
export async function toCanvas(src) {
  let bmp = src;
  if (src instanceof Blob) {
    try {
      bmp = await createImageBitmap(src, { imageOrientation: 'from-image' });
    } catch {
      const url = URL.createObjectURL(src);
      try {
        bmp = new Image();
        bmp.src = url;
        await bmp.decode();
      } finally {
        URL.revokeObjectURL(url);
      }
    }
  }
  const [w, h] = [bmp.naturalWidth || bmp.width, bmp.naturalHeight || bmp.height];
  if (!w || !h) throw new Error('empty picture');
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, c.width, c.height);
  return c;
}

// one worker per screen; the same code runs in the page where workers are blocked
function createReader() {
  let w = null;
  let n = 0;
  const wait = new Map();
  try {
    w = new Worker(new URL('./photo-worker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => {
      wait.get(data.id)?.res(data.out);
      wait.delete(data.id);
    };
    w.onerror = (e) => {
      e.preventDefault?.();
      for (const x of wait.values()) x.res({ error: 'crash' });
      wait.clear();
    };
  } catch {
    w = null;
  }
  return {
    ask(job, data = {}, move = []) {
      if (!w) return import('./photo-worker.js').then(({ jobs }) => jobs[job](data));
      return new Promise((res) => {
        wait.set(++n, { res });
        w.postMessage({ id: n, do: job, ...data }, move);
      });
    },
    stop() {
      w?.terminate();
      wait.clear();
    },
  };
}

export function openPhoto({ host, canvas, name, width = null, depth = null, north = null, floors = 12, only = null, sample = false, onBuild, onClose }) {
  const st = { canvas, shot: null, read: null, busy: '', mode: 'read', quad: null, bias: 0, run: 0 };
  const reader = createReader();
  const root = document.createElement('div');
  root.className = 'pic';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Dựng 3D từ ảnh mặt bằng');
  root.innerHTML = `
    <div class="pic-main">
      <div class="pic-bar"><div><b>Dựng 3D từ ảnh</b> <span class="small muted">${esc(name)}</span></div>
        <div class="pic-legend"><span><i style="background:#d6333f"></i>tường</span><span><i style="background:#1f6fe0"></i>cửa sổ</span><span><i style="background:#0a8f5b"></i>cửa đi</span><span><i style="background:#e08600"></i>cửa đoán, cần xem lại</span></div></div>
      <div class="pic-board"><div class="pic-fit"><canvas></canvas><svg></svg></div><div class="pic-wait" role="status" hidden></div></div>
    </div>
    <div class="pic-side">
      <div class="pic-scroll">
        <label class="pic-key">Chiều ngang thật của mặt bằng (m)
          <input type="number" name="width" min="3" max="400" step="0.01" inputmode="decimal" placeholder="ví dụ 42" value="${width ?? ''}">
          <small>Đo phủ bì theo phương ngang của ảnh (mũi tên phía trên). Ảnh không tự có tỉ lệ nên cần một con số thật; mọi kích thước khác được đo theo số này.</small></label>
        <label>Chiều dọc (m), không bắt buộc
          <input type="number" name="depth" min="3" max="400" step="0.01" inputmode="decimal" placeholder="máy tự đo" value="${depth ?? ''}">
          <small>Nên nhập khi ảnh chụp nghiêng.</small></label>
        <div class="pic-out"></div>
        <details class="pic-fix"><summary>Ảnh đọc chưa đúng?</summary>
          <div class="row gap-s wrap" style="margin:8px 0"><button type="button" class="btn btn-ghost btn-sm" data-pic="turn">↻ Xoay 90°</button><button type="button" class="btn btn-ghost btn-sm" data-pic="corners">Chỉnh 4 góc</button></div>
          <label>Độ nhạy nét mực<input type="range" name="bias" min="-10" max="10" step="1" value="0"><small>Kéo sang phải khi nét mờ bị sót, sang trái khi nền bẩn bị nhận nhầm.</small></label></details>
        <div class="pic-two">${only ? `<label>Dùng cho<input value="${only}" disabled></label>` : `<label>Số tầng<input type="number" name="floors" min="1" max="40" value="${floors}"></label>`}<label>Hướng Bắc (°)<input type="number" name="north" min="-360" max="360" placeholder="0" value="${north ?? ''}"></label></div>
        <div class="pic-north"><svg viewBox="-20 -20 40 40" width="38" height="38" aria-hidden="true"><circle r="18"/><g><path d="M0 -14L6 11 0 6-6 11Z"/></g></svg><small>Mũi tên Bắc nằm trên ảnh như hình này. Nhập số độ lệch khỏi phương thẳng đứng, theo chiều kim đồng hồ.</small></div>
        <p class="small muted" style="margin:0">Ảnh được đọc ngay trên máy của bạn, không gửi đi đâu.${sample ? ' Ảnh mẫu là <b>mô phỏng</b>.' : ''}</p>
      </div>
      <div class="pic-foot"><button type="button" class="btn btn-primary btn-sm" data-pic="build" disabled>Dựng 3D</button><button type="button" class="btn btn-ghost btn-sm" data-pic="edit" disabled>Sửa tay trước</button><button type="button" class="btn btn-ghost btn-sm" data-pic="close">Hủy</button></div>
    </div>`;
  host.append(root);
  const $ = (s) => root.querySelector(s);
  const board = $('.pic-board');
  const fit = $('.pic-fit');
  const show = $('.pic-fit canvas');
  const over = $('.pic-fit svg');
  const val = (n) => {
    const text = $(`[name="${n}"]`)?.value ?? '';
    const v = Number(text.replace(',', '.'));
    return Number.isFinite(v) && text !== '' ? v : null;
  };

  const layout = () => {
    const [w, h] = [show.width, show.height];
    const k = Math.min(board.clientWidth / w, board.clientHeight / h);
    fit.style.width = `${Math.max(1, w * k)}px`;
    fit.style.height = `${Math.max(1, h * k)}px`;
    st.k = k; // screen pixels per picture pixel
    draw();
  };
  const watch = new ResizeObserver(layout);
  watch.observe(board);

  function busy(text) {
    st.busy = text;
    $('.pic-wait').hidden = !text;
    $('.pic-wait').textContent = text;
    const ok = !text && !!st.read?.plan && st.mode === 'read';
    root.querySelectorAll('[data-pic="build"], [data-pic="edit"]').forEach((b) => (b.disabled = !ok));
  }

  // ------------------------------------------------------------ drawing
  function draw() {
    over.setAttribute('viewBox', `0 0 ${show.width} ${show.height}`);
    const px = 1 / (st.k || 1); // one screen pixel
    if (st.mode === 'corners') {
      const q = st.quad;
      over.innerHTML = `<polygon class="pic-quad" stroke-width="${2 * px}" points="${q.map((p) => p.join(',')).join(' ')}"/>${q.map((p, i) => `<circle class="pic-knob" data-i="${i}" cx="${p[0]}" cy="${p[1]}" r="${11 * px}" stroke-width="${3 * px}"/>`).join('')}`;
      return;
    }
    const r = st.read;
    if (!r?.plan || !st.shot) return (over.innerHTML = '');
    const { map, plan } = r;
    const s = st.shot;
    const step = (s.box[2] - s.box[0]) / s.w;
    const X = (x) => (x / map.kx + map.ox - s.box[0]) / step;
    const Y = (y) => (map.oy - y / map.ky - s.box[1]) / step;
    const P = (p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`;
    const m = 1 / (map.kx * step); // picture pixels per metre
    const poly = (pts) => pts.map(P).join(' ');
    const ends = (o) => [-1, 1].map((k) => [o.c[0] + (k * o.u[0] * o.w) / 2, o.c[1] + (k * o.u[1] * o.w) / 2]);
    const bar = (w) => {
      const v = w.a[0] === w.b[0];
      const t = Math.max(w.t, 3 / m / (st.k || 1)) / 2;
      const [x0, x1] = [Math.min(w.a[0], w.b[0]) - (v ? t : 0), Math.max(w.a[0], w.b[0]) + (v ? t : 0)];
      const [y0, y1] = [Math.min(w.a[1], w.b[1]) - (v ? 0 : t), Math.max(w.a[1], w.b[1]) + (v ? 0 : t)];
      return `<rect class="pic-wall" x="${X(x0)}" y="${Y(y1)}" width="${X(x1) - X(x0)}" height="${Y(y0) - Y(y1)}"/>`;
    };
    const b = plan.bbox;
    const fs = 13 * px;
    const gap = 16 * px;
    const [xa, xb, yt, yb] = [X(b.minX), X(b.maxX), Y(b.maxY), Y(b.minY)];
    const top = Math.max(fs * 1.4, yt - gap);
    const left = Math.max(fs * 1.2, xa - gap);
    over.innerHTML = `
      ${plan.areas.map((a, i) => `<polygon points="${poly(a.poly)}" fill="${TINT[i % 6]}" fill-opacity="0.2"/>`).join('')}
      ${plan.cores.map((c) => `<polygon class="pic-core" points="${poly(c)}"/>`).join('')}
      ${plan.columns.map((c) => `<polygon class="pic-col" points="${poly(c)}"/>`).join('')}
      ${plan.walls.map(bar).join('')}
      ${plan.openings
        .map((o) => {
          const [p, q] = ends(o);
          const w = Math.max(o.t * m, 4 * px);
          const leaf = o.swing ? `<path class="pic-leaf" stroke-width="${1.6 * px}" d="M${P(p)}L${P([p[0] + o.swing[0] * (o.w > 1 ? o.w / 2 : o.w), p[1] + o.swing[1] * (o.w > 1 ? o.w / 2 : o.w)])}"/>` : '';
          return `<path class="pic-${o.kind}${o.kind === 'door' && !o.sure ? ' guess' : ''}" stroke-width="${w}" d="M${P(p)}L${P(q)}"/>${leaf}`;
        })
        .join('')}
      ${plan.areas
        .map((a) => {
          const p = labelPoint(a.poly);
          return `<text class="pic-unit-t" font-size="${fs}" stroke-width="${3 * px}" x="${X(p[0])}" y="${Y(p[1])}">${esc(a.name)} · ${nf(a.area, 0)} m²</text>`;
        })
        .join('')}
      <path class="pic-dim" stroke-width="${2 * px}" fill="none" d="M${xa},${top}H${xb}M${xa},${top - 5 * px}v${10 * px}M${xb},${top - 5 * px}v${10 * px}M${left},${yt}V${yb}M${left - 5 * px},${yt}h${10 * px}M${left - 5 * px},${yb}h${10 * px}"/>
      <text class="pic-dim-t" font-size="${fs}" stroke-width="${4 * px}" x="${(xa + xb) / 2}" y="${top - 5 * px}">${nf(b.maxX - b.minX, 2)} m</text>
      <text class="pic-dim-t" font-size="${fs}" stroke-width="${4 * px}" transform="translate(${left - 5 * px},${(yt + yb) / 2}) rotate(-90)">${nf(b.maxY - b.minY, 2)} m</text>`;
  }

  const compass = () => $('.pic-north g').setAttribute('transform', `rotate(${val('north') || 0})`);
  compass();

  function result() {
    const out = $('.pic-out');
    const r = st.read;
    if (st.mode === 'corners') {
      out.innerHTML = `<div class="notice"><b>Kéo 4 chấm vào 4 góc của một hình chữ nhật thật</b>, ví dụ 4 góc tòa nhà hoặc 4 góc tờ giấy.<div class="row gap-s" style="margin-top:8px"><button type="button" class="btn btn-primary btn-sm" data-pic="corners-ok">Nắn theo 4 góc này</button><button type="button" class="btn btn-ghost btn-sm" data-pic="corners-no">Thôi</button></div></div>`;
      return;
    }
    if (!(val('width') >= 3 && val('width') <= 400)) {
      out.innerHTML = `<div class="notice warn">${val('width') == null ? 'Nhập chiều ngang thật để máy bắt đầu đọc.' : 'Chiều ngang cần trong khoảng 3 đến 400 m.'}</div>`;
      return;
    }
    if (!r) {
      out.innerHTML = '';
      return;
    }
    if (r.error) {
      out.innerHTML = `<div class="notice warn"><b>Chưa đọc được mặt bằng.</b> ${{ walls: 'Không thấy các bức tường nối với nhau. Thử chỉnh 4 góc, kéo độ nhạy nét mực, hoặc dùng ảnh rõ hơn.', size: 'Kích thước nhập vào quá lớn hoặc quá nhỏ so với ảnh.' }[r.error] || 'Có lỗi khi đọc ảnh này.'}</div>`;
      return;
    }
    const { plan } = r;
    const s = plan.stats;
    const guess = plan.openings.filter((o) => o.kind === 'door' && !o.sure).length;
    const turned = st.shot.flat ? (Math.abs(st.shot.angle) > 0.15 ? `Ảnh lệch ${nf(Math.abs(st.shot.angle))}°, đã xoay thẳng.` : 'Ảnh thẳng.') : 'Ảnh chụp nghiêng, đã nắn phối cảnh.';
    out.innerHTML = `<table class="kv">
        <tr><td>Kích thước</td><td><b>${nf(plan.bbox.maxX - plan.bbox.minX, 2)} × ${nf(plan.bbox.maxY - plan.bbox.minY, 2)} m</b></td></tr>
        <tr><td>Tường</td><td>${s.walls} đoạn, dày ${[...new Set(plan.walls.map((w) => Math.round(w.t * 100)))].sort((a, b) => a - b).join(', ')} cm</td></tr>
        <tr><td>Cửa đi / cửa sổ</td><td>${s.doors}${guess ? ` <span class="small muted">(${guess} đoán)</span>` : ''} / ${s.windows}</td></tr>
        <tr><td>Cột / lõi</td><td>${s.columns} / ${s.cores}</td></tr>
        <tr><td>Ô cho thuê</td><td><b>${s.areas}</b> · ${nf(plan.areas.reduce((a, x) => a + x.area, 0), 0)} m²</td></tr></table>
      <p class="small muted" style="margin:6px 0 0">${turned} Ô được chia theo phòng khép kín có mặt ngoài; tên ô do máy đặt.</p>
      ${plan.warnings.length ? `<div class="notice warn small" style="margin-top:8px">${plan.warnings.map(esc).join('<br>')}</div>` : ''}`;
  }

  // ------------------------------------------------------------ steps
  const paint = (s) => {
    show.width = s.w;
    show.height = s.h;
    show.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(s.d), s.w, s.h), 0, 0);
  };
  function shotReady(s) {
    if (s.error) return false;
    st.shot = s;
    st.mode = 'read';
    paint(s);
    layout();
    return true;
  }
  async function open() {
    const run = ++st.run;
    st.read = null;
    st.shot = null; // read() waits until this is there again
    result();
    show.width = st.canvas.width;
    show.height = st.canvas.height;
    show.getContext('2d').drawImage(st.canvas, 0, 0);
    layout();
    busy('Đang nắn thẳng ảnh…');
    const img = st.canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, st.canvas.width, st.canvas.height);
    const s = await reader.ask('open', { d: img.data, w: img.width, h: img.height }, [img.data.buffer]);
    if (run !== st.run) return;
    if (!shotReady(s)) {
      st.read = s;
      busy('');
      return result();
    }
    await read();
  }
  async function read() {
    if (!st.shot || st.mode === 'corners') return; // the picture is still being straightened; it reads by itself after
    const run = ++st.run;
    const w = val('width');
    if (!(w >= 3 && w <= 400)) {
      st.read = null;
      busy('');
      draw();
      return result();
    }
    busy('Đang tìm tường, cửa và phòng…');
    const r = await reader.ask('read', { width: w, depth: val('depth') || 0, bias: st.bias });
    if (run !== st.run) return;
    st.read = r;
    busy('');
    draw();
    result();
  }
  let timer = 0;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(read, 550);
  };

  function corners(on) {
    st.mode = on ? 'corners' : 'read';
    if (on) {
      const [W, H] = [st.canvas.width, st.canvas.height];
      st.quad = (st.shot?.corners || [[W * 0.1, H * 0.1], [W * 0.9, H * 0.1], [W * 0.9, H * 0.9], [W * 0.1, H * 0.9]]).map(([x, y]) => [Math.max(0, Math.min(W, x)), Math.max(0, Math.min(H, y))]);
      show.width = W;
      show.height = H;
      show.getContext('2d').drawImage(st.canvas, 0, 0);
    } else paint(st.shot);
    layout();
    busy('');
    result();
    $('.pic-scroll').scrollTop = 0;
  }
  over.addEventListener('pointerdown', (e) => {
    const i = e.target.dataset?.i;
    if (i == null) return;
    e.preventDefault();
    const move = (ev) => {
      const r = over.getBoundingClientRect();
      st.quad[i] = [Math.max(0, Math.min(show.width, ((ev.clientX - r.left) / r.width) * show.width)), Math.max(0, Math.min(show.height, ((ev.clientY - r.top) / r.height) * show.height))];
      draw();
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  });

  // the finished plan, with the straightened picture laid under it
  function finished() {
    const { plan, map } = st.read;
    const c = document.createElement('canvas');
    c.width = st.shot.w;
    c.height = st.shot.h;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(st.shot.d), st.shot.w, st.shot.h), 0, 0);
    const b = st.shot.box;
    const n = val('north');
    return {
      ...finalizePlan(plan),
      edited: false,
      north: n ?? 0,
      northManual: n != null,
      picture: { url: c.toDataURL('image/jpeg', 0.85), x0: (b[0] - map.ox) * map.kx, x1: (b[2] - map.ox) * map.kx, y0: (map.oy - b[3]) * map.ky, y1: (map.oy - b[1]) * map.ky },
    };
  }
  function close() {
    st.run++;
    clearTimeout(timer);
    reader.stop();
    watch.disconnect();
    removeEventListener('keydown', onKey);
    root.remove();
  }
  const onKey = (e) => {
    if (e.key !== 'Escape' || !root.isConnected) return;
    if (st.mode === 'corners') return corners(false);
    close();
    onClose?.();
  };
  addEventListener('keydown', onKey);

  root.addEventListener('input', (e) => {
    if (e.target.name === 'width' || e.target.name === 'depth') later();
    if (e.target.name === 'north') compass();
    if (e.target.name === 'bias') {
      st.bias = Number(e.target.value) / 100;
      later();
    }
  });
  root.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-pic]')?.dataset.pic;
    if (a === 'close') {
      close();
      onClose?.();
    }
    if (a === 'turn') {
      const c = document.createElement('canvas');
      c.width = st.canvas.height;
      c.height = st.canvas.width;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.translate(c.width, 0);
      g.rotate(Math.PI / 2);
      g.drawImage(st.canvas, 0, 0);
      st.canvas = c;
      st.mode = 'read';
      if (val('north') != null) $('[name="north"]').value = (val('north') + 90) % 360;
      compass();
      open();
    }
    if (a === 'corners' && st.shot && !st.busy && st.mode === 'read') corners(true);
    if (a === 'corners-no' && st.shot) corners(false);
    if (a === 'corners-ok' && st.shot) {
      const run = ++st.run;
      const before = st.shot;
      st.shot = null;
      busy('Đang nắn theo 4 góc…');
      const s = await reader.ask('corners', { q: st.quad });
      if (run !== st.run) return;
      if (shotReady(s)) read();
      else {
        st.shot = before;
        corners(true);
      }
    }
    if ((a === 'build' || a === 'edit') && st.read?.plan) {
      const plan = finished();
      const n = Math.max(1, Math.min(40, Math.round(val('floors') || 12)));
      close();
      onBuild(plan, { name, floors: n, edit: a === 'edit' });
    }
  });

  open().then(() => !val('width') && $('[name="width"]').focus({ preventScroll: true }));
  return { close };
}
