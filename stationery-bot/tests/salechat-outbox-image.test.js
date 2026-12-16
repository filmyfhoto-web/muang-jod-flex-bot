// A staff picture from the page goes to the customer as a picture (src/salechat/outbox.js): both links are made from the storage paths,
// LINE gets one image message, the result is reported to the database, a picture that cannot be sent is never sent as words, and a
// picture queue that fails never holds back the text queue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSaleOutbox } from '../src/salechat/outbox.js';

const cfg = { mode: 'on', card: { mode: 'off' } };
const pic = (over = {}) => ({
  id: 'p1',
  channel_key: 'main',
  line_user_id: 'Uc',
  body: '[รูปภาพ] a.jpg',
  retry_key: 'rk-p1',
  media_path: 'chat/t1/1-a.jpg',
  preview_path: 'chat/t1/1-a-preview.jpg',
  ...over,
});

function fake({ pictures = [], texts = [], linkFail = null, mediaError = null } = {}) {
  const finished = [];
  return {
    finished,
    store: {
      async claim() {
        return texts.splice(0);
      },
      async claimMedia() {
        if (mediaError) throw new Error(mediaError);
        return pictures.splice(0);
      },
      async signedLink(path) {
        if (linkFail && path === linkFail) throw new Error('no such file');
        return `https://x.supabase.co/storage/v1/object/sign/sale-order-files/${path}?token=t`;
      },
      async finish(id, result, error = null, requestId = null) {
        finished.push({ id, result, error, requestId });
      },
      async outboxOrderId() {
        return null;
      },
      async orderCard() {
        return null;
      },
    },
  };
}

function outbox(store, { push, onSent = () => {}, getConfig = () => cfg } = {}) {
  return createSaleOutbox({ store, push, tokenFor: () => 'TOKEN', getConfig, onSent, log: { error() {} }, limit: 5, shopName: () => 'NATTA' });
}

test('a staff picture goes to the customer as a picture message with two https links, and is reported sent', async () => {
  const { store, finished } = fake({ pictures: [pic()] });
  const pushed = [];
  const sentJobs = [];
  const push = async (to, messages, token, retryKey) => {
    pushed.push({ to, messages, token, retryKey });
    return { ok: true, requestId: 'req-1' };
  };
  const r = await outbox(store, { push, onSent: (j) => sentJobs.push(j.id) }).tick();
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].to, 'Uc');
  assert.equal(pushed[0].token, 'TOKEN');
  assert.equal(pushed[0].retryKey, 'rk-p1');
  assert.equal(pushed[0].messages.length, 1);
  const [m] = pushed[0].messages;
  assert.equal(m.type, 'image');
  assert.match(m.originalContentUrl, /^https:\/\/.*chat\/t1\/1-a\.jpg\?/);
  assert.match(m.previewImageUrl, /^https:\/\/.*chat\/t1\/1-a-preview\.jpg\?/);
  assert.deepEqual(finished, [{ id: 'p1', result: 'sent', error: null, requestId: 'req-1' }]);
  assert.deepEqual(sentJobs, ['p1']);
  assert.equal(r.sent, 1);
});

test('a picture whose links cannot be made is retried and never pushed, not even as words', async () => {
  const { store, finished } = fake({ pictures: [pic()], linkFail: 'chat/t1/1-a.jpg' });
  const pushed = [];
  await outbox(store, {
    push: async (...args) => {
      pushed.push(args);
      return { ok: true };
    },
  }).tick();
  assert.equal(pushed.length, 0, 'nothing is pushed');
  assert.equal(finished[0].result, 'retry');
});

test('LINE refuses a picture: the database hears why; a server error is retried with the same key', async () => {
  const refused = fake({ pictures: [pic({ id: 'p2' })] });
  await outbox(refused.store, { push: async () => ({ ok: false, status: 400, error: 'bad image' }) }).tick();
  assert.equal(refused.finished[0].result, 'failed');
  assert.match(refused.finished[0].error, /LINE ไม่รับข้อความนี้/);

  const down = fake({ pictures: [pic({ id: 'p3' })] });
  await outbox(down.store, { push: async () => ({ ok: false, status: 503, error: 'busy' }) }).tick();
  assert.equal(down.finished[0].result, 'retry');
});

test('a picture is never taken while the bridge is off, and a failing picture queue does not hold the text back', async () => {
  const off = fake({ pictures: [pic({ id: 'p4' })] });
  const r0 = await outbox(off.store, {
    push: async () => {
      throw new Error('must not push');
    },
    getConfig: () => ({ mode: 'off' }),
  }).tick();
  assert.deepEqual(r0, { skipped: 'off' });
  assert.equal(off.finished.length, 0);

  const broken = fake({
    texts: [{ id: 't1', channel_key: 'main', line_user_id: 'Uc', body: 'สวัสดีค่ะ', retry_key: 'rk-t1' }],
    mediaError: 'function sale_line_claim_media does not exist',
  });
  const sent = [];
  const r = await outbox(broken.store, {
    push: async (to, messages) => {
      sent.push(messages[0]);
      return { ok: true, requestId: 'r' };
    },
  }).tick();
  assert.deepEqual(sent, [{ type: 'text', text: 'สวัสดีค่ะ' }], 'the text still goes as words');
  assert.equal(broken.finished[0].result, 'sent');
  assert.equal(r.sent, 1);
});
