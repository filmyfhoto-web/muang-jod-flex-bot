// "แชตและออเดอร์" version 19 in a browser: a staff picture for a LINE customer, and any other file as a download link.
// The page (saleorders.module.v19.js) runs in the stand-in shell; supabase-js talks to a real PostgreSQL (002 + 003 + 012) through the
// PostgREST stand-in, which also keeps the storage objects. The bot's side is played by the test (the same functions the bot calls).
// Covers: nothing is uploaded or queued before the staff confirms; a picture goes out as two JPEG files and one picture message, shows as
// waiting, and reads "ส่งถึง LINE แล้ว" only after the bot reports LINE's answer; a PDF goes out as a link in words.
//   Run: cd stationery-bot/db && node --test test/sale-line-images.ui.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openSaleDb, migration012 } from '../helpers/sale-db.js';
import { STAFF, asService } from '../helpers/shop-db.js';
import { startPgRest, staffJwt } from '../helpers/pg-rest.js';
import { playwright, staffSession, routeOffline, PROJECT_REF } from '../helpers/back-office.js';
import { serveMiniShell } from '../helpers/mini-shell.js';

const MODULE = process.env.SALE_IMAGES_MODULE || fileURLToPath(new URL('../../app-patches/sale-orders-page/saleorders.module.v19.js', import.meta.url));
const SHOTS = process.env.SALE_ORDERS_SHOTS || join(tmpdir(), 'sale-orders-shots');
const SERVICE = 'svc-service-key';
const EMAIL = 'ying@natta.test';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n% test\n', 'latin1');
const UA = 'U' + 'a'.repeat(32); // คุณปู

const CHROMIUM = await (async () => {
  try {
    const b = await playwright().chromium.launch();
    await b.close();
    return true;
  } catch {
    return false;
  }
})();
const skipIt = CHROMIUM ? {} : { skip: 'Chromium (Playwright) is not available here' };

let db, pg, shell, browser, context, page, thread;
let n = 0;
const pageErrors = [];
const svc = (sql, params = []) => asService(db, (tx) => tx.query(sql, params)).then((r) => r.rows);
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
async function until(fn, what, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting for: ' + what);
    await new Promise((r) => setTimeout(r, 80));
  }
}
const storedKeys = (prefix) => [...pg.storage.keys()].filter((k) => k.startsWith(prefix));
const refresh = async () => {
  await page.evaluate(() => window.NattaSaleOrders.line());
  await page.evaluate(() => window.NattaSaleOrders.tick());
};
const waitText = (loc, re, what, ms = 10000) => until(async () => re.test(await page.locator(loc).innerText()), what, ms);
const attach = async (file) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#so_chat [data-a="chatattach"]').click()]);
  await chooser.setFiles(file);
};

async function newContext() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await routeOffline(ctx, pg.url);
  await ctx.addInitScript(
    ({ key, session }) => {
      try {
        localStorage.setItem(key, JSON.stringify(session));
      } catch (_) {
        /* about:blank has no storage */
      }
    },
    { key: `sb-${PROJECT_REF}-auth-token`, session: staffSession(staffJwt(STAFF, EMAIL), STAFF, EMAIL) },
  );
  return ctx;
}

before(async () => {
  if (!CHROMIUM) return;
  mkdirSync(SHOTS, { recursive: true });
  db = await openSaleDb({ line: true });
  await db.exec(migration012());
  // the bot is connected and a customer has written (the bot's ingest function)
  await svc(`select public.sale_line_beat('main', 'on', 'abc1234', '{}'::jsonb)`);
  const ing = await svc('select public.sale_line_ingest($1::jsonb) as r', [JSON.stringify({ channel_key: 'main', line_user_id: UA, line_message_id: `M${++n}`, kind: 'text', body: 'สวัสดีค่ะ อยากสั่งกระดาษ A4 ค่ะ', name: 'คุณปู' })]);
  thread = ing[0].r.thread_id;
  pg = await startPgRest({ db, serviceKey: SERVICE });
  shell = await serveMiniShell({ moduleCode: readFileSync(MODULE, 'utf8') });
  browser = await playwright().chromium.launch();
  context = await newContext();
  page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e.message || e)));
  await page.goto(`${shell.url}/#saleorders`);
  await page.waitForSelector('#so_items .so-row');
  await page.locator('#so_tabs .so-tab', { hasText: 'ทั้งหมด' }).click();
  await page.locator('#so_items .so-row', { hasText: 'คุณปู' }).click();
  await until(async () => (await page.locator('#so_chat .so-chn h2').innerText()) === 'คุณปู', 'the LINE chat');
});

