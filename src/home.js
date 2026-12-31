import './shared/styles.css';
import './home.css';
import { mountChrome, esc } from './shared/layout.js';
import { SOLUTIONS, UPCOMING, CATEGORIES } from './shared/solutions.js';
import { CONFIG } from './shared/config.js';

mountChrome();
const $ = (id) => document.getElementById(id);
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const TAG = Object.fromEntries(CATEGORIES);

// header turns solid after the hero
const onScroll = () => document.body.classList.toggle('scrolled', window.scrollY > 40);
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

// ---------- hero stats ----------
const liveCount = SOLUTIONS.length;
const stats = [
  [liveCount, 'demo chạy trực tiếp'],
  [UPCOMING.length, 'giải pháp đang mở rộng'],
  ['100%', 'xử lý file ngay trên trình duyệt'],
  ['VN-2000', 'hỗ trợ hệ tọa độ quốc gia'],
];
$('hx-stats').innerHTML = stats.map(([v, l]) => `<div><dt data-count="${typeof v === 'number' ? v : ''}">${esc(String(v))}</dt><dd>${esc(l)}</dd></div>`).join('');

// ---------- hero showcase carousel ----------
const SLIDES = [
  { img: 'shots/lighting-3d.jpg', title: 'Smart Lighting Twin · bản đồ 3D', sub: '1.500 đèn, tủ điện, cảnh báo nhấp nháy theo thời gian thực', href: 'demos/lighting/', url: 'demos/lighting · 3D' },
  { img: 'shots/lighting-field.jpg', title: 'Giao việc & lộ trình cho thợ', sub: 'Gợi ý thợ gần nhất, dẫn đường, check-in tại hiện trường', href: 'demos/lighting/', url: 'demos/lighting · app thợ' },
  { img: 'shots/lease-tower.jpg', title: 'Leasing Twin · tổ hợp 32 tầng nhiều công năng', sub: 'Hầm xe, cửa hàng, văn phòng trọn gói, văn phòng, tiện ích và căn hộ trong một mô hình (mô phỏng)', href: 'demos/lease/#b=m1', url: 'demos/lease · nhiều công năng' },
  { img: 'shots/lease-ops.jpg', title: 'Leasing Twin · vận hành sau khi ký', sub: 'Bàn giao, hóa đơn, công nợ, điện nước, sự cố và dịch vụ thêm; khách có trang riêng (mô phỏng)', href: 'demos/lease/#b=m1', url: 'demos/lease · nhiều công năng' },
  { img: 'shots/lease-money.jpg', title: 'Leasing Twin · ô trống đang làm mất bao nhiêu tiền', sub: 'Hợp đồng sắp hết hạn tô ngay trên 3D, dòng tiền 12 tháng, việc nên làm trước (mô phỏng)', href: 'demos/lease/', url: 'demos/lease · dòng tiền' },
  { img: 'shots/lease-split.jpg', title: 'Leasing Twin · khách lớn trả sàn, chia lại ngay trên 3D', sub: 'So bằng tiền: chờ, giảm giá, tặng tháng miễn phí hay chia thành 2 đến 6 ô (mô phỏng)', href: 'demos/lease/', url: 'demos/lease · phương án' },
  { img: 'shots/lease-photo.jpg', title: 'Leasing Twin · chụp tờ mặt bằng, có ngay 3D', sub: 'Không cần file CAD: nắn thẳng ảnh, tìm tường, cửa, phòng rồi dựng 3D trên trình duyệt (ảnh mẫu mô phỏng)', href: 'demos/lease/', url: 'demos/lease · bản vẽ' },
  { img: 'shots/lease-floor.jpg', title: 'Leasing Twin · một công ty thuê trọn tầng', sub: 'Bản vẽ DXF/PDF → tầng 3D có chỗ ngồi, phòng họp, nắng và hợp đồng của cả sàn (mô phỏng)', href: 'demos/lease/', url: 'demos/lease · tầng' },
  { img: 'shots/lease-furnish.jpg', title: 'Leasing Twin · khách tự kê thử nội thất', sub: 'Kéo thả bàn, phòng họp, pantry trên mặt bằng; so sánh và gửi phương án bằng link', href: 'demos/lease/', url: 'demos/lease · nội thất' },
  { img: 'shots/lease-building.jpg', title: 'Leasing Twin · tòa nhà giữa bối cảnh thật', sub: 'Stacking plan, nhà lân cận từ OpenStreetMap che nắng, brochure PDF, link từng ô', href: 'demos/lease/', url: 'demos/lease · toàn tòa' },
  { img: 'shots/lease-broker.jpg', title: 'Leasing Twin · bàn làm việc của môi giới', sub: 'Link có mã riêng, bảo vệ khách, xin giữ chỗ, bộ đề xuất nhiều ô (mô phỏng)', href: 'demos/lease/', url: 'demos/lease · môi giới' },
  { img: 'shots/lease-admin.jpg', title: 'Leasing Twin · chủ tòa biết khách quan tâm ô nào', sub: 'Lượt xem, lead, phễu chuyển đổi, sửa giá và trạng thái, mã nhúng website', href: 'demos/lease/', url: 'demos/lease · quản trị' },
  { img: 'shots/report-ops.jpg', title: 'Field Report Hub · phản ánh hiện trường', sub: 'AI phân loại, gộp báo trùng, chuyển đơn vị, theo dõi hạn xử lý', href: 'demos/report/', url: 'demos/report' },
  { img: 'shots/sat-swipe.jpg', title: 'Sat Change Monitor · ảnh vệ tinh thật', sub: 'Sentinel-2 2020 → 2025: tách vùng xây dựng mới, mất cây xanh, lấp mặt nước', href: 'demos/sat/', url: 'demos/sat' },
  { img: 'shots/odoo-invoice.jpg', title: 'Odoo AI Copilot · hóa đơn → bút toán', sub: 'Đọc XML hóa đơn điện tử, đối chiếu PO, đề xuất hạch toán, đẩy sang Odoo', href: 'demos/odoo/', url: 'demos/odoo' },
  { img: 'shots/ev-demand.jpg', title: 'EV Site Planner · trạm sạc xe điện', sub: 'Nhu cầu từ 12.000 điểm dịch vụ, chọn 8 vị trí phủ 90% nhu cầu', href: 'demos/ev/', url: 'demos/ev · 3D' },
  { img: 'shots/kcn-3d.jpg', title: 'Industrial Park Twin · KCN số', sub: 'Lô đất, nhà xưởng 3D, hạ tầng, nhà đầu tư đồng bộ Odoo', href: 'demos/kcn/', url: 'demos/kcn · 3D' },
  { img: 'shots/trees-3d.jpg', title: 'Tree Twin · cây xanh trong bão cấp 11', sub: 'Nguy cơ gãy đổ từng cây, cây đổ chắn đường báo ngay', href: 'demos/trees/', url: 'demos/trees · 3D' },
  { img: 'shots/shm-chart.jpg', title: 'Structural Monitor · BIM + IoT', sub: 'Cột phía Nam vượt ngưỡng lún khi hố móng liền kề đào sâu', href: 'demos/shm/', url: 'demos/shm' },
  { img: 'shots/flood-3d.jpg', title: 'Flood Twin · ngập đô thị 3D', sub: 'Mưa 85 mm/h: nước dâng theo địa hình, đường ngập theo mức', href: 'demos/flood/', url: 'demos/flood · 3D' },
  { img: 'shots/drone-zone.jpg', title: 'Drone UTM · vùng cấm bay 3D', sub: 'Phân tầng độ cao, radar, chế áp C-UAS, cấp phép bay', href: 'demos/drone/index.html', url: 'demos/drone' },
  { img: 'shots/drone-follow.jpg', title: 'Drone giao hàng · bám theo chuyến bay', sub: 'Cảnh báo xung đột, AI tránh va chạm, telemetry từng drone', href: 'demos/drone/index.html', url: 'demos/drone · follow' },
  { img: 'shots/ifc-copilot.jpg', title: 'IFC Copilot · hỏi đáp mô hình BIM', sub: '“Tầng 3 có bao nhiêu cửa chống cháy?” → tô sáng trên 3D', href: 'demos/ifc-copilot/', url: 'demos/ifc-copilot' },
  { img: 'shots/georef.jpg', title: 'Map Scan → GIS · VN-2000', sub: 'Gắn tọa độ bản scan, chồng lớp, số hóa, xuất GeoJSON', href: 'demos/georef/', url: 'demos/georef' },
  { img: 'shots/lighting-ops.jpg', title: 'Kịch bản sự cố: tủ mất pha', sub: 'Gom cảnh báo theo sự cố gốc, luật tự động tạo lệnh khẩn', href: 'demos/lighting/', url: 'demos/lighting · kịch bản' },
];
const track = $('show-track');
track.innerHTML = SLIDES.map((s, i) => `<img src="${s.img}" alt="${esc(s.title)}" ${i ? 'loading="lazy"' : ''} draggable="false">`).join('');
$('show-dots').innerHTML = SLIDES.map((s, i) => `<button role="tab" aria-label="${esc(s.title)}" data-i="${i}"><i></i></button>`).join('');
const imgs = [...track.children];
const dots = [...$('show-dots').children];
let cur = -1;
let timer = null;
const DUR = 5500;
function show(i) {
  cur = (i + SLIDES.length) % SLIDES.length;
  imgs.forEach((im, k) => im.classList.toggle('on', k === cur));
  dots.forEach((d, k) => {
    d.classList.remove('on');
    d.setAttribute('aria-selected', String(k === cur));
  });
  void dots[cur].offsetWidth; // restart the progress animation
  dots[cur].classList.add('on');
  const s = SLIDES[cur];
  $('show-title').textContent = s.title;
  $('show-sub').textContent = s.sub;
  $('show-open').href = s.href;
  $('show-url').textContent = `geogis-demo-solution / ${s.url}`;
  clearTimeout(timer);
  if (!reduced) timer = setTimeout(() => !paused && show(cur + 1), DUR);
}
let paused = false;
const showEl = $('hx-show');
showEl.style.setProperty('--dur', `${DUR / 1000}s`);
showEl.addEventListener('mouseenter', () => {
  paused = true;
  showEl.classList.add('paused');
  clearTimeout(timer);
});
showEl.addEventListener('mouseleave', () => {
  paused = false;
  showEl.classList.remove('paused');
  show(cur + 1);
});
$('show-dots').addEventListener('click', (e) => {
  const b = e.target.closest('[data-i]');
  if (b) show(Number(b.dataset.i));
});
// swipe on the screen
let sx = null;
track.addEventListener('pointerdown', (e) => (sx = e.clientX));
track.addEventListener('pointerup', (e) => {
  if (sx === null) return;
  const dx = e.clientX - sx;
  sx = null;
  if (Math.abs(dx) > 40) show(cur + (dx < 0 ? 1 : -1));
  else location.href = SLIDES[cur].href;
});
show(0);

