-- NATTA GROUP · 012 — ส่งรูปและลิงก์ไฟล์จากหน้า "แชตและออเดอร์" ถึงลูกค้า LINE (ต้องมี 003 ก่อน)
--
-- · เพิ่มคอลัมน์ kind / media_path / preview_path ใน sale_line_out · แถวเดิมทั้งหมดเป็น kind = 'text' ไม่เปลี่ยนแปลง
-- · sale_line_claim (ของบอท) หยิบเฉพาะข้อความ (kind = 'text') → บอทรุ่นเดิมจะไม่หยิบรูปไปส่งเป็นตัวอักษร
--   รูปที่บอทรุ่นเดิมไม่หยิบจะหมดเวลาใน 30 นาทีแล้วแสดงว่า "ไม่ได้ส่ง" ตรง ๆ (ไม่มีอะไรส่งผิดไปถึงลูกค้า)
-- · sale_line_claim_media (ใหม่) หยิบเฉพาะรูป และคืน media_path / preview_path ให้บอทสร้างลิงก์ชั่วคราวแล้วส่งเป็นรูปภาพ
-- · sale_line_send_image (ใหม่) เข้าคิวรูป · รับเฉพาะไฟล์ในโฟลเดอร์ของแชตนั้น (chat/<รหัสแชต>/…) และเฉพาะแชตที่มาจาก LINE OA
-- · sale_line_finish และ _sale_line_mirror ใช้ร่วมกับข้อความเดิม (แยกตามรหัสแถว) · ไม่แก้ตาราง sale_msgs ที่มีอยู่
-- · ทำซ้ำได้ (ตรวจก่อนสร้างทุกอย่าง: if not exists / create or replace) · ย้อนกลับ: 012_sale_line_images.reverse.sql

alter table public.sale_line_out add column if not exists kind text not null default 'text';
alter table public.sale_line_out add column if not exists media_path text;
alter table public.sale_line_out add column if not exists preview_path text;
-- เพิ่มกติกาของคอลัมน์ใหม่ครั้งเดียว (ตรวจก่อนว่ามีแล้วหรือยัง จึงไม่ต้องใช้คำสั่งลบ)
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.sale_line_out'::regclass and conname = 'sale_line_out_media_chk') then
    alter table public.sale_line_out add constraint sale_line_out_media_chk check (
      (kind = 'text' and media_path is null and preview_path is null)
      or (kind = 'image' and media_path is not null and preview_path is not null)
    );
  end if;
end $$;

-- บอท: หยิบข้อความที่รอส่ง (เหมือนเดิมทุกอย่าง เพิ่มเพียงว่าไม่หยิบรูป)
create or replace function public.sale_line_claim(p_limit integer default 5, p_stale_secs integer default 90)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  r record;
  v_rows jsonb;
  v_stale interval := make_interval(secs => greatest(coalesce(p_stale_secs, 90), 10));
begin
  for r in
    update public.sale_line_out
       set status = 'expired', error = 'รอเกิน 30 นาทีโดยบอทไม่ได้เริ่มส่ง จึงไม่ได้ส่ง', finished_at = now()
     where status = 'queued' and expires_at < now()
    returning id
  loop
    perform public._sale_line_mirror(r.id);
  end loop;
  for r in
    update public.sale_line_out
       set status = 'unknown', ambiguous = true, finished_at = now(),
           error = 'บอทหยุดกลางคันหลังเริ่มส่ง ไม่ทราบว่าถึงลูกค้าหรือไม่'
     where status = 'sending' and claimed_at < now() - v_stale and expires_at < now()
    returning id
  loop
    perform public._sale_line_mirror(r.id);
  end loop;

  with c as (
    select id from public.sale_line_out
     where kind = 'text' and (
           (status = 'queued' and (not_before is null or not_before <= now()))
        or (status = 'sending' and claimed_at < now() - v_stale))
     order by created_at
     limit least(greatest(coalesce(p_limit, 5), 1), 20)
       for update skip locked
  ), u as (
    update public.sale_line_out o
       set status = 'sending', claimed_at = now(), attempts = o.attempts + 1
      from c where o.id = c.id
    returning o.id, o.thread_id, o.channel_key, o.line_user_id, o.body, o.retry_key, o.attempts, o.expires_at, o.created_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', u.id, 'thread_id', u.thread_id, 'channel_key', u.channel_key, 'line_user_id', u.line_user_id,
           'body', u.body, 'retry_key', u.retry_key, 'attempts', u.attempts, 'expires_at', u.expires_at) order by u.created_at), '[]'::jsonb)
    into v_rows from u;
  return v_rows;
end $$;
revoke all on function public.sale_line_claim(integer, integer) from public, anon, authenticated;
grant execute on function public.sale_line_claim(integer, integer) to service_role;

-- บอท: หยิบรูปที่รอส่ง (ไม่ทำหน้าที่หมดเวลาซ้ำ ซึ่ง sale_line_claim ทำให้แล้วทุกรอบ)
create or replace function public.sale_line_claim_media(p_limit integer default 3, p_stale_secs integer default 90)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_rows jsonb;
  v_stale interval := make_interval(secs => greatest(coalesce(p_stale_secs, 90), 10));
