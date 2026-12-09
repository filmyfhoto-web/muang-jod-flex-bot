-- ย้อน 014: ถอดทริกเกอร์และฟังก์ชันแจ้งเตือนคำสั่งซื้อ/งานพิมพ์จากเว็บ (ข้อมูลออเดอร์และงานพิมพ์คงอยู่ครบ)
drop trigger if exists orders_line_notify on public.orders;
drop trigger if exists print_requests_line_notify on public.print_requests;
drop function if exists public.web_order_line_notify();
drop function if exists public.print_request_line_notify();
drop function if exists public.staff_line_push(text);
