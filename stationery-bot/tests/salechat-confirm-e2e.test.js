// The button on an order card sends "ยืนยันคำสั่งซื้อ <เลขที่>" back into the chat. This runs the real server (src/server.js) and sends
// that text as LINE would: the customer gets a thank-you that names the order, also after they have chosen a person to talk to.
// A stand-in for LINE records every call the bot makes. Nothing is sent to a real LINE account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SECRET = 'test-channel-secret';
const CUSTOMER = 'U' + '2'.repeat(32);
const shop = JSON.parse(readFileSync(new URL('../data/shop.json', import.meta.url), 'utf8'));
const THANKS = /ได้รับการยืนยันคำสั่งซื้อ/;

async function harness() {
  const h = { lineCalls: [], logs: '', dir: mkdtempSync(join(tmpdir(), 'confirm-e2e-')) };
  writeFileSync(join(h.dir, 'shop.json'), JSON.stringify(shop));
  h.lineSrv = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    let body = null;
    try {
      body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
    } catch {
      body = null;
    }
    h.lineCalls.push({ method: req.method, path: req.url, body });
    res.writeHead(200, { 'content-type': 'application/json' });
    if (req.url.startsWith('/v2/bot/profile/')) return res.end(JSON.stringify({ displayName: 'ลูกค้า', pictureUrl: 'https://example.com/p.png' }));
    res.end('{}');
  });
  await new Promise((r) => h.lineSrv.listen(0, '127.0.0.1', r));
  const env = {
    ...process.env,
    LINE_CHANNEL_ACCESS_TOKEN: 'test-token',
    LINE_CHANNEL_SECRET: SECRET,
    TEST_LINE_BASE: `http://127.0.0.1:${h.lineSrv.address().port}`,
    SHOP_FILE: join(h.dir, 'shop.json'),
    NODE_OPTIONS: `--import ${fileURLToPath(new URL('./helpers/redirect-fetch.mjs', import.meta.url))}`,
  };
  // no database in this test: the sale chat, the drafts and the web-order cards stay off
  for (const k of [
    'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SALECHAT_SUPABASE_URL', 'SALECHAT_SERVICE_ROLE_KEY',
    'CHATDRAFTS_SUPABASE_URL', 'CHATDRAFTS_SERVICE_ROLE_KEY', 'CHATORDERS_MODE', 'CHATDRAFTS_MODE',
    'SALECHAT_MODE', 'WEBCARDS_MODE', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'BOT_PAUSED',
  ]) delete env[k];
  const probe = createServer();
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  h.port = probe.address().port;
  await new Promise((r) => probe.close(r));
  env.PORT = String(h.port);
  h.server = spawn(process.execPath, ['src/server.js'], { cwd: ROOT, env });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not start: ' + h.logs)), 8000);
    const on = (d) => {
      h.logs += d.toString();
      if (/listening on/.test(h.logs)) {
        clearTimeout(t);
        resolve();
      }
    };
    h.server.stdout.on('data', on);
    h.server.stderr.on('data', on);
  });
  let seq = 0;
  const base = (userId) => ({ mode: 'active', timestamp: Date.now(), replyToken: 'rt' + ++seq, webhookEventId: 'ev' + h.port + '-' + seq, source: { type: 'user', userId } });
  h.text = (t, userId = CUSTOMER) => ({ ...base(userId), type: 'message', message: { id: 'm' + seq, type: 'text', text: t } });
  h.post = (...events) => {
    const body = JSON.stringify({ destination: 'U' + '0'.repeat(32), events });
    return fetch(`http://127.0.0.1:${h.port}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-line-signature': createHmac('sha256', SECRET).update(body).digest('base64') },
      body,
    });
  };
  h.until = async (cond, ms = 5000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const v = cond();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('timed out; server log:\n' + h.logs.slice(-600) + '\nLINE calls: ' + JSON.stringify(h.lineCalls.map((c) => c.path)));
  };
  h.settle = (ms = 500) => new Promise((r) => setTimeout(r, ms));
  h.replies = () => h.lineCalls.filter((c) => c.path === '/v2/bot/message/reply');
  h.stop = async () => {
    h.server.kill();
    await new Promise((r) => h.lineSrv.close(r));
    rmSync(h.dir, { recursive: true, force: true });
  };
  return h;
}

test('real server: the confirm text gets a thank-you that names the order, and no contact card', async (t) => {
  const h = await harness();
  t.after(h.stop);
  const r = await h.post(h.text('ยืนยันคำสั่งซื้อ ORD-2569-00001'));
  assert.equal(r.status, 200);
  const reply = await h.until(() => h.replies()[0]);
  const json = JSON.stringify(reply.body.messages);
  assert.match(json, /ได้รับการยืนยันคำสั่งซื้อ ORD-2569-00001 แล้ว/);
  assert.doesNotMatch(json, /ต้องการติดต่อใครคะ/);
  await h.settle(300);
  assert.equal(h.replies().length, 1);
});

test('real server: the confirm text still gets its thank-you after the customer has chosen a person to talk to', async (t) => {
  const h = await harness();
  t.after(h.stop);
  const person = shop.contact.people[0].name;
  await h.post(h.text('ติดต่อ ' + person)); // the customer picks a person: the bot goes quiet for them
  await h.settle(500);
  await h.post(h.text('ยืนยันคำสั่งซื้อ ORD-2569-00002'));
  const reply = await h.until(() => h.replies().find((c) => THANKS.test(JSON.stringify(c.body.messages))));
  assert.match(JSON.stringify(reply.body.messages), /ORD-2569-00002/);
});

test('real server: a plain "ยืนยัน" without an order number is not taken as a confirmation', async (t) => {
  const h = await harness();
  t.after(h.stop);
  await h.post(h.text('ยืนยัน'));
  await h.settle(700);
  assert.equal(h.replies().some((c) => THANKS.test(JSON.stringify(c.body.messages))), false);
});

test('real server: the edit button text gets a reply that asks for the change in writing, and the admins are told', async (t) => {
  const h = await harness();
  t.after(h.stop);
  const r = await h.post(h.text('✏️ ขอแก้ไขออเดอร์ ORD-2569-00010'));
  assert.equal(r.status, 200);
  const reply = await h.until(() => h.replies()[0]);
  const json = JSON.stringify(reply.body.messages);
  assert.match(json, /รับคำขอแก้ไขออเดอร์ ORD-2569-00010 แล้วค่ะ/);
  assert.match(json, /พิมพ์มาได้เลยค่ะ ต้องการแก้ไขตรงไหนคะ/);
  assert.doesNotMatch(json, /ต้องการติดต่อใครคะ/);
  const alert = await h.until(() => h.lineCalls.find((c) => c.path.startsWith('/v2/bot/message/push') && /ลูกค้าขอแก้ไขออเดอร์ ORD-2569-00010/.test(JSON.stringify(c.body))));
  assert.ok(alert);
});
