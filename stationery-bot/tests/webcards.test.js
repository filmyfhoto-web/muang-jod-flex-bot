// The web order's cards (src/webcards.js): each card once, only to the people the switch allows, only for the recent storefront
// orders, a refused card is not tried again, a failure is tried on the next pass, and LINE's 400 gets the plain text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWebCards, webCardsFromEnv } from '../src/webcards.js';

const NOW = Date.parse('2026-12-04T04:00:00Z');
const PILOT = 'U4f9825c8c6430b03ed959b81ebb9f07e';
const OTHER = 'U65366e8b1204951f225a4e6db9780670';
const ON = { mode: 'pilot', pilotUserIds: [PILOT] };

const LINES = [
  { name: 'ไม้กวาดทางมะพร้าว', qty: 10, line_total: 500, sort: 1, product_id: 'p1', set_id: null, set_grp: null, set_name: null, set_qty: null, set_unit: null },
];

// an order as the store gives it: the row (for the list) and the view (for the cards)
function order(no, { status = 'new', line = PILOT, created = '2026-12-03T10:00:00Z', tags = null } = {}) {
  return {
    row: { order_no: no, status, line_user_id: line, created_at: created, line_notify: tags },
    view: { order_no: no, status, line_user_id: line, total: 500, orderer_name: 'ครูทดสอบ', org: null, project: null, school_id: null, school: 'โรงเรียนทดสอบ', items: LINES, bands: {} },
  };
}

// an in-memory store: rows and views share the status, and every tag write is kept
function fakeStore(orders) {
  const rows = new Map(orders.map((o) => [o.row.order_no, { ...o.row }]));
  const views = new Map(orders.map((o) => [o.row.order_no, { ...o.view }]));
  const store = {
    async recent(sinceIso) {
      return [...rows.values()]
        .filter((r) => Date.parse(r.created_at) >= Date.parse(sinceIso))
        .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    },
    async view(no) {
      return views.has(no) ? { ...views.get(no) } : null;
    },
    async setTags(no, tags) {
      rows.get(no).line_notify = tags;
    },
  };
  const setStatus = (no, status) => {
    rows.get(no).status = status;
    views.get(no).status = status;
  };
  return { store, rows, setStatus, views };
}

// a push that records each call; plan(to, messages) → 'ok', or the HTTP status LINE answers with
function fakePush(plan = () => 'ok') {
  const calls = [];
  const push = async (to, messages) => {
    const kind = plan(to, messages);
    calls.push({ to, type: messages[0].type, altText: messages[0].altText ?? null, text: messages[0].text ?? null, kind });
    if (kind !== 'ok') throw Object.assign(new Error(`LINE push failed: ${kind}`), { status: Number(kind) });
  };
  return { push, calls };
}

test('off by default: nothing is sent', async () => {
  const { store } = fakeStore([order('NT-0001')]);
  const { push, calls } = fakePush();
  const wc = createWebCards({ store, push, getConfig: () => webCardsFromEnv({}, {}), now: () => NOW });
  assert.deepEqual(await wc.tick(), { skipped: 'off' });
  assert.equal(calls.length, 0);
});

test('the switches: WEBCARDS_MODE and WEBCARDS_PILOT_IDS win over the file; anything else is ignored', () => {
  assert.equal(webCardsFromEnv({ mode: 'off' }, { WEBCARDS_MODE: 'pilot' }).mode, 'pilot');
  assert.equal(webCardsFromEnv({ mode: 'pilot' }, { WEBCARDS_MODE: 'yes please' }).mode, 'pilot');
  assert.deepEqual(webCardsFromEnv({}, { WEBCARDS_PILOT_IDS: `${PILOT},not-an-id` }).pilotUserIds, [PILOT]);
});

test('pilot: a new order gets the received card once, and the next pass does not send it again', async () => {
  const { store, rows } = fakeStore([order('NT-0001')]);
  const { push, calls } = fakePush();
  const wc = createWebCards({ store, push, getConfig: () => ON, now: () => NOW });
  const first = await wc.tick();
  assert.equal(first.sent, 1);
  assert.deepEqual(calls.map((c) => [c.to, c.type]), [[PILOT, 'flex']]);
  assert.match(calls[0].altText, /^ได้รับคำสั่งซื้อ NT-0001 แล้ว/);
  assert.equal(rows.get('NT-0001').line_notify, 'c:sent');
  await wc.tick();
  assert.equal(calls.length, 1);
});

test('pilot: when the shop confirms (status done) the confirmation card goes once, and only after the received card', async () => {
  const { store, rows, setStatus } = fakeStore([order('NT-0002', { tags: 'c:sent' })]);
  const { push, calls } = fakePush();
  const wc = createWebCards({ store, push, getConfig: () => ON, now: () => NOW });
  assert.equal((await wc.tick()).sent ?? 0, 0); // still new: nothing more
  assert.equal(calls.length, 0);
  setStatus('NT-0002', 'done');
  assert.equal((await wc.tick()).sent, 1);
  assert.deepEqual(calls.map((c) => c.type), ['flex']);
  assert.match(calls[0].altText, /^แอดมินยืนยันออเดอร์ NT-0002 แล้ว/);
  assert.equal(rows.get('NT-0002').line_notify, 'c:sent k:sent');
  await wc.tick();
  assert.equal(calls.length, 1);
});

