import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import {
  newQuoteToken,
  sanitizeQuoteItems,
  autoTotal,
  fillQuote,
  quoteFilledMessage,
} from '../src/services/quoteService.js';
import { createApiRouter } from '../src/routes/api.js';
import { createQuotePageRouter } from '../src/routes/quote.js';

/* ใบขอราคาคู่ค้า — "อยากสร้างลิงก์ส่งให้ร้านค้าที่เป็นคู่ค้ากรอกจำนวนเงินให้
 * เรากรอกรายละเอียด ทำช่องให้เขาใส่ราคา แล้วคิดเงินอัตโนมัติหรือจะกรอกเลขเอง
 * ได้" (29 พ.ย. 69)
 *
 * หลักที่เทสต์ชุดนี้ตรึง:
 *   1. ลิงก์คือสิทธิ์: หน้า/ปลายทางของคู่ค้าไม่ต้องล็อกอิน แต่เปิดได้เฉพาะ
 *      ใบของโทเคนนั้น และโทเคนยาวพอที่จะเดาไม่ได้
 *   2. เงินคิดที่เซิร์ฟเวอร์: ยอดรวมคำนวณจากราคารายแถวเสมอ ยกเว้นคู่ค้าเลือก
 *      "กรอกยอดรวมเอง" ซึ่งต้องติดธง manual_total ให้ร้านเห็นชัด ๆ
 *   3. ใบขอราคาเป็นเรื่องต้นทุนของร้าน — สมาชิกทีมมองไม่เห็น (owner_only)
 *   4. คู่ค้ากรอกเสร็จ ร้านต้องได้ข้อความสรุปในไลน์ทันที
 */

process.env.LIFF_ID = process.env.LIFF_ID || '1234567890-abcdefgh';
process.env.PUBLIC_BASE_URL = 'https://shop.example';

const OWNER_LINE = 'U' + 'a'.repeat(32);
const MEMBER_LINE = 'U' + 'b'.repeat(32);
const TOKEN = 'f'.repeat(48);

test('ใบขอราคา: โทเคนยาว 48 ตัวแบบเดาไม่ได้ และแถวรายการถูกล้างให้สะอาด', () => {
  assert.match(newQuoteToken(), /^[0-9a-f]{48}$/);
  assert.notEqual(newQuoteToken(), newQuoteToken());

  const items = sanitizeQuoteItems([
    { name: '  ป้ายไวนิลงานบวช  ', size: '3×1 ม.', qty: '2', unit: 'ผืน' },
    { name: '', size: 'แถวว่างต้องหาย' },
    { name: 'กรอบรูป', qty: 0 }, // จำนวนเพี้ยน → 1
    { name: 'สติ๊กเกอร์', qty: 3, price: '12.345' }, // ราคาปัดสองตำแหน่ง
    { name: 'ของแพงเกิน', price: 99999999 }, // เกินเพดาน → ไม่รับ
  ]);
  assert.equal(items.length, 4);
  assert.deepEqual(items[0], { name: 'ป้ายไวนิลงานบวช', size: '3×1 ม.', qty: 2, unit: 'ผืน', price: null });
  assert.equal(items[1].qty, 1);
  assert.equal(items[2].price, 12.35);
  assert.equal(items[3].price, null);
});

test('ใบขอราคา: ยอดอัตโนมัติ = จำนวน×ราคา เฉพาะแถวที่กรอก — ไม่กรอกสักแถวคือยังไม่มียอด', () => {
  assert.equal(autoTotal([{ qty: 2, price: 100 }, { qty: 1, price: 50.5 }, { qty: 9, price: null }]), 250.5);
  assert.equal(autoTotal([{ qty: 3, price: 0.1 }]), 0.3); // round2 กันเศษทศนิยมลอย
  assert.equal(autoTotal([{ qty: 2, price: null }]), null);
  assert.equal(autoTotal([]), null);
});

/* ฐานข้อมูลปลอมเท่าที่ fillQuote ใช้ — เทสต์คณิตเงินบนโค้ดจริง ไม่ใช่สตับ */
function fakeDb(row) {
  const state = { row: row ? { ...row } : null, patch: null };
  return {
    state,
    from() {
      return {
        select() {
          return { eq: () => ({ maybeSingle: async () => ({ data: state.row, error: null }) }) };
        },
        update(patch) {
          state.patch = patch;
          return {
            eq: () => ({
              select: () => ({
                single: async () => {
                  state.row = { ...state.row, ...patch };
                  return { data: state.row, error: null };
                },
              }),
            }),
          };
        },
      };
    },
  };
}

const baseRow = () => ({
  id: 'q1',
  user_id: 'owner1',
  share_token: TOKEN,
  partner_name: 'ร้านไวนิลบ้านสวน',
  items: [
    { name: 'ป้ายไวนิล', size: '3×1 ม.', qty: 2, unit: 'ผืน', price: null },
    { name: 'โฟมบอร์ด', size: null, qty: 1, unit: 'แผ่น', price: null },
    { name: 'ตอกตาไก่', size: null, qty: 8, unit: 'จุด', price: null },
  ],
  total: null,
  manual_total: false,
  status: 'waiting',
});

test('ใบขอราคา: คู่ค้ากรอกราคา → เซิร์ฟเวอร์รวมยอดเอง แถวที่ยังว่างไม่ถูกนับ', async () => {
  const db = fakeDb(baseRow());
  const out = await fillQuote(TOKEN, { prices: [350, 120.5, null], partnerNote: ' ราคารวมส่ง ' }, db);
  assert.equal(out.total, 2 * 350 + 120.5); // 820.5 — แถวตาไก่ยังว่าง ไม่นับ
  assert.equal(out.manual_total, false);
  assert.equal(out.status, 'filled');
  assert.ok(out.filled_at);
  assert.equal(out.partner_note, 'ราคารวมส่ง');
  assert.equal(out.items[0].price, 350);
  assert.equal(out.items[2].price, null);
});

test('ใบขอราคา: โหมดกรอกยอดรวมเอง — ใช้เลขของคู่ค้า และติดธง manual ให้ร้านเห็น', async () => {
  const db = fakeDb(baseRow());
  const out = await fillQuote(TOKEN, { prices: [350, 120.5, 10], manualTotal: true, total: '999' }, db);
  assert.equal(out.total, 999);
  assert.equal(out.manual_total, true);
});