// ---------- tech marquee ----------
const TECH = [
  ['IFC 2x3 / IFC4', 'BIM'], ['VN-2000', 'hệ tọa độ'], ['GeoJSON', 'GIS'], ['3D Tiles', 'OGC'], ['CesiumJS', '3D GIS'], ['MapLibre', 'bản đồ'],
  ['TALQ', 'chiếu sáng đô thị'], ['MQTT', 'IoT'], ['NB-IoT / LoRaWAN', 'kết nối'], ['DALI-2 / Zhaga D4i', 'đèn LED'], ['WebAssembly', 'xử lý tại trình duyệt'],
  ['PostGIS', 'CSDL không gian'], ['Odoo', 'ERP'], ['LLM on-premise', 'AI'], ['OpenStreetMap', 'dữ liệu mở'],
];
const chips = TECH.map(([a, b]) => `<span>${esc(a)}<i>${esc(b)}</i></span>`).join('');
$('marquee').innerHTML = chips + chips;

// ---------- solutions rail ----------
const ICONS = {
  cube: '<path d="M60 22l34 19v38L60 98 26 79V41z" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/><path d="M26 41l34 19 34-19M60 60v38" fill="none" stroke="currentColor" stroke-width="4"/>',
  erp: '<rect x="26" y="28" width="68" height="60" rx="8" fill="none" stroke="currentColor" stroke-width="4"/><path d="M38 72V58M52 72V48M66 72V54M80 72V42" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>',
  sat: '<circle cx="60" cy="60" r="16" fill="none" stroke="currentColor" stroke-width="4"/><path d="M20 30l24 14M100 90L76 76M30 96l12-10M90 24L78 34" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><rect x="10" y="20" width="22" height="14" rx="2" transform="rotate(30 21 27)" fill="currentColor" opacity=".5"/><rect x="88" y="86" width="22" height="14" rx="2" transform="rotate(30 99 93)" fill="currentColor" opacity=".5"/>',
  camera: '<rect x="24" y="38" width="72" height="50" rx="9" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="60" cy="63" r="14" fill="none" stroke="currentColor" stroke-width="4"/><path d="M46 38l6-10h16l6 10" fill="none" stroke="currentColor" stroke-width="4"/>',
};
const art = (u) => `<svg viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" style="color:${u.accent}">
  <defs><radialGradient id="g-${u.id}" cx="70%" cy="20%" r="90%"><stop offset="0" stop-color="${u.accent}" stop-opacity=".45"/><stop offset="1" stop-color="#07131f" stop-opacity="1"/></radialGradient>
  <pattern id="p-${u.id}" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M22 0H0V22" fill="none" stroke="#fff" stroke-opacity=".06"/></pattern></defs>
  <rect width="320" height="200" fill="url(#g-${u.id})"/><rect width="320" height="200" fill="url(#p-${u.id})"/>
  <g transform="translate(100 40)">${ICONS[u.icon] || ICONS.cube}</g></svg>`;

