// 014: คำสั่งซื้อจากเว็บ (orders.channel = 'storefront') และงานพิมพ์จากเว็บ (print_requests.source = 'web')
//   → แจ้งเข้า LINE ของพนักงานหนึ่งข้อความ (multicast ไปทุกคนในรายการ doc_notify_staff)
//   · งานจากช่องทางอื่นไม่ถูกแตะ · ส่งไม่ได้ก็ยังบันทึกคำสั่งซื้อ/งานพิมพ์ได้
// PGlite ไม่มี pg_net จึงใช้ net.http_post จำลองที่จดการเรียกไว้ในตาราง net_calls (แบบเดียวกับ doc-order-notify.test.js)
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const DIR = fileURLToPath(new URL('../migrations/', import.meta.url))
const FIXTURE = fileURLToPath(new URL('../fixtures/shop-schema.sql', import.meta.url))
const UP = readFileSync(DIR + '014_web_order_line_notify.sql', 'utf8')
const DOWN = readFileSync(DIR + '014_web_order_line_notify.reverse.sql', 'utf8')
const URL_MULTICAST = 'https://api.line.me/v2/bot/message/multicast'
const STAFF_IDS = ['U-staff-1', 'U-staff-2']
const STAFF_JSON = '[{"id":"U-staff-1","name":"ก"},{"id":"U-staff-2","name":"ข"}]'

// ตาราง orders มาจากฟิกซ์เจอร์ (ตรงกับระบบจริง) · print_requests และ app_secrets ไม่มีในฟิกซ์เจอร์ จึงสร้างตามคอลัมน์ของระบบจริง
const SETUP = `
create table app_secrets (key text primary key, value text, updated_at timestamptz);
create table print_requests (
  id uuid primary key default gen_random_uuid(),
  ref text not null,
  created_at timestamptz not null default now(),
  name text not null,
  phone text not null,
  line_id text,
  qty text,
  job_type text not null,
  detail text,
  links text[] not null default '{}',
  files jsonb not null default '[]',
  status text not null default 'new',
  source text not null,
  archived_at timestamptz,
  share_token text
);
create schema net;
create table public.net_calls (id serial primary key, url text, body jsonb, headers jsonb, timeout_ms int);
create table public.net_flags (id int primary key, fail boolean not null default false);
insert into public.net_flags (id, fail) values (1, false);
create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
returns bigint language plpgsql as $$
declare v bigint;
begin
  if (select fail from public.net_flags where id = 1) then raise exception 'net down'; end if;
  insert into public.net_calls (url, body, headers, timeout_ms) values (url, body, headers, timeout_milliseconds) returning id into v;
  return v;
end $$;
insert into app_secrets (key, value) values ('line_channel_token', 'TOKEN-TEST');
insert into app_secrets (key, value) values ('doc_notify_staff', '${STAFF_JSON}');
`

let db
before(async () => {
  db = new PGlite()
  await db.exec(readFileSync(FIXTURE, 'utf8'))
  await db.exec(SETUP)
  await db.exec(UP)
})
after(async () => {
  await db?.close()
})

const calls = async () => (await db.query('select url, body, headers, timeout_ms from public.net_calls order by id')).rows
const count = async (table) => (await db.query(`select count(*)::int as n from ${table}`)).rows[0].n
const setSecret = (key, value) =>
  db.query('insert into app_secrets (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value', [key, value])
const deleteSecret = (key) => db.query('delete from app_secrets where key = $1', [key])
const staffValue = async () => (await db.query("select value from app_secrets where key = 'doc_notify_staff'")).rows[0].value

let seq = 0
const insertOrder = async (over = {}) => {
  seq += 1
  const v = { order_no: `ORD-TEST-${seq}`, orderer_name: 'ครูทดสอบ', phone: '0800000000', school_name: 'โรงเรียนทดสอบ', org: null, channel: 'storefront', total: 1000, ...over }
  const r = await db.query(
    'insert into orders (order_no, orderer_name, phone, school_name, org, channel, subtotal, total) values ($1,$2,$3,$4,$5,$6,$7,$7) returning id',
    [v.order_no, v.orderer_name, v.phone, v.school_name, v.org, v.channel, v.total],
  )
  return r.rows[0].id
}
const insertPrint = async (over = {}) => {
  seq += 1
  const v = { ref: `PR-TEST-${seq}`, name: 'ครูทดสอบ', phone: '0900000000', job_type: 'ไวนิล', qty: '2', source: 'web', ...over }
  const r = await db.query(
    'insert into print_requests (ref, name, phone, job_type, qty, source, status) values ($1,$2,$3,$4,$5,$6,$7) returning id',
    [v.ref, v.name, v.phone, v.job_type, v.qty, v.source, 'new'],
  )
  return r.rows[0].id
}

