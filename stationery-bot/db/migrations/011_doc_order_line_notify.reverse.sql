-- ย้อน 011_doc_order_line_notify.sql: ถอดทริกเกอร์และฟังก์ชัน · ไม่แตะเอกสารที่บันทึกไว้แล้ว และไม่แตะตาราง project_docs
-- รันซ้ำได้ (if exists)

drop trigger if exists project_docs_line_notify on public.project_docs;
drop function if exists public.doc_order_line_notify();
