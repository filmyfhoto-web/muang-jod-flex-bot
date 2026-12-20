// Writes the one-step install of version 20 of the back office page "แชตและออเดอร์" (module saleorders): from v20 on a phone the reply box
// moves to the top of the screen while typing, so the keyboard cannot cover it (an iPhone does not always shrink the visible area with the
// keyboard). Run: node app-patches/sale-orders-page/make-sql-v20.mjs  (from stationery-bot/). Files:
//   saleorders.module.js            version 18 (md5 17f5b93e…) — read only
//   saleorders.module.v19-first.js  the first version 19 (md5 ac81c05a…) — read only
//   saleorders.module.v19.js        version 19 (md5 eed91089…) — read only; the target of the downgrade
//   saleorders.module.v20.js        version 20 (the current file)
//   upgrade-v19-to-v20.sql          migration 012 (idempotent) + the page step to version 20, in one transaction; the page step runs only
//                                   while the stored code is exactly version 18, the first version 19 or version 19
//   downgrade-v20-to-v19.sql        the page back to version 19, only while the stored code is exactly version 20
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const DIR = fileURLToPath(new URL('.', import.meta.url));
const ROOT = fileURLToPath(new URL('../../', import.meta.url)); // stationery-bot/
const TAG = '$so$'; // the dollar quote; no version of the code may contain it

export const md5Of = (text) => createHash('md5').update(text, 'utf8').digest('hex');

// the page step: replaces the stored code of saleorders only while it is exactly one of `froms` (or does nothing when it is already `to`)
function pageStep({ code, toLabel, toMd5, froms, refuse, done }) {
  const list = froms.map((f) => `'${f.md5}'`).join(', ');
  return `do $do$
declare c text;
begin
  select code into c from app_modules where name = 'saleorders';
  if c is null then
    raise exception 'saleorders: not installed; use apply.sql';
  end if;
  if md5(c) = '${toMd5}' then
    raise notice 'saleorders: already ${toLabel}, nothing changed';
    return;
  end if;
  if md5(c) not in (${list}) then
    raise exception '${refuse}';
  end if;
  update app_modules set code = $so$${code}$so$, updated_at = now() where name = 'saleorders';
  raise notice '${done}';
end
$do$;
`;
}

export function buildV20({ v18, v19First, v19, v20, migration012 }) {
  for (const [name, text] of [['version 18', v18], ['first version 19', v19First], ['version 19', v19], ['version 20', v20], ['migration 012', migration012]]) {
    if (text.includes(TAG)) throw new Error(`the ${name} contains ${TAG}; pick another tag`);
  }
  const m18 = md5Of(v18);
  const m19f = md5Of(v19First);
  const m19 = md5Of(v19);
  const m20 = md5Of(v20);
  if (new Set([m18, m19f, m19, m20]).size !== 4) throw new Error('the four versions must differ');
  const upgrade = `-- อัปเกรดหน้า "แชตและออเดอร์" เป็นรุ่น 20 ในไฟล์เดียว (ฐานข้อมูลกับหน้าอยู่ในรายการเดียวกัน ขั้นใดพลาดจะย้อนทั้งหมด)
-- รุ่น 20 = บนมือถือ ตอนพิมพ์ ช่องพิมพ์อยู่ใต้หัวแชตบนสุดของจอ คีย์บอร์ดจึงไม่บัง · ข้อความล่าสุดอยู่ใต้ช่องพิมพ์
-- · รันได้จากรุ่น 18, รุ่น 19 ฉบับแรก หรือรุ่น 19 · ไฟล์นี้ใช้แทนไฟล์ก่อนหน้าได้เลย · ขั้นฐานข้อมูลทำซ้ำได้
-- · ต้องมี db/migrations/003 ติดตั้งแล้ว · ก่อนรันตรวจ: select md5(code) as md5, enabled, seq from app_modules where name = 'saleorders';
--   ต้องได้ ${m19} (รุ่น 19 ที่ใช้อยู่) · หรือ ${m18} / ${m19f} · ค่าอื่นให้หยุดแล้วส่งผลนั้นมาให้ตรวจก่อน
-- · หลังรัน ต้องได้ ${m20} · enabled เป็น true · seq ไม่เปลี่ยน
-- · ไม่มีคำสั่งลบในไฟล์นี้ · ย้อนหน้าด้วย downgrade-v20-to-v19.sql
begin;

-- ขั้นที่ 1: ฐานข้อมูลสำหรับส่งรูป (migration 012 · ทำซ้ำได้)
${migration012}

-- ขั้นที่ 2: หน้า "แชตและออเดอร์" รุ่น 20 (ทำเฉพาะเมื่อหน้าเป็นรุ่นที่ระบุทุกไบต์)
${pageStep({
  code: v20,
  toLabel: 'v20',
  toMd5: m20,
  froms: [{ md5: m18 }, { md5: m19f }, { md5: m19 }],
  refuse: 'saleorders: the stored code is neither v18, v19 nor v20 (it was changed); not overwritten',
  done: 'saleorders: now v20 (enabled and seq unchanged)',
})}
commit;
`;
  const downgrade = `-- ย้อนหน้า "แชตและออเดอร์" จากรุ่น 20 กลับเป็นรุ่น 19 ตรงทุกไบต์ (md5 ${m19})
-- · ทำเฉพาะเมื่อหน้าที่เก็บอยู่เป็นรุ่น 20 ทุกไบต์ (md5 ${m20}) — ถ้ามีคนแก้ไว้ จะไม่ทับและแจ้งเตือน · รันซ้ำได้
-- · ไม่มีคำสั่งลบในไฟล์นี้ · ฐานข้อมูลส่งรูปคงไว้ (ไม่กระทบรุ่น 19)
begin;
${pageStep({
  code: v19,
  toLabel: 'v19',
  toMd5: m19,
  froms: [{ md5: m20 }],
  refuse: 'saleorders: the stored code is not v20 (it was changed); not overwritten',
  done: 'saleorders: now v19 (enabled and seq unchanged)',
})}
commit;
`;
  return { upgrade, downgrade, m18, m19f, m19, m20 };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const v18 = readFileSync(DIR + 'saleorders.module.js', 'utf8');
  const v19First = readFileSync(DIR + 'saleorders.module.v19-first.js', 'utf8');
  const v19 = readFileSync(DIR + 'saleorders.module.v19.js', 'utf8');
  const v20 = readFileSync(DIR + 'saleorders.module.v20.js', 'utf8');
  const migration012 = readFileSync(ROOT + 'db/migrations/012_sale_line_images.sql', 'utf8');
  const b = buildV20({ v18, v19First, v19, v20, migration012 });
  writeFileSync(DIR + 'upgrade-v19-to-v20.sql', b.upgrade);
  writeFileSync(DIR + 'downgrade-v20-to-v19.sql', b.downgrade);
  console.log(`wrote upgrade-v19-to-v20.sql and downgrade-v20-to-v19.sql (version 19 ${b.m19}, version 20 ${b.m20})`);
}