const items = [
  ...SOLUTIONS.map((s) => ({ ...s, status: 'live' })),
  ...UPCOMING,
];
$('rail').innerHTML = items
  .map((s) => {
    const live = s.status === 'live';
    const related = s.status === 'related';
    const badge = live
      ? '<span class="sol-badge live"><span class="live-dot"></span>Demo trực tiếp</span>'
      : related
        ? '<span class="sol-badge">↗ Demo liên quan</span>'
        : '<span class="sol-badge soon">Đang xây dựng</span>';
    const cta = live
      ? `<a class="btn btn-primary btn-sm" href="${s.href}">Mở demo</a><a class="btn btn-ghost btn-sm" href="packages.html#${s.id}">Gói & tính năng</a>`
      : related
        ? `<a class="btn btn-ghost btn-sm" href="${s.href}" target="_blank" rel="noopener">Xem demo liên quan ↗</a><button class="btn btn-ghost btn-sm" data-contact data-solution="other" data-note="Tôi quan tâm: ${esc(s.name)}">Trao đổi</button>`
        : `<button class="btn btn-ghost btn-sm" data-contact data-solution="other" data-note="Tôi quan tâm giải pháp đang xây dựng: ${esc(s.name)}">Đăng ký nhận demo sớm</button>`;
    return `<article class="sol" data-tags="${s.tags.join(' ')}" style="--accent:${s.accent}">
      ${
        live || related
          ? `<a class="sol-media" href="${s.href}" ${related ? 'target="_blank" rel="noopener"' : ''} aria-label="${live ? 'Mở demo' : 'Xem demo liên quan'} ${esc(s.name)}" draggable="false">${badge}${live ? `<span class="sol-code">${s.code}</span><img src="${s.shots[0]}" alt="Ảnh chụp ${esc(s.name)}" loading="lazy" draggable="false">` : art(s)}<span class="sol-play">${live ? '▶ Mở demo' : '↗ Xem demo liên quan'}</span></a>`
          : `<div class="sol-media">${badge}${art(s)}</div>`
      }
      <div class="sol-body">
        <h3>${esc(s.name)}</h3><div class="sub">${esc(s.short)}</div>
        <p>${esc(s.problem)}</p>
        <div class="sol-tags">${s.tags.map((t) => `<span>${esc(TAG[t] || t)}</span>`).join('')}</div>
        <div class="row gap-s wrap">${cta}</div>
      </div></article>`;
  })
  .join('');
