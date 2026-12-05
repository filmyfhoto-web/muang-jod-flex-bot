import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createApiRouter } from '../src/routes/api.js';

/* ร้านขอ 5 ธ.ค. 69: "บันทึกออเดอร์ในแชต ต้องไปลงม่วงจดพร้อมกัน"
 * แอปแชตส่งงานมาที่ POST /api/jobs ด้วยรหัสลับร่วม (ไม่มี LINE) — เปิดเส้นนี้เส้นเดียว
 * งานลงสมุดเจ้าของร้าน และไม่ยิงกลับไปเปิดใบในแอปแชตซ้ำ */
process.env.LIFF_ID = '1234567890-abcdefgh';
const OWNER = 'U' + 'a'.repeat(32);

async function serve(env) {
  const calls = { created: [], chat: [], profiles: [] };
  const app = express();
  app.use('/api', createApiRouter({
    env,
    verify: async () => null, // ไม่มี LINE token
    resolveProfile: async (id) => { calls.profiles.push(id); return { id: 'owner-1', line_user_id: id }; },
    createJob: async (userId, draft) => { calls.created.push({ userId, draft }); return { id: 'job-1', job_number: 'MJ-0001', ...draft }; },
    createBill: async () => null,
    push: async () => {},
    sendToChat: async (...a) => { calls.chat.push(a); },
  }));
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = async (path, { secret, method = 'POST', body = { customerName: 'ครูหมิว', items: [{ item_name: 'ป้าย', quantity: 1, unit_price: 300 }] } } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(secret ? { 'x-bridge-secret': secret } : {}) },
      body: method === 'GET' ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  return { calls, send, close: () => new Promise((r) => server.close(r)) };
}

test('รหัสถูก: ลงสมุดเจ้าของร้าน และไม่ยิงกลับไปแอปแชต', async (t) => {
  const s = await serve({ JOT_BRIDGE_SECRET: 's3cret', ALLOWED_LINE_USER_IDS: OWNER });
  t.after(() => s.close());
  const r = await s.send('/api/jobs', { secret: 's3cret' });
  assert.equal(r.status, 201);
  assert.deepEqual(s.calls.profiles, [OWNER]);
  assert.equal(s.calls.created[0].userId, 'owner-1');
  assert.equal(s.calls.chat.length, 0, 'มาจากแชตอยู่แล้ว ห้ามเปิดใบซ้ำ');
});

test('รหัสผิด/ไม่ได้ตั้งรหัส: ปฏิเสธ ไม่สร้างงาน', async (t) => {
  const s = await serve({ JOT_BRIDGE_SECRET: 's3cret', ALLOWED_LINE_USER_IDS: OWNER });
  t.after(() => s.close());
  assert.equal((await s.send('/api/jobs', { secret: 'wrong' })).status, 401);
  assert.equal(s.calls.created.length, 0);
  const off = await serve({ ALLOWED_LINE_USER_IDS: OWNER });
  t.after(() => off.close());
  assert.equal((await off.send('/api/jobs', { secret: 'anything' })).status, 401);
});

test('รหัสลับเปิดได้เส้นเดียว: อ่านรายการงานด้วยรหัสไม่ได้', async (t) => {
  const s = await serve({ JOT_BRIDGE_SECRET: 's3cret', ALLOWED_LINE_USER_IDS: OWNER });
  t.after(() => s.close());
  assert.equal((await s.send('/api/jobs', { secret: 's3cret', method: 'GET' })).status, 403);
  assert.equal((await s.send('/api/dashboard', { secret: 's3cret', method: 'GET' })).status, 403);
});

test('ไม่มีรหัส = ด่าน LINE เดิมทุกอย่าง', async (t) => {
  const s = await serve({ JOT_BRIDGE_SECRET: 's3cret', ALLOWED_LINE_USER_IDS: OWNER });
  t.after(() => s.close());
  assert.equal((await s.send('/api/jobs')).status, 401);
});