test('ใบขอราคา: ขอกรอกเองแต่เลขรวมเพี้ยน → ถอยมาใช้ยอดอัตโนมัติ ไม่เก็บเลขขยะ', async () => {
  const db = fakeDb(baseRow());
  const out = await fillQuote(TOKEN, { prices: [100, null, null], manualTotal: true, total: 'ร้อยยี่สิบ' }, db);
  assert.equal(out.total, 200); // 2×100
  assert.equal(out.manual_total, false);
  const bad = await fillQuote(TOKEN, { prices: [-5, 'abc', null] }, db);
  assert.equal(bad.items[0].price, null, 'ราคาติดลบต้องไม่ผ่าน');
  assert.equal(bad.items[1].price, null);
});

test('ใบขอราคา: โทเคนรูปทรงผิดไม่แตะฐานข้อมูล และโทเคนไม่รู้จักได้ null', async () => {
  assert.equal(await fillQuote('../../etc/passwd', {}, fakeDb(baseRow())), null);
  assert.equal(await fillQuote('A'.repeat(48), {}, fakeDb(baseRow())), null, 'ตัวพิมพ์ใหญ่ไม่ใช่ hex ของเรา');
  assert.equal(await fillQuote(TOKEN, {}, fakeDb(null)), null);
});

test('ใบขอราคา: ข้อความแจ้งร้านสรุปรายแถว+ยอดรวม และบอกตรง ๆ เมื่อคู่ค้ากรอกยอดเอง', () => {
  const q = {
    partner_name: 'ร้านไวนิลบ้านสวน',
    manual_total: false,
    total: 820.5,
    items: [
      { name: 'ป้ายไวนิล', qty: 2, unit: 'ผืน', price: 350 },
      { name: 'โฟมบอร์ด', qty: 1, unit: 'แผ่น', price: 120.5 },
    ],
  };
  const text = quoteFilledMessage(q, 'https://shop.example/q/' + TOKEN);
  assert.ok(text.includes('ร้านไวนิลบ้านสวน กรอกราคามาแล้ว'));
  assert.ok(text.includes('ป้ายไวนิล ×2 ผืน'));
  assert.ok(text.includes('รวม: ฿820.50'));
  assert.ok(text.includes('/q/' + TOKEN));
  assert.ok(!text.includes('กรอกยอดรวมเอง'));

  const manual = quoteFilledMessage({ ...q, manual_total: true, total: 999 }, null);
  assert.ok(manual.includes('(คู่ค้ากรอกยอดรวมเอง)'));

  const many = quoteFilledMessage(
    { items: Array.from({ length: 12 }, (_, i) => ({ name: 'งาน ' + (i + 1), qty: 1, price: 10 })), total: 120 },
    null
  );
  assert.ok(many.includes('…และอีก 4 รายการ'), 'ยาวเกิน 8 แถวต้องพับ');
});

test('ใบขอราคา API: ฝั่งคู่ค้าไม่ต้องล็อกอิน / ฝั่งร้านเจ้าของเท่านั้น / กรอกแล้วม่วงเด้งบอก', async () => {
  const store = new Map(); // token → row
  const pushes = [];
  const app = express();
  app.use(
    '/api',
    createApiRouter({
      verify: async (token) => ({ userId: token }),
      resolveProfile: async (uid) => ({ id: 'owner1', line_user_id: uid }),
      findTeamFor: async (uid) =>
        uid === MEMBER_LINE
          ? { member: { name: 'ฟิล์ม', line_user_id: uid }, owner: { id: 'owner1', line_user_id: OWNER_LINE } }
          : null,
      ensureTaxonomy: async () => {},
      push: async (to, messages) => pushes.push({ to, messages }),
      getShopProfile: async () => ({ shop_name: 'นัฐภรณ์คัลเลอร์แล็บ' }),
      createQuote: async (userId, body) => {
        const items = sanitizeQuoteItems(body.items);
        if (!items.length) {
          const err = new Error('no_items');
          err.code = 'no_items';
          throw err;
        }
        const row = { ...baseRow(), id: 'q' + (store.size + 1), user_id: userId, items, partner_name: body.partnerName || null };
        store.set(row.share_token, row);
        return row;
      },
      listQuotes: async (userId) => [...store.values()].filter((r) => r.user_id === userId),
      deleteQuote: async (userId, id) => {
        for (const [t, r] of store) if (r.id === id && r.user_id === userId) return store.delete(t);
        return false;
      },
      getQuoteByToken: async (t) => store.get(t) || null,
      fillQuote: async (t, body) => {
        const row = store.get(t);
        if (!row) return null;
        const out = await fillQuote(t, body, fakeDb(row)); // คณิตเงินของจริง
        if (out) store.set(t, out); // fakeDb ถือสำเนา — เขียนกลับให้ลิสต์ของร้านเห็นสถานะใหม่
        return out;
      },
      quoteOwnerLineId: async () => OWNER_LINE,
    })
  );
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = (method, path, who, body) =>
    fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(who ? { Authorization: `Bearer ${who}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });

  try {
    // ร้านสร้างใบ — ได้ลิงก์ /q พร้อมโดเมนจริง
    const made = await call('POST', '/quotes', OWNER_LINE, {
      partnerName: 'ร้านไวนิลบ้านสวน',
      items: [{ name: 'ป้ายไวนิล', qty: 2, unit: 'ผืน' }],
    });
    assert.equal(made.status, 200);
    const { quote } = await made.json();
    assert.equal(quote.url, `https://shop.example/q/${TOKEN}`);

    // ใบเปล่าสร้างไม่ได้ — กันลิงก์ว่าง ๆ หลุดไปหาคู่ค้า
    const empty = await call('POST', '/quotes', OWNER_LINE, { items: [{ name: ' ' }] });
    assert.equal(empty.status, 400);
    assert.equal((await empty.json()).error, 'no_items');

    // สมาชิกทีม: ใบขอราคาเป็นเรื่องต้นทุนของร้าน — ปัดสุภาพทั้งอ่านและสร้าง
    for (const [m, p] of [['GET', '/quotes'], ['POST', '/quotes']]) {
      const r = await call(m, p, MEMBER_LINE, m === 'POST' ? { items: [{ name: 'x' }] } : undefined);
      assert.equal(r.status, 403, `${m} ${p}`);
      assert.equal((await r.json()).error, 'owner_only');
    }

    // คู่ค้า (ไม่มีล็อกอินสักชั้น): เปิดใบได้ เห็นชื่อร้านผู้ขอ แต่ไม่เห็น id ภายใน
    const seen = await call('GET', `/quotes/shared/${TOKEN}`, null);
    assert.equal(seen.status, 200);
    const pub = (await seen.json()).quote;
    assert.equal(pub.shopName, 'นัฐภรณ์คัลเลอร์แล็บ');
    assert.equal(pub.id, undefined, 'id ภายในไม่หลุดออกหน้า');
    assert.equal(await (await call('GET', `/quotes/shared/${'0'.repeat(48)}`, null)).status, 404);

    // คู่ค้ากรอกราคา → ยอดรวมคิดที่เซิร์ฟเวอร์ และม่วงเด้งสรุปหาเจ้าของทันที
    const filled = await call('POST', `/quotes/shared/${TOKEN}`, null, { prices: [350] });
    assert.equal(filled.status, 200);
    assert.equal((await filled.json()).quote.total, 700);
    assert.equal(pushes.length, 1);
    assert.equal(pushes[0].to, OWNER_LINE);
    // 2 ธ.ค. 69: เด้งเป็นการ์ด Flex แทนข้อความตัวหนังสือ (ร้านอนุมัติม็อกอัป "ขึ้นระบบเลยค่ะ")
    const card = pushes[0].messages[0];
    assert.equal(card.type, 'flex');
    assert.ok(card.altText.includes('ส่งราคามาแล้ว'));
    const cs = JSON.stringify(card.contents);
    assert.ok(cs.includes('ราคามาแล้วค่ะ'));
    assert.ok(cs.includes(`https://shop.example/q/${TOKEN}`));
    assert.ok(cs.includes(`https://shop.example/q/${TOKEN}?img=1`), 'ปุ่มเซฟเป็นรูปบนการ์ด');

    // เจ้าของเห็นสถานะกรอกแล้วในลิสต์ และลบใบได้ (ใบคนอื่น/ไม่มีอยู่ = 404)
    const list = await (await call('GET', '/quotes', OWNER_LINE)).json();
    assert.equal(list.quotes[0].status, 'filled');
    assert.equal((await call('DELETE', '/quotes/none', OWNER_LINE)).status, 404);
    assert.equal((await call('DELETE', `/quotes/${list.quotes[0].id}`, OWNER_LINE)).status, 200);
  } finally {
    server.close();
  }
});

test('ใบขอราคา หน้า /q: ไม่ติดดัชนีค้นหา ฝังข้อมูลใบ และหน้าโทเคนผิดบอกสุภาพ', async () => {
  const row = { ...baseRow(), items: [{ name: 'ป้าย <วัดไชยคำ>', size: null, qty: 2, unit: 'ผืน', price: null }] };
  const app = express();
  app.use(
    '/q',
    createQuotePageRouter({
      getQuoteByToken: async (t) => (t === TOKEN ? row : null),
      getShopProfile: async () => ({ shop_name: 'นัฐภรณ์คัลเลอร์แล็บ' }),
    })
  );
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/q/${TOKEN}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex');
    const html = await res.text();
    assert.ok(html.includes('noindex'));
    assert.ok(html.includes('id="quote-data"'));
    assert.ok(html.includes('ป้าย \\u003cวัดไชยคำ>'), 'ข้อมูลใบฝังแบบกัน </script>');
    for (const id of ['id="total"', 'id="use-auto"', 'id="send"', 'id="auto-total"', 'id="pnote"']) {
      assert.ok(html.includes(id), id);
    }
    assert.ok(html.includes('กรอกยอดรวมเอง') || html.includes('ยอดที่พิมพ์เอง'));
    // ราคาที่ร้านใส่ไว้ล่วงหน้า ต้องโชว์ในช่องและถูกรวมยอดตั้งแต่เปิดหน้า
    assert.ok(html.includes('it.price != null'));
    assert.ok(html.includes('recompute();'));
    const miss = await fetch(`${base}/q/${'0'.repeat(48)}`);
    assert.equal(miss.status, 404);
    assert.ok((await miss.text()).includes('ไม่พบใบขอราคานี้'));
  } finally {
    server.close();
  }
});

