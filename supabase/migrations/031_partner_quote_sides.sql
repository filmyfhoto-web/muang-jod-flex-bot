-- ใบ 2 ฝั่งกับร้านคู่ค้า (17 ธ.ค. 69): ร้านบอก "มีใบ 2 ฝั่ง จากร้านดีเยี่ยมโฟโต้ อีกฝั่งจากร้านนัฐภรณ์
-- เราไปจ้างเขา และเขาก็มาจ้างเรา — รวมเงินที่ต้องจ่ายเขา และรวมเงินที่เขาต้องจ่ายเรา"
--
--   direction  'theirs' = ราคาจากร้านเขา (เราจ้างเขา → เราต้องจ่ายเขา) — ใบขอราคาเดิมทั้งหมด
--              'ours'   = ราคาจากร้านนัฐภรณ์ (เขาจ้างเรา → เขาต้องจ่ายเรา) — ร้านกรอกราคาเอง
--   settled_at เคลียร์/จ่ายกันแล้ว — ใบที่เคลียร์แล้วไม่นับเป็นยอดคงเหลือในสรุปรายร้าน
--   archived_at เก็บเข้าประวัติ — ปุ่ม "ลบ" ไม่ลบทิ้งถาวรอีก (ใบขอราคาเก่า 10 ใบหายถาวรเพราะลบจริง)
--
-- เพิ่มคอลัมน์ล้วน ๆ พร้อมค่าตั้งต้น — โค้ดเก่าที่ยังไม่รู้จักคอลัมน์ใหม่ทำงานต่อได้ไม่พัง
alter table partner_quotes
  add column if not exists direction text not null default 'theirs',
  add column if not exists settled_at timestamptz,
  add column if not exists archived_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'partner_quotes_direction_check'
  ) then
    -- NOT VALID: ไม่สแกนตารางตอนเพิ่ม (แถวเก่าทุกแถวได้ค่าตั้งต้น 'theirs' อยู่แล้ว) · แถวใหม่ถูกตรวจเสมอ
    alter table partner_quotes
      add constraint partner_quotes_direction_check check (direction in ('theirs', 'ours')) not valid;
  end if;
end $$;