test('a web order (storefront) sends one LINE multicast to every staff member, with the order number, buyer, school, total and the orders link', async () => {
  const n0 = (await calls()).length
  await insertOrder({ order_no: 'ORD-2569-00501', orderer_name: 'ครูรอท', phone: '0811111111', school_name: 'โรงเรียนบ้านห้วยฟอง', total: 2000 })
  const all = await calls()
  assert.equal(all.length, n0 + 1)
  const c = all.at(-1)
  assert.equal(c.url, URL_MULTICAST)
  assert.equal(c.headers.Authorization, 'Bearer TOKEN-TEST')
  assert.equal(c.headers['Content-Type'], 'application/json')
  assert.deepEqual(c.body.to, STAFF_IDS)
  assert.equal(c.body.messages.length, 1)
  assert.equal(c.body.messages[0].type, 'text')
  const text = c.body.messages[0].text
  for (const part of ['ORD-2569-00501', 'ครูรอท', '0811111111', 'โรงเรียนบ้านห้วยฟอง', 'ยอดรวม: 2000 บาท', 'https://admin.nattagroup.com/#weborders']) {
    assert.ok(text.includes(part), `the message includes "${part}"`)
  }
})

test('when the order has no school name, the organisation name is shown instead', async () => {
  const n0 = (await calls()).length
  await insertOrder({ order_no: 'ORD-ORG-1', school_name: null, org: 'บริษัททดสอบ จำกัด' })
  const all = await calls()
  assert.equal(all.length, n0 + 1)
  assert.ok(all.at(-1).body.messages[0].text.includes('โรงเรียน/หน่วยงาน: บริษัททดสอบ จำกัด'))
})

test('orders from other channels are not announced, and they are still saved', async () => {
  const n0 = (await calls()).length
  const o0 = await count('orders')
  await insertOrder({ order_no: 'ORD-LINE-1', channel: 'line' })
  await insertOrder({ order_no: 'ORD-MANUAL-1', channel: 'manual' })
  assert.equal((await calls()).length, n0)
  assert.equal(await count('orders'), o0 + 2)
})

test('a print request from the web (source web) sends one LINE message with its reference, name, job, quantity and the printwork link', async () => {
  const n0 = (await calls()).length
  await insertPrint({ ref: 'PR-2569-0007', name: 'ครูหญิง', phone: '0822222222', job_type: 'ไวนิล', qty: '3' })
  const all = await calls()
  assert.equal(all.length, n0 + 1)
  const c = all.at(-1)
  assert.equal(c.url, URL_MULTICAST)
  assert.deepEqual(c.body.to, STAFF_IDS)
  const text = c.body.messages[0].text
  for (const part of ['PR-2569-0007', 'ครูหญิง', '0822222222', 'ไวนิล', 'จำนวน 3', 'https://admin.nattagroup.com/#printwork']) {
    assert.ok(text.includes(part), `the message includes "${part}"`)
  }
})

test('print requests from other sources are not announced, and they are still saved', async () => {
  const n0 = (await calls()).length
  const p0 = await count('print_requests')
  await insertPrint({ ref: 'PR-LINE-1', source: 'line' })
  assert.equal((await calls()).length, n0)
  assert.equal(await count('print_requests'), p0 + 1)
})

test('without the LINE token nothing is sent, and the order is still saved', async () => {
  const n0 = (await calls()).length
  const o0 = await count('orders')
  await deleteSecret('line_channel_token')
  try {
    await insertOrder({ order_no: 'ORD-NOTOKEN-1' })
  } finally {
    await setSecret('line_channel_token', 'TOKEN-TEST')
  }
  assert.equal((await calls()).length, n0)
  assert.equal(await count('orders'), o0 + 1, 'the order is saved')
})

