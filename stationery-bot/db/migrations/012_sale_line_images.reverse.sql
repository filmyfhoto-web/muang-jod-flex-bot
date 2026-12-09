-- ย้อน 012: เอาการส่งรูปออก · แชตและข้อความทั้งหมดยังอยู่
-- · ลบแถวคิวที่เป็นรูป (รูปที่ยังไม่ส่งจะไม่ถูกส่งภายหลัง · รูปที่ส่งแล้วหายจากประวัติคิว แต่ข้อความในแชตยังอยู่)
-- · sale_line_claim กลับเป็นรุ่นจาก 003 (หยิบทุกแถวเป็นข้อความ) · ทำหลังลบรูปแล้วเท่านั้น จึงไม่มีรูปหลุดไปเป็นตัวอักษร

delete from public.sale_line_out where kind = 'image';

alter table public.sale_line_out drop constraint if exists sale_line_out_media_chk;
drop function if exists public.sale_line_send_image(uuid, text, text, text, text, text);
drop function if exists public.sale_line_claim_media(integer, integer);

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
     where (status = 'queued' and (not_before is null or not_before <= now()))
        or (status = 'sending' and claimed_at < now() - v_stale)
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

alter table public.sale_line_out drop column if exists preview_path;
alter table public.sale_line_out drop column if exists media_path;
alter table public.sale_line_out drop column if exists kind;
