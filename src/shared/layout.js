import { CONFIG } from './config.js';
import { SOLUTIONS, TIERS, solutionById, tierName } from './solutions.js';
import { openContact } from './contact.js';

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export { esc };

const LOGO = `<svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><rect x="2" y="2" width="28" height="28" rx="8" fill="var(--brand)"/><path d="M9 21l5-10 4 7 2-3 3 6z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><circle cx="21" cy="11" r="2" fill="#f2a93b"/></svg>`;

export function mountChrome({ active = '' } = {}) {
  const base = document.body.dataset.base || '';
  const header = document.createElement('header');
  header.className = 'site-header';
  header.innerHTML = `
    <a class="brand" href="${base}index.html">${LOGO}<span><strong>${esc(CONFIG.brand)}</strong><small>${esc(CONFIG.tagline)}</small></span></a>
    <button class="nav-toggle" aria-label="Mở menu" aria-expanded="false"><span></span><span></span><span></span></button>
    <nav class="site-nav">
      <div class="nav-dd">
        <button class="nav-dd-btn ${SOLUTIONS.some((s) => s.id === active) ? 'active' : ''}" aria-haspopup="true" aria-expanded="false">${active && SOLUTIONS.some((s) => s.id === active) ? `<span class="code" style="--accent:${SOLUTIONS.find((s) => s.id === active).accent}">${SOLUTIONS.find((s) => s.id === active).code}</span>${esc(SOLUTIONS.find((s) => s.id === active).name)}` : 'Giải pháp'} <span class="caret">▾</span></button>
        <div class="nav-dd-menu" role="menu">
          ${SOLUTIONS.map(
            (s) =>
              `<a role="menuitem" href="${base}${s.href}" class="${active === s.id ? 'active' : ''}"><span class="code" style="--accent:${s.accent}">${s.code}</span><span><b>${esc(s.name)}</b><small>${esc(s.short)}</small></span></a>`,
          ).join('')}
          <a role="menuitem" class="dd-all" href="${base}index.html#solutions">Xem toàn bộ danh mục →</a>
        </div>
      </div>
      <a href="${base}index.html#solutions" class="nav-plain">Danh mục</a>
      <a href="${base}packages.html" class="${active === 'packages' ? 'active' : ''}">Gói dịch vụ</a>
      <button class="btn btn-primary btn-sm" data-contact>Liên hệ sale</button>
    </nav>`;
  document.body.prepend(header);
  const dd = header.querySelector('.nav-dd');
  const ddBtn = dd.querySelector('.nav-dd-btn');
  const setDd = (open) => {
    dd.classList.toggle('open', open);
    ddBtn.setAttribute('aria-expanded', String(open));
  };
  ddBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setDd(!dd.classList.contains('open'));
  });
  document.addEventListener('click', (e) => !dd.contains(e.target) && setDd(false));
  document.addEventListener('keydown', (e) => e.key === 'Escape' && setDd(false));
  const toggle = header.querySelector('.nav-toggle');
  toggle.addEventListener('click', () => {
    const open = header.classList.toggle('nav-open');
    toggle.setAttribute('aria-expanded', String(open));
  });

  if (!document.body.classList.contains('app-page')) {
    const footer = document.createElement('footer');
    footer.className = 'site-footer';
    footer.innerHTML = `
      <div class="container footer-grid">
        <div>
          <div class="brand">${LOGO}<span><strong>${esc(CONFIG.brand)}</strong><small>${esc(CONFIG.tagline)}</small></span></div>
          <p class="muted">Các bản demo dùng dữ liệu tổng hợp và dữ liệu mở. File bạn nạp vào được xử lý ngay trên trình duyệt, không gửi lên máy chủ.</p>
        </div>
        <div>
          <h4>Giải pháp</h4>
          ${SOLUTIONS.map((s) => `<a href="${base}${s.href}">${s.code}. ${esc(s.name)}</a>`).join('')}
        </div>
        <div>
          <h4>Hợp tác</h4>
          <a href="${base}packages.html">Gói dịch vụ</a>
          <a href="#" data-contact>Liên hệ sale${CONFIG.organisation ? ` ${esc(CONFIG.organisation)}` : ''}</a>
          ${CONFIG.relatedShowcase ? `<a href="${CONFIG.relatedShowcase.url}" target="_blank" rel="noopener">${esc(CONFIG.relatedShowcase.label)} ↗</a>` : ''}
        </div>
      </div>
      <div class="container footer-note muted">Nền bản đồ © <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> · dữ liệu © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>.</div>`;
    document.body.append(footer);
  }

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-contact]');
    if (!t) return;
    e.preventDefault();
    openContact({
      solution: t.dataset.solution,
      tier: t.dataset.tier,
      feature: t.dataset.feature,
      note: t.dataset.note,
    });
  });
}

