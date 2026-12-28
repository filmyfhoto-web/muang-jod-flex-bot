import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/* ร้านขอ 28 ธ.ค. 69: "เพิ่มการสร้างใบเสร็จด้วย ... ใบเสร็จก็ไปรวมในงานด้วยแต่เป็นการรับเงินแล้ว"
 * และ "ครั้งแรกที่เปิด ขอให้เป็นหน้ารวมแอพแสดงครั้งแรกเสมอ" */
const read = (p) => readFileSync(new URL(`../public/liff/${p}`, import.meta.url), 'utf8');

test('หน้าออกใบเสร็จ: บันทึกเป็นงานจ่ายครบ → ส่งมอบ → ใบเสร็จตัวเดิม · กันบันทึกซ้ำด้วยรหัส', () => {
  const html = read('receipt/index.html');
  assert.ok(html.includes("api('/jobs', { method: 'POST'"));
  assert.ok(html.includes('paidAmount: sum'), 'ยอดจ่ายต้องเท่ายอดรวม (รับเงินแล้ว)');
  assert.ok(html.includes('customerTotal: sum'));
  assert.ok(html.includes('clientRef: ref'));
  assert.ok(html.includes("state: 'done'"));
  assert.ok(html.includes('/receipt'), 'ใช้ปลายทางใบเสร็จเดิมของงาน');
  assert.ok(html.includes('mj-receipt-seed'), 'รับรายการต่อจากหน้าเสนอราคา');
  assert.ok(html.includes('job.job_number'), 'โชว์เลขงานที่รันให้หลังบันทึก');
});

test('หน้ารวมมีแผ่นใบเสร็จ · หน้าเสนอราคามีปุ่มส่งต่อ', () => {
  assert.ok(read('home/index.html').includes('href="/app/receipt/"'));
  const offer = read('offer/index.html');
  assert.ok(offer.includes('id="o-torcpt"') && offer.includes("'/app/receipt/'"));
});

test('เปิดแอปครั้งแรก = หน้ารวมแอปเสมอ (start_url และทางเข้าเปล่า /app)', () => {
  assert.equal(JSON.parse(read('manifest.webmanifest')).start_url, '/app/home/');
  const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.ok(server.includes("'': 'home/'"));
});

/* ── 28 ธ.ค. 69: สีแยกหมวดงานในตาราง + สรุปรายเดือน + ใบเสร็จจากงานที่มีอยู่ ── */
import { buildMonthByGroup } from '../src/utils/ledger.js';
import { gameJob } from '../src/utils/gameBridge.js';

test('gameJob ส่งหมวดงาน (cat) ให้ตารางลงสี: ตรายาง/ไวนิล/สติ๊กเกอร์', () => {
  const mk = (category, name) => gameJob({ id: 'a', job_number: 'MJ-X-0001', job_name: name, category, items: [{ item_name: name, quantity: 1 }] });
  assert.equal(mk('stamp', 'ตรายางหมึกในตัว').cat, 'stamp');
  assert.equal(mk('sign', 'ป้ายไวนิล 1x2').cat, 'sign');
  assert.equal(mk('sticker', 'สติ๊กเกอร์ PVC').cat, 'sticker');
  assert.ok(gameJob({ id: 'b', job_name: 'ตรายางอันละ', items: [{ item_name: 'ตรายาง', quantity: 1 }] }).cat, 'ไม่ระบุหมวด → เดาจากรายการ ไม่ว่าง');
  const sheet = read('sheet/index.html');
  for (const id of ['stamp', 'sign', 'sticker']) assert.ok(sheet.includes(`tr[data-cat="${id}"]`), id);
  assert.ok(sheet.includes('data-cat="${esc(j.cat'), 'แถวต้องใส่ data-cat');
  assert.ok(sheet.includes('id="legend"') && sheet.includes('/app/report/'));
});

