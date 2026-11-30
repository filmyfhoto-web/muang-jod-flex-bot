-- NATTA GROUP · 011 — ครูสั่งเอกสารจากลิงก์ครู (project_docs.origin = 'web') → แจ้งแอดมินเข้า LINE
--
-- เพิ่มอย่างเดียว: ฟังก์ชัน public.doc_order_line_notify() + ทริกเกอร์ project_docs_line_notify (AFTER INSERT)
-- · ไม่แก้ตาราง คอลัมน์ นโยบาย หรือฟังก์ชันเดิม · ไม่แตะออเดอร์ (orders) ใบจัดของ หรือสต็อก
-- · ยิงไปที่ Edge Function doc-notify (ลอจิกอยู่ที่ app-patches/doc-notify) ด้วยกุญแจ push_hook_key ที่อยู่ใน app_secrets
-- · ถ้าส่งแจ้งเตือนไม่สำเร็จ หรือยังไม่มีกุญแจ การบันทึกใบของครูจะยังสำเร็จเสมอ (ไม่ทำให้ใบหาย)
-- · รันซ้ำได้ (drop ... if exists) · ย้อนกลับ: 011_doc_order_line_notify.reverse.sql
--
-- ก่อนรัน: ต้องมี app_secrets (key, value) และ push_hook_key อยู่แล้ว · ต้องเปิด pg_net (ใช้อยู่แล้วกับ 009)

create or replace function public.doc_order_line_notify()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  v_key text;
begin
  -- เฉพาะเอกสารที่ครูสั่งจากลิงก์ครู (origin = 'web') · ไม่แตะเอกสารจาก LINE หรือจากแชต
  if coalesce(to_jsonb(new) ->> 'origin', '') <> 'web' then
    return new;
  end if;

  select value into v_key from public.app_secrets where key = 'push_hook_key';
  if v_key is null or v_key = '' then
    return new;
  end if;

  perform net.http_post(
    url := 'https://mamlmgixovlwnjstetkj.supabase.co/functions/v1/doc-notify',
    body := jsonb_build_object('key', v_key, 'doc_id', new.id),
    headers := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 8000
  );
  return new;
exception when others then
  -- การแจ้งเตือนเป็นของเสริม: ห้ามทำให้การบันทึกใบของครูล้ม
  return new;
end
$fn$;

drop trigger if exists project_docs_line_notify on public.project_docs;
create trigger project_docs_line_notify
  after insert on public.project_docs
  for each row execute function public.doc_order_line_notify();
