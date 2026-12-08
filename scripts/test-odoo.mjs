// Node checks for the Odoo + AI demo: amount-in-words, account suggestion, copilot parser.
import assert from 'node:assert/strict';
import { numberToWords, buildBusiness, SAMPLE_INVOICES } from '../src/odoo/data.js';
import { suggestAccount } from '../src/odoo/invoice.js';
import { parse, run, SUGGESTIONS } from '../src/odoo/copilot.js';

assert.equal(numberToWords(1205000), 'Một triệu hai trăm linh năm nghìn đồng');
assert.equal(numberToWords(21), 'Hai mươi mốt đồng');
assert.equal(numberToWords(115), 'Một trăm mười lăm đồng');
assert.equal(numberToWords(1000005), 'Một triệu không trăm linh năm đồng');
assert.equal(numberToWords(2420000), 'Hai triệu bốn trăm hai mươi nghìn đồng');
assert.equal(numberToWords(71500000), 'Bảy mươi mốt triệu năm trăm nghìn đồng');

assert.equal(suggestAccount({ code: '', name: 'Máy tính xách tay kỹ thuật', price: 32500000 }).acc, 2114);
assert.equal(suggestAccount({ code: '', name: 'Máy khoan pin cầm tay', price: 4500000 }).acc, 153);
assert.equal(suggestAccount({ code: 'NET-1G', name: 'x', price: 1 }).acc, 6427);
assert.ok(SAMPLE_INVOICES.length >= 6);

const biz = buildBusiness();
const cases = [
  ['Doanh thu theo tháng năm nay', 'sales', 'month'],
  ['Top 5 khách hàng nợ quá hạn', 'ar', 'customer'],
  ['Sản phẩm nào sắp hết hàng?', 'stock', null],
  ['So sánh doanh thu quý 4 với quý 3 theo kênh', 'compare', 'channel'],
  ['Lợi nhuận gộp theo nhóm hàng 6 tháng gần đây', 'sales', 'cat'],
  ['Công nợ phải trả đến hạn tuần này', 'ap', null],
  ['Doanh thu đèn LED 150W theo khu vực', 'sales', 'region'],
  ['Dự báo doanh thu tháng 12', 'forecast', null],
  ['Doanh thu kênh đại lý tháng 11', 'sales', null],
];
for (const [q, intent, group] of cases) {
  const P = parse(q);
  assert.equal(P.intent, intent, q);
  assert.equal(P.group?.[0] ?? null, group, q);
  const r = run(P, biz);
  assert.ok(r.text && r.odoo, q);
}
assert.equal(parse('Lợi nhuận gộp theo nhóm hàng 6 tháng gần đây').periods.length, 1);
assert.equal(parse('Doanh thu kênh đại lý tháng 11').filters[0].v, 'Đại lý');
assert.equal(parse('Doanh thu đèn LED 150W theo khu vực').filters[0].v, 2);
assert.equal(SUGGESTIONS.length, 8);
console.log('odoo demo checks: ok');