test('ใบขอราคา: ทางเข้าครบ — ปุ่ม/คำพิมพ์ open_quote, หน้าร้าน /app/quote, เมานต์ /q', () => {
  /* คำพิมพ์ "ขอราคา" เดิมเช็กเองใน messageHandler — ย้ายไปริชเมนู (29 พ.ย. 69
   * "เพิ่มในริชเมนูให้หน่อย") ทุกทางวิ่งผ่าน action open_quote ทางเดียวแล้ว
   * (ปุ่มเมนู/คำพิมพ์ครบทุกแบบปักไว้ใน richMenu.test.js) */
  const links = readFileSync(new URL('../src/actions/webLinks.js', import.meta.url), 'utf8');
  assert.ok(links.includes('export async function openQuote'));
  assert.ok(links.includes("liffPage('quote')"));

  const page = readFileSync(new URL('../public/liff/quote/index.html', import.meta.url), 'utf8');
  assert.ok(page.includes("api('/quotes'"));
  assert.ok(page.includes('line.me/R/share?text='), 'ปุ่มส่งลิงก์เข้าไลน์');
  assert.ok(page.includes('หน้านี้สำหรับเจ้าของร้านค่ะ'));

  // แถวรายการแบ่งช่องเหมือนฟอร์มหน้าคิดราคา แต่พิมพ์เองทุกช่อง (ร้านขอ 29 พ.ย. 69
  // "แบ่งช่องเหมือนไฟล์ที่แนบ แต่เนื้อหาข้อความใช้แบบพิมพ์เอง") — ช่องแยก
  // กว้าง/สูง/หน่วย จำนวน/หน่วยนับ งานเก็บ 1-2 และตอนส่งประกอบกลับเป็นสัญญา items เดิม
  // r-price: ราคาที่ร้านรู้แล้วใส่เองได้ (30 พ.ย. 69 "ขอมีที่ใส่ราคาให้เราหน่อย
  // เผื่อบางอันเรารู้ราคาแล้ว") — เว้นว่างคือของคู่ค้าเหมือนเดิม
  for (const c of ['r-name', 'r-w', 'r-h', 'r-su', 'r-qty', 'r-unit', 'r-f1', 'r-f2', 'r-price']) {
    assert.ok(page.includes(`class="${c}"`), c);
  }
  // 1 ธ.ค. 69: ราคาผ่าน resolvePrice — ฐานต่อ ตร.ม. ถูกคูณพื้นที่เป็นราคา/หน่วยก่อนส่ง
  assert.ok(page.includes('price: resolvePrice(r)'), 'ราคาที่ใส่ต้องไปกับรายการ');
  // 29 พ.ย. 69 "ทุกช่องพิมพ์เอง": ช่องข้อมูลยังเป็น input ล้วน — ดรอปดาวน์มีได้
  // ตัวเดียวคือ r-pb (1 ธ.ค. 69) ซึ่งเป็นสวิตช์วิธีคิดราคา ไม่ใช่ช่องเนื้อหางาน
  assert.equal((page.match(/<select/g) || []).length, 1, 'ดรอปดาวน์เกินสวิตช์ฐานราคาไม่ได้');
  assert.ok(page.includes('<select class="r-pb"'));
  assert.ok(page.includes('`${w}×${h}`'), 'กว้าง×สูง ประกอบเป็น size ช่องเดิมตอนส่ง');

  const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  assert.ok(server.includes("app.use('/q', quotePageRouter)"));
});

