// "แชตและออเดอร์" · migration 012 (ส่งรูปถึงลูกค้า LINE) on PostgreSQL (PGlite) shaped like production (db/helpers/sale-db.js):
// a staff picture is queued for a LINE customer as a picture (one chat message, one queue row with both files), only the bot's picture
// claim takes it, the text claim never does (so an old bot can never send a picture as words), a picture outside the chat's own folder
// is refused, a repeated send is not queued twice, and the reverse script takes the pictures away while keeping the chats.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openSaleDb, asAnon, migration012, reverse012 } from '../helpers/sale-db.js';
import { asStaff, asService } from '../helpers/shop-db.js';

const U1 = 'U' + '1'.repeat(32);
const U2 = 'U' + '2'.repeat(32);
const MANUAL = '66666666-6666-4666-8666-666666666699';
const TOK = (n) => `77777777-7777-4777-8777-77777777770${n}`;

let db;
let thread1;
let thread2;
let n = 0;
const rows = (sql, params = []) => db.query(sql, params).then((r) => r.rows);
const one = async (sql, params = []) => (await rows(sql, params))[0];

const ingest = (line_user_id, name) =>
  asService(db, (tx) =>
    tx.query('select public.sale_line_ingest($1::jsonb) as r', [
      JSON.stringify({ channel_key: 'main', line_user_id, line_message_id: `LM-${++n}`, kind: 'text', body: 'สวัสดีค่ะ', name }),
    ]),
  ).then((res) => res.rows[0].r.thread_id);

const sendImage = (thread, { path, preview, name = 'a.jpg', token, by = 'หญิง' }) =>
  asStaff(db, (tx) =>
    tx.query('select public.sale_line_send_image($1::uuid, $2, $3, $4, $5, $6) as r', [thread, path, preview, name, token, by]),
  ).then((res) => res.rows[0].r);

const sendText = (thread, text, token) =>
  asStaff(db, (tx) => tx.query('select public.sale_line_send($1::uuid, $2, $3, $4, null) as r', [thread, text, token, 'หญิง'])).then((res) => res.rows[0].r);

before(async () => {
  db = await openSaleDb({ line: true });
  await db.exec(migration012());
  thread1 = await ingest(U1, 'คุณปู');
  thread2 = await ingest(U2, 'คุณฝน');
});

after(async () => {
  await db?.close();
});

test('a picture is queued for a LINE customer as a picture: one chat message of kind image and one queue row with both files', async () => {
  const r = await sendImage(thread1, { path: `chat/${thread1}/1-a.jpg`, preview: `chat/${thread1}/1-a-preview.jpg`, token: TOK(1) });
  assert.equal(r.duplicate, false);
  assert.equal(r.status, 'queued');
  const out = await one('select kind, media_path, preview_path, status, body, line_user_id from sale_line_out where id = $1', [r.out_id]);
  assert.deepEqual(out, {
    kind: 'image',
    media_path: `chat/${thread1}/1-a.jpg`,
    preview_path: `chat/${thread1}/1-a-preview.jpg`,
    status: 'queued',
    body: '[รูปภาพ] a.jpg',
    line_user_id: U1,
  });
  const msg = await one('select kind, dir, by_name, meta from sale_msgs where id = $1', [r.msg_id]);
  assert.equal(msg.kind, 'image');
  assert.equal(msg.dir, 'out');
  assert.equal(msg.by_name, 'หญิง');
  assert.equal(msg.meta.delivery, 'queued');
  assert.equal(msg.meta.out_id, r.out_id);
  assert.equal(msg.meta.path, `chat/${thread1}/1-a.jpg`);
});

test('a picture from outside the chat’s own folder is refused, and so is a picture for a chat that did not come from LINE', async () => {
  await assert.rejects(sendImage(thread1, { path: 'order/x/1.jpg', preview: `chat/${thread1}/1-p.jpg`, token: TOK(2) }), /ไม่ใช่ของแชตนี้/);
  await assert.rejects(sendImage(thread1, { path: `chat/${thread1}/`, preview: `chat/${thread1}/1-p.jpg`, token: TOK(3) }), /ไม่ใช่ของแชตนี้/);
  await assert.rejects(sendImage(MANUAL, { path: `chat/${MANUAL}/1.jpg`, preview: `chat/${MANUAL}/1-p.jpg`, token: TOK(4) }), /ไม่ได้มาจาก LINE OA/);
  assert.equal(await one('select count(*)::int n from sale_line_out where client_token = $1', [TOK(2)]).then((r) => r.n), 0, 'nothing queued for a refused picture');
});

