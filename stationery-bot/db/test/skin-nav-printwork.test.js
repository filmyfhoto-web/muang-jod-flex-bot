// เมนู skin: ย้าย "งานพิมพ์ ไวนิล · ออกแบบ" ไปอยู่ใต้ "คำสั่งซื้อเพื่อจัดทำเอกสาร" (app-patches/skin-nav)
// ทดสอบกับโค้ดจำลองที่มีบรรทัดเดียวกับที่อยู่ในโมดูล skin ของระบบจริง (PGlite ไม่มีโมดูลจริง)
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const DIR = fileURLToPath(new URL('../../app-patches/skin-nav/', import.meta.url))
const UP = readFileSync(DIR + 'printwork-under-docorders.sql', 'utf8')
const DOWN = readFileSync(DIR + 'printwork-under-docorders.reverse.sql', 'utf8')

const DOCORDERS = "    L.push({k:'docorders',r:'docorders',t:'คำสั่งซื้อเพื่อจัดทำเอกสาร',sub:'สั่งจัดทำเอกสาร · แยกจากงานร้าน',ic:'file'})"
const PRINTWORK = "    L.push({k:'printwork',r:'printwork',t:'งานพิมพ์ ไวนิล · ออกแบบ',ic:'list'})"
const PROJFOLDERS = "    L.push({k:'projfolders',r:'projfolders',t:'เอกสารโครงการ',sub:'รวมเอกสารตามโครงการ · แยกสีตามแหล่ง',ic:'folder'})"
const EXTRA = "    if(extra.length){L.push({sec:'อื่น ๆ'});extra.forEach(r=>L.push({k:r.id,r:r.id,t:r.name,ic:'list'}))}"
const CODE = ["    L.push({sec:'ระบบ'})", DOCORDERS, PROJFOLDERS, EXTRA].join('\n')

let db
before(async () => {
  db = new PGlite()
  await db.exec(
    'create table app_modules (name text primary key, code text not null, seq int not null, enabled boolean not null default true, updated_at timestamptz)',
  )
})
after(async () => {
  await db?.close()
})

const setCode = (code) =>
  db.query(
    'insert into app_modules (name, code, seq) values ($1, $2, 20) on conflict (name) do update set code = excluded.code',
    ['skin', code],
  )
const codeNow = async () => (await db.query("select code from app_modules where name = 'skin'")).rows[0].code

test('the printwork line goes right after the docorders line, before projfolders', async () => {
  await setCode(CODE)
  await db.exec(UP)
  const lines = (await codeNow()).split('\n')
  const i = lines.indexOf(DOCORDERS)
  assert.ok(i >= 0, 'the docorders line is still there')
  assert.equal(lines[i + 1], PRINTWORK)
  assert.equal(lines[i + 2], PROJFOLDERS)
  assert.equal(lines.filter((l) => l.includes("L.push({k:'printwork'")).length, 1)
})

test('running it again changes nothing', async () => {
  const once = await codeNow()
  await db.exec(UP)
  assert.equal(await codeNow(), once)
})

test('when the docorders line is missing or appears twice, nothing is changed', async () => {
  const missing = CODE.replace(DOCORDERS, '    // ไม่มีบรรทัดนี้แล้ว')
  const twice = CODE + '\n' + DOCORDERS
  for (const code of [missing, twice]) {
    await setCode(code)
    await db.exec(UP)
    assert.equal(await codeNow(), code)
  }
})

test('the reverse removes exactly the printwork line and leaves the rest as it was', async () => {
  await setCode(CODE)
  await db.exec(UP)
  await db.exec(DOWN)
  assert.equal(await codeNow(), CODE)
})
