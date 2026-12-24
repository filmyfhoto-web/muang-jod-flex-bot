import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import { createApiRouter } from '../src/routes/api.js';
import { sanitizeOffer, getOfferByToken, MAX_OFFER_ITEMS } from '../src/services/offerService.js';
import { renderOfferHtml, offerData, validUntil } from '../src/routes/offer.js';
import { parseOfferText, parseOfferLine, sellFromCost } from '../public/liff/offer/parse.js';

process.env.LIFF_ID = '1234567890-abcdefgh';

// ใบเสนอราคาให้ลูกค้า (24 ธ.ค. 69): เซิร์ฟเวอร์คิดยอดเอง · ต้นทุน/กำไรห้ามรั่วไปหน้าลูกค้า

test('sanitizeOffer: ยอดคิดที่เซิร์ฟเวอร์ — ไม่เชื่อตัวเลขรวมจากเบราว์เซอร์ · ส่วนลดไม่เกินยอด', () => {
  const out = sanitizeOffer({
    customerName: ' รร.บ้านดอน ', subject: 'ป้ายกีฬาสี', issueDate: '2026-12-24', validDays: 14,
    total: 1, subtotal: 1, // ต้องถูกเมิน
    items: [
      { name: 'ไวนิล', qty: 3, unit: 'ผืน', price: 455, cost: 350 },
      { name: 'สติ๊กเกอร์', qty: '10', price: '25.5' },
    ],
    discount: 100, markupPct: 30, round: '5', note: 'มัดจำ 50%',
  });
  assert.equal(out.error, undefined);
  const f = out.fields;
  assert.equal(f.items[0].amount, 1365);
  assert.equal(f.items[1].amount, 255);
  assert.equal(f.discount, 100);
  assert.equal(f.total, 1520);
  assert.equal(f.customer_name, 'รร.บ้านดอน');
  assert.equal(f.valid_days, 14);
  assert.deepEqual(f.cost, { costs: [350, null], markupPct: 30, round: '5' });
  // ส่วนลดเกินยอด → ติดเพดานที่ยอดรวม ไม่ติดลบ
  assert.equal(sanitizeOffer({ items: [{ name: 'a', qty: 1, price: 50 }], discount: 999 }).fields.total, 0);
});

test('sanitizeOffer: ตีกลับของเสีย (ไม่มีรายการ/ไม่มีชื่อ/ราคาติดลบ/จำนวน 0/เยอะเกิน)', () => {
  const bad = (b) => assert.ok(sanitizeOffer(b).error, JSON.stringify(b).slice(0, 60));
  bad({});
  bad({ items: [] });
  bad({ items: [{ name: '', qty: 1, price: 5 }] });
  bad({ items: [{ name: 'a', qty: 1, price: -5 }] });
  bad({ items: [{ name: 'a', qty: 0, price: 5 }] });
  bad({ items: [{ name: 'a', qty: 1 }] });
  bad({ items: [{ name: 'a', qty: 1, price: 5, cost: -1 }] });
  bad({ items: [{ name: 'a', qty: 1, price: 5 }], validDays: 9999 });
  bad({ items: Array.from({ length: MAX_OFFER_ITEMS + 1 }, () => ({ name: 'a', qty: 1, price: 1 })) });
});

test('หน้าลูกค้า: อ่านเฉพาะคอลัมน์ฝั่งลูกค้า (ไม่มี cost) และโทเคนผิดรูปแบบไม่แตะฐานข้อมูล', async () => {
  let selected = '';
  const client = {
    from: () => ({
      select: (cols) => { selected = cols; return { eq: () => ({ maybeSingle: async () => ({ data: { id: 'x' }, error: null }) }) }; },
    }),
  };
  assert.deepEqual(await getOfferByToken('abcdefghijklmnopqrstuv', client), { id: 'x' });
  assert.ok(!/\bcost\b/.test(selected), selected);
  selected = '';
  assert.equal(await getOfferByToken('../etc', client), null);
  assert.equal(selected, '');
});

const OFFER = {
  user_id: 'u1', customer_name: 'รร.บ้านดอน <b>', subject: 'ป้ายกีฬาสี', issue_date: '2026-12-24', valid_days: 7,
  items: [{ name: 'ไวนิล 1x2', qty: 3, unit: 'ผืน', price: 455, amount: 1365 }],
  discount: 65, total: 1300, note: 'มัดจำ 50%',
  cost: { costs: [350], markupPct: 30 }, // ถ้าเผลอส่งมา ก็ต้องไม่โผล่
};

