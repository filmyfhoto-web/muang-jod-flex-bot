// The bridge's side of the shop's database, through the same Supabase client the rest of the bot uses (service role).
// Everything goes through the functions of db/migrations/003_sale_line_bridge.sql: one call = one transaction, so a customer's
// message is never half written and a delivery result is never applied twice. A slow database never holds the bot up:
// 8 s for a query, 40 s for a picture.
import { createClient } from '@supabase/supabase-js';

export function createSaleChatStore({ url, key, fetch: doFetch = fetch, bucket = 'sale-order-files' }) {
  const limited = (u, init = {}) =>
    doFetch(u, { ...init, signal: init.signal ?? AbortSignal.timeout(String(u).includes('/storage/') ? 40_000 : 8_000) });
  const db = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: limited },
  });
  const must = (res, what) => {
    if (res.error) throw Object.assign(new Error(`${what}: ${res.error.message ?? res.error.code ?? 'failed'}`), { code: res.error.code });
    return res.data;
  };

  return {
    // → { duplicate, thread_id, msg_id, created_thread }
    async ingest(payload) {
      return must(await db.rpc('sale_line_ingest', { p: payload }), 'ingest');
    },
    // a customer took a message back (LINE's unsend event): a note under that message in their chat (migration 013); the message stays
    // → { matched, duplicate, msg_id }
    async unsend(payload) {
      return must(await db.rpc('sale_line_unsend', { p: payload }), 'unsend');
    },
    async putMedia(path, bytes, contentType) {
      must(await db.storage.from(bucket).upload(path, bytes, { contentType, upsert: false }), 'save picture');
    },
    // → [{ id, thread_id, channel_key, line_user_id, body, retry_key, attempts, expires_at }]
    async claim(limit = 5, staleSecs = 90) {
      return must(await db.rpc('sale_line_claim', { p_limit: limit, p_stale_secs: staleSecs }), 'claim') ?? [];
    },
    // pictures from the page (migration 012): their own queue, so the text claim above never takes one
    // → [{ id, thread_id, channel_key, line_user_id, body, retry_key, attempts, expires_at, media_path, preview_path }]
    async claimMedia(limit = 3, staleSecs = 90) {
      return must(await db.rpc('sale_line_claim_media', { p_limit: limit, p_stale_secs: staleSecs }), 'claim pictures') ?? [];
    },
    // the link LINE fetches the picture from, whenever the customer opens or saves it, so it lasts a year (the bucket itself is private)
    async signedLink(path, secs = 60 * 60 * 24 * 365) {
      const r = await db.storage.from(bucket).createSignedUrl(path, secs);
      if (r.error || !r.data?.signedUrl) throw new Error(`picture link: ${r.error?.message ?? 'no link'}`);
      return r.data.signedUrl;
    },
    // result: 'sent' | 'failed' | 'retry'
    async finish(id, result, error = null, requestId = null) {
      return must(await db.rpc('sale_line_finish', { p_id: id, p_result: result, p_error: error, p_request_id: requestId }), 'finish');
    },
    async beat(channel, mode, build, detail = {}) {
      must(await db.rpc('sale_line_beat', { p_channel: channel, p_mode: mode, p_build: build ?? '', p_detail: detail }), 'beat');
    },
    // the order a queued reply belongs to (sale_line_out.order_id, set when the page sends an order summary) → id or null
    async outboxOrderId(outId) {
      const r = await db.from('sale_line_out').select('order_id').eq('id', outId).maybeSingle();
      if (r.error) throw new Error(`order of the reply: ${r.error.message}`);
      return r.data?.order_id ?? null;
    },
    // → { order, items } for a card, or null when the order is gone
    async orderCard(orderId) {
      const o = await db
        .from('sale_orders')
        .select('id, order_no, order_type, order_date, customer_name, phone, subtotal, vat_rate, vat_amount, total, note, fulfil, need_date, created_at, attach')
        .eq('id', orderId)
        .maybeSingle();
      if (o.error) throw new Error(`order card: ${o.error.message}`);
      if (!o.data) return null;
      const it = await db.from('sale_order_items').select('seq, name, qty, unit, unit_price, line_total').eq('order_id', orderId).order('seq');
      if (it.error) throw new Error(`order items: ${it.error.message}`);
      return { order: o.data, items: it.data ?? [] };
    },
    // every order the team has not been sent a card for yet, oldest first → [{ id }] (migration 004 marked every order from
    // before this feature "sent", so this is never a backlog of old history — only orders genuinely still owed a card)
    async teamPending(limit = 5) {
      const r = await db.from('sale_orders').select('id').is('team_card_at', null).order('created_at').limit(limit);
      if (r.error) throw new Error(`team cards: ${r.error.message}`);
      return r.data ?? [];
    },
    // the bot's own answer to a customer, kept in that customer's chat as the bot's (not as a message staff sent); nothing if no chat exists
    async botOut(channelKey, lineUserId, body, atIso, extraMeta) {
      const link = await db.from('sale_line_links').select('thread_id').eq('channel_key', channelKey).eq('line_user_id', lineUserId).maybeSingle();
      if (link.error) throw new Error(`bot answer: ${link.error.message}`);
      if (!link.data) return { skipped: 'no-chat' };
      const threadId = link.data.thread_id;
      const text = String(body).slice(0, 4000);
      const ins = await db
        .from('sale_msgs')
        .insert({ thread_id: threadId, dir: 'out', kind: 'text', body: text, by_name: 'บอท', meta: { ...(extraMeta && typeof extraMeta === 'object' ? extraMeta : {}), src: 'bot', delivery: 'sent', delivery_at: atIso } });
      if (ins.error) throw new Error(`bot answer: ${ins.error.message}`);
      const upd = await db.from('sale_threads').update({ last_text: text.slice(0, 120), last_at: atIso, updated_at: atIso }).eq('id', threadId);
      if (upd.error) throw new Error(`bot answer thread: ${upd.error.message}`);
      return { thread_id: threadId };
    },
    // files customers sent that were only noted by name (before the bot kept Word/Excel files): → [{ id, meta }], newest first
    async unsavedFiles(sinceIso, limit = 50) {
      const r = await db.from('sale_msgs').select('id, meta').eq('kind', 'file').eq('dir', 'in').gte('created_at', sinceIso).order('created_at', { ascending: false }).limit(limit);
      if (r.error) throw new Error(`unsaved files: ${r.error.message}`);
      return (r.data ?? []).filter((m) => m.meta && !m.meta.path && m.meta.line_message_id && !m.meta.backfill_tried);
    },
    // files staff pressed "เซฟไฟล์" for in the page (meta.save_req) and that are still without a stored copy → [{ id, meta }]
    async requestedFiles(limit = 10) {
      const r = await db.from('sale_msgs').select('id, meta').eq('kind', 'file').eq('dir', 'in').eq('meta->>save_req', 'true').order('created_at', { ascending: false }).limit(limit);
      if (r.error) throw new Error(`requested files: ${r.error.message}`);
      return (r.data ?? []).filter((m) => m.meta && !m.meta.path && m.meta.line_message_id);
    },
    // adds keys to one message's meta (never replaces the rest)
    async mergeMeta(id, extra) {
      const cur = await db.from('sale_msgs').select('meta').eq('id', id).maybeSingle();
      if (cur.error || !cur.data) throw new Error(`message meta: ${cur.error?.message ?? 'gone'}`);
      const upd = await db.from('sale_msgs').update({ meta: { ...(cur.data.meta ?? {}), ...extra } }).eq('id', id);
      if (upd.error) throw new Error(`message meta: ${upd.error.message}`);
    },
    // marks the team card as sent (only the first time: a second call changes nothing)
    async markTeamSent(orderId, atIso) {
      const r = await db.from('sale_orders').update({ team_card_at: atIso }).eq('id', orderId).is('team_card_at', null);
      if (r.error) throw new Error(`team card mark: ${r.error.message}`);
    },
  };
}
