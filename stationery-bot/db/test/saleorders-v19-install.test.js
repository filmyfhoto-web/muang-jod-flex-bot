// The one-step install of version 19 of the back office page (upgrade-v18-to-v19.sql) on PostgreSQL (PGlite): it adds the picture
// queue (migration 012) and replaces the page only while the stored code is exactly version 18; a second run changes nothing; an edited
// page is never overwritten, and then the database step is rolled back with it; the downgrade puts version 18 back exactly.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openSaleDb } from '../helpers/sale-db.js';
import { buildV19, md5Of } from '../../app-patches/sale-orders-page/make-sql-v19.mjs';

const DIR = new URL('../../app-patches/sale-orders-page/', import.meta.url);
const read = (f) => readFileSync(new URL(f, DIR), 'utf8');
const v18 = read('saleorders.module.js');
const v19 = read('saleorders.module.v19.js');
const v19First = read('saleorders.module.v19-first.js');
const upgrade = read('upgrade-v18-to-v19.sql');
const downgrade = read('downgrade-v19-to-v18.sql');
const migration012 = readFileSync(new URL('../../db/migrations/012_sale_line_images.sql', import.meta.url), 'utf8');

const V18 = '17f5b93e417e561999a0bbcbfec37b2a';
const V19 = md5Of(v19);

// a database shaped like production at version 18: the sale tables of 002 and 003, and the page's row in app_modules
async function productionAt18() {
  const d = await openSaleDb({ line: true });
  await d.exec('create table app_modules (name text primary key, code text not null, seq integer not null default 100, enabled boolean not null default true, updated_at timestamptz default now());');
  await d.query("insert into app_modules (name, code, seq, enabled) values ('saleorders', $1, 66, true)", [v18]);
  return d;
}
const rowOf = async (d) => (await d.query("select code, enabled, seq, md5(code) as m from app_modules where name = 'saleorders'")).rows[0];

const db = await productionAt18();
after(async () => {
  await db?.close();
});

test('the committed files are the ones the generator gives, and version 18 is the file the production page runs', () => {
  const built = buildV19({ v18, v19First, v19, migration012 });
  assert.equal(upgrade, built.upgrade, 'upgrade-v18-to-v19.sql matches make-sql-v19.mjs');
  assert.equal(downgrade, built.downgrade, 'downgrade-v19-to-v18.sql matches make-sql-v19.mjs');
  assert.equal(md5Of(v18), V18, 'saleorders.module.js is still version 18 (md5 17f5…)');
  assert.notEqual(V19, V18);
});

test('the one-step install adds the picture queue and puts version 19 on the page; enabled and seq do not change', async () => {
  await db.exec(upgrade);
  const r = await rowOf(db);
  assert.equal(r.m, V19);
  assert.equal(r.code, v19);
  assert.equal(r.enabled, true);
  assert.equal(r.seq, 66);
  const fns = (await db.query("select proname from pg_proc where proname in ('sale_line_send_image','sale_line_claim_media') order by proname")).rows.map((x) => x.proname);
  assert.deepEqual(fns, ['sale_line_claim_media', 'sale_line_send_image']);
  const cols = (await db.query("select column_name from information_schema.columns where table_name = 'sale_line_out' and column_name in ('kind','media_path','preview_path') order by column_name")).rows.map((x) => x.column_name);
  assert.deepEqual(cols, ['kind', 'media_path', 'preview_path']);
});

test('running the install again changes nothing', async () => {
  await db.exec(upgrade);
  assert.equal((await rowOf(db)).m, V19);
});

test('the downgrade puts version 18 back exactly, and running it again changes nothing', async () => {
  await db.exec(downgrade);
  const r = await rowOf(db);
  assert.equal(r.m, V18);
  assert.equal(r.code, v18);
  await db.exec(downgrade);
  assert.equal((await rowOf(db)).m, V18);
});

test('an edited page is never overwritten, and the database step is rolled back with it', async () => {
  const edited = await productionAt18();
  try {
    await edited.query("update app_modules set code = $1 where name = 'saleorders'", [v19 + '\n// a later edit']);
    const before = await rowOf(edited);
    await assert.rejects(edited.exec(upgrade), /neither v18 nor v19/);
    await edited.exec('rollback');
    assert.equal((await rowOf(edited)).code, before.code, 'the edited page is still there');
    const cols = (await edited.query("select column_name from information_schema.columns where table_name = 'sale_line_out' and column_name = 'kind'")).rows;
    assert.deepEqual(cols, [], 'the picture column was rolled back with the refused page step');
  } finally {
    await edited.close();
  }
});

test('a page that has the first version 19 is upgraded to the current version 19 as well', async () => {
  const first = await productionAt18();
  try {
    await first.query("update app_modules set code = $1 where name = 'saleorders'", [v19First]);
    await first.exec(upgrade);
    const r = await rowOf(first);
    assert.equal(r.m, V19);
    assert.equal(r.enabled, true);
    assert.equal(r.seq, 66);
  } finally {
    await first.close();
  }
});
