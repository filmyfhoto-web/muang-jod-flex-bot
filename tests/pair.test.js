import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import express from 'express';
import {
  startPair,
  claimPair,
  consumePair,
  createBrowserSession,
  resolveBrowserSession,
  _resetPairState,
} from '../src/services/pairService.js';
import { createApiRouter } from '../src/routes/api.js';

/* จับคู่คอมกับม่วง — "เด้งเข้าไลน์ตลอดเลยค่ะ ใช้งานไม่ได้เลย" (30 พ.ย. 69)
 *
 * หน้าเว็บนอกไลน์เคยพึ่งหน้าล็อกอินของ LINE ซึ่งบนเครื่องร้านเด้งเข้าแอปไลน์
 * ทุกครั้ง — แทนที่ด้วย: คอมโชว์เลข 6 หลัก → ร้านพิมพ์ "จับคู่ <เลข>" ให้ม่วง
 * ในไลน์มือถือ → คอมได้เซสชัน sess_... ใช้แทนโทเคน LIFF
 *
 * หลักที่ปัก:
 *   1. เลข 6 หลักเดี่ยว ๆ ขโมยเซสชันไม่ได้ — คนเคลมต้องผ่านด่านผู้ใช้ของแชต
 *      และโทเคนโพลล์อยู่กับคอมเท่านั้น · รหัสอายุสั้น ใช้ครั้งเดียวแล้วเผาทิ้ง
 *   2. เซสชันเก็บเป็นแฮช หมดอายุได้ และผ่านด่าน API ด้วยรูปร่างเดียวกับ LIFF
 *   3. เส้นทาง /pair อยู่เหนือด่านล็อกอิน (คอมยังไม่มีตัวตนตอนขอรหัส) */

const OWNER_LINE = 'U' + 'a'.repeat(32);

function fakeSessDb() {
  const rows = [];
  return {
    rows,
    from(table) {
      assert.equal(table, 'browser_sessions');
      return {
        insert: async (row) => {
          rows.push({ id: 'id' + rows.length, created_at: new Date().toISOString(), ...row });
          return { error: null };
        },
        select: () => ({
          eq: (col, val) => ({
            maybeSingle: async () => ({ data: rows.find((r) => r[col] === val) || null, error: null }),
            order: async () => ({ data: rows.filter((r) => r[col] === val) }),
          }),
        }),
        update: (patch) => ({
          eq: (col, val) => {
            const r = rows.find((x) => x[col] === val);
            if (r) Object.assign(r, patch);
            return Promise.resolve({ error: null });
          },
        }),
        delete: () => ({
          in: async (col, ids) => {
            for (const id of ids) {
              const i = rows.findIndex((r) => r[col] === id);
              if (i >= 0) rows.splice(i, 1);
            }
            return { error: null };
          },
        }),
      };
    },
  };
}

test('จับคู่: ครบวงจร ขอรหัส→เคลมในแชต→โพลล์ได้เซสชัน และรหัสถูกเผาทิ้งทันที', async () => {
  _resetPairState();
  const db = fakeSessDb();
  const p = startPair();
  assert.match(p.code, /^\d{6}$/);
  assert.ok(p.expiresInSec >= 250);

  assert.deepEqual(await consumePair(p.token, { db }), { status: 'waiting' });
  assert.equal(claimPair(p.code, OWNER_LINE), true);
  assert.equal(claimPair(p.code, 'U' + 'z'.repeat(32)), false, 'รหัสถูกจองแล้ว คนอื่นเคลมซ้ำไม่ได้');

  const out = await consumePair(p.token, { db });
  assert.equal(out.status, 'ok');
  assert.ok(out.session.startsWith('sess_'));
  assert.equal(db.rows.length, 1);
  assert.equal(db.rows[0].line_user_id, OWNER_LINE);
  assert.ok(!db.rows[0].token_hash.includes(out.session.slice(5, 20)), 'เก็บแฮช ไม่เก็บโทเคนดิบ');

  assert.deepEqual(await consumePair(p.token, { db }), { status: 'expired' }, 'โทเคนโพลล์ใช้ครั้งเดียว');
});

test('จับคู่: รหัสผิดหรือหมดเวลา เคลม/โพลล์ไม่ผ่าน', async () => {
  _resetPairState();
  const now = Date.now();
  const p = startPair(now);
  assert.equal(claimPair('000000', OWNER_LINE, now), p.code === '000000' ? true : false);
  assert.equal(claimPair(p.code, OWNER_LINE, now + 6 * 60_000), false, 'เกิน 5 นาทีรหัสตาย');
  assert.equal((await consumePair(p.token, { db: fakeSessDb(), now: now + 6 * 60_000 })).status, 'expired');
});