$('sol-count').textContent = `${SOLUTIONS.length} demo chạy trực tiếp · ${UPCOMING.length} giải pháp đang mở rộng. Vuốt hoặc kéo ngang để xem thêm.`;

const rail = $('rail');
const cards = [...rail.children];
const counts = Object.fromEntries(CATEGORIES.map(([k]) => [k, k === 'all' ? items.length : items.filter((i) => i.tags.includes(k)).length]));
$('filters').innerHTML = CATEGORIES.filter(([k]) => counts[k]).map(([k, l], i) => `<button role="tab" data-f="${k}" aria-selected="${i === 0}">${esc(l)}<span>${counts[k]}</span></button>`).join('');
$('filters').addEventListener('click', (e) => {
  const b = e.target.closest('[data-f]');
  if (!b) return;
  document.querySelectorAll('#filters button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  const f = b.dataset.f;
  cards.forEach((c) => c.classList.toggle('hide', f !== 'all' && !c.dataset.tags.split(' ').includes(f)));
  rail.scrollTo({ left: 0, behavior: 'smooth' });
  setTimeout(updateRail, 350);
});
const step = () => (cards.find((c) => !c.classList.contains('hide'))?.offsetWidth || 380) + 20;
$('sol-prev').addEventListener('click', () => rail.scrollBy({ left: -step(), behavior: 'smooth' }));
$('sol-next').addEventListener('click', () => rail.scrollBy({ left: step(), behavior: 'smooth' }));
function updateRail() {
  const max = rail.scrollWidth - rail.clientWidth;
  const ratio = rail.clientWidth / rail.scrollWidth;
  const bar = $('rail-bar');
  bar.style.width = `${Math.max(12, ratio * 100)}%`;
  bar.style.transform = `translateX(${max > 0 ? (rail.scrollLeft / max) * ((1 / Math.max(ratio, 0.12)) - 1) * 100 : 0}%)`;
  $('sol-prev').disabled = rail.scrollLeft < 4;
  $('sol-next').disabled = rail.scrollLeft > max - 4;
}
rail.addEventListener('scroll', updateRail, { passive: true });
window.addEventListener('resize', updateRail);
updateRail();
// drag to scroll with the mouse
let drag = null;
let justDragged = false;
rail.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('button, .sol-body a')) return;
  drag = { x: e.clientX, left: rail.scrollLeft, moved: false };
});
window.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  if (Math.abs(dx) > 5) {
    drag.moved = true;
    rail.classList.add('dragging');
  }
  rail.scrollLeft = drag.left - dx;
});
window.addEventListener('pointerup', () => {
  if (!drag) return;
  rail.classList.remove('dragging');
  justDragged = drag.moved;
  drag = null;
  setTimeout(() => (justDragged = false), 0);
  // snap to the closest card after a drag
  const s = step();
  rail.scrollTo({ left: Math.round(rail.scrollLeft / s) * s, behavior: 'smooth' });
});
// a drag that started on a card image must not open the demo
rail.addEventListener('click', (e) => {
  if (justDragged) {
    e.preventDefault();
    e.stopPropagation();
  }
}, true);
rail.addEventListener('dragstart', (e) => e.preventDefault());
rail.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight') rail.scrollBy({ left: step(), behavior: 'smooth' });
  if (e.key === 'ArrowLeft') rail.scrollBy({ left: -step(), behavior: 'smooth' });
});