test('ใบเสนอราคาหน้าลูกค้า: มีรายการ/ยอด/ปุ่มรูป+A4+A5 · escape ชื่อ · ต้นทุนไม่โผล่ · วันหมดอายุคิดถูก', () => {
  const html = renderOfferHtml(OFFER, { shop_name: 'นัฐภรณ์คัลเลอร์แล็บ', phone: '081' });
  assert.ok(html.includes('เสนอราคาเบื้องต้น'));
  assert.ok(html.includes('ไม่ใช่ใบเสนอราคาฉบับจริง'), 'ต้องบอกลูกค้าว่าเป็นเอกสารเบื้องต้น');
  assert.ok(!html.includes('ลูกค้าอนุมัติ'), 'ไม่มีช่องเซ็นอนุมัติ — ยังไม่ใช่ฉบับจริง');
  assert.ok(html.includes('นัฐภรณ์คัลเลอร์แล็บ'));
  assert.ok(html.includes('รร.บ้านดอน &lt;b&gt;'));
  assert.ok(!html.includes('<b>รร.บ้านดอน <b>'));
  for (const id of ['id="make"', 'id="p-a4"', 'id="p-a5"']) assert.ok(html.includes(id), id);
  assert.ok(html.includes('ส่วนลด'));
  assert.ok(!/350|markup|"cost"|ต้นทุน|กำไร/.test(html), 'ต้นทุน/กำไรต้องไม่อยู่ในหน้าลูกค้า');
  assert.equal(validUntil(OFFER), '2026-12-31');
  assert.equal(validUntil({ ...OFFER, valid_days: 0 }), null);
  assert.equal(offerData(OFFER).total, 1300);
  assert.ok(html.includes('noindex'));
});

test('ตัวแยกข้อความราคา: บรรทัดจริง ๆ ที่ก็อปมา', () => {
  const got = parseOfferText(`ราคาดังนี้
1. ป้ายไวนิล 1x2 ม. 3 ผืน 350
2) สติ๊กเกอร์ PVC ตัดขอบ 10 แผ่น x 25 = 250
- นามบัตร 500 ใบ รวม 650 บาท
• ป้ายอคริลิค 60x90 1,200 บาท
กรอบรูป A4 ๒ อัน ๑๒๐
ค่าออกแบบ
ยอดรวม 5000
ตั้งป้าย\tป้าย\t2\t500\t1000`);
  assert.deepEqual(got[0], { name: 'ป้ายไวนิล 1x2 ม.', qty: 3, unit: 'ผืน', cost: 350 });
  assert.deepEqual(got[1], { name: 'สติ๊กเกอร์ PVC ตัดขอบ', qty: 10, unit: 'แผ่น', cost: 25 });
  assert.deepEqual(got[2], { name: 'นามบัตร', qty: 500, unit: 'ใบ', cost: 1.3 });
  assert.equal(got[3].cost, 1200, '60x90 ไม่ใช่ราคา');
  assert.equal(got[3].qty, 1);
  assert.deepEqual(got[4], { name: 'กรอบรูป A4', qty: 2, unit: 'อัน', cost: 120 }, 'เลขไทยอ่านได้');
  assert.deepEqual(got[5], { name: 'ค่าออกแบบ', qty: 1, unit: '', cost: null });
  assert.equal(got.length, 7, 'หัวข้อ "ราคาดังนี้" และ "ยอดรวม" ถูกข้าม');
  assert.equal(got[6].cost, 500);
  assert.equal(parseOfferLine('   '), null);
});

