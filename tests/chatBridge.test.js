import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bridgePayload, sendJobToChat } from '../src/services/chatBridge.js';

const job = { id: 'j1', job_number: 'MJ-0007', customer_name: 'ครูหมิว', total: 500, paid_amount: 0 };
const draft = { items: [{ item_name: 'ไวนิลธรรมดา', size: '300×100 ซม.', quantity: 1, unit: 'ผืน', unit_price: 500 }] };

test('payload carries name, size-joined item and total', () => {
  const p = bridgePayload(job, draft);
  assert.equal(p.customer_name, 'ครูหมิว');
  assert.equal(p.items[0].name, 'ไวนิลธรรมดา 300×100 ซม.');
  assert.equal(p.total, 500);
});

test('skips quietly when not configured', async () => {
  const r = await sendJobToChat(job, draft, { env: {}, fetchImpl: () => assert.fail('no call') });
  assert.equal(r.skipped, true);
});

test('posts with the secret header and never throws', async () => {
  let seen;
  const ok = await sendJobToChat(job, draft, {
    env: { JOT_BRIDGE_URL: 'https://x.test/fn', JOT_BRIDGE_SECRET: 's3' },
    fetchImpl: async (url, init) => { seen = { url, init }; return { ok: true }; },
  });
  assert.equal(ok.ok, true);
  assert.equal(seen.init.headers['x-bridge-secret'], 's3');
  const bad = await sendJobToChat(job, draft, {
    env: { JOT_BRIDGE_URL: 'https://x.test/fn', JOT_BRIDGE_SECRET: 's3' },
    fetchImpl: async () => { throw new Error('down'); },
  });
  assert.equal(bad.ok, false);
});
