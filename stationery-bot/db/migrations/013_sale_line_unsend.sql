-- NATTA GROUP · 013 — ลูกค้าถอนข้อความใน LINE → หมายเหตุในแชต "แชตและออเดอร์" (ต้องมี 003 ก่อน)
--
-- · LINE ส่งเหตุการณ์ unsend เมื่อลูกค้าถอนข้อความที่ส่งไปแล้ว (LINE Messaging API reference · "Unsend event": unsend.messageId)
--   ก่อนหน้านี้บอทไม่รับเหตุการณ์นี้ ในแชตจึงไม่มีร่องรอย พนักงานเห็นข้อความเดิมเหมือนยังอยู่
-- · sale_line_unsend เพิ่ม "หมายเหตุ" ไว้ใต้ข้อความนั้นในแชตเดียวกัน (dir = 'note') · ไม่แก้และไม่ลบข้อความเดิม
--   LINE แนะนำให้ผู้ให้บริการไม่แสดง/ไม่ใช้ข้อความที่ถูกถอน · การซ่อนหรือลบเนื้อหาเป็นการตัดสินใจของเจ้าของร้าน จึงยังไม่ทำในไฟล์นี้
-- · ข้อความที่ไม่รู้จัก (ไม่ได้บันทึกไว้ หรือคนละช่อง) → ไม่ทำอะไร · ถอนซ้ำ → คืนหมายเหตุเดิม ไม่สร้างซ้ำ
-- · ทำซ้ำได้ (create or replace) · ย้อนกลับ: 013_sale_line_unsend.reverse.sql

create or replace function public.sale_line_unsend(p jsonb)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_ch text := coalesce(nullif(btrim(coalesce(p ->> 'channel_key', '')), ''), 'main');
  v_mid text := nullif(btrim(coalesce(p ->> 'line_message_id', '')), '');
  v_msg uuid;
  v_thread uuid;
  v_note uuid;
begin
  if v_mid is null then
    raise exception 'saleline: ต้องมีเลขข้อความที่ถูกถอน';
  end if;

  select l.msg_id, l.thread_id into v_msg, v_thread
    from public.sale_line_msgs l where l.channel_key = v_ch and l.line_message_id = v_mid;
  if not found then
    return jsonb_build_object('matched', false);
  end if;

  -- ถอนซ้ำ: มีหมายเหตุของข้อความนี้อยู่แล้ว → คืนอันเดิม ไม่สร้างใหม่
  select m.id into v_note from public.sale_msgs m
   where m.thread_id = v_thread and m.dir = 'note' and m.meta ->> 'unsend_of' = v_msg::text
   limit 1;
  if found then
    return jsonb_build_object('matched', true, 'duplicate', true, 'msg_id', v_note);
  end if;

  insert into public.sale_msgs (thread_id, dir, kind, body, meta)
  values (v_thread, 'note', 'system',
          '[ลูกค้าถอนข้อความนี้แล้ว] ข้อความก่อนหน้าถูกถอนใน LINE · ข้อความเดิมยังแสดงอยู่ในแชต',
          jsonb_build_object('src', 'line_unsend', 'unsend_of', v_msg::text, 'line_message_id', v_mid))
  returning id into v_note;

  return jsonb_build_object('matched', true, 'duplicate', false, 'msg_id', v_note);
end $$;
revoke all on function public.sale_line_unsend(jsonb) from public, anon, authenticated;
grant execute on function public.sale_line_unsend(jsonb) to service_role;
