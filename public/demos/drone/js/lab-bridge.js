// Small bar that links this standalone PoC back to the GeoGIS Solution Lab site.
(() => {
  const css = `
  .lab-bridge{position:fixed;left:50%;top:62px;transform:translateX(-50%);z-index:99999;display:flex;align-items:center;gap:6px;
    padding:5px 6px 5px 12px;border-radius:999px;background:rgba(8,18,30,.86);border:1px solid rgba(255,255,255,.16);
    font:600 12px 'Be Vietnam Pro',system-ui,sans-serif;color:#dfe8f2;backdrop-filter:blur(8px);box-shadow:0 6px 20px rgba(0,0,0,.4)}
  .lab-bridge a{color:#fff;text-decoration:none;padding:5px 10px;border-radius:999px;background:rgba(255,255,255,.08)}
  .lab-bridge a:hover{background:rgba(255,255,255,.18)}
  .lab-bridge a.cta{background:#0e7c86}
  .lab-bridge .note{color:#9fb0c6;font-weight:500;margin-right:4px}
  .lab-bridge button{border:0;background:none;color:#9fb0c6;cursor:pointer;font-size:14px;padding:0 6px}
  @media (max-width:820px){.lab-bridge .note{display:none}}`;
  const st = document.createElement('style');
  st.textContent = css;
  document.head.append(st);
  const bar = document.createElement('div');
  bar.className = 'lab-bridge';
  bar.innerHTML = `<span class="note">Bản mô phỏng: drone, giấy phép, vi phạm là dữ liệu giả lập</span>
    <a href="../../index.html">← GeoGIS Solution Lab</a>
    <a href="../../packages.html#drone">Gói & tính năng</a>
    <a class="cta" href="../../packages.html#drone">Liên hệ sale</a>
    <button aria-label="Ẩn" title="Ẩn">✕</button>`;
  bar.querySelector('button').onclick = () => bar.remove();
  document.body.append(bar);

  // The app's logo in the top bar returns to the site home page.
  const brand = document.querySelector('.topbar .brand');
  if (brand) {
    brand.setAttribute('role', 'link');
    brand.setAttribute('tabindex', '0');
    brand.title = 'Về trang chủ GeoGIS Solution Lab';
    brand.style.cursor = 'pointer';
    const go = () => (location.href = '../../index.html');
    brand.addEventListener('click', go);
    brand.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), go()));
  }
})();
