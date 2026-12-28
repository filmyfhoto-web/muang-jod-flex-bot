-- โลโก้ร้าน + แบบใบเสร็จ (ร้านขอ 28 ธ.ค. 69: "ชื่อร้านกับโลโก้ฉันจะใส่เอง ข้อมูลร้านฉันใส่เอง")
-- logo_path = ไฟล์ในที่เก็บเดียวกับรูปแนบ (ว่าง = ไม่มีโลโก้)
-- receipt_style: auto = การ์ดบนจอ/ทางการเมื่อพิมพ์ · formal = ทางการเสมอ · card = การ์ดเสมอ
alter table public.shop_profiles add column if not exists logo_path text;
alter table public.shop_profiles add column if not exists receipt_style text not null default 'auto';
alter table public.shop_profiles drop constraint if exists shop_profiles_receipt_style_check;
alter table public.shop_profiles add constraint shop_profiles_receipt_style_check check (receipt_style in ('auto','formal','card'));
