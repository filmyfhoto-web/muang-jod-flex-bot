// Writes the one-step install of version 19 of the back office page "แชตและออเดอร์" (module saleorders): from v19 the chat sends pictures
// to LINE customers as pictures, and any other file as a download link. Run: node app-patches/sale-orders-page/make-sql-v19.mjs
// (from stationery-bot/). Files:
//   saleorders.module.js          version 18 (live since the v16 → v18 step, md5 17f5b93e…) — kept as it is; this script reads it
//   saleorders.module.v19.js      version 19 (the current file)
//   upgrade-v18-to-v19.sql        migration 012 (db/migrations/012_sale_line_images.sql) + the page step v18 → v19, in one transaction;
//                                 the page step runs only while the stored code is exactly v18 (md5), otherwise nothing is changed
//   downgrade-v19-to-v18.sql      the page back to v18, only while the stored code is exactly v19
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const DIR = fileURLToPath(new URL('.', import.meta.url));
const ROOT = fileURLToPath(new URL('../../', import.meta.url)); // stationery-bot/
const TAG = '$so$'; // the dollar quote; no version of the code may contain it

export const md5Of = (text) => createHash('md5').update(text, 'utf8').digest('hex');

// the page step: replaces the stored code of saleorders only while it is exactly `from` (or does nothing when it is already `to`)
function pageStep(code, from, to, fromMd5, toMd5, direction) {
  return `do $do$
declare c text;
begin
  select code into c from app_modules where name = 'saleorders';
  if c is null then
    raise exception 'saleorders: not installed; use apply.sql';
  end if;
  if md5(c) = '${toMd5}' then
    raise notice 'saleorders: already ${to}, nothing changed';
    return;
  end if;
  if md5(c) <> '${fromMd5}' then
    raise exception 'saleorders: the stored code is neither ${from} nor ${to} (it was changed); not overwritten';
  end if;
  update app_modules set code = $so$${code}$so$, updated_at = now() where name = 'saleorders';
  raise notice 'saleorders: now ${direction} (enabled and seq unchanged)';
end
$do$;
`;
}

export function buildV19({ v18, v19, migration012 }) {
  for (const [name, text] of [['version 18', v18], ['version 19', v19], ['migration 012', migration012]]) {
    if (text.includes(TAG)) throw new Error(`the ${name} contains ${TAG}; pick another tag`);
  }
  const m18 = md5Of(v18);
  const m19 = md5Of(v19);
  const upgrade = `-- อัปเกรดหน้า "แชตและออเดอร์" จากรุ่น 18 เป็นรุ่น 19 ในไฟล์เดียว (ฐานข้อมูลกับหน้า อยู่ในรายการเดียวกัน ขั้นใดพลาดจะย้อนทั้งหมด)
-- รุ่น 19 = ส่งรูปถึงลูกค้า LINE เป็นรูปภาพในแชต และส่งไฟล์อื่น (PDF ฯลฯ) เป็นลิงก์ดาวน์โหลดใช้ได้ 7 วัน
-- · ต้องมี db/migrations/003 ติดตั้งแล้ว · ก่อนรันตรวจ: select md5(code) as md5, enabled, seq from app_modules where name = 'saleorders';
--   ต้องได้ ${m18} (รุ่น 18) · ถ้าได้ค่าอื่น หยุดแล้วส่งผลนั้นมาให้ตรวจก่อน
-- · หลังรัน ต้องได้ ${m19} · enabled เป็น true · seq ไม่เปลี่ยน
-- · รูปจะออกไปถึงลูกค้าจริงก็ต่อเมื่อบอทรุ่นที่รองรับรูปขึ้น Render แล้ว (บอทรุ่นเดิมไม่หยิบรูป รูปจะหมดเวลาเป็น "ไม่ได้ส่ง")
-- · ทำซ้ำได้ · ไม่ทับหน้าที่ถูกแก้ไขไว้ · ย้อนหน้าด้วย downgrade-v19-to-v18.sql
begin;

-- ขั้นที่ 1: ฐานข้อมูลสำหรับส่งรูป (migration 012 · ทำซ้ำได้)
${migration012}

-- ขั้นที่ 2: หน้า "แชตและออเดอร์" รุ่น 19 (ทำเฉพาะเมื่อหน้าเป็นรุ่น 18 ทุกไบต์)
${pageStep(v19, 'v18', 'v19', m18, m19, 'v19')}
commit;
`;
  const downgrade = `-- ย้อนหน้า "แชตและออเดอร์" จากรุ่น 19 กลับเป็นรุ่น 18 ตรงทุกไบต์ (md5 ${m18})
-- · ทำเฉพาะเมื่อหน้าที่เก็บอยู่ตรงกับรุ่น 19 ทุกไบต์ (md5 ${m19}) — ถ้ามีคนแก้ไว้ จะไม่ทับและแจ้งเตือน · รันซ้ำได้
-- · ฟังก์ชันส่งรูปในฐานข้อมูลทิ้งไว้ได้ ไม่กระทบหน้ารุ่น 18 (ถ้าต้องเอาออกจริง ใช้ 012_sale_line_images.reverse.sql)
begin;
${pageStep(v18, 'v19', 'v18', m19, m18, 'v18')}
commit;
`;
  return { upgrade, downgrade, m18, m19 };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const v18 = readFileSync(DIR + 'saleorders.module.js', 'utf8');
  const v19 = readFileSync(DIR + 'saleorders.module.v19.js', 'utf8');
  const migration012 = readFileSync(ROOT + 'db/migrations/012_sale_line_images.sql', 'utf8');
  const b = buildV19({ v18, v19, migration012 });
  writeFileSync(DIR + 'upgrade-v18-to-v19.sql', b.upgrade);
  writeFileSync(DIR + 'downgrade-v19-to-v18.sql', b.downgrade);
  console.log(`wrote upgrade-v18-to-v19.sql and downgrade-v19-to-v18.sql (version 18 ${b.m18}, version 19 ${b.m19})`);
}