begin
  with c as (
    select id from public.sale_line_out
     where kind = 'image' and (
           (status = 'queued' and (not_before is null or not_before <= now()))
        or (status = 'sending' and claimed_at < now() - v_stale))
     order by created_at
     limit least(greatest(coalesce(p_limit, 3), 1), 10)
       for update skip locked
  ), u as (
    update public.sale_line_out o
       set status = 'sending', claimed_at = now(), attempts = o.attempts + 1
      from c where o.id = c.id
    returning o.id, o.thread_id, o.channel_key, o.line_user_id, o.body, o.retry_key, o.attempts, o.expires_at, o.created_at, o.media_path, o.preview_path
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', u.id, 'thread_id', u.thread_id, 'channel_key', u.channel_key, 'line_user_id', u.line_user_id,
           'body', u.body, 'retry_key', u.retry_key, 'attempts', u.attempts, 'expires_at', u.expires_at,
           'media_path', u.media_path, 'preview_path', u.preview_path) order by u.created_at), '[]'::jsonb)
    into v_rows from u;
  return v_rows;
end $$;
revoke all on function public.sale_line_claim_media(integer, integer) from public, anon, authenticated;
grant execute on function public.sale_line_claim_media(integer, integer) to service_role;

-- พนักงาน: เข้าคิวส่งรูปถึงลูกค้า LINE · ผลเป็นรูปแบบเดียวกับ sale_line_send
-- path ต้องอยู่ในโฟลเดอร์ของแชตนี้เท่านั้น (กันการหยิบไฟล์อื่นของร้านไปส่ง)
create or replace function public.sale_line_send_image(p_thread uuid, p_path text, p_preview text, p_name text, p_token text, p_by text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_folder text;
  v_name text := coalesce(nullif(left(btrim(coalesce(p_name, '')), 200), ''), 'รูป');
  v_tok text := nullif(btrim(coalesce(p_token, '')), '');
  v_by text := nullif(left(btrim(coalesce(p_by, '')), 100), '');
  v_body text;
  v_link public.sale_line_links;
  v_out public.sale_line_out;
  v_msg uuid;
begin
  if p_thread is null then raise exception 'saleline: ไม่พบแชต'; end if;
  if v_tok is null then raise exception 'saleline: ต้องมีรหัสกันส่งซ้ำ'; end if;
  v_folder := 'chat/' || p_thread::text || '/';
  if coalesce(p_path, '') = '' or coalesce(p_preview, '') = ''
     or left(p_path, length(v_folder)) <> v_folder or left(p_preview, length(v_folder)) <> v_folder
     or length(p_path) <= length(v_folder) or length(p_preview) <= length(v_folder) then
    raise exception 'saleline: ไฟล์รูปไม่ใช่ของแชตนี้';
  end if;
  v_body := '[รูปภาพ] ' || v_name;

  -- กดซ้ำ/ส่งซ้ำด้วยรหัสเดิม: คืนรายการแรก ไม่เข้าคิวใหม่
  select * into v_out from public.sale_line_out where client_token = v_tok;
  if found then
    if v_out.thread_id <> p_thread then raise exception 'saleline: รหัสนี้ถูกใช้กับแชตอื่นแล้ว'; end if;
    return jsonb_build_object('duplicate', true, 'out_id', v_out.id, 'msg_id', v_out.msg_id, 'status', v_out.status);
  end if;

  select * into v_link from public.sale_line_links where thread_id = p_thread;
  if not found then raise exception 'saleline: แชตนี้ไม่ได้มาจาก LINE OA จึงส่งทาง LINE จากหน้านี้ไม่ได้'; end if;

  begin
    insert into public.sale_msgs (thread_id, dir, kind, body, by_name, meta)
    values (p_thread, 'out', 'image', v_body, v_by,
            jsonb_build_object('src', 'line_out', 'delivery', 'queued', 'path', p_path, 'preview', p_preview, 'name', v_name))
    returning id into v_msg;
    insert into public.sale_line_out (msg_id, thread_id, channel_key, line_user_id, body, client_token, created_by, kind, media_path, preview_path)
    values (v_msg, p_thread, v_link.channel_key, v_link.line_user_id, v_body, v_tok, v_by, 'image', p_path, p_preview)
    returning * into v_out;
  exception when unique_violation then
    -- สองคำขอรหัสเดียวกันพร้อมกัน: อีกคำขอเข้าคิวไปแล้ว คืนอันนั้น (ข้อความที่เพิ่งใส่ถูกยกเลิกพร้อมบล็อกนี้)
    select * into v_out from public.sale_line_out where client_token = v_tok;
    return jsonb_build_object('duplicate', true, 'out_id', v_out.id, 'msg_id', v_out.msg_id, 'status', v_out.status);
  end;
  update public.sale_msgs set meta = meta || jsonb_build_object('out_id', v_out.id) where id = v_msg;
  update public.sale_threads set last_text = left('[รูป] ' || v_name, 120), last_at = now(), updated_at = now() where id = p_thread;
  return jsonb_build_object('duplicate', false, 'out_id', v_out.id, 'msg_id', v_msg, 'status', 'queued', 'expires_at', v_out.expires_at);
end $$;
revoke all on function public.sale_line_send_image(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.sale_line_send_image(uuid, text, text, text, text, text) to authenticated, service_role;
