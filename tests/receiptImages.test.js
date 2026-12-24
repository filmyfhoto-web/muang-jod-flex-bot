import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderReceiptHtml, MAX_BILL_IMAGES } from '../src/routes/receipt.js';
import { listImagesForJobs, setImageHidden } from '../src/services/attachmentService.js';

/* ร้านขอ (23 ธ.ค. 69): "ต้องการให้แสดงรูปที่แนบไปด้วย ใบแจ้งอยู่ฝั่งซ้าย รูปอยู่ฝั่งขวา"
 * หน้าใบแจ้งยอด/ใบเสร็จที่ลูกค้าเปิด โชว์รูปที่แนบกับงานในใบนั้นไว้ข้างใบ */

const bill = {
  bill_number: 'MJ-B-20261223-0003',
  customer_name: 'การ์ดบ้านห้วยตง',
  payment_status: 'pending',
  subtotal: 2100, discount: 0, total: 2100, paid_amount: 500, balance_due: 1600,
  created_at: '2026-12-23T06:48:00Z',
  share_token: 'b'.repeat(32),
  jobs: [{ id: 'j1', job_name: 'งานพิมพ์ / โปสการ์ด / การ์ด', job_date: '2026-12-23', total: 2100 }],
};
const IMG1 = 'https://x.supabase.co/storage/v1/object/sign/job-evidence/u/j1/a.jpg?token=t1';
const IMG2 = 'https://x.supabase.co/storage/v1/object/sign/job-evidence/u/j1/b.png?token=t2';