test('the text claim never takes a picture; the picture claim takes only pictures, with both file paths; the result is reported like a text', async () => {
  const pic = await sendImage(thread2, { path: `chat/${thread2}/2-b.jpg`, preview: `chat/${thread2}/2-b-preview.jpg`, token: TOK(5), name: 'b.jpg' });
  const txt = await sendText(thread2, 'รับทราบค่ะ', TOK(6));
  const textRows = (await asService(db, (tx) => tx.query('select public.sale_line_claim(10, 90) as r')).then((res) => res.rows[0].r));
  assert.ok(textRows.every((j) => j.id !== pic.out_id), 'the text claim leaves the picture alone');
  assert.ok(textRows.some((j) => j.id === txt.out_id), 'the text claim still takes the text');
  const picRows = await asService(db, (tx) => tx.query('select public.sale_line_claim_media(10, 90) as r')).then((res) => res.rows[0].r);
  assert.ok(picRows.every((j) => j.media_path && j.preview_path), 'every picture comes with both files');
  const mine = picRows.find((j) => j.id === pic.out_id);
  assert.ok(mine, 'the new picture is taken');
  assert.equal(mine.media_path, `chat/${thread2}/2-b.jpg`);
  assert.equal(mine.preview_path, `chat/${thread2}/2-b-preview.jpg`);
  assert.equal(mine.line_user_id, U2);
  const fin = await asService(db, (tx) => tx.query('select public.sale_line_finish($1::uuid, $2, $3, $4) as r', [pic.out_id, 'sent', null, 'req-pic-1'])).then((res) => res.rows[0].r);
  assert.equal(fin.changed, true);
  assert.equal(fin.status, 'sent');
  const msg = await one('select meta from sale_msgs where id = $1', [pic.msg_id]);
  assert.equal(msg.meta.delivery, 'sent', 'the chat shows the picture as delivered only now');
});

test('a repeated send with the same token queues nothing new', async () => {
  const first = await sendImage(thread1, { path: `chat/${thread1}/3-c.jpg`, preview: `chat/${thread1}/3-c-preview.jpg`, token: TOK(7) });
  const again = await sendImage(thread1, { path: `chat/${thread1}/3-c.jpg`, preview: `chat/${thread1}/3-c-preview.jpg`, token: TOK(7) });
  assert.equal(again.duplicate, true);
  assert.equal(again.out_id, first.out_id);
  assert.equal(await one('select count(*)::int n from sale_line_out where client_token = $1', [TOK(7)]).then((r) => r.n), 1);
  assert.equal(await one('select count(*)::int n from sale_msgs where id = $1', [first.msg_id]).then((r) => r.n), 1);
});

test('the table refuses a text row that carries a file path, and a picture row without both paths', async () => {
  await assert.rejects(db.query("update public.sale_line_out set media_path = 'x', preview_path = 'y' where kind = 'text'"), /sale_line_out_media_chk/);
  await assert.rejects(db.query("update public.sale_line_out set media_path = null where kind = 'image'"), /sale_line_out_media_chk/);
});

test('only staff may queue a picture; visitors may not; the bot’s claims are closed to staff and visitors', async () => {
  await assert.rejects(asAnon(db, (tx) => tx.query('select public.sale_line_send_image($1::uuid, $2, $3, $4, $5, $6)', [thread1, `chat/${thread1}/9.jpg`, `chat/${thread1}/9p.jpg`, 'x', TOK(8), null])), /permission denied/);
  await assert.rejects(asStaff(db, (tx) => tx.query('select public.sale_line_claim_media(1, 90)')), /permission denied/);
  await assert.rejects(asStaff(db, (tx) => tx.query('select public.sale_line_claim(1, 90)')), /permission denied/);
});

test('the reverse script takes the pictures away and keeps the chats and the text queue', async () => {
  const before = await one("select count(*)::int n from sale_msgs where kind = 'image'");
  assert.ok(before.n >= 1);
  await db.exec(reverse012());
  assert.equal((await one("select count(*)::int n from sale_msgs where kind = 'image'")).n, before.n, 'the chat pictures stay as messages');
  const cols = await rows("select column_name from information_schema.columns where table_name = 'sale_line_out' and column_name in ('kind','media_path','preview_path')");
  assert.deepEqual(cols, [], 'the picture columns are gone');
  const sent = await sendText(thread2, 'ขอบคุณค่ะ', TOK(9));
  const claimed = await asService(db, (tx) => tx.query('select public.sale_line_claim(10, 90) as r')).then((res) => res.rows[0].r);
  assert.ok(claimed.some((j) => j.id === sent.out_id), 'the text queue works as it did before 012');
});
