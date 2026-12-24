-- เลือกชื่อร้านที่หัวใบเสนอราคาได้เอง (ร้านขอ 24 ธ.ค. 69: "ใช้ชื่อร้านไหนก็ได้ แล้วแต่เราเลือก")
-- shop_name ว่าง = ใช้ชื่อร้านที่ตั้งไว้ในระบบ · มีค่า = ใช้ชื่อนี้ + shop_contact (เบอร์/ที่อยู่ใต้ชื่อ) แทน
alter table offers add column if not exists shop_name text;
alter table offers add column if not exists shop_contact text;