test('ราคาขาย = ต้นทุน + % ปัดขึ้นตามเลือก · ไม่มีต้นทุน = null', () => {
  assert.equal(sellFromCost(350, 30), 455);
  assert.equal(sellFromCost(23, 20, '10'), 30);
  assert.equal(sellFromCost(100, 12.5, '5'), 115);
  assert.equal(sellFromCost(100, 0), 100);
  assert.equal(sellFromCost(null, 30), null);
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
  const call = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method, headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  return { call, close: () => new Promise((r) => server.close(r)) };
}

test('API /offers: สร้าง(ยอดคิดที่เซิร์ฟเวอร์)/ดึงพร้อมต้นทุน/ลิสต์/แก้/ลบ — ของเสียถูกตีกลับ', async () => {
  const saved = [];
  const s = await serve({
    createOffer: async (uid, f) => { const o = { id: 'o1', token: 'T'.repeat(24), updated_at: 'now', ...f }; saved.push([uid, o]); return o; },
    getOffer: async (uid, id) => (id === 'o1' ? { id: 'o1', token: 'T'.repeat(24), ...saved[0][1] } : null),
    listOffers: async () => [{ id: 'o1', token: 'T'.repeat(24), customer_name: 'a', total: 10, issue_date: '2026-12-24' }],
    updateOffer: async (uid, id, f) => (id === 'o1' ? { id, token: 'T'.repeat(24), ...f } : null),
    deleteOffer: async (uid, id) => id === 'o1',
  });
  try {
    const body = { customerName: 'a', items: [{ name: 'x', qty: 2, price: 100, cost: 60 }], discount: 20, markupPct: 40, total: 1 };
    const made = await s.call('POST', '/offers', body);
    assert.equal(made.status, 200);
    assert.equal(made.body.offer.url, '/o/' + 'T'.repeat(24));
    assert.equal(made.body.offer.total, 180, 'total ที่เบราว์เซอร์ส่งมา (1) ถูกเมิน');
    assert.deepEqual(made.body.offer.cost.costs, [60]);
    assert.equal(saved[0][0], 'user-1');
    assert.equal((await s.call('GET', '/offers/o1')).body.offer.cost.markupPct, 40);
    assert.equal((await s.call('GET', '/offers/zzz')).status, 404);
    assert.equal((await s.call('GET', '/offers')).body.offers[0].url, '/o/' + 'T'.repeat(24));
    assert.equal((await s.call('PATCH', '/offers/o1', body)).status, 200);
    assert.equal((await s.call('PATCH', '/offers/nope', body)).status, 404);
    assert.equal((await s.call('POST', '/offers', { items: [] })).status, 400);
    assert.equal((await s.call('DELETE', '/offers/o1')).status, 200);
    assert.equal((await s.call('DELETE', '/offers/nope')).status, 404);
  } finally {
    await s.close();
  }
});

test('หน้าเสนอราคา: ล็อกด้วยโทเคน · เปิดมาคิดเลขได้ไม่เด้ง · วางแล้วแยก · ราคาขายแก้มือไม่ถูก % ทับ · ใบลูกค้าไม่มีต้นทุน', () => {
  const page = readFileSync(new URL('../public/liff/offer/index.html', import.meta.url), 'utf8');
  assert.ok(page.includes("import { parseOfferText, sellFromCost } from './parse.js'"));
  assert.ok(page.includes("api('/offers'"));
  assert.ok(page.includes('if (k === \'price\') r.manual = true;'));
  assert.ok(page.includes('if (all || !r.manual) r.price = autoPrice(r);'));
  assert.ok(page.includes('if (known) loadOld();'));
  assert.ok(page.includes('เห็นเฉพาะร้าน'));
  const home = readFileSync(new URL('../public/liff/home/index.html', import.meta.url), 'utf8');
  assert.ok(home.includes('href="/app/offer/"'));
});

test('เลือกชื่อร้านที่หัวใบเองได้: ตั้งชื่อเองแล้วไม่เอาที่อยู่/เบอร์/เลขภาษีของร้านหลักมาปน · เว้นว่าง = ใช้ของร้านหลัก', () => {
  const shop = { shop_name: 'นัฐภรณ์คัลเลอร์แล็บ', phone: '081-111', address: 'เชียงกลาง', tax_id: '1234567890123', footer_note: 'ขอบคุณค่ะ' };
  const own = renderOfferHtml({ ...OFFER, shop_name: 'ร้านเมืองจอด', shop_contact: 'โทร 099-999' }, shop);
  assert.ok(own.includes('ร้านเมืองจอด'));
  assert.ok(own.includes('โทร 099-999'));
  for (const leak of ['นัฐภรณ์คัลเลอร์แล็บ', '081-111', 'เชียงกลาง', '1234567890123', 'ขอบคุณค่ะ']) assert.ok(!own.includes(leak), leak);
  const main = renderOfferHtml(OFFER, shop);
  assert.ok(main.includes('นัฐภรณ์คัลเลอร์แล็บ') && main.includes('081-111'));
  const f = sanitizeOffer({ shopName: '  ร้านเมืองจอด ', shopContact: ' โทร 099 ', items: [{ name: 'a', qty: 1, price: 5 }] }).fields;
  assert.equal(f.shop_name, 'ร้านเมืองจอด');
  assert.equal(f.shop_contact, 'โทร 099');
  assert.equal(sanitizeOffer({ items: [{ name: 'a', qty: 1, price: 5 }] }).fields.shop_name, null);
});
