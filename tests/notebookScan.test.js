import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import { createApiRouter } from '../src/routes/api.js';
import { normalizeNotebookPage, normalizePageDate, readNotebookPage, MAX_NOTEBOOK_ROWS } from '../src/services/notebookScan.js';

process.env.LIFF_ID = '1234567890-abcdefgh';

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// สมุดจดงาน (24 ธ.ค. 69): ตัวอ่านทำได้แค่ "ร่าง" — เทสต์พวกนี้ล็อกว่าไม่เชื่อผลดิบ และไม่แตะฐานข้อมูล

test('วันที่ในหน้าสมุด: ค.ศ. เท่านั้น — พ.ศ. ถูกลบ 543 ค่าเพี้ยนเป็น null', () => {
  assert.equal(normalizePageDate('2026-12-24'), '2026-12-24');
  assert.equal(normalizePageDate('2569-12-24'), '2026-12-24');
  assert.equal(normalizePageDate('2026-13-40'), null);
  assert.equal(normalizePageDate('วันนี้'), null);
  assert.equal(normalizePageDate(null), null);
});

test('ร่างจากตัวอ่าน: แถวว่างถูกข้าม เงินเป็นตัวเลข ธงจำนวน×ราคาไม่ตรง และยอดท้ายหน้าเทียบกับผลบวกแถว', () => {
  const page = normalizeNotebookPage({
    pageDate: '2569-12-24',
    rows: [
      { no: 1, customerName: 'ครูสมศรี', organization: 'รร.บ้านดอน', jobDetail: 'ป้ายไวนิล', quantity: '2', unitPrice: '500', total: '1,000', paidAmount: 300, payMethod: 'cash', onAccount: false, pickedUp: true, project: 'กีฬาสี' },
      { no: 2 }, // ไม่ได้เขียนอะไร
      { no: 3, customerName: 'ร้านเอ', jobDetail: 'สติ๊กเกอร์', quantity: 10, unitPrice: 20, total: 250, onAccount: true, unsure: true },
      { no: 4, customerName: 'x', payMethod: 'bitcoin', onAccount: 'yes' }, // ค่าแปลกไม่ถูกเชื่อ
    ],
    footer: { total: 1250, cash: 300, transfer: null, owed: 950 },
  });
  assert.equal(page.pageDate, '2026-12-24');
  assert.deepEqual(page.rows.map((r) => r.no), [1, 3, 4]);
  assert.equal(page.rows[0].total, 1000);
  assert.equal(page.rows[0].mathMismatch, false);
  assert.equal(page.rows[1].mathMismatch, true, '10×20=200 แต่เขียน 250');
  assert.equal(page.rows[1].onAccount, true);
  assert.equal(page.rows[1].unsure, true);
  assert.equal(page.rows[2].payMethod, null);
  assert.equal(page.rows[2].onAccount, false, 'ต้องเป็น true จริงเท่านั้น');
  assert.deepEqual(page.footerCheck, { written: 1250, summed: 1250, match: true });
});

test('ยอดรวมท้ายหน้าไม่ตรงผลบวกแถว → match=false (มีแถวอ่านผิด/ตกหล่น)', () => {
  const page = normalizeNotebookPage({
    rows: [{ customerName: 'a', jobDetail: 'b', total: 100 }],
    footer: { total: 900 },
  });
  assert.equal(page.footerCheck.match, false);
});

test('จำกัดจำนวนแถวต่อหน้า และไม่พังเมื่อผลดิบเป็นขยะ', () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ customerName: 'c' + i, total: 1 }));
  assert.equal(normalizeNotebookPage({ rows: many }).rows.length, MAX_NOTEBOOK_ROWS);
  assert.deepEqual(normalizeNotebookPage(null).rows, []);
  assert.deepEqual(normalizeNotebookPage({ rows: 'x' }).rows, []);
});

