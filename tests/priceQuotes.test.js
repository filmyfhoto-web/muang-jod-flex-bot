import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { sanitizePriceQuote } from '../src/services/priceQuoteService.js';
import { memberApiAllowed } from '../src/utils/teamGate.js';
import { createApiRouter } from '../src/routes/api.js';

/* ใบเสนอราคา "รอจัดทำ" ของหน้า จด+คิดราคา (ร้านขอ 4 ธ.ค. 69:
 * "เพิ่มหน้า ออกใบเสนอราคา รอจัดทำ เผื่อเราจะได้กลับมาแก้ไขทีหลัง")
 *
 * หลักที่เทสต์ชุดนี้ตรึง:
 *   1. ใบยังไม่ใช่งาน: เส้น /pquotes ไม่แตะคิวงาน/เงินเลย — payload เป็นของ
 *      หน้าเก็บเอง เซิร์ฟเวอร์ไม่อ่านไส้ใน ไม่คิดเงินใด ๆ (เงินกลายเป็นจริง
 *      ที่ POST /jobs เดิมเท่านั้น)
 *   2. เจ้าของเท่านั้น: ไม่อยู่ใน MEMBER_API — สมาชิกทีมโดนด่าน 403
 *   3. ใบของใครของมัน: ทุกคำสั่งกรองด้วย user id ที่ล็อกอิน
 */

// ด่านหน้า /api เช็กว่าตั้งค่า LIFF แล้ว (ไม่งั้น 503 ทั้งเส้น) — ใส่แบบเดียวกับ quotes.test.js
process.env.LIFF_ID = process.env.LIFF_ID || '1234567890-abcdefgh';
process.env.PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || 'https://shop.example';

test('ใบรอจัดทำ: sanitize — payload ต้องเป็นก้อนจริง ใบบวมเกินถูกปัด ชื่อถูกเล็ม ยอดปัดสองตำแหน่ง', () => {
  assert.equal(sanitizePriceQuote({}), null, 'ไม่มี payload = ไม่รับ');
  assert.equal(sanitizePriceQuote({ payload: [] }), null, 'array ไม่ใช่ใบ');
  assert.equal(sanitizePriceQuote({ payload: 'x' }), null);
  // ใบใหญ่ผิดปกติ (เกิน 20000 ตัวอักษร JSON) — ตะกร้าจริงไม่มีทางถึง
  assert.equal(sanitizePriceQuote({ payload: { big: 'x'.repeat(20001) } }), null);

  const ok = sanitizePriceQuote({
    customerName: '  ครูนิ่ม  ',
    jobName: 'โรงบ้านปรางค์',
    total: '450.005',
    payload: { head: { 'p-cust': 'ครูนิ่ม' }, cart: [{ label: 'ไวนิล', price: 450 }] },
  });
  assert.equal(ok.customer_name, 'ครูนิ่ม');
  assert.equal(ok.job_name, 'โรงบ้านปรางค์');
  assert.equal(ok.total, 450.01);
  assert.deepEqual(ok.payload.cart, [{ label: 'ไวนิล', price: 450 }]);
  // ชื่อว่าง/ยอดเพี้ยน → null เงียบ ๆ (ลิสต์โชว์ "ไม่ระบุชื่อ" เอง)
  const bare = sanitizePriceQuote({ total: 'abc', payload: { cart: [] } });
  assert.equal(bare.customer_name, null);
  assert.equal(bare.total, null);
});

test('ใบรอจัดทำ: เจ้าของเท่านั้น — /pquotes ไม่อยู่ในรายการที่สมาชิกทีมเรียกได้', () => {
  for (const [m, p] of [['GET', '/pquotes'], ['POST', '/pquotes'], ['GET', '/pquotes/x'],
    ['PATCH', '/pquotes/x'], ['DELETE', '/pquotes/x']]) {
    assert.equal(memberApiAllowed(m, p), false, `${m} ${p}`);
  }
});

