-- NATTA GROUP · 014 — ลูกค้าสั่งจากเว็บ → แจ้งเข้า LINE ของพนักงาน
--   · คำสั่งซื้อจากเว็บ (orders.channel = 'storefront') → ทริกเกอร์ orders_line_notify
--   · งานพิมพ์จากเว็บ (print_requests.source = 'web') → ทริกเกอร์ print_requests_line_notify
--   · ส่งด้วย LINE multicast ไปยังรายการ app_secrets.doc_notify_staff (ผู้รับเดียวกับแจ้งเอกสารครู) โดยใช้ line_channel_token
--   · เพิ่มอย่างเดียว: ฟังก์ชัน staff_line_push, web_order_line_notify, print_request_line_notify และทริกเกอร์ 2 ตัว
--   · ไม่แก้ตาราง ข้อมูล หรือฟังก์ชันเดิม · ไม่แตะออเดอร์ที่ไม่ได้มาจากเว็บ
--   · การแจ้งเตือนเป็นของเสริม: ถ้าส่งไม่ได้หรือยังไม่มีรายการผู้รับ การบันทึกคำสั่งซื้อ/งานพิมพ์ยังสำเร็จเสมอ
--   · ต้องมี pg_net (net.http_post) และ app_secrets (line_channel_token, doc_notify_staff) อยู่แล้ว
--   · รันซ้ำได้ (create or replace) · ย้อนกลับ: 014_web_order_line_notify.reverse.sql

-- ส่งข้อความหาพนักงานทุกคนในรายการ (ไม่ส่งถ้าไม่มีโทเคนหรือรายการผู้รับ)
create or replace function public.staff_line_push(p_text text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $fn$
declare
  v_token text;
  v_staff jsonb;
  v_ids jsonb;
begin
  select value into v_token from public.app_secrets where key = 'line_channel_token';
  select value::jsonb into v_staff from public.app_secrets where key = 'doc_notify_staff';
  if coalesce(v_token, '') = '' or v_staff is null or jsonb_typeof(v_staff) <> 'array' then
    return;
  end if;
  select coalesce(jsonb_agg(e ->> 'id'), '[]'::jsonb) into v_ids
    from jsonb_array_elements(v_staff) as e
   where coalesce(e ->> 'id', '') <> '';
  if jsonb_array_length(v_ids) = 0 then
    return;
  end if;
  perform net.http_post(
    url := 'https://api.line.me/v2/bot/message/multicast',
    body := jsonb_build_object('to', v_ids, 'messages', jsonb_build_array(jsonb_build_object('type', 'text', 'text', left(p_text, 4900)))),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_token),
    timeout_milliseconds := 8000
  );
end
$fn$;

revoke all on function public.staff_line_push(text) from public, anon, authenticated;

-- คำสั่งซื้อจากเว็บ (channel = 'storefront') → แจ้งหนึ่งข้อความ
create or replace function public.web_order_line_notify()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $fn$
begin
  if coalesce(new.channel, '') <> 'storefront' then
    return new;
  end if;
  perform public.staff_line_push(
    '🛒 ออเดอร์ใหม่จากเว็บ ' || coalesce(new.order_no, '-') || chr(10) ||
    'ผู้สั่ง: ' || coalesce(new.orderer_name, '-') || ' ' || coalesce(new.phone, '') || chr(10) ||
    'โรงเรียน/หน่วยงาน: ' || coalesce(nullif(new.school_name, ''), nullif(new.org, ''), '-') || chr(10) ||
    'ยอดรวม: ' || coalesce(new.total::text, '0') || ' บาท' || chr(10) ||
    'เปิดในแอป: https://admin.nattagroup.com/#weborders'
  );
  return new;
exception when others then
  -- การแจ้งเตือนเป็นของเสริม: ห้ามทำให้การบันทึกคำสั่งซื้อล้ม
  return new;
end
$fn$;

revoke all on function public.web_order_line_notify() from public, anon, authenticated;

-- งานพิมพ์จากเว็บ (source = 'web') → แจ้งหนึ่งข้อความ
create or replace function public.print_request_line_notify()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $fn$
begin
  if coalesce(new.source, '') <> 'web' then
    return new;
  end if;
  perform public.staff_line_push(
    '🖨️ งานพิมพ์ใหม่จากเว็บ ' || coalesce(new.ref, '-') || chr(10) ||
    'ชื่อ: ' || coalesce(new.name, '-') || ' ' || coalesce(new.phone, '') || chr(10) ||
    'งาน: ' || coalesce(new.job_type, '-') || ' จำนวน ' || coalesce(new.qty, '-') || chr(10) ||
    'เปิดในแอป: https://admin.nattagroup.com/#printwork'
  );
  return new;
exception when others then
  return new;
end
$fn$;

revoke all on function public.print_request_line_notify() from public, anon, authenticated;

create or replace trigger orders_line_notify
  after insert on public.orders
  for each row execute function public.web_order_line_notify();

create or replace trigger print_requests_line_notify
  after insert on public.print_requests
  for each row execute function public.print_request_line_notify();