test('ใบขอราคา: ยอดคำนวณสดต่อแถว ฐานราคาต่อหน่วยนับ/ต่อ ตร.ม. (ร้านขอ 1 ธ.ค. 69)', () => {
  /* "ใส่ขนาดและราคาต่อหน่วย ต่อ ตรม ถ้าแสดงราคาออกมา เราสามารถแก้ราคาเพื่อ
   * สมเหตุสมผลได้" — เลขจริง/พฤติกรรมยืนยันใน quote-smoke.mjs */
  const page = readFileSync(new URL('../public/liff/quote/index.html', import.meta.url), 'utf8');
  assert.ok(page.includes('class="r-pb"'));
  assert.ok(page.includes('ต่อ ตร.ม.'));
  assert.ok(page.includes('id="gtotal"'), 'ยอดรวมของราคาที่ใส่แล้วต้องโชว์');
  assert.ok(page.includes('function unitFactor'));
  assert.ok(page.includes('function paintMath'));
  // ฐานต่อ ตร.ม. → ส่งเป็นราคา/หน่วยที่คูณพื้นที่แล้ว (สัญญากับหน้าคู่ค้าไม่เปลี่ยน)
  assert.ok(page.includes("m.basis === 'sqm' ? String(m.perUnit)"));
  // ขนาด/หน่วยอ่านไม่ออก → เตือนตรง ๆ ไม่เดาหน่วยเงิน
  assert.ok(page.includes('คิดต่อ ตร.ม. ต้องใส่กว้าง-สูงเป็นตัวเลข + หน่วย (ซม./ม.) ก่อนนะคะ'));
});

import { quoteFilledFlex } from '../src/flex/quoteFilledFlex.js';

test('ใบขอราคา: การ์ด Flex "ราคามาแล้ว" แทนข้อความตัวหนังสือ (อนุมัติม็อกอัป 2 ธ.ค. 69)', () => {
  const q = {
    partner_name: 'ร้านดีเยี่ยมโฟโต้ (ท่าวังผา)',
    items: Array.from({ length: 12 }, (_, i) => ({ name: 'ป้ายที่ ' + (i + 1), qty: i === 2 ? 2 : 1, price: i < 11 ? 100 + i : null })),
    total: 14339.96,
    manual_total: true,
    partner_note: 'ราคานี้รวมส่งค่ะ',
  };
  const msg = quoteFilledFlex(q, 'https://shop.example/q/tok123');
  assert.equal(msg.type, 'flex');
  assert.ok(msg.altText.includes('ร้านดีเยี่ยมโฟโต้') && msg.altText.includes('14,339.96'));
  const s = JSON.stringify(msg.contents);
  assert.ok(s.includes('ราคามาแล้วค่ะ'));
  assert.ok(s.includes('1. ป้ายที่ 1'));
  assert.ok(s.includes('…และอีก 7 รายการ'), 'โชว์ 5 แถวแรก + บอกที่เหลือ');
  assert.ok(s.includes('ใส่ราคาแล้ว 11 รายการ'));
  assert.ok(s.includes('ยอดรวมสุทธิ'));
  assert.ok(s.includes('คู่ค้ากรอกยอดรวมเอง'));
  assert.ok(s.includes('หมายเหตุจากคู่ค้า: ราคานี้รวมส่งค่ะ'));
  assert.ok(s.includes('204'), 'แถวจำนวน 2 โชว์ยอดแถว (2×102) ไม่ใช่ราคา/หน่วย');
  assert.ok(s.includes('"uri":"https://shop.example/q/tok123"'));
  assert.ok(s.includes('https://shop.example/q/tok123?img=1'), 'ปุ่มเซฟเป็นรูปพ่วง ?img=1');
  // ไม่มี PUBLIC_BASE_URL (ลิงก์ไม่ใช่ https เต็ม) = ไม่มีปุ่ม แต่การ์ดยังส่งได้
  assert.equal(quoteFilledFlex(q, '/q/tok123').contents.footer, undefined);
  // สายส่งจริงใช้การ์ดนี้แทนข้อความ
  const api = readFileSync(new URL('../src/routes/api.js', import.meta.url), 'utf8');
  assert.ok(api.includes('send(to, [quoteFilledFlex(saved, quoteUrl(saved))])'));
});

test('ใบขอราคา: โหมดรูป ?img=1 บนหน้า /q + ปุ่มเป็นรูปในลิสต์ร้าน (2 ธ.ค. 69)', () => {
  // "เซฟออกมาเป็นรูปภาพ" — พฤติกรรมจริงยืนยันใน quote-smoke.mjs
  const qpage = readFileSync(new URL('../src/routes/quote.js', import.meta.url), 'utf8');
  for (const id of ['btn-img', 'imgview', 'iv-img', 'iv-share', 'iv-dl', 'iv-close']) {
    assert.ok(qpage.includes(`id="${id}"`), id);
  }
  assert.ok(qpage.includes('function quoteImage'));
  assert.ok(qpage.includes('function bahtWords'), 'ยอดเป็นตัวอักษรไทยบนรูป');
  assert.ok(qpage.includes("new URLSearchParams(location.search).get('img')"), 'ลิงก์จากการ์ดเปิดโหมดรูปเอง');
  assert.ok(qpage.includes('เอกสารภายในร้าน ใช้เทียบราคา/ทำต้นทุน'));
  const owner = readFileSync(new URL('../public/liff/quote/index.html', import.meta.url), 'utf8');
  assert.ok(owner.includes("url + '?img=1'"), 'ลิสต์ใบที่เคยส่งกดเป็นรูปย้อนหลังได้ทุกใบ');
});

