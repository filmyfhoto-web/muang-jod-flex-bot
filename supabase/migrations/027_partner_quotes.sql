-- ใบขอราคาคู่ค้า (29 พ.ย. 69): ร้านกรอกรายละเอียดงาน แล้วส่งลิงก์ให้ร้านคู่ค้า
-- กรอกราคาเอง ระบบรวมยอดให้ (หรือคู่ค้ากรอกยอดรวมเองได้) กรอกเสร็จแจ้งร้านในไลน์
--
-- ลิงก์คือสิทธิ์ ปรัชญาเดียวกับใบเสร็จ /r/<share_token>: ใครถือลิงก์เปิด/กรอกได้
-- "ใบนั้นใบเดียว" — เงินในใบนี้คือราคาจากคู่ค้า (ต้นทุนของร้าน) แยกขาดจากช่องเงิน
-- ของงานในคิว ไม่มีคอลัมน์ไหนชี้เข้า jobs
create table if not exists partner_quotes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  share_token text not null unique,
  partner_name text,                       -- ชื่อร้านคู่ค้าที่จะส่งให้ (ร้านกรอก)
  note text,                               -- โน้ตจากร้านถึงคู่ค้า
  items jsonb not null default '[]'::jsonb, -- [{name,size,qty,unit,price}] ราคาเป็นของคู่ค้ากรอก
  total numeric,                           -- ยอดรวม (อัตโนมัติ หรือคู่ค้ากรอกเอง)
  manual_total boolean not null default false,
  partner_note text,                       -- หมายเหตุจากคู่ค้ากลับมา
  status text not null default 'waiting',  -- waiting | filled
  filled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists partner_quotes_user_idx
  on partner_quotes (user_id, created_at desc);