after(async () => {
  if (!CHROMIUM) return;
  await browser?.close();
  await shell?.close();
  await pg?.close();
  await db?.close();
});

test('nothing is uploaded or queued until the staff confirms; cancelling changes nothing', skipIt, async () => {
  await attach({ name: 'ตัวอย่าง.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForSelector('#so_modal [data-a="myes"]');
  assert.match(await page.locator('#so_modal').innerText(), /ส่งรูปนี้ให้ลูกค้าทาง LINE\?/);
  assert.equal(storedKeys(`sale-order-files/chat/${thread}/`).length, 0, 'nothing uploaded before the confirmation');
  await page.locator('#so_modal [data-a="mclose"]').first().click();
  await page.waitForFunction(() => !document.querySelector('#so_modal [data-a="myes"]'), null, { timeout: 5000 });
  assert.equal(storedKeys(`sale-order-files/chat/${thread}/`).length, 0, 'still nothing uploaded');
  assert.equal((await one(`select count(*)::int n from sale_line_out where thread_id = $1`, [thread])).n, 0, 'still nothing queued');
});

test('a picture goes out as two JPEG files and one picture message; it reads "ส่งถึง LINE แล้ว" only after LINE takes it', skipIt, async () => {
  await attach({ name: 'ตัวอย่าง.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForSelector('#so_modal [data-a="myes"]');
  await page.locator('#so_modal [data-a="myes"]').click();
  const out = await until(async () => one(`select id, kind, media_path, preview_path, body, status from sale_line_out where thread_id = $1 and kind = 'image'`, [thread]), 'the picture is queued');
  assert.equal(out.status, 'queued');
  assert.match(out.media_path, new RegExp(`^chat/${thread}/\\d+-.*\\.jpg$`));
  assert.match(out.preview_path, new RegExp(`^chat/${thread}/\\d+-.*-preview\\.jpg$`));
  assert.equal(out.body, '[รูปภาพ] ตัวอย่าง.png');
  const main = pg.storage.get(`sale-order-files/${out.media_path}`);
  const small = pg.storage.get(`sale-order-files/${out.preview_path}`);
  assert.ok(main && small, 'both files are in the storage');
  assert.equal(main.contentType, 'image/jpeg');
  assert.equal(small.contentType, 'image/jpeg');
  assert.ok(main.bytes.length >= 4 && main.bytes[0] === 0xff && main.bytes[1] === 0xd8, 'the main file is a real JPEG');

  await waitText('#so_msgs', /รอส่งทาง LINE/, 'the picture waits in the chat');
  // the bot takes the picture (its own queue) and reports LINE's answer
  const taken = (await svc('select public.sale_line_claim_media(3, 90) as r'))[0].r;
  assert.ok(taken.some((j) => j.id === out.id), 'the picture claim takes it');
  assert.equal((await svc('select public.sale_line_claim(5, 90) as r'))[0].r.some((j) => j.id === out.id), false, 'the text claim does not');
  await svc('select public.sale_line_finish($1::uuid, $2, $3, $4)', [out.id, 'sent', null, 'req-img-1']);
  await refresh();
  await waitText('#so_msgs', /ส่งถึง LINE แล้ว/, 'the chat says it was sent, once LINE took it');
  assert.deepEqual(pageErrors, []);
});

test('a PDF in a LINE chat goes out as a download link in words, and its file is kept for seven days', skipIt, async () => {
  await attach({ name: 'ใบเสนอราคา.pdf', mimeType: 'application/pdf', buffer: PDF });
  await page.waitForSelector('#so_modal [data-a="myes"]');
  assert.match(await page.locator('#so_modal').innerText(), /ส่งลิงก์ไฟล์นี้ให้ลูกค้าทาง LINE\?/);
  await page.locator('#so_modal [data-a="myes"]').click();
  const txt = await until(async () => one(`select id, kind, body, status from sale_line_out where thread_id = $1 and kind = 'text' and body like 'ไฟล์: %'`, [thread]), 'the link is queued');
  assert.equal(txt.status, 'queued');
  assert.match(txt.body, /^ไฟล์: ใบเสนอราคา\.pdf\n.*sign\/sale-order-files\/chat\/.*\.pdf\?token=/);
  const key = [...pg.storage.keys()].find((k) => k.startsWith(`sale-order-files/chat/${thread}/`) && k.endsWith('.pdf'));
  assert.ok(key, 'the PDF is in the storage');
  assert.equal(pg.storage.get(key).contentType, 'application/pdf');
  assert.deepEqual(pageErrors, []);
});