test('ใบขอราคา /q: โฉมกระชับ — ตารางจอคอม แถบยอดลอย ช่องที่กรอกแล้วติดสี (ร้านขอ 2 ธ.ค. 69)', () => {
  // "ปรับตารางจอ ให้กระชับหน่อและปรับหน้าตาเวลาใช้ให้ดูดีกว่านี้ ทั้งในคอมและมือถือ"
  const qpage = readFileSync(new URL('../src/routes/quote.js', import.meta.url), 'utf8');
  assert.ok(qpage.includes('class="thead"'), 'หัวตารางจอคอม');
  assert.ok(qpage.includes('@media (min-width: 860px)'));
  assert.ok(qpage.includes('display: contents'), 'แถวรายการกางเป็นสามคอลัมน์บนจอคอม');
  assert.ok(qpage.includes('id="sumcard"') && qpage.includes('id="stick"'));
  assert.ok(qpage.includes('IntersectionObserver'), 'แถบลอยหลบเมื่อการ์ดสรุปอยู่ในจอ');
  assert.ok(qpage.includes(':nth-child(even of .item)'), 'ลายม้าลายอ่านง่าย');
  assert.ok(qpage.includes('.price:not(:placeholder-shown)'), 'ช่องที่กรอกแล้วติดสีม่วงอ่อน');
  assert.ok(qpage.includes("'กรอกแล้ว ' + filled + '/' + data.items.length"));
});

test('ใบขอราคา: ปุ่ม 📲 ส่งไลน์ ต่อใบในลิสต์ (ร้านขอ 2 ธ.ค. 69 "เลือกส่งไลน์ให้ร้านได้ไหม")', () => {
  // ส่งลิงก์ให้คู่ค้าทางไลน์ได้จากทุกใบที่เคยสร้าง ไม่ใช่แค่ตอนสร้างเสร็จใหม่ ๆ
  const owner = readFileSync(new URL('../public/liff/quote/index.html', import.meta.url), 'utf8');
  // [17 ธ.ค. 69] ปุ่มสร้างด้วยตัวช่วย link('lineshare', …) และข้อความแยกตามฝั่งของใบ
  // (ขอราคาจากร้านเขา / ราคาจากร้านนัฐภรณ์) — ข้อความฝั่งขอราคาเดิมคงเดิมทุกตัวอักษร
  assert.ok(owner.includes("link('lineshare', '📲 ส่งไลน์', 'https://line.me/R/share?text=' + encodeURIComponent("));
  assert.ok(owner.includes("'ขอราคางานหน่อยนะคะ 🙏 กรอกในลิงก์นี้ได้เลยค่ะ\\n'"));
  assert.ok(owner.includes("'ใบเสนอราคาจากร้านนัฐภรณ์ค่ะ 🙏 ดูราคาได้ในลิงก์นี้เลยค่ะ\\n'"));
});

/* ───────────────────────── ใบ 2 ฝั่ง (ร้านขอ 17 ธ.ค. 69) ─────────────────────────
 * "มีใบ 2 ฝั่ง จากร้านดีเยี่ยมโฟโต้ อีกฝั่งจากร้านนัฐภรณ์ เราไปจ้างเขา และเขาก็มาจ้างเรา
 *  รวมเงินที่ต้องจ่ายเขา และรวมเงินที่เขาต้องจ่ายเรา เพิ่มในตารางนั้นด้วย"
 * + "ถ้าจะเพิ่มจากใบเดิมล่ะ" (เพิ่ม/แก้รายการในใบเดิม · ทำอีกฝั่งจากใบเดิม)
 * + ปุ่มลบไม่ลบถาวรอีก (ใบเก่า 10 ใบหายถาวร ร้านถาม "ทำไมไม่มีประวัติใบขอราคา") */

import {
  createQuote,
  updateQuote,
  settleQuote,
  deleteQuote,
  restoreQuote,
  listQuotes,
  normDirection,
} from '../src/services/quoteService.js';
import { summarizeShops, shopKey, netText } from '../public/liff/quote/ledger.js';

// ฐานข้อมูลปลอมแบบสายโซ่ที่ใช้ได้กับ insert/select/update/is/not — เก็บแถวในหน่วยความจำ
function chainDb(initial = []) {
  const rows = initial.map((r) => ({ ...r }));
  const log = [];
  const db = {
    rows,
    log,
    from() {
      const st = { op: 'select', filters: [], patch: null, insert: null, single: false };
      const q = {
        select() { return q; },
        insert(v) { st.op = 'insert'; st.insert = v; return q; },
        update(v) { st.op = 'update'; st.patch = v; return q; },
        eq(c, v) { st.filters.push((r) => r[c] === v); return q; },
        is(c, v) { st.filters.push((r) => (v === null ? r[c] == null : r[c] === v)); return q; },
        not(c, op, v) { st.filters.push((r) => !(v === null ? r[c] == null : r[c] === v)); return q; },
        order() { return q; },
        limit() { return q; },
        async maybeSingle() { st.single = true; return run(); },
        async single() { st.single = true; return run(); },
        then(res, rej) { return run().then(res, rej); },
      };
      async function run() {
        if (st.op === 'insert') {
          const row = { id: 'n' + (rows.length + 1), ...st.insert, created_at: new Date().toISOString() };
          rows.push(row);
          log.push(['insert', row]);
          return { data: row, error: null };
        }
        const hit = rows.filter((r) => st.filters.every((f) => f(r)));
        if (st.op === 'update') {
          for (const r of hit) Object.assign(r, st.patch);
          log.push(['update', st.patch]);
          return { data: hit[0] ? { ...hit[0] } : null, error: null };
        }
        // เหมือน Supabase จริง: ลิสต์คืนอาร์เรย์เสมอ (แม้ใบเดียว) · maybeSingle คืนแถวเดียวหรือ null
        return { data: st.single ? (hit[0] ? { ...hit[0] } : null) : hit.map((r) => ({ ...r })), error: null };
      }
      return q;
    },
  };
  return db;
}

test('ใบ 2 ฝั่ง: สร้างฝั่งราคาจากร้านนัฐภรณ์ → ยอดคิดที่เซิร์ฟเวอร์ทันที ไม่มีขั้นรอคู่ค้า', async () => {
  assert.equal(normDirection('ours'), 'ours');
  assert.equal(normDirection('whatever'), 'theirs', 'ค่าแปลกถอยเป็นฝั่งเดิม (ขอราคาจากร้านเขา)');
  assert.equal(normDirection(undefined), 'theirs');
  const db = chainDb();
  const ours = await createQuote('u1', {
    partnerName: 'ร้านดีเยี่ยมโฟโต้',
    direction: 'ours',
    items: [{ name: 'ป้ายไวนิล', qty: 2, unit: 'ผืน', price: 300 }, { name: 'ตอกตาไก่', qty: 1, price: '50' }],
  }, db);
  assert.equal(ours.direction, 'ours');
  assert.equal(ours.total, 650, '2×300 + 1×50');
  assert.equal(ours.status, 'filled');
  assert.ok(ours.filled_at);
  // ฝั่งเดิมไม่ติดอะไรใหม่: ไม่มีราคา → รอคู่ค้า (status ปล่อยให้ค่าตั้งต้นของตาราง)
  const theirs = await createQuote('u1', { partnerName: 'ร้านดีเยี่ยมโฟโต้', items: [{ name: 'ป้าย', qty: 1 }] }, db);
  assert.equal(theirs.direction, 'theirs');
  assert.equal(theirs.total, undefined);
  assert.equal(theirs.status, undefined);
});

