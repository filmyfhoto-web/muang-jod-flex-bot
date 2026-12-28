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
