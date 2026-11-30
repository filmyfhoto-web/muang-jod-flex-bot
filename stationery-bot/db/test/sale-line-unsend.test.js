// "แชตและออเดอร์" · migration 013_sale_line_unsend on PostgreSQL (PGlite) shaped like production (db/helpers/sale-db.js): when a LINE
// customer takes a message back, their chat gets a note under that message; the message itself is not changed or removed; a repeated
// unsend adds no second note; an unknown message or another shop's channel changes nothing; only the bot may call it; the reverse
// script takes the function and its notes away and keeps the chats.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSaleDb, asAnon, migration013, reverse013 } from '../helpers/sale-db.js';
import { asService } from '../helpers/shop-db.js';

const U1 = 'U' + '1'.repeat(32);
let db;
const rows = (sql, params = []) => db.query(sql, params).then((r) => r.rows);
const one = async (sql, params = []) => (await rows(sql, params))[0];
const ingest = (over = {}) =>
  asService(db, (tx) =>
    tx.query('select public.sale_line_ingest($1::jsonb) as r', [
      JSON.stringify({ channel_key: 'main', line_user_id: U1, line_message_id: 'MID-1', kind: 'text', body: 'ขอราคาปากกาค่ะ', name: 'คุณปู', ...over }),
    ]),
  ).then((r) => r.rows[0].r);
const unsend = (p) => asService(db, (tx) => tx.query('select public.sale_line_unsend($1::jsonb) as r', [JSON.stringify(p)])).then((r) => r.rows[0].r);

before(async () => {
  db = await openSaleDb({ line: true });
  await db.exec(migration013());
});
after(() => db?.close());

test('a customer takes a message back: a note is added under it, and the message stays as it was', async () => {
  const a = await ingest();
  const res = await unsend({ channel_key: 'main', line_message_id: 'MID-1' });
  assert.deepEqual([res.matched, res.duplicate], [true, false]);
  const note = await one('select * from sale_msgs where id = $1', [res.msg_id]);
  assert.equal(note.thread_id, a.thread_id);
  assert.deepEqual([note.dir, note.kind], ['note', 'system']);
  assert.match(note.body, /^\[ลูกค้าถอนข้อความนี้แล้ว\]/);
  assert.deepEqual([note.meta.src, note.meta.unsend_of, note.meta.line_message_id], ['line_unsend', a.msg_id, 'MID-1']);
  const original = await one('select * from sale_msgs where id = $1', [a.msg_id]);
  assert.deepEqual([original.dir, original.kind, original.body], ['in', 'text', 'ขอราคาปากกาค่ะ']);
});

test('the same unsend again adds no second note', async () => {
  const first = await unsend({ channel_key: 'main', line_message_id: 'MID-1' });
  const again = await unsend({ channel_key: 'main', line_message_id: 'MID-1' });
  assert.deepEqual([again.matched, again.duplicate], [true, true]);
  assert.equal(again.msg_id, first.msg_id);
  const orig = await one("select id, thread_id from sale_msgs where dir = 'in' and body = 'ขอราคาปากกาค่ะ'");
  const n = await one("select count(*)::int n from sale_msgs where thread_id = $1 and dir = 'note' and meta ->> 'unsend_of' = $2", [orig.thread_id, orig.id]);
  assert.equal(n.n, 1);
});

test('an unknown message, or the same message number on another shop’s channel, changes nothing', async () => {
  const countBefore = await one('select count(*)::int n from sale_msgs');
  assert.deepEqual(await unsend({ channel_key: 'main', line_message_id: 'MID-NOPE' }), { matched: false });
  assert.deepEqual(await unsend({ channel_key: 'school', line_message_id: 'MID-1' }), { matched: false });
  assert.equal((await one('select count(*)::int n from sale_msgs')).n, countBefore.n);
});

test('a request without the message number is refused', async () => {
  await assert.rejects(unsend({ channel_key: 'main' }), /ต้องมีเลขข้อความที่ถูกถอน/);
});

test('only the bot may record an unsend', async () => {
  await assert.rejects(
    asAnon(db, (tx) => tx.query('select public.sale_line_unsend($1::jsonb) as r', [JSON.stringify({ channel_key: 'main', line_message_id: 'MID-1' })])),
    /permission denied/,
  );
});

test('the reverse script takes the function and its notes away and keeps the chats and messages', async () => {
  await db.exec(reverse013());
  assert.equal((await one("select count(*)::int n from pg_proc where proname = 'sale_line_unsend'")).n, 0);
  assert.equal((await one("select count(*)::int n from sale_msgs where meta ->> 'src' = 'line_unsend'")).n, 0);
  assert.equal((await one("select count(*)::int n from sale_msgs where body = 'ขอราคาปากกาค่ะ'")).n, 1);
});