test('ใบ 2 ฝั่ง: คู่ค้ากรอกทับใบราคาจากร้านนัฐภรณ์ไม่ได้ (ลิงก์อ่านอย่างเดียว)', async () => {
  const db = fakeDb({ ...baseRow(), direction: 'ours', items: [{ name: 'ป้าย', qty: 1, price: 300 }], status: 'filled', total: 300 });
  assert.equal(await fillQuote(TOKEN, { prices: [1] }, db), null);
  assert.equal(db.state.patch, null, 'ไม่แตะฐานข้อมูลเลย');
});

test('เพิ่ม/แก้รายการในใบเดิม: ราคาเก่าอยู่ ยอดคิดใหม่ แถวใหม่ที่ไม่มีราคา → ฝั่งเขากลับเป็นรอกรอก', async () => {
  const db = chainDb([{
    id: 'q1', user_id: 'u1', direction: 'theirs', status: 'filled', manual_total: false, total: 700, note: 'เดิม',
    partner_name: 'ร้านดีเยี่ยมโฟโต้',
    items: [{ name: 'ป้าย', size: null, qty: 2, unit: 'ผืน', price: 350 }],
  }]);
  const out = await updateQuote('u1', 'q1', {
    items: [{ name: 'ป้าย', qty: 2, unit: 'ผืน', price: 350 }, { name: 'ป้ายใหม่ที่เพิ่ม', qty: 1 }],
  }, db);
  assert.equal(out.items.length, 2);
  assert.equal(out.total, 700, 'แถวใหม่ยังไม่มีราคา ไม่นับ — ราคาเดิมของคู่ค้ายังอยู่');
  assert.equal(out.status, 'waiting', 'มีแถวใหม่ให้คู่ค้ากรอก');
  assert.equal(out.note, 'เดิม', 'ไม่ส่งโน้ตมา = ไม่ทับของเดิม');
  // ใบของคนอื่น/ไม่มีจริง = null · ไม่มีรายการเลย = ปัดตกเหมือนตอนสร้าง
  assert.equal(await updateQuote('other', 'q1', { items: [{ name: 'x' }] }, db), null);
  await assert.rejects(() => updateQuote('u1', 'q1', { items: [{ name: ' ' }] }, db), (e) => e.code === 'no_items');
});

test('เพิ่ม/แก้รายการในใบเดิม: ยอดที่คู่ค้าพิมพ์รวมเอง (manual) ไม่ถูกทับ · ฝั่งเราไม่ถอยเป็นรอกรอก', async () => {
  const db = chainDb([
    { id: 'm1', user_id: 'u1', direction: 'theirs', status: 'filled', manual_total: true, total: 999, items: [{ name: 'ก', qty: 1, price: 100 }] },
    { id: 'o1', user_id: 'u1', direction: 'ours', status: 'filled', manual_total: false, total: 100, items: [{ name: 'ก', qty: 1, price: 100 }] },
  ]);
  const m = await updateQuote('u1', 'm1', { items: [{ name: 'ก', qty: 1, price: 100 }, { name: 'ข', qty: 1, price: 50 }] }, db);
  assert.equal(m.total, 999, 'ยอดรวมที่คู่ค้าพิมพ์เองคงไว้');
  const o = await updateQuote('u1', 'o1', { items: [{ name: 'ก', qty: 1, price: 100 }, { name: 'ข', qty: 3, price: 50 }] }, db);
  assert.equal(o.total, 250);
  assert.equal(o.status, 'filled', 'ฝั่งเราร้านกรอกเอง ไม่มีขั้นรอคู่ค้า');
});

test('เคลียร์แล้ว / เก็บเข้าประวัติ / กู้คืน: ไม่ลบทิ้งถาวร และจำกัดเฉพาะใบของเจ้าของ', async () => {
  const db = chainDb([{ id: 'q1', user_id: 'u1', archived_at: null, settled_at: null, created_at: 'x' }]);
  assert.ok((await settleQuote('u1', 'q1', true, db)).settled_at);
  assert.equal((await settleQuote('u1', 'q1', false, db)).settled_at, null);
  assert.equal(await settleQuote('other', 'q1', true, db), null);

  assert.equal(await deleteQuote('u1', 'q1', db), true);
  assert.equal(db.rows.length, 1, 'แถวยังอยู่ในฐานข้อมูล — ไม่ได้ลบจริง');
  assert.ok(db.rows[0].archived_at, 'แค่ติดเวลาเก็บเข้าประวัติ');
  assert.equal(await deleteQuote('u1', 'q1', db), false, 'เก็บซ้ำ = ไม่เจอใบที่ใช้อยู่');
  assert.equal((await listQuotes('u1', 200, db)).length, 0, 'หายจากลิสต์ปกติ');
  assert.equal((await listQuotes('u1', 200, db, { archived: true })).length, 1, 'อยู่ในลิสต์ประวัติ');
  assert.equal(await restoreQuote('u1', 'q1', db), true);
  assert.equal(db.rows[0].archived_at, null);
  assert.equal(await restoreQuote('u1', 'q1', db), false);
  assert.equal(await deleteQuote('other', 'q1', db), false, 'ใบคนอื่นเก็บเข้าประวัติไม่ได้');
});

