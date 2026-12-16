// Writes the one-step install of version 19 of the back office page "แชตและออเดอร์" (module saleorders): from v19 the chat sends pictures
// to LINE customers as pictures, any other file as a download link, and on a phone the reply box stays above the keyboard.
// Run: node app-patches/sale-orders-page/make-sql-v19.mjs  (from stationery-bot/). Files:
//   saleorders.module.js            version 18 (live since the v16 → v18 step, md5 17f5b93e…) — kept as it is; this script reads it
//   saleorders.module.v19-first.js  the first version 19 (md5 ac81c05a…) — kept as it is; a page that has it is upgraded as well
//   saleorders.module.v19.js        version 19 (the current file)
//   upgrade-v18-to-v19.sql          migration 012 + the page step, in one transaction; the page step runs only while the stored code is
//                                   exactly version 18 or the first version 19, otherwise nothing is changed
//   downgrade-v19-to-v18.sql        the page back to version 18, only while the stored code is version 19 (current or first)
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

export function buildV19({ v18, v19First, v19, migration012 }) {
  for (const [name, text] of [['version 18', v18], ['first version 19', v19First], ['version 19', v19], ['migration 012', migration012]]) {
    if (text.includes(TAG)) throw new Error(`the ${name} contains ${TAG}; pick another tag`);
  }
  const m18 = md5Of(v18);
  const m19f = md5Of(v19First);
  const m19 = md5Of(v19);
  if (m19f === m19) throw new Error('the first version 19 and version 19 are the same text');
  const upgrade = `-- อัปเกรดหน้า "แชตและออเดอร์" เป็นรุ่น 19 ในไฟล์เดียว (ฐานข้อมูลกับหน้าอยู่ในรายการเดียวกัน ขั้นใดพลาดจะย้อนทั้งหมด)
-- รุ่น 19 = ส่งรูปถึงลูกค้า LINE เป็นรูปภาพในแชต · ไฟล์อื่น (PDF ฯลฯ) เป็นลิงก์ดาวน์โหลดใช้ได้ 7 วัน · บนมือถือ ช่องพิมพ์อยู่เหนือคีย์บอร์ด
-- · รันได้ทั้งจากรุ่น 18 และจากรุ่น 19 ฉบับแรกที่ส่งก่อนหน้า · ไฟล์นี้ใช้แทนไฟล์ก่อนหน้าได้เลย
-- · ต้องมี db/migrations/003 ติดตั้งแล้ว · ก่อนรันตรวจ: select md5(code) as md5, enabled, seq from app_modules where name = 'saleorders';
--   ต้องได้ ${m18} (รุ่น 18) หรือ ${m19f} (รุ่น 19 ฉบับแรก) · ค่าอื่นให้หยุดแล้วส่งผลนั้นมาให้ตรวจก่อน
-- · หลังรัน ต้องได้ ${m19} · enabled เป็น true · seq ไม่เปลี่ยน
-- · รูปจะออกถึงลูกค้าจริงก็ต่อเมื่อบอทรุ่นที่รองรับรูปขึ้น Render แล้ว (บอทรุ่นเดิมไม่หยิบรูป รูปจะหมดเวลาเป็น "ไม่ได้ส่ง")
-- · ทำซ้ำได้ · ไม่ทับหน้าที่ถูกแก้ไขไว้ · ย้อนด้วย downgrade-v19-to-v18.sql
begin;

-- ขั้นที่ 1: ฐานข้อมูลสำหรับส่งรูป (migration 012 · ทำซ้ำได้)
${migration012}

-- ขั้นที่ 2: หน้า "แชตและออเดอร์" รุ่น 19 (ทำเฉพาะเมื่อหน้าเป็นรุ่น 18 หรือรุ่น 19 ฉบับแรกทุกไบต์)
${pageStep({
  code: v19,
  toLabel: 'v19',
  toMd5: m19,
  froms: [{ md5: m18 }, { md5: m19f }],
  refuse: 'saleorders: the stored code is neither v18 nor v19 (it was changed); not overwritten',
  done: 'saleorders: now v19 (enabled and seq unchanged)',
})}
commit;
`;
  const downgrade = `-- ย้อนหน้า "แชตและออเดอร์" จากรุ่น 19 กลับเป็นรุ่น 18 ตรงทุกไบต์ (md5 ${m18})
-- · ทำเฉพาะเมื่อหน้าที่เก็บอยู่เป็นรุ่น 19 ทุกไบต์ (md5 ${m19} หรือ ${m19f}) — ถ้ามีคนแก้ไว้ จะไม่ทับและแจ้งเตือน · รันซ้ำได้
-- · ฟังก์ชันส่งรูปในฐานข้อมูลทิ้งไว้ได้ ไม่กระทบหน้ารุ่น 18 (ถ้าต้องเอาออกจริง ใช้ 012_sale_line_images.reverse.sql)
begin;
${pageStep({
  code: v18,
  toLabel: 'v18',
  toMd5: m18,
  froms: [{ md5: m19 }, { md5: m19f }],
  refuse: 'saleorders: the stored code is not v19 (it was changed); not overwritten',
  done: 'saleorders: now v18 (enabled and seq unchanged)',
})}
commit;
`;
  return { upgrade, downgrade, m18, m19, m19f };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const v18 = readFileSync(DIR + 'saleorders.module.js', 'utf8');
  const v19First = readFileSync(DIR + 'saleorders.module.v19-first.js', 'utf8');
  const v19 = readFileSync(DIR + 'saleorders.module.v19.js', 'utf8');
  const migration012 = readFileSync(ROOT + 'db/migrations/012_sale_line_images.sql', 'utf8');
  const b = buildV19({ v18, v19First, v19, migration012 });
  writeFileSync(DIR + 'upgrade-v18-to-v19.sql', b.upgrade);
  writeFileSync(DIR + 'downgrade-v19-to-v18.sql', b.downgrade);
  console.log(`wrote upgrade-v18-to-v19.sql and downgrade-v19-to-v18.sql (version 18 ${b.m18}, first version 19 ${b.m19f}, version 19 ${b.m19})`);
}