test('สรุปรายเดือน: นับตามเดือนที่รับงาน แยกหมวด · ยอดรับ/ค้างรวมกันเท่ายอดงาน · ข้ามงานที่ยกเลิก', () => {
  const jobs = [
    { id: '1', job_number: 'MJ-STP-0001', job_name: 'ตรายาง', category: 'stamp', job_date: '2026-12-03', total: 300, paid_amount: 300, status: 'active', payment_status: 'paid' },
    { id: '2', job_number: 'MJ-SGN-0001', job_name: 'ไวนิล', category: 'sign', job_date: '2026-12-10', total: 1000, paid_amount: 400, status: 'active', payment_status: 'partial' },
    { id: '3', job_number: 'MJ-SGN-0002', job_name: 'ไวนิล 2', category: 'sign', job_date: '2026-12-11', total: 500, paid_amount: 0, status: 'cancelled' },
    { id: '4', job_number: 'MJ-STK-0001', job_name: 'สติ๊กเกอร์', category: 'sticker', job_date: '2026-11-30', total: 250, paid_amount: 250, status: 'active', payment_status: 'paid' },
  ];
  const r = buildMonthByGroup(jobs, '2026-12');
  assert.equal(r.jobCount, 2);
  assert.equal(r.total, 1300);
  assert.equal(r.total, r.paid + r.owed, 'รับ + ค้าง = ยอดงาน');
  assert.deepEqual(r.groups.map((g) => g.id), ['sign', 'stamp'], 'หมวดยอดสูงสุดขึ้นก่อน');
  assert.deepEqual(r.months, ['2026-12', '2026-11']);
  assert.equal(buildMonthByGroup(jobs, '2026-11').jobCount, 1);
  assert.equal(buildMonthByGroup(jobs, 'bad').jobCount, 0);
});

test('หน้าสรุปรายเดือน + ใบเสร็จจากงานที่มีอยู่ + แผ่นในหน้ารวม', () => {
  const rep = read('report/index.html');
  assert.ok(rep.includes("'/report/month?month='"));
  assert.ok(read('home/index.html').includes('href="/app/report/"'));
  const rc = read('receipt/index.html');
  assert.ok(rc.includes("api('/game/jobs')") && rc.includes('/receipt`, { method: \'POST\' }'));
});

test('ใบเสร็จ/ใบแจ้งยอดโชว์เลขงานใต้ชื่องาน (เลขงานตอนออกใบเสร็จ) · งานเก่าไม่มีเลขขึ้นแค่วันที่', async () => {
  const { renderReceiptHtml, receiptData } = await import('../src/routes/receipt.js');
  const bill = { bill_number: 'MJ-B-1', payment_status: 'paid', total: 537, paid_amount: 537, balance_due: 0, created_at: '2026-12-28T06:00:00Z', share_token: 'a'.repeat(32),
    jobs: [{ job_name: 'ตรายาง', job_number: 'MJ-STP-0007', job_date: '2026-12-25', total: 537, items: [] }, { job_name: 'งานเก่า', job_date: '2026-12-01', total: 0, items: [] }] };
  const html = renderReceiptHtml(bill, {}, {});
  assert.ok(html.includes('เลขงาน MJ-STP-0007'));
  const rows = receiptData(bill, {}).rows;
  assert.ok(rows[0].date.startsWith('เลขงาน MJ-STP-0007 · '));
  assert.ok(!rows[1].date.includes('เลขงาน'));
});

test('ยอดเงินเป็นตัวอักษรไทย', async () => {
  const { bahtText } = await import('../src/utils/currency.js');
  assert.equal(bahtText(537), 'ห้าร้อยสามสิบเจ็ดบาทถ้วน');
  assert.equal(bahtText(21), 'ยี่สิบเอ็ดบาทถ้วน');
  assert.equal(bahtText(11), 'สิบเอ็ดบาทถ้วน');
  assert.equal(bahtText(1250.5), 'หนึ่งพันสองร้อยห้าสิบบาทห้าสิบสตางค์');
  assert.equal(bahtText(2500000), 'สองล้านห้าแสนบาทถ้วน');
});