test('readNotebookPage: ชนิดไฟล์ผิด/ตัวอ่านไม่ตอบ/ตัวอ่านพัง → error ไม่ throw', async () => {
  const buf = Buffer.from('x');
  assert.deepEqual(await readNotebookPage(buf, 'image/gif'), { error: 'unsupported' });
  const prep = async (b, m) => ({ buffer: b, mimeType: m });
  assert.deepEqual(await readNotebookPage(buf, 'image/png', { prepareForVision: prep, extract: async () => null }), { error: 'unavailable' });
  assert.deepEqual(await readNotebookPage(buf, 'image/png', { prepareForVision: prep, extract: async () => { throw new Error('boom'); } }), { error: 'unreadable' });
  assert.deepEqual(await readNotebookPage(buf, 'image/png', { prepareForVision: async () => null, extract: async () => ({}) }), { error: 'too_big' });
  const ok = await readNotebookPage(buf, 'image/png', { prepareForVision: prep, extract: async () => ({ rows: [{ customerName: 'a', total: 5 }] }) });
  assert.equal(ok.page.rows[0].total, 5);
});

async function serve(deps) {
  const app = express();
  app.use('/api', createApiRouter({
    verify: async () => ({ userId: 'U-line' }),
    resolveProfile: async () => ({ id: 'user-1', line_user_id: 'U-line' }),
    ...deps,
  }));
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const post = async (body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/notebook/scan`, {
      method: 'POST',
      headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  return { post, close: () => new Promise((r) => server.close(r)) };
}

test('POST /api/notebook/scan: ส่งรูปได้ร่างกลับ · ค่า AI ถูกบันทึก · ไม่สร้างงานเอง', async () => {
  const usage = [];
  const created = [];
  const s = await serve({
    createJob: async (...a) => { created.push(a); return {}; },
    readNotebookPage: async (buffer, type, hooks) => {
      assert.ok(buffer.length > 0);
      assert.equal(type, 'image/png');
      hooks.onUsage({ model: 'm', usage: { input_tokens: 1, output_tokens: 2 } });
      return { page: { pageDate: '2026-12-24', rows: [{ no: 1, customerName: 'a' }], footer: null, footerCheck: null } };
    },
    recordAiUsage: async (uid, u) => { usage.push([uid, u.kind, u.model]); },
  });
  try {
    const ok = await s.post({ image: PNG });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.page.rows[0].customerName, 'a');
    assert.deepEqual(usage, [['user-1', 'vision', 'm']]);
    assert.equal(created.length, 0, 'อ่านแล้วห้ามสร้างงาน — ต้องรอร้านกดยืนยัน');
    const bad = await s.post({ image: 'nope' });
    assert.equal(bad.status, 400);
  } finally {
    await s.close();
  }
});

test('POST /api/notebook/scan: ตัวอ่านล้ม → 422 พร้อมข้อความไทย · ไม่มีกุญแจ AI → 503', async () => {
  const s = await serve({ readNotebookPage: async () => ({ error: 'unreadable' }) });
  try {
    const r = await s.post({ image: PNG });
    assert.equal(r.status, 422);
    assert.match(r.body.message, /ไม่สำเร็จ/);
  } finally {
    await s.close();
  }
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  const off = await serve({});
  try {
    const r = await off.post({ image: PNG });
    assert.equal(r.status, 503);
    assert.equal(r.body.error, 'vision_off');
  } finally {
    await off.close();
    if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  }
});

test('หน้าตาราง: ปุ่มสแกนสมุดซ่อนจนรู้ว่าเป็นเจ้าของ · ยืนยันก่อนบันทึก · รหัสกันซ้ำต่อแถว · ติ๊กสด/โอนไม่เดายอดจ่าย', () => {
  const page = readFileSync(new URL('../public/liff/sheet/index.html', import.meta.url), 'utf8');
  assert.ok(page.includes('id="scan-open" hidden'));
  assert.ok(page.includes("$('#scan-open').hidden = false;"));
  assert.ok(page.includes("api('/notebook/scan'"));
  assert.ok(page.includes('clientRef: `nbook-${nbScanId}-${i}`'));
  assert.ok(page.includes("payMethod: r.onAccount ? 'account'"));
  // ยอดจ่ายส่งตามที่เขียน/แก้ ไม่เดาเป็นเต็มจำนวน
  assert.ok(page.includes('paidAmount: Math.min(Math.max(Number(r.paidAmount) || 0, 0), chargeAmt)'));
  assert.ok(page.includes('ติ๊กสด/โอน แต่ไม่มียอดที่จ่าย'));
});