test('สรุปรายร้าน: รวมที่เราต้องจ่ายเขา / ที่เขาต้องจ่ายเรา / คงเหลือ — ตามตัวอย่างร้านดีเยี่ยมโฟโต้', () => {
  const q = (o) => ({ partnerName: 'ร้านดีเยี่ยมโฟโต้ (ท่าวังผา)', direction: 'theirs', total: 0, settledAt: null, archivedAt: null, ...o });
  const out = summarizeShops([
    q({ total: 14340 }), // เราจ้างเขา — ที่เราต้องจ่ายเขา
    q({ direction: 'ours', total: 5000 }), // เขาจ้างเรา
    q({ direction: 'ours', total: 1200, partnerName: ' ร้านดีเยี่ยมโฟโต้   (ท่าวังผา) ' }), // ชื่อเดียวกันต่างช่องว่าง = ร้านเดียวกัน
    q({ total: 999, settledAt: '2026-12-10' }), // เคลียร์แล้ว ไม่นับคงเหลือ
    q({ total: 777, archivedAt: '2026-12-11' }), // เก็บเข้าประวัติ ไม่นับ
    q({ partnerName: 'ร้านบ้านสวน', direction: 'ours', total: 300 }),
    q({ partnerName: 'ร้านบ้านสวน', total: null }), // ยังไม่มียอด (รอราคา)
  ]);
  assert.equal(out.rows.length, 2);
  const d = out.rows.find((r) => r.key === shopKey('ร้านดีเยี่ยมโฟโต้ (ท่าวังผา)'));
  assert.equal(d.payThem, 14340);
  assert.equal(d.theyPayUs, 6200);
  assert.equal(d.net, 6200 - 14340, 'ลบ = เราต้องจ่ายเขา');
  assert.equal(d.settledPayThem, 999);
  const b = out.rows.find((r) => r.name === 'ร้านบ้านสวน');
  assert.equal(b.net, 300);
  assert.equal(b.unpriced, 1, 'ใบที่ยังไม่มียอดบอกไว้ ไม่นับเป็น 0 เงียบ ๆ');
  assert.deepEqual(out.total, { payThem: 14340, theyPayUs: 6500, net: 6500 - 14340 });
  assert.equal(out.rows[0].name, 'ร้านดีเยี่ยมโฟโต้ (ท่าวังผา)', 'เรียงร้านที่ยอดคงเหลือมากสุดขึ้นก่อน');
  assert.equal(netText(-8140, String), 'เราต้องจ่ายเขา ฿8140');
  assert.equal(netText(300, String), 'เขาต้องจ่ายเรา ฿300');
  assert.equal(netText(0), 'ไม่มียอดคงเหลือ');
  assert.deepEqual(summarizeShops([]).rows, []);
  assert.deepEqual(summarizeShops(undefined).total, { payThem: 0, theyPayUs: 0, net: 0 });
});

test('ใบ 2 ฝั่ง API: แก้ใบเดิม/เคลียร์/เก็บเข้าประวัติ/กู้คืน เจ้าของเท่านั้น และ POST บอกฝั่งของใบ', async () => {
  const calls = [];
  const app = express();
  app.use(
    '/api',
    createApiRouter({
      verify: async (token) => ({ userId: token }),
      resolveProfile: async (uid) => ({ id: 'owner1', line_user_id: uid }),
      findTeamFor: async (uid) =>
        uid === MEMBER_LINE ? { member: { name: 'ฟิล์ม', line_user_id: uid }, owner: { id: 'owner1', line_user_id: OWNER_LINE } } : null,
      ensureTaxonomy: async () => {},
      createQuote: async (userId, body) => {
        calls.push(['create', body.direction]);
        return { ...baseRow(), direction: body.direction === 'ours' ? 'ours' : 'theirs', settled_at: null, archived_at: null };
      },
      updateQuote: async (userId, id, body) => {
        calls.push(['update', id, body.items?.length]);
        if (id === 'none') return null;
        if (!body.items?.some((i) => i.name?.trim())) { const e = new Error('no_items'); e.code = 'no_items'; throw e; }
        return { ...baseRow(), id, items: body.items };
      },
      settleQuote: async (userId, id, settled) => {
        calls.push(['settle', id, settled]);
        return id === 'none' ? null : { ...baseRow(), id, settled_at: settled ? '2026-12-17T00:00:00Z' : null };
      },
      restoreQuote: async (userId, id) => { calls.push(['restore', id]); return id !== 'none'; },
      listQuotes: async (userId, limit, client, opt) => { calls.push(['list', opt?.archived]); return []; },
    })
  );
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = (method, path, who, body) =>
    fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who}` },
      body: body ? JSON.stringify(body) : undefined,
    });
  try {
    const made = await (await call('POST', '/quotes', OWNER_LINE, { direction: 'ours', items: [{ name: 'x', price: 1 }] })).json();
    assert.equal(made.quote.direction, 'ours');
    assert.equal(made.quote.settledAt, null);
    assert.deepEqual(calls.shift(), ['create', 'ours']);

    const edit = await call('PATCH', '/quotes/q1', OWNER_LINE, { items: [{ name: 'ป้าย' }, { name: 'เพิ่ม' }] });
    assert.equal(edit.status, 200);
    assert.deepEqual(calls.shift(), ['update', 'q1', 2]);
    assert.equal((await call('PATCH', '/quotes/none', OWNER_LINE, { items: [{ name: 'x' }] })).status, 404);
    const empty = await call('PATCH', '/quotes/q1', OWNER_LINE, { items: [{ name: ' ' }] });
    assert.equal(empty.status, 400);
    assert.equal((await empty.json()).error, 'no_items');
    calls.length = 0;

    const set = await (await call('POST', '/quotes/q1/settle', OWNER_LINE, { settled: true })).json();
    assert.ok(set.quote.settledAt);
    const unset = await (await call('POST', '/quotes/q1/settle', OWNER_LINE, { settled: false })).json();
    assert.equal(unset.quote.settledAt, null);
    assert.equal((await call('POST', '/quotes/none/settle', OWNER_LINE, {})).status, 404);

    assert.equal((await call('POST', '/quotes/q1/restore', OWNER_LINE)).status, 200);
    assert.equal((await call('POST', '/quotes/none/restore', OWNER_LINE)).status, 404);

    await call('GET', '/quotes?archived=1', OWNER_LINE);
    await call('GET', '/quotes', OWNER_LINE);
    assert.deepEqual(calls.filter((c) => c[0] === 'list'), [['list', true], ['list', false]]);

    // สมาชิกทีมโดนปัดทุกเส้นใหม่ (เรื่องเงิน/ต้นทุนของร้าน)
    for (const [m, p, b] of [
      ['PATCH', '/quotes/q1', { items: [{ name: 'x' }] }],
      ['POST', '/quotes/q1/settle', {}],
      ['POST', '/quotes/q1/restore', {}],
    ]) {
      const r = await call(m, p, MEMBER_LINE, b);
      assert.equal(r.status, 403, `${m} ${p}`);
    }
  } finally {
    server.close();
  }
});

test('ใบ 2 ฝั่ง หน้า /q: ฝั่งราคาจากร้านนัฐภรณ์อ่านอย่างเดียว ฝั่งเดิมไม่เปลี่ยน', async () => {
  const ours = { ...baseRow(), direction: 'ours', status: 'filled', total: 650, items: [{ name: 'ป้าย', size: '3×1 ม.', qty: 2, unit: 'ผืน', price: 300 }] };
  const make = (row) => {
    const app = express();
    app.use('/q', createQuotePageRouter({ getQuoteByToken: async () => row, getShopProfile: async () => ({ shop_name: 'นัฐภรณ์คัลเลอร์แล็บ' }) }));
    return app;
  };
  for (const [row, expectOurs] of [[ours, true], [baseRow(), false]]) {
    const server = make(row).listen(0);
    try {
      const html = await (await fetch(`http://127.0.0.1:${server.address().port}/q/${TOKEN}`)).text();
      assert.ok(html.includes(`"direction":"${expectOurs ? 'ours' : 'theirs'}"`), 'ฝังฝั่งของใบให้หน้ารู้');
      assert.ok(html.includes('<title>' + (expectOurs ? 'ใบเสนอราคา' : 'ใบขอราคา') + ' — นัฐภรณ์คัลเลอร์แล็บ</title>'));
    } finally {
      server.close();
    }
  }
  const qpage = readFileSync(new URL('../src/routes/quote.js', import.meta.url), 'utf8');
  assert.ok(qpage.includes("var ours = data.direction === 'ours'"));
  assert.ok(qpage.includes('readOnly = true'), 'ช่องราคา/ยอดรวมอ่านอย่างเดียวบนฝั่งเรา');
  assert.ok(qpage.includes("['#manual-note', '#pnote', '#send', '#stick'].forEach"), 'ฝั่งเราไม่มีช่องกรอก/ปุ่มส่ง/แถบลอย');
  assert.ok(qpage.includes("ours ? 'ราคาจาก: ' + (data.shopName || 'ร้านนัฐภรณ์')"), 'รูปใบหัว "ราคาจาก: ร้านนัฐภรณ์"');
});

