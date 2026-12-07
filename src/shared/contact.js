import { CONFIG } from './config.js';
import { SOLUTIONS, TIERS, solutionById, tierName } from './solutions.js';

const DRAFT_KEY = 'ggsl-contact-draft';
let dialog;

const readDraft = () => {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}');
  } catch {
    return {};
  }
};
const saveDraft = (d) => {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    /* storage unavailable: drafts are a convenience only */
  }
};

function build() {
  dialog = document.createElement('dialog');
  dialog.className = 'contact-dialog';
  dialog.innerHTML = `
    <form method="dialog" class="contact-form">
      <div class="dialog-head">
        <div>
          <h3>Trao đổi với đội kinh doanh</h3>
          <p class="muted small">Cho chúng tôi biết bài toán của bạn. Chúng tôi phản hồi trong 1 ngày làm việc.</p>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="Đóng">✕</button>
      </div>
      <div class="grid-2">
        <label>Họ tên<input name="name" required autocomplete="name"></label>
        <label>Đơn vị / công ty<input name="company" autocomplete="organization"></label>
        <label>Email<input name="email" type="email" required autocomplete="email"></label>
        <label>Điện thoại<input name="phone" type="tel" autocomplete="tel"></label>
        <label>Giải pháp quan tâm
          <select name="solution">
            ${SOLUTIONS.map((s) => `<option value="${s.id}">${s.code}. ${s.name}</option>`).join('')}
            <option value="other">Bài toán khác</option>
          </select>
        </label>
        <label>Mức độ
          <select name="tier">${TIERS.map((t) => `<option value="${t.id}">${t.name}</option>`).join('')}</select>
        </label>
      </div>
      <label>Nội dung<textarea name="message" rows="5" placeholder="Bài toán, dữ liệu đang có, quy mô, thời gian mong muốn…"></textarea></label>
      <p class="muted small" data-mode-note></p>
      <div class="row gap-s end">
        <button type="button" class="btn btn-ghost" data-close>Để sau</button>
        <button type="submit" class="btn btn-primary">Gửi yêu cầu</button>
      </div>
    </form>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form');
  dialog.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => dialog.close()));
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });
  form.addEventListener('input', () => saveDraft(Object.fromEntries(new FormData(form))));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    send(Object.fromEntries(new FormData(form)));
  });
  dialog.querySelector('[data-mode-note]').textContent = CONFIG.salesEmail
    ? 'Bấm Gửi sẽ mở ứng dụng email của bạn với nội dung đã điền sẵn.'
    : 'Trang demo không lưu dữ liệu của bạn. Bấm Gửi sẽ sao chép nội dung và mở trang liên hệ chính thức để bạn dán vào.';
}

function compose(d) {
  const s = solutionById(d.solution);
  const subject = `[Demo] ${s ? s.name : 'Bài toán khác'} – ${tierName(d.tier)} – ${d.company || d.name}`;
  const body = [
    `Họ tên: ${d.name}`,
    `Đơn vị: ${d.company || '-'}`,
    `Email: ${d.email}`,
    `Điện thoại: ${d.phone || '-'}`,
    `Giải pháp: ${s ? s.name : 'Bài toán khác'}`,
    `Mức độ quan tâm: ${tierName(d.tier)}`,
    '',
    d.message || '',
    '',
    `Gửi từ: ${location.href}`,
  ].join('\n');
  return { subject, body };
}

async function send(d) {
  const { subject, body } = compose(d);
  if (CONFIG.salesEmail) {
    location.href = `mailto:${CONFIG.salesEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  } else {
    try {
      await navigator.clipboard.writeText(`${subject}\n\n${body}`);
    } catch {
      /* clipboard may be blocked; the text stays visible in the form */
    }
    window.open(CONFIG.contactUrl, '_blank', 'noopener');
  }
  dialog.close();
  const { toast } = await import('./layout.js');
  toast(CONFIG.salesEmail ? 'Đã mở email soạn sẵn.' : 'Đã sao chép nội dung, hãy dán vào form liên hệ vừa mở.', 'ok', 5000);
}

export function openContact({ solution, tier, feature, note } = {}) {
  if (!dialog) build();
  const form = dialog.querySelector('form');
  const f = (k) => form.elements.namedItem(k);
  const draft = readDraft();
  for (const k of ['name', 'company', 'email', 'phone']) if (draft[k] && !f(k).value) f(k).value = draft[k];
  const page = document.body.dataset.solution;
  f('solution').value = solution || page || draft.solution || SOLUTIONS[0].id;
  f('tier').value = tier || 'poc';
  const lines = [];
  if (feature) lines.push(`Tôi quan tâm tính năng: ${feature}.`);
  if (note) lines.push(note);
  if (lines.length) f('message').value = lines.join('\n');
  else if (draft.message && !f('message').value) f('message').value = draft.message;
  dialog.showModal();
  (f('name').value ? f('message') : f('name')).focus();
}
