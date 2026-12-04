-- ใบเสนอราคา "รอจัดทำ" ของหน้า จด+คิดราคา (ร้านขอ 4 ธ.ค. 69:
-- "เพิ่มหน้า ออกใบเสนอราคา รอจัดทำ เผื่อเราจะได้กลับมาแก้ไขทีหลัง")
--
-- payload = หัวใบ+ตะกร้าทั้งก้อนตามที่หน้าเก็บเอง เปิดกลับมาแก้ได้เหมือนเดิมเป๊ะ
-- ใบพวกนี้ยังไม่ใช่งาน: ไม่โผล่ในคิวงาน/ยอดรอเก็บ จนกว่าร้านจะกดบันทึกเป็นงานจริง
-- (ตอนนั้นใบถูกลบ — ตารางงานคือบันทึกจริงต่อจากนั้น)
create table if not exists price_quotes (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  customer_name text,
  job_name text,
  total numeric,
  payload jsonb not null,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists price_quotes_user_idx
  on price_quotes (user_id, status, updated_at desc);

-- กติกาเดียวกับทั้งบ้าน (migration 029): เซิร์ฟเวอร์คุยผ่าน service role เท่านั้น
alter table price_quotes enable row level security;
