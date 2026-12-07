// Rule-based question parser for the demo. It understands a fixed set of Vietnamese and
// English patterns; the PoC replaces it with an LLM that writes the same query structure.
import { CATEGORIES, measureOf } from './extract.js';

export const normalize = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[?!.,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const CATEGORY_PATTERNS = [
  ['window', /\b(cua so|windows?)\b/],
  ['door', /\b(cua di|cua ra vao|cua chinh|cua thoat hiem|doors?|entrance)\b/],
  ['wall', /\b(tuong|vach|walls?|partitions?)\b/],
  ['column', /\b(cot|columns?)\b/],
  ['beam', /\b(dam(?! bao)|beams?)\b/],
  ['slab', /\b(san(?! xuat)|slabs?|mai|roofs?)\b/],
  ['space', /\b(phong|rooms?|spaces?|khong gian|hanh lang|corridors?|offices?|van phong)\b/],
  ['stair', /\b(cau thang|stairs?)\b/],
  ['railing', /\b(lan can|railings?)\b/],
  ['furniture', /\b(noi that|furniture)\b/],
];
const ALL_WORDS = /\b(cau kien|doi tuong|elements?|objects?|tat ca|everything|items?)\b/;

const UNIT = { mm: 0.001, cm: 0.01, m: 1, m2: 1, m3: 1 };
const MEASURE_WORDS = [
  ['area', /(dien tich|area|m2|met vuong|square)/],
  ['volume', /(the tich|khoi luong be tong|khoi luong|volume|m3|met khoi|be tong|concrete)/],
  ['length', /(chieu dai|tong dai|length|met dai|bao nhieu met)/],
];

const NAME_HINTS = [
  [/(phong hop|meeting)/, 'meeting', { vi: 'phòng họp', en: 'meeting' }],
  [/(phong may chu|server)/, 'server', { vi: 'phòng máy chủ', en: 'server room' }],
  [/(van phong|office)/, 'office', { vi: 'văn phòng', en: 'office' }],
  [/(hanh lang|corridor)/, 'corridor', { vi: 'hành lang', en: 'corridor' }],
  [/(cua chinh|main entrance|entrance)/, 'entrance', { vi: 'cửa chính', en: 'entrance' }],
];

const truthy = (v) => v === true || v === 'T' || v === 'true' || v === 1;
const isVietnamese = (raw) => /[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i.test(raw) ||
  /\b(bao nhieu|tang|tong|liet ke|phong|tuong|cua|cot|san)\b/.test(normalize(raw));

export function parseQuestion(raw, model) {
  const q = normalize(raw);
  const lang = isVietnamese(raw) ? 'vi' : 'en';
  const chips = [];
  const filters = [];
  // "phòng cháy" is about fire safety, not rooms
  let text = ` ${q} `.replace(/phong (chong )?chay/g, 'chong chay');

  // ----- intent / measure -----
  let measure = null;
  for (const [m, re] of MEASURE_WORDS) if (re.test(text)) { measure = m; break; }
  let intent = 'count';
  if (/(trung binh|average|avg)/.test(text) && measure) intent = 'avg';
  else if (measure && /(tong|total|sum|bao nhieu|how much|tinh|calculate|boc)/.test(text)) intent = 'sum';
  else if (measure && !/(bao nhieu|how many|so luong|dem|count|co may)/.test(text)) intent = 'sum';
  if (/(liet ke|danh sach|\blist\b|\bshow\b|hien thi|cho xem|which|nhung .* nao|la gi|what are)/.test(text) && intent === 'count') intent = 'list';
  let groupBy = null;
  if (/(theo tang|moi tang|tung tang|cac tang|by (level|storey|floor)|per (level|storey|floor)|each (level|floor))/.test(text)) groupBy = 'storey';
  else if (/(theo loai|tung loai|by type|per type|by category)/.test(text)) groupBy = 'category';
  else if (/(thi cong chua|xong chua|trang thai|tien do|\bstatus\b|progress of)/.test(text)) groupBy = 'status';

  // ----- storeys -----
  let storeyIds = null;
  const storeys = model.storeys;
  const byNumber = (n) => storeys.find((s) => s.number === n);
  const range = text.match(/(?:tu\s*)?(?:tang|level|floor|lau)\s*(\d+)\s*(?:den|toi|-|to|through)\s*(?:tang|level|floor|lau)?\s*(\d+)/);
  const single = [...text.matchAll(/(?:tang|level|floor|lau)\s*(?:so\s*)?(\d+)/g)].map((m) => Number(m[1]));
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    const list = storeys.filter((s) => s.number >= Math.min(a, b) && s.number <= Math.max(a, b));
    if (list.length) {
      storeyIds = list.map((s) => s.id);
      chips.push(lang === 'vi' ? `Tầng ${a}–${b}` : `Levels ${a}–${b}`);
    }
  } else if (single.length) {
    const list = single.map(byNumber).filter(Boolean);
    if (list.length) {
      storeyIds = list.map((s) => s.id);
      chips.push(list.map((s) => `${lang === 'vi' ? 'Tầng' : 'Level'} ${s.number} (${s.name})`).join(', '));
    } else {
      return { ok: false, lang, reason: 'storey', missing: single[0] };
    }
  } else if (/(tang tret|ground floor|tang mot)/.test(text)) {
    const s = byNumber(1);
    if (s) { storeyIds = [s.id]; chips.push(`${lang === 'vi' ? 'Tầng' : 'Level'} 1 (${s.name})`); }
  } else if (/(tang ham|basement|ham)/.test(text)) {
    const n = Number((text.match(/(?:tang ham|basement|ham)\s*(\d+)/) || [])[1] || 1);
    const s = byNumber(-n);
    if (s) { storeyIds = [s.id]; chips.push(`${lang === 'vi' ? 'Hầm' : 'Basement'} ${n}`); }
    else return { ok: false, lang, reason: 'basement' };
  } else if (/\b(mai|roof)\b/.test(text)) {
    const roof = storeys.find((s) => s.isRoof);
    if (roof) { storeyIds = [roof.id]; chips.push(roof.name); }
  }

  // ----- categories -----
  const categories = new Set();
  for (const [cat, re] of CATEGORY_PATTERNS) if (re.test(text)) categories.add(cat);
  // "cửa" alone (not "cửa sổ") means doors
  if (/\bcua\b/.test(text.replace(/cua so/g, ''))) categories.add('door');
  if (/\b(mai|roofs?)\b/.test(text) && categories.has('slab') && !/(san|slab)/.test(text)) {
    filters.push({ label: lang === 'vi' ? 'Sàn mái' : 'Roof slab', test: (e) => e.ifcType === 'IFCROOF' || /roof/i.test(e.attrs.PredefinedType) || /roof|mái/i.test(e.name) });
  }
  if (ALL_WORDS.test(text)) categories.clear();

  // ----- property filters -----
  if (/(khong chong chay|khong co chong chay|khong co fire|non.?fire|without fire)/.test(text)) {
    filters.push({ label: lang === 'vi' ? 'Không có cấp chống cháy' : 'No fire rating', test: (e) => !e.flat.firerating });
  } else {
    const rating = text.match(/\b(r?ei|r)\s?(\d{2,3})\b/);
    if (rating) {
      const want = `${rating[1]}${rating[2]}`.toUpperCase();
      filters.push({ label: `${lang === 'vi' ? 'Chống cháy' : 'Fire rating'} ${want}`, test: (e) => String(e.flat.firerating || '').toUpperCase().replace(/\s/g, '') === want });
    } else if (/(chong chay|fire.?rat|fire|chiu lua|ngan chay)/.test(text)) {
      filters.push({ label: lang === 'vi' ? 'Có cấp chống cháy' : 'Has fire rating', test: (e) => !!e.flat.firerating });
    }
  }
  if (/(khong chiu luc|non.?load|not load)/.test(text)) {
    filters.push({ label: lang === 'vi' ? 'Không chịu lực' : 'Non load-bearing', test: (e) => !truthy(e.flat.loadbearing) });
  } else if (/(chiu luc|load.?bearing|ket cau)/.test(text)) {
    filters.push({ label: lang === 'vi' ? 'Chịu lực' : 'Load-bearing', test: (e) => truthy(e.flat.loadbearing) });
  }
  if (/(tuong trong|ben trong|noi bo|internal|interior|vach ngan|partition)/.test(text)) {
    filters.push({ label: lang === 'vi' ? 'Bên trong' : 'Internal', test: (e) => !truthy(e.flat.isexternal) });
  } else if (/(ngoai|external|exterior|bao che|mat dung|facade)/.test(text)) {
    filters.push({ label: lang === 'vi' ? 'Ngoài nhà' : 'External', test: (e) => truthy(e.flat.isexternal) });
  }
  const STATUS = [
    [/(dang thi cong|in progress|ongoing)/, 'in progress', { vi: 'Đang thi công', en: 'In progress' }],
    [/(hoan thanh|da xong|completed|\bdone\b|finished)/, 'completed', { vi: 'Đã hoàn thành', en: 'Completed' }],
    [/(chua thi cong|ke hoach|planned|chua lam|not started)/, 'planned', { vi: 'Chưa thi công', en: 'Planned' }],
  ];
  for (const [re, want, label] of STATUS) {
    if (groupBy !== 'status' && re.test(text)) {
      filters.push({ label: label[lang], test: (e) => String(e.flat.status || '').toLowerCase() === want });
      break;
    }
  }
  for (const [re, needle, label] of NAME_HINTS) {
    if (re.test(text)) {
      filters.push({ label: `${lang === 'vi' ? 'Tên chứa' : 'Name contains'} “${label[lang]}”`, test: (e) => `${e.name} ${e.longName} ${e.flat.category || ''}`.toLowerCase().includes(needle) });
      if (needle === 'entrance') categories.add('door');
      else if (needle !== 'entrance' && !categories.size) categories.add('space');
    }
  }
  const quoted = raw.match(/["“']([^"”']{2,})["”']/);
  if (quoted) {
    const needle = quoted[1].toLowerCase();
    filters.push({ label: `${lang === 'vi' ? 'Tên chứa' : 'Name contains'} “${quoted[1]}”`, test: (e) => `${e.name} ${e.longName}`.toLowerCase().includes(needle) });
  }
  const num = text.match(/(rong|width|cao|height|dai|length|dien tich|area)\s*(?:la|is)?\s*(lon hon|nho hon|tren|duoi|hon|it nhat|toi thieu|toi da|greater than|less than|more than|over|under|at least|>=|<=|>|<)\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m2|m)?/);
  if (num) {
    const kind = { rong: 'width', width: 'width', cao: 'height', height: 'height', dai: 'length', length: 'length', 'dien tich': 'area', area: 'area' }[num[1]];
    const op = /(nho hon|duoi|toi da|less than|under|<=|<)/.test(num[2]) ? '<' : '>';
    const v = parseFloat(num[3].replace(',', '.')) * (UNIT[num[4]] ?? 1);
    filters.push({ label: `${{ width: lang === 'vi' ? 'rộng' : 'width', height: lang === 'vi' ? 'cao' : 'height', length: lang === 'vi' ? 'dài' : 'length', area: lang === 'vi' ? 'diện tích' : 'area' }[kind]} ${op} ${v} ${kind === 'area' ? 'm²' : 'm'}`, test: (e) => { const m = measureOf(e, kind); return m !== null && (op === '<' ? m < v : m > v); } });
  }

  if (!categories.size && !filters.length && !storeyIds) return { ok: false, lang, reason: 'unknown' };
  if (!categories.size && !filters.length && storeyIds && !ALL_WORDS.test(text)) {
    // "tầng 3 có gì" → everything on that storey, grouped by type
    groupBy = groupBy || 'category';
  }

  const catList = [...categories];
  if (catList.length) chips.unshift(catList.map((c) => CATEGORIES[c][lang]).join(' + '));
  else chips.unshift(lang === 'vi' ? 'Mọi cấu kiện' : 'All elements');
  filters.forEach((f) => chips.push(f.label));
  if (measure) chips.push(`${intent === 'avg' ? (lang === 'vi' ? 'Trung bình' : 'Average') : lang === 'vi' ? 'Tổng' : 'Sum'} ${{ area: 'm²', volume: 'm³', length: 'm' }[measure]}`);
  if (groupBy) chips.push({ storey: lang === 'vi' ? 'Theo tầng' : 'By level', category: lang === 'vi' ? 'Theo loại' : 'By type', status: lang === 'vi' ? 'Theo trạng thái thi công' : 'By construction status' }[groupBy]);

  return { ok: true, lang, intent, measure, categories: catList, storeyIds, filters, groupBy, chips };
}

