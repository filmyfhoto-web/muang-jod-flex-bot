import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liffId, liffChannelId, liffUrl, liffPage, quickFormUrl } from '../src/utils/liff.js';
import { verifyLineAccessToken } from '../src/routes/api.js';
import { safe, jobPatchSchema } from '../src/utils/validation.js';

const ENV = { LIFF_ID: '1234567890-AbCdEfGh' };

test('liff: id, channel and URL building', () => {
  assert.equal(liffId(ENV), '1234567890-AbCdEfGh');
  assert.equal(liffChannelId(ENV), '1234567890');
  assert.equal(liffUrl({}, ENV), 'https://liff.line.me/1234567890-AbCdEfGh');
  assert.equal(liffUrl({ edit: 'job-1' }, ENV), 'https://liff.line.me/1234567890-AbCdEfGh?edit=job-1');
  assert.equal(liffUrl({ edit: null, tab: 'today' }, ENV), 'https://liff.line.me/1234567890-AbCdEfGh?tab=today');
});

test('liff: unset or malformed id disables every LIFF link', () => {
  for (const env of [{}, { LIFF_ID: '' }, { LIFF_ID: 'not-a-liff-id' }, { LIFF_ID: '1234567890' }]) {
    assert.equal(liffId(env), null);
    assert.equal(liffUrl({ edit: 'x' }, env), null);
  }
});

// A stub LINE API: /verify describes the token, /profile identifies its owner.
function lineApi({ clientId = '1234567890', expiresIn = 2000, userId = 'U-line-1', verifyOk = true, profileOk = true } = {}) {
  return async (url) => {
    if (String(url).includes('/oauth2/v2.1/verify')) {
      return { ok: verifyOk, json: async () => ({ client_id: clientId, expires_in: expiresIn }) };
    }
    return { ok: profileOk, json: async () => ({ userId, displayName: 'ฟิล์ม' }) };
  };
}

test('verifyLineAccessToken: accepts a live token from our own channel', async () => {
  const user = await verifyLineAccessToken('tok-1', {
    fetchImpl: lineApi(),
    channelId: '1234567890',
    now: 1,
  });
  assert.equal(user.userId, 'U-line-1');
  assert.equal(user.displayName, 'ฟิล์ม');
});

test('verifyLineAccessToken: rejects another channel, an expired token, and no token', async () => {
  const base = { channelId: '1234567890', now: 1 };
  assert.equal(await verifyLineAccessToken('tok-2', { ...base, fetchImpl: lineApi({ clientId: '999' }) }), null);
  assert.equal(await verifyLineAccessToken('tok-3', { ...base, fetchImpl: lineApi({ expiresIn: 0 }) }), null);
  assert.equal(await verifyLineAccessToken('tok-4', { ...base, fetchImpl: lineApi({ verifyOk: false }) }), null);
  assert.equal(await verifyLineAccessToken('tok-5', { ...base, fetchImpl: lineApi({ profileOk: false }) }), null);
  assert.equal(await verifyLineAccessToken('', { ...base, fetchImpl: lineApi() }), null);
});

test('jobPatchSchema: accepts a partial edit, rejects junk and unknown fields', () => {
  assert.ok(safe(jobPatchSchema, { job_name: 'ป้ายงานวัด' }).ok);
  assert.ok(safe(jobPatchSchema, { total: 500, payment_status: 'paid' }).ok);
  assert.ok(safe(jobPatchSchema, { customer_name: null, note: null }).ok);

  assert.ok(!safe(jobPatchSchema, {}).ok); // nothing to change
  assert.ok(!safe(jobPatchSchema, { total: -5 }).ok);
  assert.ok(!safe(jobPatchSchema, { payment_status: 'unknown' }).ok);
  assert.ok(!safe(jobPatchSchema, { job_date: '7/9/2026' }).ok);
  assert.ok(!safe(jobPatchSchema, { user_id: 'someone-else' }).ok); // strict
  assert.ok(!safe(jobPatchSchema, { job_name: '' }).ok);
});

test('liffPage points at a page inside the LIFF app, and stays null without an id', () => {
  const env = { LIFF_ID: '1234567890-abcdefgh' };
  assert.equal(liffPage('jot', {}, env), 'https://liff.line.me/1234567890-abcdefgh/jot');
  assert.equal(liffPage('/jot/', {}, env), 'https://liff.line.me/1234567890-abcdefgh/jot', 'slashes trimmed');
  assert.equal(
    liffPage('jot', { tab: 'today' }, env),
    'https://liff.line.me/1234567890-abcdefgh/jot?tab=today',
    'the query stays after the path'
  );
  assert.equal(liffPage('', {}, env), 'https://liff.line.me/1234567890-abcdefgh', 'no path: the app root');
  assert.equal(liffPage('jot', {}, {}), null, 'no LIFF_ID configured');
});

test('the quick form opens its own LIFF app when one is configured', () => {
  const both = { LIFF_ID: '1234567890-abcdefgh', LIFF_ID_QUICK: '9999999999-quickone' };
  assert.equal(quickFormUrl({}, both), 'https://liff.line.me/9999999999-quickone', 'the Tall sheet wins');

  /* [4 ธ.ค. 69] หน้าจดเดิมเกษียณ ("เอาจดเดิมออกค่ะ") — ทางถอยไม่เด้งเข้า
   * /jot?quick=1 แล้ว แต่เปิดหน้าหลักใหม่ จด+คิดราคา ตรง ๆ · ทาง LIFF_ID_QUICK
   * ด้านบนยังพกพารามิเตอร์เดิม เพราะ endpoint ใน console ชี้ /app/jot ซึ่ง
   * เซิร์ฟเวอร์เด้งพร้อมแปลชื่อให้เอง (พินไว้ใน webApp.test.js) */
  assert.equal(
    quickFormUrl({}, { LIFF_ID: '1234567890-abcdefgh' }),
    'https://liff.line.me/1234567890-abcdefgh/price'
  );
  assert.equal(quickFormUrl({}, { LIFF_ID: '1234567890-abcdefgh', LIFF_ID_QUICK: 'nonsense' }),
    'https://liff.line.me/1234567890-abcdefgh/price', 'a malformed id is ignored, not used');
  assert.equal(quickFormUrl({}, {}), null, 'no LIFF at all');
});

test('the quick form can be opened with the customer already filled in', () => {
  // "เพิ่มงานอีก" on a saved job opens the form for the same customer, so a
  // shop taking three jobs from one person types the name once.
  const both = { LIFF_ID: '1234567890-abcdefgh', LIFF_ID_QUICK: '9999999999-quickone' };
  assert.equal(
    quickFormUrl({ customer: 'ผู้ใหญ่สมศรี' }, both),
    'https://liff.line.me/9999999999-quickone?customer=' + encodeURIComponent('ผู้ใหญ่สมศรี')
  );

  // Same name, the full-screen fallback — [4 ธ.ค. 69] หน้าใหม่ใช้ชื่อ ?cust=
  assert.ok(
    quickFormUrl({ customer: 'ผู้ใหญ่สมศรี' }, { LIFF_ID: '1234567890-abcdefgh' })
      .includes('cust=' + encodeURIComponent('ผู้ใหญ่สมศรี'))
  );

  // An empty or missing name adds nothing — a stray "?customer=" would put an
  // empty name into the form and look like a bug to the shop.
  for (const customer of [undefined, null, '']) {
    assert.equal(quickFormUrl({ customer }, both), 'https://liff.line.me/9999999999-quickone');
  }
});
