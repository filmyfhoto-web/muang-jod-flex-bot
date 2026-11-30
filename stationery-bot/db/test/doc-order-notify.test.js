// 011: ครูสั่งเอกสารจากลิงก์ครู (origin 'web') → ทริกเกอร์ยิง doc-notify หนึ่งครั้ง · งานอื่นไม่ถูกแตะ · ส่งไม่ได้ก็ยังบันทึกใบได้
// PGlite ไม่มี pg_net จึงใช้ฟังก์ชันจำลอง net.http_post ที่จดการเรียกไว้ในตาราง net_calls
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const DIR = fileURLToPath(new URL('../migrations/', import.meta.url))
const UP = readFileSync(DIR + '011_doc_order_line_notify.sql', 'utf8')
const DOWN = readFileSync(DIR + '011_doc_order_line_notify.reverse.sql', 'utf8')
const URL_DOC_NOTIFY = 'https://mamlmgixovlwnjstetkj.supabase.co/functions/v1/doc-notify'

const SETUP = `
create table app_secrets (key text primary key, value text);
create table project_docs (
  id uuid primary key default gen_random_uuid(),
  doc_no text, origin text, school_name text, project_name text, teacher_name text, budget numeric,
  created_at timestamptz default now()
);
create schema net;
create table public.net_calls (id serial primary key, url text, body jsonb, headers jsonb);
create table public.net_flags (id int primary key, fail boolean not null default false);
insert into public.net_flags (id, fail) values (1, false);
create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
returns bigint language plpgsql as $$
declare v bigint;
begin
  if (select fail from public.net_flags where id = 1) then raise exception 'net down'; end if;
  insert into public.net_calls (url, body, headers) values (url, body, headers) returning id into v;
  return v;
end $$;
insert into app_secrets (key, value) values ('push_hook_key', 'KEY-123');
`

let db
before(async () => {
  db = new PGlite()
  await db.exec(SETUP)
  await db.exec(UP)
})
after(async () => {
  await db?.close()
})

const calls = async () => (await db.query('select url, body, headers from public.net_calls order by id')).rows
const docCount = async () => (await db.query('select count(*)::int as n from project_docs')).rows[0].n
const insertDoc = async (over = {}) => {
  const v = { doc_no: 'TNP-0018', origin: 'web', school_name: 'โรงเรียนบ้านห้วยฟอง', project_name: 'ส่งเสริมโภชนาการ', teacher_name: 'ครูรอท', budget: 2000, ...over }
  const r = await db.query(
    'insert into project_docs (doc_no, origin, school_name, project_name, teacher_name, budget) values ($1,$2,$3,$4,$5,$6) returning id',
    [v.doc_no, v.origin, v.school_name, v.project_name, v.teacher_name, v.budget],
  )
  return r.rows[0].id
}

test('a document the teacher ordered from the link calls doc-notify once, with the key and the document id', async () => {
  const n0 = (await calls()).length
  const id = await insertDoc()
  const all = await calls()
  assert.equal(all.length, n0 + 1)
  const c = all.at(-1)
  assert.equal(c.url, URL_DOC_NOTIFY)
  assert.deepEqual(c.body, { key: 'KEY-123', doc_id: id })
  assert.equal(c.headers['Content-Type'], 'application/json')
})

test('a document from LINE or from the chat is not announced by this trigger', async () => {
  const n0 = (await calls()).length
  await insertDoc({ origin: 'line', doc_no: 'PJ-0020' })
  await insertDoc({ origin: 'chat', doc_no: 'CH-0001' })
  assert.equal((await calls()).length, n0)
})

test('without the key nothing is sent, and the order is still saved', async () => {
  const n0 = (await calls()).length
  const d0 = await docCount()
  await db.exec("delete from app_secrets where key = 'push_hook_key'")
  await insertDoc({ doc_no: 'TNP-0021' })
  assert.equal((await calls()).length, n0)
  assert.equal(await docCount(), d0 + 1, 'the order is saved')
  await db.exec("insert into app_secrets (key, value) values ('push_hook_key', 'KEY-123')")
})

test('when sending fails, the order is still saved and nothing is reported as sent', async () => {
  const n0 = (await calls()).length
  const d0 = await docCount()
  await db.exec('update public.net_flags set fail = true where id = 1')
  try {
    await insertDoc({ doc_no: 'TNP-0022' })
  } finally {
    await db.exec('update public.net_flags set fail = false where id = 1')
  }
  assert.equal(await docCount(), d0 + 1, 'the order is saved even though the notice failed')
  assert.equal((await calls()).length, n0)
})

test('running the script again keeps one trigger, and a new web order still sends exactly one call', async () => {
  await db.exec(UP)
  const trig = await db.query("select count(*)::int as n from pg_trigger where tgname = 'project_docs_line_notify' and not tgisinternal")
  assert.equal(trig.rows[0].n, 1)
  const n0 = (await calls()).length
  await insertDoc({ doc_no: 'TNP-0023' })
  assert.equal((await calls()).length, n0 + 1)
})

test('the reverse script removes the trigger and the function; saved documents stay, and nothing is sent afterwards', async () => {
  const d0 = await docCount()
  await db.exec(DOWN)
  const trig = await db.query("select count(*)::int as n from pg_trigger where tgname = 'project_docs_line_notify' and not tgisinternal")
  const fn = await db.query("select count(*)::int as n from pg_proc where proname = 'doc_order_line_notify'")
  assert.equal(trig.rows[0].n, 0)
  assert.equal(fn.rows[0].n, 0)
  assert.equal(await docCount(), d0, 'every saved document is still there')
  const n0 = (await calls()).length
  await insertDoc({ doc_no: 'TNP-0024' })
  assert.equal((await calls()).length, n0, 'after the reverse nothing is sent')
})