const UNIT_LABEL = { area: 'm²', volume: 'm³', length: 'm' };
const f1 = (n, lang) => n.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', { maximumFractionDigits: 1, minimumFractionDigits: n % 1 ? 1 : 0 });

export function runQuery(p, model) {
  const storeyName = (id) => model.storeys.find((s) => s.id === id)?.name ?? '—';
  const storeyOrder = (id) => model.storeys.findIndex((s) => s.id === id);
  let rows = [...model.elements.values()];
  if (p.categories.length) rows = rows.filter((e) => p.categories.includes(e.category));
  else rows = rows.filter((e) => e.category !== 'space' || p.filters.some((f) => /Tên|Name/.test(f.label)));
  if (p.storeyIds) rows = rows.filter((e) => p.storeyIds.includes(e.storeyId));
  for (const f of p.filters) rows = rows.filter(f.test);
  rows.sort((a, b) => storeyOrder(a.storeyId) - storeyOrder(b.storeyId) || a.name.localeCompare(b.name, 'en', { numeric: true }));

  const vi = p.lang === 'vi';
  const what = p.categories.length ? p.categories.map((c) => CATEGORIES[c][p.lang]).join(vi ? ' và ' : ' and ') : vi ? 'cấu kiện' : 'elements';
  const where = p.storeyIds ? (vi ? ` ở ${p.storeyIds.map(storeyName).join(', ')}` : ` on ${p.storeyIds.map(storeyName).join(', ')}`) : '';
  const extra = p.filters.length ? ` (${p.filters.map((f) => f.label).join(', ')})` : '';
  const total = (arr) => arr.reduce((s, e) => s + (measureOf(e, p.measure) ?? 0), 0);
  const missing = p.measure ? rows.filter((e) => measureOf(e, p.measure) === null).length : 0;

  let answer;
  let table;
  if (p.groupBy) {
    const STATUS_LABEL = { completed: vi ? 'Đã hoàn thành' : 'Completed', 'in progress': vi ? 'Đang thi công' : 'In progress', planned: vi ? 'Chưa thi công' : 'Planned' };
    const key = { storey: (e) => e.storeyId, category: (e) => e.category, status: (e) => String(e.flat.status || '').toLowerCase() }[p.groupBy];
    const label = { storey: storeyName, category: (c) => CATEGORIES[c][p.lang], status: (k) => STATUS_LABEL[k] || k || (vi ? 'Chưa có dữ liệu' : 'No data') }[p.groupBy];
    const groups = new Map();
    for (const e of rows) {
      const k = key(e);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    }
    const ordered = [...groups.entries()].sort((a, b) => (p.groupBy === 'storey' ? storeyOrder(a[0]) - storeyOrder(b[0]) : b[1].length - a[1].length));
    table = {
      columns: [{ storey: vi ? 'Tầng' : 'Level', category: vi ? 'Loại' : 'Type', status: vi ? 'Trạng thái' : 'Status' }[p.groupBy], vi ? 'Số lượng' : 'Count', ...(p.measure ? [`${vi ? 'Tổng' : 'Total'} (${UNIT_LABEL[p.measure]})`] : [])],
      numeric: [false, true, true],
      rows: ordered.map(([k, arr]) => [label(k), arr.length, ...(p.measure ? [f1(total(arr), p.lang)] : [])]),
      groupIds: ordered.map(([, arr]) => arr.map((e) => e.id)),
    };
    answer = vi
      ? `${rows.length} ${what}${where}${extra}, chia theo ${{ storey: 'tầng', category: 'loại', status: 'trạng thái thi công' }[p.groupBy]}${p.measure ? `, tổng ${f1(total(rows), p.lang)} ${UNIT_LABEL[p.measure]}` : ''}.`
      : `${rows.length} ${what}${where}${extra}, grouped by ${{ storey: 'level', category: 'type', status: 'construction status' }[p.groupBy]}${p.measure ? `, total ${f1(total(rows), p.lang)} ${UNIT_LABEL[p.measure]}` : ''}.`;
  } else {
    const showMeasure = p.measure || null;
    table = {
      columns: [vi ? 'Tên' : 'Name', vi ? 'Loại' : 'Type', vi ? 'Tầng' : 'Level', ...(showMeasure ? [UNIT_LABEL[showMeasure]] : [])],
      numeric: [false, false, false, true],
      rows: rows.slice(0, 300).map((e) => [e.longName || e.name, e.ifcType.replace(/^IFC/, ''), storeyName(e.storeyId), ...(showMeasure ? [measureOf(e, showMeasure) === null ? '–' : f1(measureOf(e, showMeasure), p.lang)] : [])]),
      rowIds: rows.slice(0, 300).map((e) => e.id),
    };
    if (p.intent === 'sum' || p.intent === 'avg') {
      const t = total(rows);
      const v = p.intent === 'avg' ? (rows.length ? t / rows.length : 0) : t;
      answer = vi
        ? `${p.intent === 'avg' ? 'Trung bình' : 'Tổng'} ${{ area: 'diện tích', volume: 'thể tích', length: 'chiều dài' }[p.measure]} của ${rows.length} ${what}${where}${extra}: **${f1(v, p.lang)} ${UNIT_LABEL[p.measure]}**.`
        : `${p.intent === 'avg' ? 'Average' : 'Total'} ${p.measure} of ${rows.length} ${what}${where}${extra}: **${f1(v, p.lang)} ${UNIT_LABEL[p.measure]}**.`;
    } else if (p.intent === 'list') {
      answer = vi ? `Tìm thấy **${rows.length}** ${what}${where}${extra}.` : `Found **${rows.length}** ${what}${where}${extra}.`;
    } else {
      answer = vi ? `Có **${rows.length}** ${what}${where}${extra}.` : `There are **${rows.length}** ${what}${where}${extra}.`;
    }
  }
  if (missing) answer += vi ? ` ${missing} cấu kiện không có số liệu ${UNIT_LABEL[p.measure]} trong mô hình nên không được cộng.` : ` ${missing} elements have no ${p.measure} quantity in the model and were skipped.`;
  return { rows, ids: rows.map((e) => e.id), answer, table };
}

export const SUGGESTIONS = [
  'Tầng 3 có bao nhiêu cửa chống cháy?',
  'Tổng diện tích tường ngoài theo tầng',
  'Liệt kê các phòng họp',
  'Khối lượng bê tông sàn từ tầng 1 đến tầng 3',
  'Cột chịu lực tầng 4 đã thi công chưa?',
  'Cửa đi rộng hơn 1m',
  'How many windows on level 2?',
  'Tầng 5 có những gì?',
];