// Button for a feature that is not part of the free demo.
export function lockedButton(label, { solution, tier = 'poc', feature = label, className = '' } = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `btn btn-locked ${className}`;
  b.dataset.contact = '';
  b.dataset.solution = solution;
  b.dataset.tier = tier;
  b.dataset.feature = feature;
  b.title = `Có trong gói ${tierName(tier)}. Bấm để trao đổi với sale.`;
  b.innerHTML = `${LOCK}<span>${esc(label)}</span><span class="tier-pill tier-${tier}">${esc(tierName(tier))}</span>`;
  return b;
}

export const LOCK = `<svg class="ico" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 10V8a5 5 0 0110 0v2" fill="none" stroke="currentColor" stroke-width="2"/><rect x="5" y="10" width="14" height="10" rx="2" fill="currentColor"/></svg>`;

// Compact "what's in which package" block used inside demo side panels.
export function packagePanelHTML(solutionId) {
  const s = solutionById(solutionId);
  const base = document.body.dataset.base || '';
  const rows = s.features
    .map(
      ([f, tier]) =>
        `<li class="feat feat-${tier}"><span class="tier-pill tier-${tier}">${esc(tierName(tier))}</span><span>${esc(f)}</span></li>`,
    )
    .join('');
  return `
    <div class="pkg-panel">
      <p class="muted small">Bản demo có các tính năng gắn nhãn <b>${esc(TIERS[0].name)}</b>. Các tính năng còn lại có trong PoC hoặc bản triển khai trên dữ liệu thật của bạn.</p>
      <ul class="feat-list">${rows}</ul>
      <div class="row gap-s wrap">
        <button class="btn btn-primary btn-sm" data-contact data-solution="${s.id}" data-tier="poc">Đặt lịch workshop / PoC</button>
        <a class="btn btn-ghost btn-sm" href="${base}packages.html#${s.id}">So sánh các gói</a>
      </div>
    </div>`;
}

export function toast(msg, kind = 'info', ms = 3200) {
  let host = document.querySelector('.toast-host');
  if (!host) {
    host = document.createElement('div');
    host.className = 'toast-host';
    host.setAttribute('role', 'status');
    document.body.append(host);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.textContent = msg;
  host.append(el);
  setTimeout(() => el.classList.add('out'), ms);
  setTimeout(() => el.remove(), ms + 400);
}

export function downloadBlob(content, filename, type = 'text/plain;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const fmt = (n, d = 0) =>
  Number.isFinite(n) ? n.toLocaleString('vi-VN', { maximumFractionDigits: d, minimumFractionDigits: d }) : '–';

// Tabs inside demo side panels: <div class="tabs"><button data-tab="x">..</button></div> + [data-panel="x"]
export function wireTabs(root) {
  const buttons = [...root.querySelectorAll('[data-tab]')];
  const panels = [...root.querySelectorAll('[data-panel]')];
  const show = (id) => {
    buttons.forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === id)));
    panels.forEach((p) => (p.hidden = p.dataset.panel !== id));
  };
  buttons.forEach((b) => b.addEventListener('click', () => show(b.dataset.tab)));
  show(buttons[0]?.dataset.tab);
  return show;
}

// Live panels re-render on a timer. Pause while the user is pressing a button or using a
// form control inside `root`, so clicks land and open dropdowns are not reset.
export function interactionGuard(root) {
  let last = 0;
  root.addEventListener('pointerdown', () => (last = performance.now()), true);
  root.addEventListener('keydown', () => (last = performance.now()), true);
  return () => {
    if (performance.now() - last < 900) return true;
    const a = document.activeElement;
    return !!a && root.contains(a) && ['SELECT', 'INPUT', 'TEXTAREA'].includes(a.tagName);
  };
}
