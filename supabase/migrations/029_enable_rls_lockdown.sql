-- เปิด RLS ตาราง 5 ตัวที่ยังไม่ได้ล็อก (ร้านยืนยัน 2 ธ.ค. 69 "ต้องการความปลอดภัย")
-- หลังบ้านของม่วงจดเข้าด้วย service role ซึ่งข้าม RLS — แอปทำงานเหมือนเดิมทุกอย่าง
-- ส่วน anon/authenticated ไม่มีนโยบายใด ๆ = ปิดตายทั้งอ่านและเขียน
-- (ใช้กับโปรดักชันแล้วเมื่อ 2 ธ.ค. 69 ผ่าน apply_migration: enable_rls_lockdown)
ALTER TABLE "public"."hand_notes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."team_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."team_invites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."partner_quotes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."browser_sessions" ENABLE ROW LEVEL SECURITY;
