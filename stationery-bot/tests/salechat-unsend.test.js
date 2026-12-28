// "แชตและออเดอร์" · a LINE customer takes a message back (LINE's "unsend" event): the bridge asks the database for a note in their chat
// (store.unsend). Only customers the bridge takes get a note (all in "on", the pilot list in "pilot"); a database that does not answer
// for a moment is asked again, the way messages are; a refused note is not repeated; a normal message still takes the message path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSaleChat } from '../src/salechat/index.js';

const U1 = 'U' + '1'.repeat(32);
const U2 = 'U' + '2'.repeat(32);
const G1 = 'C' + '1'.repeat(32);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms = 2000) {
  for (let t = 0; t < ms; t += 5) {
    if (cond()) return true;
    await wait(5);
  }
  return cond();
}
const unsendEv = (userId, messageId = 'MID-1') => ({
  type: 'unsend',
  mode: 'active',
  timestamp: 1_762_000_000_000,
  source: { type: 'user', userId },
  unsend: { messageId },
});

function make({ mode = 'on', pilotUserIds = [], unsendImpl = null, logged = [] } = {}) {
  const calls = { unsend: [], ingest: 0 };
  const store = {
    async ingest() {
      calls.ingest++;
      return { duplicate: false };
    },
    async unsend(p) {
      calls.unsend.push(p);
      return unsendImpl ? unsendImpl(calls.unsend.length) : { matched: true, duplicate: false, msg_id: 'n' + calls.unsend.length };
    },
    async beat() {},
    async claim() {
      return [];
    },
    async claimMedia() {
      return [];
    },
  };
  const log = { error: (...a) => logged.push(a.join(' ')), log() {} };
  const sc = createSaleChat({
    db: { url: 'https://example.invalid', key: 'key' },
    store,
    getConfig: () => ({ mode, channelKey: 'main', pilotUserIds }),
    lineApi: { profile: async () => null, content: async () => null, quota: async () => null },
    push: async () => ({}),
    tokenFor: () => 'tok',
    log,
    retries: [1, 1, 1],
  });
  return { sc, calls, logged };
}

test('a customer takes a message back: the bridge asks for one note in their chat, and the event is not taken as a message', async () => {
  const { sc, calls } = make();
  sc.record('main', unsendEv(U1, 'MID-1'), 'tok');
  assert.equal(await until(() => calls.unsend.length === 1), true);
  assert.deepEqual(calls.unsend[0], { channel_key: 'main', line_message_id: 'MID-1' });
  assert.equal(calls.ingest, 0);
});

test('nothing is asked for an unsend that is off, is not from a customer, or has no message number', async () => {
  const off = make({ mode: 'off' });
  off.sc.record('main', unsendEv(U1), 'tok');
  const group = make();
  group.sc.record('main', { ...unsendEv(U1), source: { type: 'group', groupId: G1 } }, 'tok');
  const noId = make();
  noId.sc.record('main', { type: 'unsend', source: { type: 'user', userId: U1 }, unsend: {} }, 'tok');
  await wait(30);
  assert.deepEqual([off.calls.unsend.length, group.calls.unsend.length, noId.calls.unsend.length], [0, 0, 0]);
});

test('in the pilot only the listed customers get a note', async () => {
  const { sc, calls } = make({ mode: 'pilot', pilotUserIds: [U1] });
  sc.record('main', unsendEv(U2, 'MID-9'), 'tok');
  sc.record('main', unsendEv(U1, 'MID-1'), 'tok');
  assert.equal(await until(() => calls.unsend.length === 1), true);
  await wait(20);
  assert.deepEqual(calls.unsend.map((p) => p.line_message_id), ['MID-1']);
});

test('a database that does not answer for a moment is asked again, and the note is not lost', async () => {
  const logged = [];
  const { sc, calls } = make({
    logged,
    unsendImpl: (n) => {
      if (n === 1) throw Object.assign(new Error('connection reset'), { code: '08006' });
      return { matched: true, duplicate: false, msg_id: 'n1' };
    },
  });
  sc.record('main', unsendEv(U1), 'tok');
  assert.equal(await until(() => calls.unsend.length === 2), true);
  await wait(20);
  assert.deepEqual(logged, []);
});

test('a refused note is not repeated, and is logged once', async () => {
  const logged = [];
  const { sc, calls } = make({
    logged,
    unsendImpl: () => {
      throw Object.assign(new Error('saleline: ต้องมีเลขข้อความที่ถูกถอน'), { code: 'P0001' });
    },
  });
  sc.record('main', unsendEv(U1), 'tok');
  assert.equal(await until(() => logged.length === 1), true);
  await wait(20);
  assert.equal(calls.unsend.length, 1);
});

test('a normal customer message still goes to the message path, not to the unsend path', async () => {
  const { sc, calls } = make();
  sc.record('main', { type: 'message', timestamp: 1_762_000_000_000, source: { type: 'user', userId: U1 }, message: { id: 'M-1', type: 'text', text: 'สวัสดี' } }, 'tok');
  assert.equal(await until(() => calls.ingest === 1), true);
  assert.equal(calls.unsend.length, 0);
});