test('หน้าร้าน /app/quote: 2 แท็บฝั่งแยกกัน · แก้/เพิ่มรายการใบเดิม · สรุปรายร้าน · ประวัติ (17-18 ธ.ค. 69)', () => {
  const owner = readFileSync(new URL('../public/liff/quote/index.html', import.meta.url), 'utf8');
  for (const id of ['dirseg', 'cnt-theirs', 'cnt-ours', 'form-title', 'list-title', 'editbar', 'edit-cancel', 'ledger-card', 'ledger', 'arch-toggle', 'archived']) {
    assert.ok(owner.includes(`id="${id}"`), id);
  }
  assert.ok(owner.includes('data-dir="theirs"') && owner.includes('data-dir="ours"'));
  assert.ok(owner.includes('ราคาจากร้านนัฐภรณ์') && owner.includes('เราจ้างเขา · เราต้องจ่ายเขา') && owner.includes('เขาจ้างเรา · เขาต้องจ่ายเรา'));
  // ส่งฝั่งของใบไปกับ POST/PATCH (เซิร์ฟเวอร์คิดเงิน ไม่เชื่อเลขจากหน้า)
  assert.ok(owner.includes('items: collectItems(), direction: dir'));
  assert.ok(owner.includes("method: 'PATCH'"), 'บันทึกการแก้ใบเดิม');
  assert.ok(owner.includes('function startEdit(q)'));
  // [18 ธ.ค. 69] ร้านบอก "ราคาของเรากรอกใหม่ไม่ต้องดึงของเขามา มันคนละงาน สร้างไว้เป็น 2 ฝั่งได้ไหม"
  // — แทนปุ่ม "ทำอีกฝั่งจากใบนี้" (ดึงรายการข้ามฝั่ง) ด้วยแท็บสองฝั่งที่แยกขาดจากกัน
  assert.ok(!owner.includes('startOtherSide') && !owner.includes('ทำอีกฝั่ง') && !owner.includes('จากใบนี้'), 'ไม่มีการดึงรายการข้ามฝั่งอีก');
  assert.ok(owner.includes("mj-quote-side"), 'จำฝั่งที่ใช้ล่าสุด');
  assert.ok(owner.includes('const drafts = { theirs: null, ours: null }'), 'ร่างฟอร์มแยกต่อฝั่ง');
  assert.ok(owner.includes('function snapshotForm()') && owner.includes('function restoreForm(snap)'));
  assert.ok(owner.includes("if (!b || b.dataset.dir === dir) return;"));
  assert.ok(owner.includes("กำลังแก้ใบอยู่ — ยกเลิกการแก้แล้วสลับฝั่งเลยไหมคะ?"), 'สลับฝั่งระหว่างแก้ใบถามก่อน ไม่ทิ้งเงียบ ๆ');
  assert.ok(owner.includes("const mine = allQuotes.filter((q) => (q.direction === 'ours') === ours)"), 'รายการแสดงเฉพาะฝั่งที่เปิด');
  assert.ok(owner.includes("'ใบราคาจากร้านนัฐภรณ์ (เขาจ้างเรา)'") && owner.includes("'ใบขอราคาจากร้านเขา (เราจ้างเขา)'"));
  // สรุปรายร้านอยู่เหนือแท็บ รวมสองฝั่ง และมาจากโมดูลกลาง (เทสต์ตรงได้) ไม่คิดซ้ำในหน้า
  assert.ok(owner.indexOf('id="ledger-card"') < owner.indexOf('id="dirseg"'), 'สรุปอยู่เหนือแท็บ');
  assert.ok(owner.indexOf('id="dirseg"') < owner.indexOf('id="formcard"'), 'แท็บอยู่เหนือฟอร์ม (ฟอร์มเป็นของฝั่งที่เลือก)');
  assert.ok(owner.includes("import('/app/quote/ledger.js')"));
  assert.ok(owner.includes('ledgerMod.summarizeShops(allQuotes)'));
  assert.ok(owner.includes('เราต้องจ่ายเขา') && owner.includes('เขาต้องจ่ายเรา') && owner.includes('คงเหลือ'));
  // เคลียร์แล้ว / เก็บเข้าประวัติ (ไม่ลบถาวร) / กู้คืน
  assert.ok(owner.includes("'/settle', { method: 'POST'"));
  assert.ok(owner.includes("'/restore', { method: 'POST' }"));
  assert.ok(owner.includes("api('/quotes?archived=1')"));
  assert.ok(owner.includes('ไม่ได้ลบทิ้ง — กู้คืนได้จาก'));
  assert.ok(!owner.includes('ลิงก์ที่ส่งไปแล้วจะเปิดไม่ได้อีก'), 'ข้อความเตือนลบถาวรเดิมถูกแทนที่');
});