test('an order already done when first seen gets both cards in one pass, received first', async () => {
  const { store, rows } = fakeStore([order('NT-0003', { status: 'done' })]);
  const { push, calls } = fakePush();
  const wc = createWebCards({ store, push, getConfig: () => ON, now: () => NOW });
  await wc.tick();
  assert.equal(calls.length, 2);
  assert.ok(calls[0].altText.startsWith('ได้รับคำสั่งซื้อ'));
  assert.ok(calls[1].altText.startsWith('แอดมินยืนยันออเดอร์'));
  assert.equal(rows.get('NT-0003').line_notify, 'c:sent k:sent');
});

test('only the pilot people get cards; other customers are left alone', async () => {
  const { store } = fakeStore([order('NT-0004', { line: OTHER, status: 'done' })]);
  const { push, calls } = fakePush();
  const wc = createWebCards({ store, push, getConfig: () => ON, now: () => NOW });
  await wc.tick();
  assert.equal(calls.length, 0);
});

test('orders older than three days are left alone, even when done (nothing old is sent out of the blue)', async () => {
  const { store } = fakeStore([order('NT-0005', { status: 'done', created: '2026-11-17T05:50:00Z' })]);
  const { push, calls } = fakePush();
  const wc = createWebCards({ store, push, getConfig: () => ON, now: () => NOW });
  await wc.tick();
  assert.equal(calls.length, 0);
});

test('a customer who blocked the shop (403) is recorded as refused and not tried again', async () => {
  const { store, rows } = fakeStore([order('NT-0006')]);
  const { push, calls } = fakePush(() => '403');
  const wc = createWebCards({ store, push, getConfig: () => ON, now: () => NOW });
  await wc.tick();
  assert.equal(rows.get('NT-0006').line_notify, 'c:refused');
  await wc.tick();
  assert.equal(calls.length, 1);
});

test('a server error is not recorded, so the next pass sends the card again', async () => {
  let failing = true;
  const { store, rows } = fakeStore([order('NT-0007')]);
  const { push, calls } = fakePush(() => (failing ? '500' : 'ok'));
  const wc = createWebCards({ store, push, getConfig: () => ON, now: () => NOW });
  assert.equal((await wc.tick()).retry, 1);
  assert.equal(rows.get('NT-0007').line_notify, null);
  failing = false;
  assert.equal((await wc.tick()).sent, 1);
  assert.equal(calls.length, 2);
  assert.equal(rows.get('NT-0007').line_notify, 'c:sent');
});

test('LINE refuses the card layout (400): the plain text goes instead and the card counts as sent', async () => {
  const { store, rows } = fakeStore([order('NT-0008')]);
  const { push, calls } = fakePush((to, messages) => (messages[0].type === 'flex' ? '400' : 'ok'));
  const wc = createWebCards({ store, push, getConfig: () => ON, now: () => NOW });
  await wc.tick();
  assert.deepEqual(calls.map((c) => c.type), ['flex', 'text']);
  assert.match(calls[1].text, /เลขที่ NT-0008/);
  assert.equal(rows.get('NT-0008').line_notify, 'c:sent');
});

test('a confirmation that fails is kept for the next pass, and the received card stays recorded', async () => {
  const { store, rows, setStatus } = fakeStore([order('NT-0009', { tags: 'c:sent' })]);
  let failing = true;
  const { push, calls } = fakePush(() => (failing ? '500' : 'ok'));
  const wc = createWebCards({ store, push, getConfig: () => ON, now: () => NOW });
  setStatus('NT-0009', 'done');
  assert.equal((await wc.tick()).retry, 1);
  assert.equal(rows.get('NT-0009').line_notify, 'c:sent');
  failing = false;
  assert.equal((await wc.tick()).sent, 1);
  assert.equal(rows.get('NT-0009').line_notify, 'c:sent k:sent');
  assert.equal(calls.length, 2);
});

test('a card waits until the order lines are written: no lines yet means no card this pass', async () => {
  const { store, rows, views } = fakeStore([order('NT-0010')]);
  views.get('NT-0010').items = [];
  const { push, calls } = fakePush();
  const wc = createWebCards({ store, push, getConfig: () => ON, now: () => NOW });
  assert.equal((await wc.tick()).retry, 1);
  assert.equal(calls.length, 0);
  assert.equal(rows.get('NT-0010').line_notify, null);
  views.get('NT-0010').items = LINES;
  assert.equal((await wc.tick()).sent, 1);
  assert.equal(rows.get('NT-0010').line_notify, 'c:sent');
});