test('เซสชัน: ตรวจด้วยแฮช คนละโทเคน/หมดอายุไม่ผ่าน และคืน line user id เจ้าของ', async () => {
  _resetPairState();
  const db = fakeSessDb();
  const tok = await createBrowserSession(OWNER_LINE, { db });
  assert.deepEqual(await resolveBrowserSession(tok, { db }), { userId: OWNER_LINE });
  assert.equal(await resolveBrowserSession('sess_' + '0'.repeat(48), { db }), null);
  assert.equal(await resolveBrowserSession('liff-token-อื่น', { db }), null, 'ไม่ใช่ sess_ ไม่แตะตาราง');

  const now = Date.now();
  const old = await createBrowserSession('U' + 'b'.repeat(32), { db, now: now - 61 * 86_400_000 });
  assert.equal(await resolveBrowserSession(old, { db, now }), null, 'เกิน 60 วันหมดอายุ');
});

test('API: /pair อยู่เหนือด่านล็อกอิน และโทเคน sess_ ผ่านด่านได้เหมือนโทเคน LIFF', async () => {
  process.env.LIFF_ID = process.env.LIFF_ID || '1234567890-abcdefgh';
  const app = express();
  app.use(
    '/api',
    createApiRouter({
      pairStart: () => ({ code: '123456', token: 'pt1', expiresInSec: 300 }),
      pairConsume: async (t) => (t === 'pt1' ? { status: 'ok', session: 'sess_live' } : { status: 'expired' }),
      resolveSession: async (t) => (t === 'sess_live' ? { userId: OWNER_LINE } : null),
      verify: async () => null, // โทเคน LIFF ไม่เกี่ยวกับเทสต์นี้ — sess_ ต้องไม่ตกมาทางนี้
      resolveProfile: async (uid) => ({ id: 'owner1', line_user_id: uid }),
      findTeamFor: async () => null,
      ensureTaxonomy: async () => {},
      listQuotes: async () => [],
    })
  );
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  try {
    const st = await (await fetch(base + '/pair/start', { method: 'POST' })).json();
    assert.equal(st.code, '123456');
    const ok = await (await fetch(base + '/pair/poll?t=pt1')).json();
    assert.deepEqual(ok, { status: 'ok', session: 'sess_live' });
    assert.equal((await fetch(base + '/pair/poll?t=ตาย')).status, 404);

    const authed = await fetch(base + '/quotes', { headers: { Authorization: 'Bearer sess_live' } });
    assert.equal(authed.status, 200, 'เซสชันคอมผ่านด่านเหมือนโทเคน LIFF');
    assert.equal((await fetch(base + '/quotes', { headers: { Authorization: 'Bearer sess_fake' } })).status, 401);
  } finally {
    server.close();
  }
});

test('สายไฟครบ: คำสั่งแชต "จับคู่" + เส้น /pair มาก่อนด่าน + หน้าเว็บนอกไลน์ใช้เซสชัน', () => {
  const handler = readFileSync(new URL('../src/handlers/messageHandler.js', import.meta.url), 'utf8');
  assert.match(handler, /\^จับคู่\\s\*\(\\d\{6\}\)\$/);
  assert.ok(handler.includes('claimPair(pairAsk[1]'));

  const api = readFileSync(new URL('../src/routes/api.js', import.meta.url), 'utf8');
  assert.ok(api.indexOf("router.post('/pair/start'") < api.indexOf('// Auth for everything below.'),
    'เส้นจับคู่ต้องอยู่เหนือด่านล็อกอิน');
  assert.ok(api.includes("token.startsWith('sess_') ? resolveSession(token)"));

  // สามหน้าที่ล็อกอิน: นอกแอปไลน์ใช้เซสชันคอม mj-sess — ในไลน์ยัง LIFF เดิม
  // และนอกไลน์ที่ยังไม่จับคู่ ต้องไปหน้าจับคู่ ไม่ใช่หน้าล็อกอินของ LINE
  // (ร้านเจอ access.line.me ค้างในแอปคอม 30 พ.ย. 69 "มันยังขึ้น")
  for (const f of ['../public/liff/quote/index.html', '../public/liff/jot/script.js']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.ok(src.includes("localStorage.getItem('mj-sess')"), f);
    assert.ok(src.includes('Line\\//i.test(navigator.userAgent)'), f);
    assert.ok(src.includes("location.replace('/app/sheet/?back="), f + ': นอกไลน์ไม่จับคู่ต้องไปหน้าจับคู่');
  }
  const sheet = readFileSync(new URL('../public/liff/sheet/index.html', import.meta.url), 'utf8');
  for (const needle of ['id="pair"', 'id="pair-code"', 'id="pair-again"', "fetch('/api/pair/start'",
    "'/api/pair/poll?t='", "startsWith('sess_')", 'pairFlow()']) {
    assert.ok(sheet.includes(needle), needle);
  }
  // จับคู่เสร็จเด้งกลับหน้าที่ส่งมา (?back=) — รับเฉพาะเส้นทางภายใน /app
  assert.ok(sheet.includes("back.startsWith('/app/') && !back.includes('//') && !back.includes('..')"));
});
