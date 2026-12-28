-- The chat page's "บอทตอบ" switch: ONE row (id = 1) that the bot reads every ~15 s (src/salechat/botswitch.js).
-- enabled = false          → the bot answers nobody (like "ปิดบอท" from the admin's LINE, but it survives a restart)
-- paused_until > now()     → paused until then (the page's 1 / 2 / 4 hour buttons)
-- off_enabled + off_from/to → off every day in that window, Bangkok time (HH:MM; the window may cross midnight)
-- bot_seen_at              → written by the bot (service role) about once a minute: proof the page and the bot are connected
-- Staff (sale_is_staff()) read and change it; the bot uses the service role. Nothing here can make the bot say anything: it can only silence it.
create table if not exists public.sale_bot_settings (
  id            int primary key default 1 check (id = 1),
  enabled       boolean not null default true,
  paused_until  timestamptz,
  off_enabled   boolean not null default false,
  off_from      text not null default '18:00' check (off_from ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  off_to        text not null default '08:00' check (off_to   ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  bot_seen_at   timestamptz,
  updated_at    timestamptz not null default now(),
  updated_by    text
);
insert into public.sale_bot_settings (id) values (1) on conflict (id) do nothing;
alter table public.sale_bot_settings enable row level security;
drop policy if exists staff_read on public.sale_bot_settings;
create policy staff_read on public.sale_bot_settings for select to authenticated using (public.sale_is_staff());
drop policy if exists staff_update on public.sale_bot_settings;
create policy staff_update on public.sale_bot_settings for update to authenticated using (public.sale_is_staff()) with check (public.sale_is_staff() and id = 1);
revoke all on public.sale_bot_settings from anon;
revoke insert, delete, truncate on public.sale_bot_settings from authenticated;