test('มีรูปแนบ → ใบอยู่ซ้าย (มาก่อนในหน้า) รูปอยู่ขวา (aside ถัดจากใบ) ครบทุกรูป', () => {
  const html = renderReceiptHtml(bill, {}, { images: [{ url: IMG1 }, { url: IMG2 }] });
  const iSheet = html.indexOf('<div class="sheet">');
  const iGallery = html.indexOf('<aside class="gallery"');
  assert.ok(iSheet > 0 && iGallery > iSheet, 'ใบมาก่อน รูปตามหลัง = ซ้ายขวาในแถวเดียวกัน');
  assert.ok(html.includes('class="layout"'));
  assert.ok(html.includes(`src="${IMG1}"`) && html.includes(`src="${IMG2}"`));
  assert.equal((html.match(/<aside class="gallery"/g) || []).length, 1);
  // ตัวเลขของใบยังอยู่ครบ ไม่โดนรูปแทรก
  assert.ok(html.includes('รวมทั้งสิ้น') && html.includes('MJ-B-20261223-0003'));
  // จอแคบรูปลงใต้ใบ (flex-wrap) · พิมพ์ซ่อนรูป
  assert.match(html, /\.layout\{display:flex;flex-wrap:wrap/);
  // พิมพ์ลงกระดาษ: ใบซ้าย รูปย่อขวา (ร้านขอ "เล็ก ๆ") ไม่ซ่อนรูป
  assert.ok(!/@media print\{\.gallery\{display:none\}/.test(html));
  assert.match(html, /@media print\{[^}]*\.layout\{display:flex;flex-wrap:nowrap/);
  assert.match(html, /\.gallery\{flex:0 0 30%/);
  assert.ok(html.includes('<div class="gal" data-n="2">'), 'จัดช่องอัตโนมัติตามจำนวนรูป');
});

test('ไม่เกิน 5 รูป และจัดช่องอัตโนมัติตามจำนวน (ร้านสั่ง 24 ธ.ค. 69: รูปเล็กพอให้เห็นว่างานไหน)', () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ url: `https://ok.example/${i + 1}.jpg` }));
  for (const n of [1, 2, 3, 4, 5]) {
    const html = renderReceiptHtml(bill, {}, { images: mk(n) });
    assert.ok(html.includes(`<div class="gal" data-n="${n}">`), `n=${n}`);
    assert.equal((html.match(/<img src="https:\/\/ok\.example\//g) || []).length, n);
  }
  // 8 รูป → โชว์แค่ 5 รูปแรก (ตามลำดับที่แนบ) ไม่มีรูปที่ 6+
  const html8 = renderReceiptHtml(bill, {}, { images: mk(8) });
  assert.ok(html8.includes('<div class="gal" data-n="5">'));
  assert.ok(html8.includes('ok.example/5.jpg') && !html8.includes('ok.example/6.jpg'));
  assert.equal(MAX_BILL_IMAGES, 5);
  // CSS จัดช่อง: 1 รูปช่องเดียวเล็ก · 2/4 สองคอลัมน์ · 3/5 สามคอลัมน์ (แถวล่างของ 5 อยู่กึ่งกลาง) · ภาพย่อ 3:4
  assert.match(html8, /\.gal\[data-n="1"\]\{grid-template-columns:minmax\(0,150px\)\}/);
  assert.match(html8, /\.gal\[data-n="3"\],\.gal\[data-n="5"\]\{grid-template-columns:repeat\(6,1fr\)\}/);
  assert.match(html8, /aspect-ratio:3\/4/);
  assert.ok(!/@media print\{[^}]*nth-of-type\(n\+3\)/.test(html8), 'พิมพ์ครบทุกรูป (ไม่เกิน 5) ไม่ตัดเหลือ 2 แล้ว');
});

test('ไม่มีรูปแนบ → ไม่มีกล่องรูปเลย หน้าเหมือนเดิม', () => {
  for (const opts of [{}, { images: [] }]) {
    const html = renderReceiptHtml(bill, {}, opts);
    assert.ok(!html.includes('<aside class="gallery"'), JSON.stringify(opts));
    assert.ok(html.includes('<div class="sheet">'));
  }
});

test('รับเฉพาะลิงก์ https — ลิงก์แปลก (javascript:/data:/http) ไม่ถูกใส่เป็นรูป และอักขระพิเศษถูกหนี', () => {
  const html = renderReceiptHtml(bill, {}, { images: [
    { url: 'javascript:alert(1)' }, { url: 'data:image/png;base64,AAAA' }, { url: 'http://insecure/x.jpg' },
    { url: 'https://ok.example/p.jpg?a=1&b="2"' },
  ] });
  assert.ok(!html.includes('javascript:alert'));
  assert.ok(!html.includes('data:image/png'));
  assert.ok(!html.includes('http://insecure'));
  assert.equal((html.match(/<img src=/g) || []).length, 1);
  assert.ok(html.includes('a=1&amp;b=&quot;2&quot;'));
});

// ฐานข้อมูลปลอม: จดว่าถามอะไร แล้วคืนแถวรูป
function fakeClient(rows, { failQuery = false } = {}) {
  const calls = {};
  const chain = {
    select: () => chain,
    in: (col, vals) => { (calls.in = calls.in || []).push([col, vals]); return chain; },
    eq: (col, val) => { (calls.eq = calls.eq || []).push([col, val]); return chain; },
    update: (v) => { calls.update = v; return chain; },
    maybeSingle: async () => ({ data: calls.noRow ? null : { id: 'a1' }, error: null }),
    order: () => chain,
    limit: (n) => { calls.limit = n; return chain; },
    then: (res) => res(failQuery ? { data: null, error: { message: 'boom' } } : { data: rows, error: null }),
  };
  return { calls, client: { from: (t) => { calls.table = t; return chain; }, storage: { from: () => ({ createSignedUrl: async (p) => ({ data: { signedUrl: 'https://signed/' + p } }) }) } } };
}

test('listImagesForJobs: ถามเฉพาะรูป jpg/png ของงานในบิล · เซ็นลิงก์ให้ · ไม่มีงานก็ไม่ยิงฐานข้อมูล', async () => {
  assert.deepEqual(await listImagesForJobs([]), []);
  const f = fakeClient([
    { id: 'a1', job_id: 'j1', file_url: IMG1, file_type: 'image/jpeg' },
    { id: 'a2', job_id: 'j1', file_url: 'u1/j1/c.png', file_type: 'image/png' }, // แถวเก่าเป็น path → เซ็นใหม่
    { id: 'a3', job_id: 'j2', file_url: 'ไม่ใช่รูปของ bucket งาน', file_type: 'image/png' }, // เซ็นไม่ได้ → ข้าม
  ]);
  const got = await listImagesForJobs(['j1', 'j2'], 12, f.client);
  assert.equal(f.calls.table, 'attachments');
  assert.deepEqual(f.calls.in[0], ['job_id', ['j1', 'j2']]);
  assert.deepEqual(f.calls.in[1], ['file_type', ['image/jpeg', 'image/png']]);
  assert.equal(f.calls.limit, 12);
  // รูปที่ร้านกดซ่อนไว้ไม่ขึ้นในใบลูกค้า (24 ธ.ค. 69) — กรองที่ฐานข้อมูลเลย ไม่ใช่ซ่อนด้วย CSS
  assert.deepEqual(f.calls.eq, [['hide_from_customer', false]]);
  assert.deepEqual(got.map((g) => g.id), ['a1', 'a2']);
  assert.equal(got[0].url, IMG1);
  assert.equal(got[1].url, 'https://signed/u1/j1/c.png');
});

test('listImagesForJobs: ฐานข้อมูลล้ม → คืนว่าง ไม่ throw (ใบต้องเปิดได้เสมอ)', async () => {
  const f = fakeClient([], { failQuery: true });
  assert.deepEqual(await listImagesForJobs(['j1'], 12, f.client), []);
});

test('รูปที่บันทึกเป็นรูป (สลิป/A5/A4) ติดรูปงานไปด้วย ไฟล์เล็ก (ร้านสั่ง 24 ธ.ค. 69)', () => {
  const imgs = [1, 2, 3].map((i) => ({ id: `a${i}`, url: `https://ok.example/${i}.jpg` }));
  const html = renderReceiptHtml({ ...bill, share_token: 'tok123' }, {}, { images: imgs });
  // ข้อมูลที่ canvas ใช้ชี้ไปที่เซิร์ฟเวอร์เราเอง (same-origin) ไม่ใช่ storage ตรง ๆ กัน CORS/taint
  assert.ok(html.includes('"photos":["/r/tok123/photo/a1","/r/tok123/photo/a2","/r/tok123/photo/a3"]'));
  assert.ok(!/"photos":\[[^\]]*ok\.example/.test(html), 'ไม่ส่งลิงก์ storage ให้ canvas');
  // วาดภาพย่อลง canvas · มีรูป → JPEG (ไฟล์เล็ก) · ไม่มี → PNG เหมือนเดิม
  assert.match(html, /L\.photos/);
  assert.match(html, /toDataURL\('image\/jpeg', 0\.86\)/);
  assert.match(html, /toDataURL\('image\/png'\)/);
  // A5/A4: ปุ่มบันทึกเป็นรูปสัดส่วนกระดาษ (ซ่อนตอนเป็นสลิป)
  assert.ok(html.includes('id="make-paper" hidden'));
  assert.match(html, /Math\.round\(W \* 1\.4142\)/);
  // ไม่มีรูป → photos ว่าง ไม่ทำให้ใบเปลี่ยน
  assert.ok(renderReceiptHtml({ ...bill, share_token: 'tok123' }, {}, { images: [] }).includes('"photos":[]'));
});

test('setImageHidden: สลับ hide_from_customer เฉพาะแถวของงานนั้น · ไม่เจอแถว → false', async () => {
  const f = fakeClient([]);
  assert.equal(await setImageHidden('j1', 'a1', true, f.client), true);
  assert.deepEqual(f.calls.update, { hide_from_customer: true });
  assert.deepEqual(f.calls.eq, [['job_id', 'j1'], ['id', 'a1']]);
  const g = fakeClient([]);
  g.calls.noRow = true;
  assert.equal(await setImageHidden('j1', 'zz', false, g.client), false);
  assert.deepEqual(g.calls.update, { hide_from_customer: false });
});