test('ใบรอจัดทำ: ครบวงจรผ่าน HTTP — เก็บ → ลิสต์ → เปิด → ทับ → ลบ และใบของคนอื่นมองไม่เห็น', async () => {
  const store = new Map();
  let seq = 0;
  const app = express();
  app.use(express.json());
  app.use(
    '/api',
    createApiRouter({
      verify: async (token) => ({ userId: token }),
      resolveProfile: async (uid) => ({ id: uid === 'Uother' ? 'owner2' : 'owner1', line_user_id: uid }),
      findTeamFor: async () => null,
      ensureTaxonomy: async () => {},
      listPriceQuotes: async (userId) =>
        [...store.values()].filter((r) => r.user_id === userId && r.status === 'pending'),
      getPriceQuote: async (userId, id) => {
        const r = store.get(id);
        return r && r.user_id === userId ? r : null;
      },
      createPriceQuote: async (userId, fields) => {
        const row = { id: 'pq' + ++seq, user_id: userId, status: 'pending', updated_at: 'now', ...fields };
        store.set(row.id, row);
        return row;
      },
      updatePriceQuote: async (userId, id, fields) => {
        const r = store.get(id);
        if (!r || r.user_id !== userId) return null;
        Object.assign(r, fields);
        return r;
      },
      deletePriceQuote: async (userId, id) => {
        const r = store.get(id);
        if (!r || r.user_id !== userId) return null;
        store.delete(id);
        return { id };
      },
    })
  );
  const server = app.listen(0);
  const base = `http://localhost:${server.address().port}/api`;
  const call = (method, path, body, token = 'Uowner') =>
    fetch(base + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  try {
    // เก็บใบ
    const made = await call('POST', '/pquotes', {
      customerName: 'ครูนิ่ม', jobName: 'โรงบ้านปรางค์', total: 450,
      payload: { head: { pay: '' }, cart: [{ label: 'ไวนิลธรรมดา 300×100 ซม.', price: 450 }] },
    });
    assert.equal(made.status, 200);
    const { quote } = await made.json();
    assert.equal(quote.customerName, 'ครูนิ่ม');

    // payload พัง → 400 พร้อมเหตุผล ไม่ใช่ 500
    assert.equal((await call('POST', '/pquotes', { payload: null })).status, 400);

    // ลิสต์ (เฉพาะ pending ของเรา) + เปิดใบได้ payload ครบ
    const list = await (await call('GET', '/pquotes')).json();
    assert.equal(list.quotes.length, 1);
    assert.equal(list.quotes[0].total, 450);
    const one = await (await call('GET', '/pquotes/' + quote.id)).json();
    assert.equal(one.quote.payload.cart[0].price, 450);

    // บันทึกทับ
    const patched = await call('PATCH', '/pquotes/' + quote.id, {
      customerName: 'ครูนิ่ม', jobName: 'โรงบ้านปรางค์', total: 500,
      payload: { head: { pay: 'account' }, cart: [{ label: 'ไวนิลธรรมดา', price: 500 }] },
    });
    assert.equal((await patched.json()).quote.total, 500);

    // ใบของคนอื่น: มองไม่เห็น เปิด/ลบไม่ได้ (404 ไม่ใช่หลุดข้อมูล)
    assert.equal((await (await call('GET', '/pquotes', null, 'Uother')).json()).quotes.length, 0);
    assert.equal((await call('GET', '/pquotes/' + quote.id, null, 'Uother')).status, 404);
    assert.equal((await call('DELETE', '/pquotes/' + quote.id, null, 'Uother')).status, 404);

    // ลบของเราเอง → หายจริง
    assert.equal((await call('DELETE', '/pquotes/' + quote.id)).status, 200);
    assert.equal((await call('DELETE', '/pquotes/' + quote.id)).status, 404);
  } finally {
    server.close();
  }
});
