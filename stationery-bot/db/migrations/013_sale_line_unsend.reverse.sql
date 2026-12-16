-- ย้อน 013: ลบหมายเหตุ "ลูกค้าถอนข้อความ" ที่ฟังก์ชันนี้สร้างไว้ แล้วลบฟังก์ชัน (ข้อความและแชตอื่นคงเดิม)
delete from public.sale_msgs where dir = 'note' and meta ->> 'src' = 'line_unsend';
drop function if exists public.sale_line_unsend(jsonb);
