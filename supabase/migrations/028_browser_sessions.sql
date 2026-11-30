-- จับคู่คอมกับม่วง (30 พ.ย. 69): หน้าเว็บนอกไลน์เคยต้องผ่านหน้าล็อกอินของ LINE
-- ซึ่งบนเครื่องร้านเด้งเข้าแอปไลน์ทุกครั้งจนใช้งานไม่ได้ ("เด้งเข้าไลน์ตลอด")
-- — เปลี่ยนเป็น: คอมโชว์เลข 6 หลัก ร้านพิมพ์ "จับคู่ <เลข>" ให้ม่วงในไลน์มือถือ
-- แล้วคอมได้เซสชันของตัวเอง ไม่ต้องแตะหน้าล็อกอิน LINE อีกเลย
--
-- ตารางนี้เก็บเฉพาะ "เซสชันที่จับคู่สำเร็จแล้ว" (โค้ด 6 หลักรอจับคู่อยู่ใน
-- หน่วยความจำ อายุ 5 นาที) โทเคนจริงอยู่กับเบราว์เซอร์ ที่นี่เก็บแค่แฮช —
-- ฐานข้อมูลหลุดก็ปลอมเซสชันไม่ได้
create table if not exists browser_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,         -- sha256(hex) ของโทเคน sess_...
  line_user_id text not null,              -- เจ้าของเซสชัน (เจ้าของร้านหรือสมาชิกทีม)
  label text,                              -- ป้ายช่วยจำ เช่น "คอมหน้าร้าน" (ยังไม่บังคับใช้)
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists browser_sessions_user_idx
  on browser_sessions (line_user_id, created_at desc);
