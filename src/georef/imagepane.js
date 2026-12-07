// Pan/zoom canvas for the source scan, with numbered control-point markers.
export class ImagePane {
  constructor(container) {
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;cursor:crosshair;touch-action:none';
    container.append(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.image = null;
    this.scale = 1;
    this.ox = 0;
    this.oy = 0;
    this.points = []; // {n, px, color}
    this.pending = null;
    this.onClick = () => {};
    new ResizeObserver(() => this.resize()).observe(container);
    this.wire();
    this.resize();
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, this.container.clientWidth * dpr);
    this.canvas.height = Math.max(1, this.container.clientHeight * dpr);
    this.draw();
  }

  setImage(img) {
    this.image = img;
    this.points = [];
    this.pending = null;
    this.fit();
  }

  fit() {
    if (!this.image) return this.draw();
    const dpr = window.devicePixelRatio || 1;
    const cw = this.canvas.width / dpr;
    const ch = this.canvas.height / dpr;
    this.scale = Math.min(cw / this.image.width, ch / this.image.height) * 0.95;
    this.ox = (cw - this.image.width * this.scale) / 2;
    this.oy = (ch - this.image.height * this.scale) / 2;
    this.draw();
  }

  toImage(x, y) {
    return [(x - this.ox) / this.scale, (y - this.oy) / this.scale];
  }

  zoomAt(x, y, factor) {
    const [u, v] = this.toImage(x, y);
    this.scale = Math.min(20, Math.max(0.05, this.scale * factor));
    this.ox = x - u * this.scale;
    this.oy = y - v * this.scale;
    this.draw();
  }

  centerOn([u, v], scale = Math.max(this.scale, 1.2)) {
    const dpr = window.devicePixelRatio || 1;
    this.scale = scale;
    this.ox = this.canvas.width / dpr / 2 - u * scale;
    this.oy = this.canvas.height / dpr / 2 - v * scale;
    this.draw();
  }

  wire() {
    const c = this.canvas;
    let drag = null;
    const pinch = new Map();
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      this.zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 1 / 1.15);
    }, { passive: false });
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      pinch.set(e.pointerId, [e.clientX, e.clientY]);
      drag = { x: e.clientX, y: e.clientY, ox: this.ox, oy: this.oy, moved: false };
    });
    c.addEventListener('pointermove', (e) => {
      if (!drag) return;
      if (pinch.size === 2) {
        const prev = pinch.get(e.pointerId);
        const other = [...pinch.entries()].find(([id]) => id !== e.pointerId)[1];
        const d0 = Math.hypot(prev[0] - other[0], prev[1] - other[1]);
        const d1 = Math.hypot(e.clientX - other[0], e.clientY - other[1]);
        pinch.set(e.pointerId, [e.clientX, e.clientY]);
        const r = c.getBoundingClientRect();
        if (d0 > 0) this.zoomAt((e.clientX + other[0]) / 2 - r.left, (e.clientY + other[1]) / 2 - r.top, d1 / d0);
        drag.moved = true;
        return;
      }
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      if (drag.moved) {
        this.ox = drag.ox + dx;
        this.oy = drag.oy + dy;
        this.draw();
      }
    });
    const up = (e) => {
      pinch.delete(e.pointerId);
      if (drag && !drag.moved && this.image && e.type === 'pointerup') {
        const r = c.getBoundingClientRect();
        const [u, v] = this.toImage(e.clientX - r.left, e.clientY - r.top);
        if (u >= 0 && v >= 0 && u <= this.image.width && v <= this.image.height) this.onClick([u, v]);
      }
      if (!pinch.size) drag = null;
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
  }

  draw() {
    const g = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!this.image) return;
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.image, this.ox, this.oy, this.image.width * this.scale, this.image.height * this.scale);
    const mark = (px, label, color, ring = false) => {
      const x = this.ox + px[0] * this.scale;
      const y = this.oy + px[1] * this.scale;
      g.strokeStyle = '#fff';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(x - 12, y);
      g.lineTo(x + 12, y);
      g.moveTo(x, y - 12);
      g.lineTo(x, y + 12);
      g.stroke();
      g.strokeStyle = color;
      g.lineWidth = 1.5;
      g.stroke();
      if (ring) {
        g.beginPath();
        g.arc(x, y, 9, 0, Math.PI * 2);
        g.stroke();
      }
      g.font = '700 12px system-ui, sans-serif';
      const w = g.measureText(label).width + 10;
      g.fillStyle = color;
      g.beginPath();
      g.roundRect(x + 8, y - 22, w, 18, 9);
      g.fill();
      g.fillStyle = '#fff';
      g.fillText(label, x + 13, y - 9);
    };
    for (const p of this.points) mark(p.px, String(p.n), p.color || '#5b6ee1');
    if (this.pending) mark(this.pending, '?', '#d64545', true);
  }
}