// ---------- spotlight ----------
let spotSol = SOLUTIONS[0];
let spotShot = 0;
$('spot-tabs').innerHTML = SOLUTIONS.map((s, i) => `<button role="tab" data-s="${s.id}" style="--accent:${s.accent}" aria-selected="${i === 0}"><i>${s.code}</i>${esc(s.name)}</button>`).join('');
function renderSpot() {
  const s = spotSol;
  $('spot-body').style.setProperty('--accent', s.accent);
  $('spot-body').innerHTML = `
    <div><div class="spot-img"><img src="${s.shots[spotShot]}" alt="Ảnh chụp ${esc(s.name)}"></div>
      ${s.shots.length > 1 ? `<div class="spot-thumbs">${s.shots.map((u, i) => `<button data-shot="${i}" aria-pressed="${i === spotShot}" aria-label="Ảnh ${i + 1}"><img src="${u}" alt=""></button>`).join('')}</div>` : ''}</div>
    <div class="spot-copy"><h3>${esc(s.name)}</h3><p>${esc(s.outcome)}</p>
      <ul class="spot-list">${s.highlights.map((h) => `<li>${esc(h)}</li>`).join('')}</ul>
      <div class="row gap-s wrap"><a class="btn btn-primary" href="${s.href}">Mở demo ${esc(s.name)}</a><a class="btn btn-ghost" href="packages.html#${s.id}">Gói & tính năng</a></div></div>`;
}
$('spot-tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-s]');
  if (!b) return;
  document.querySelectorAll('#spot-tabs button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  spotSol = SOLUTIONS.find((s) => s.id === b.dataset.s);
  spotShot = 0;
  renderSpot();
});
$('spot-body').addEventListener('click', (e) => {
  const b = e.target.closest('[data-shot]');
  if (!b) return;
  spotShot = Number(b.dataset.shot);
  renderSpot();
});
renderSpot();