test('without a usable staff list nothing is sent, and every order is still saved', async () => {
  const original = await staffValue()
  const n0 = (await calls()).length
  const o0 = await count('orders')
  try {
    for (const bad of ['[]', 'not-json', '{"id":"U-staff-1"}', '[{"name":"ไม่มีไอดี"}]']) {
      await setSecret('doc_notify_staff', bad)
      await insertOrder({ order_no: `ORD-BADSTAFF-${++seq}` })
    }
  } finally {
    await setSecret('doc_notify_staff', original)
  }
  assert.equal((await calls()).length, n0)
  assert.equal(await count('orders'), o0 + 4, 'every order is saved')
})

test('a staff entry without an id is skipped; the rest still receive the message', async () => {
  const original = await staffValue()
  try {
    await setSecret('doc_notify_staff', '[{"id":""},{"name":"ไม่มีไอดี"},{"id":"U-staff-2","name":"ข"}]')
    const n0 = (await calls()).length
    await insertOrder({ order_no: 'ORD-PARTIAL-1' })
    const all = await calls()
    assert.equal(all.length, n0 + 1)
    assert.deepEqual(all.at(-1).body.to, ['U-staff-2'])
  } finally {
    await setSecret('doc_notify_staff', original)
  }
})

test('when sending fails, the order is still saved and nothing is reported as sent', async () => {
  const n0 = (await calls()).length
  const o0 = await count('orders')
  await db.exec('update public.net_flags set fail = true where id = 1')
  try {
    await insertOrder({ order_no: 'ORD-NETDOWN-1' })
  } finally {
    await db.exec('update public.net_flags set fail = false where id = 1')
  }
  assert.equal(await count('orders'), o0 + 1, 'the order is saved even though the notice failed')
  assert.equal((await calls()).length, n0)
})

test('the sender and the two trigger functions cannot be run by the public API roles', async () => {
  const r = await db.query(`
    select p.proname,
           has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can,
           has_function_privilege('authenticated', p.oid, 'EXECUTE') as auth_can
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in ('staff_line_push', 'web_order_line_notify', 'print_request_line_notify')
     order by 1`)
  assert.equal(r.rows.length, 3)
  for (const row of r.rows) {
    assert.equal(row.anon_can, false, `${row.proname} is not open to anon`)
    assert.equal(row.auth_can, false, `${row.proname} is not open to authenticated`)
  }
})

test('running the script again keeps one trigger of each kind, and a new web order still sends exactly one message', async () => {
  await db.exec(UP)
  const trig = await db.query(`
    select c.relname as tbl, t.tgname
      from pg_trigger t join pg_class c on c.oid = t.tgrelid
     where not t.tgisinternal and t.tgname in ('orders_line_notify', 'print_requests_line_notify')
     order by 1, 2`)
  assert.deepEqual(trig.rows, [
    { tbl: 'orders', tgname: 'orders_line_notify' },
    { tbl: 'print_requests', tgname: 'print_requests_line_notify' },
  ])
  const n0 = (await calls()).length
  await insertOrder({ order_no: 'ORD-AGAIN-1' })
  assert.equal((await calls()).length, n0 + 1)
})

test('the reverse script removes the triggers and the functions; saved orders and print requests stay, and nothing is sent afterwards', async () => {
  const o0 = await count('orders')
  const p0 = await count('print_requests')
  await db.exec(DOWN)
  const trig = await db.query(
    "select count(*)::int as n from pg_trigger where not tgisinternal and tgname in ('orders_line_notify', 'print_requests_line_notify')",
  )
  const fn = await db.query(
    "select count(*)::int as n from pg_proc where proname in ('staff_line_push', 'web_order_line_notify', 'print_request_line_notify')",
  )
  assert.equal(trig.rows[0].n, 0)
  assert.equal(fn.rows[0].n, 0)
  assert.equal(await count('orders'), o0, 'every saved order is still there')
  assert.equal(await count('print_requests'), p0, 'every saved print request is still there')
  const n0 = (await calls()).length
  await insertOrder({ order_no: 'ORD-AFTER-REVERSE-1' })
  await insertPrint({ ref: 'PR-AFTER-REVERSE-1' })
  assert.equal((await calls()).length, n0, 'after the reverse nothing is sent')
})