test('ใบเสร็จสีกรม + โลโก้ร้าน · ไม่มีน้องหมาม่วง/ชื่อผู้ช่วยบนใบลูกค้า · สองแบบสลับได้', async () => {
  const { renderReceiptHtml, receiptData } = await import('../src/routes/receipt.js');
  const bill = { bill_number: 'MJ-B-1', payment_status: 'paid', total: 537, paid_amount: 537, balance_due: 0, created_at: '2026-12-28T06:00:00Z', share_token: 'a'.repeat(32), jobs: [{ job_name: 'ตรายาง', job_date: '2026-12-25', total: 537, items: [] }] };
  const named = renderReceiptHtml(bill, { shop_name: 'ร้านทดสอบ', receipt_style: 'formal' }, {});
  assert.ok(named.includes('data-eff="formal"') && named.includes('data-style="formal"'));
  assert.ok(named.includes(`/r/${'a'.repeat(32)}/logo`), 'มีโลโก้ (ตั้งต้นหรือที่ร้านอัป) ผ่านเซิร์ฟเวอร์เรา');
  assert.ok(named.includes('(ห้าร้อยสามสิบเจ็ดบาทถ้วน)') && named.includes('class="stamp"') && named.includes('class="sig"'));
  assert.ok(!/7c3aed|5b21b6|💜|🐾/i.test(named), 'ไม่มีสีม่วง/อีโมจิม่วงบนใบ');
  const blank = renderReceiptHtml(bill, {}, {});
  assert.ok(!blank.includes('ม่วงจดให้') && !blank.includes('class="who"'), 'ไม่มีชื่อร้านก็ไม่ขึ้นชื่อผู้ช่วยในระบบจด');
  assert.ok(blank.includes('data-style="auto"') && blank.includes('data-eff="card"'));
  assert.ok(renderReceiptHtml(bill, { receipt_style: 'card' }, { style: 'formal' }).includes('data-eff="formal"'), '?s= ทับค่าที่ตั้งไว้');
  assert.equal(receiptData(bill, {}).logo, `/r/${'a'.repeat(32)}/logo`);
  assert.ok(renderReceiptHtml(bill, {}, { shopView: true }).includes('id="stbar"'), 'ร้านสลับแบบได้เอง');
  assert.ok(!renderReceiptHtml(bill, {}, {}).includes('id="stbar"'), 'ลูกค้าไม่เห็นปุ่มสลับ');
});

test('หน้าข้อมูลร้าน /app/shop + โลโก้ตั้งต้น + แผ่นหน้ารวม', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const html = readFileSync(new URL('../public/liff/shop/index.html', import.meta.url), 'utf8');
  for (const k of ['/shop/logo', 'receipt_style', 'f-name', 'f-address', 'f-tax', 'logo-file']) assert.ok(html.includes(k), k);
  assert.ok(existsSync(new URL('../public/brand/shop-logo.png', import.meta.url)));
  assert.ok(readFileSync(new URL('../public/liff/home/index.html', import.meta.url), 'utf8').includes('/app/shop/'));
});

test('saveShopProfile: receipt_style รับเฉพาะ auto/formal/card', async () => {
  const { saveShopProfile } = await import('../src/services/shopService.js');
  const seen = [];
  const client = { from: () => ({ upsert: (row) => { seen.push(row); return { select: () => ({ single: async () => ({ data: row, error: null }) }) }; } }) };
  await saveShopProfile('u1', { receipt_style: 'formal' }, client);
  await saveShopProfile('u1', { receipt_style: 'rainbow' }, client);
  assert.equal(seen[0].receipt_style, 'formal');
  assert.equal(seen[1].receipt_style, 'auto');
});
