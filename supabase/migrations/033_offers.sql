-- เอกสารเสนอราคาเบื้องต้นให้ลูกค้า (ก่อนทำใบเสนอราคาฉบับจริง) (ร้านขอ 24 ธ.ค. 69: "เพิ่มหน้าทำใบเสนอราคา ที่ฉันหาราคาจากที่อื่น
-- แล้วมาก็อปวางเปลี่ยนตัวเลขได้")
--
-- items = ฝั่งลูกค้า (ชื่อ จำนวน หน่วย ราคาขาย) — หน้า /o/<token> อ่านเฉพาะก้อนนี้
-- cost  = ฝั่งร้าน (ต้นทุนที่ก็อปมา + % บวกกำไร) — ห้ามส่งออกหน้าลูกค้าเด็ดขาด
-- total เซิร์ฟเวอร์คิดเอง ไม่เชื่อตัวเลขจากเบราว์เซอร์
create table if not exists offers (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  token text not null unique,
  customer_name text,
  subject text,
  issue_date date not null default current_date,
  valid_days integer not null default 7,
  items jsonb not null,
  cost jsonb,
  discount numeric not null default 0,
  total numeric not null,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists offers_user_idx on offers (user_id, updated_at desc);

-- กติกาเดียวกับทั้งบ้าน (migration 029): เซิร์ฟเวอร์คุยผ่าน service role เท่านั้น
alter table offers enable row level security;