// ---------- values ----------
const VALUES = [
  ['#0e7c86', '<path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.5 12l2.5 2.5 4.5-5" fill="none" stroke="currentColor" stroke-width="2"/>', 'Dữ liệu ở lại máy bạn', 'File IFC, PDF, ảnh scan được xử lý ngay trên trình duyệt. Bản triển khai chạy được on-premise, kể cả phần AI.'],
  ['#5b6ee1', '<path d="M4 7h16M4 12h16M4 17h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="18" cy="17" r="2.5" fill="none" stroke="currentColor" stroke-width="2"/>', 'Chuẩn mở, không khóa nhà cung cấp', 'IFC, GeoJSON, VN-2000/WGS84, 3D Tiles, TALQ, MQTT. Kết nối được với phần mềm và thiết bị bạn đang dùng.'],
  ['#f2a93b', '<path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M5 19l3-3M16 8l3-3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="3" fill="currentColor"/>', 'AI gắn với nghiệp vụ', 'Hỏi đáp mô hình, gợi ý điểm khống chế, phát hiện bất thường, luật tự động: giải quyết việc cụ thể, có kiểm chứng.'],
];
$('values').innerHTML = VALUES.map(([c, ic, t, d]) => `<div class="val" style="--accent:${c}"><div class="ic"><svg viewBox="0 0 24 24" width="24" height="24">${ic}</svg></div><h3>${esc(t)}</h3><p>${esc(d)}</p></div>`).join('');

// ---------- reveal on scroll + counters ----------
const io = new IntersectionObserver(
  (entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      en.target.classList.add('in');
      io.unobserve(en.target);
    }
  },
  { threshold: 0.15 },
);
document.querySelectorAll('[data-reveal], .values .val, .timeline-x').forEach((el, i) => {
  if (el.classList.contains('val')) el.style.transitionDelay = `${(i % 3) * 120}ms`;
  io.observe(el);
});
document.querySelectorAll('[data-count]').forEach((el) => {
  const n = Number(el.dataset.count);
  if (!n || reduced) return;
  let k = 0;
  const t = setInterval(() => {
    k++;
    el.textContent = String(Math.min(n, k));
    if (k >= n) clearInterval(t);
  }, 160);
});

// ---------- animated "city network" canvases ----------
function network(canvas, { density = 0.00012, link = 120, alarms = true } = {}) {
  const g = canvas.getContext('2d');
  let w, h, pts, raf;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const init = () => {
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.min(160, Math.round(w * h * density));
    pts = Array.from({ length: n }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      vx: (Math.random() - 0.5) * 0.18,
      vy: (Math.random() - 0.5) * 0.18,
      r: 1 + Math.random() * 1.8,
      ph: Math.random() * Math.PI * 2,
      alarm: alarms && Math.random() < 0.035,
    }));
  };
  const frame = (ts) => {
    g.clearRect(0, 0, w, h);
    for (const p of pts) {
      p.x += p.vx;
      p.y += p.vy;
      if (p.x < 0 || p.x > w) p.vx *= -1;
      if (p.y < 0 || p.y > h) p.vy *= -1;
    }
    g.lineWidth = 1;
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i], b = pts[j];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < link) {
          g.strokeStyle = `rgba(54,208,220,${(1 - d / link) * 0.18})`;
          g.beginPath();
          g.moveTo(a.x, a.y);
          g.lineTo(b.x, b.y);
          g.stroke();
        }
      }
    for (const p of pts) {
      const tw = 0.6 + 0.4 * Math.sin(ts / 900 + p.ph);
      const color = p.alarm ? `rgba(255,77,77,${0.5 + 0.5 * Math.sin(ts / 220 + p.ph)})` : `rgba(255,200,90,${0.55 * tw + 0.25})`;
      const grd = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 7);
      grd.addColorStop(0, color);
      grd.addColorStop(1, 'rgba(255,200,90,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(p.x, p.y, p.r * 7, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = p.alarm ? '#ff6b6b' : '#ffe2a6';
      g.beginPath();
      g.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      g.fill();
    }
    raf = requestAnimationFrame(frame);
  };
  init();
  new ResizeObserver(init).observe(canvas);
  if (reduced) frame(0), cancelAnimationFrame(raf);
  else {
    // pause when off screen
    new IntersectionObserver(([en]) => {
      cancelAnimationFrame(raf);
      if (en.isIntersecting) raf = requestAnimationFrame(frame);
    }).observe(canvas);
  }
}
network($('hx-bg'));
network($('cta-bg'), { density: 0.00008, link: 100, alarms: false });

void CONFIG;
