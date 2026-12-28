// The one-step install of version 20 of the back office page (upgrade-v19-to-v20.sql) on PostgreSQL (PGlite): from version 18, the first
// version 19 or version 19 it puts version 20 on the page and keeps enabled and seq; a second run changes nothing; an edited page is never
// overwritten, and then the database step is rolled back with it; the downgrade puts version 19 back exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openSaleDb } from '../helpers/sale-db.js';
import { buildV20, md5Of } from '../../app-patches/sale-orders-page/make-sql-v20.mjs';

const DIR = new URL('../../app-patches/sale-orders-page/', import.meta.url);
const read = (f) => readFileSync(new URL(f, DIR), 'utf8');
const v18 = read('saleorders.module.js');
const v19First = read('saleorders.module.v19-first.js');
const v19 = read('saleorders.module.v19.js');
const v20 = read('saleorders.module.v20.js');
const upgrade = read('upgrade-v19-to-v20.sql');
const downgrade = read('downgrade-v20-to-v19.sql');
const migration012 = readFileSync(new URL('../../db/migrations/012_sale_line_images.sql', import.meta.url), 'utf8');

const V18 = '17f5b93e417e561999a0bbcbfec37b2a';
const V19F = 'ac81c05a6ccf5a9ce61684451d6705e6';
const V19 = 'eed91089c21b41ba40b37dd2cbf350d3';
const V20 = '042dfd44ad06c8b69a17613631cd70ab';

// a database shaped like production: the sale tables of 002 and 003, and the page's row in app_modules holding the given code
async function productionWith(code) {
  const d = await openSaleDb({ line: true });
  await d.exec('create table app_modules (name text primary key, code text not null, seq integer not null default 100, enabled boolean not null default true, updated_at timestamptz default now());');
  await d.query("insert into app_modules (name, code, seq, enabled) values ('saleorders', $1, 66, true)", [code]);
  return d;
}
const rowOf = async (d) => (await d.query("select code, enabled, seq, md5(code) as m from app_modules where name = 'saleorders'")).rows[0];
const pictureParts = async (d) => ({
  functions: (await d.query("select count(*)::int n from pg_proc where proname in ('sale_line_send_image','sale_line_claim_media')")).rows[0].n,
  columns: (await d.query("select count(*)::int n from information_schema.columns where table_name = 'sale_line_out' and column_name in ('kind','media_path','preview_path')")).rows[0].n,
});

test('the committed files are the ones the generator gives, and the versions named here are the texts in the repository', () => {
  const built = buildV20({ v18, v19First, v19, v20, migration012 });
  assert.equal(upgrade, built.upgrade, 'upgrade-v19-to-v20.sql matches make-sql-v20.mjs');
  assert.equal(downgrade, built.downgrade, 'downgrade-v20-to-v19.sql matches make-sql-v20.mjs');
  assert.equal(md5Of(v18), V18);
  assert.equal(md5Of(v19First), V19F);
  assert.equal(md5Of(v19), V19);
  assert.equal(md5Of(v20), V20);
});

test('from the installed version 19 the install puts version 20 on the page and adds the picture parts; enabled and seq do not change', async () => {
  const d = await productionWith(v19);
  try {
    await d.exec(upgrade);
    const r = await rowOf(d);
    assert.equal(r.m, V20);
    assert.equal(r.code, v20);
    assert.equal(r.enabled, true);
    assert.equal(r.seq, 66);
    assert.deepEqual(await pictureParts(d), { functions: 2, columns: 3 });
  } finally {
    await d.close();
  }
});

test('the same install also runs from version 18 and from the first version 19', async () => {
  for (const from of [v18, v19First]) {
    const d = await productionWith(from);
    try {
      await d.exec(upgrade);
      assert.equal((await rowOf(d)).m, V20);
    } finally {
      await d.close();
    }
  }
});

test('running the install again changes nothing', async () => {
  const d = await productionWith(v19);
  try {
    await d.exec(upgrade);
    await d.exec(upgrade);
    assert.equal((await rowOf(d)).m, V20);
  } finally {
    await d.close();
  }
});

test('the downgrade puts version 19 back exactly, and running it again changes nothing', async () => {
  const d = await productionWith(v19);
  try {
    await d.exec(upgrade);
    await d.exec(downgrade);
    const r = await rowOf(d);
    assert.equal(r.m, V19);
    assert.equal(r.code, v19);
    await d.exec(downgrade);
    assert.equal((await rowOf(d)).m, V19);
  } finally {
    await d.close();
  }
});

test('an edited page is never overwritten, and the database step is rolled back with it', async () => {
  const edited = await productionWith(v19 + '\n// a later edit');
  try {
    await assert.rejects(edited.exec(upgrade), /neither v18, v19 nor v20/);
    await edited.exec('rollback');
    assert.equal((await rowOf(edited)).code, v19 + '\n// a later edit', 'the edited page is still there');
    assert.deepEqual(await pictureParts(edited), { functions: 0, columns: 0 }, 'the picture parts were rolled back with the refused page step');
  } finally {
    await edited.close();
  }
});
