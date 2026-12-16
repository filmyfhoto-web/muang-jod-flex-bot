// The cards a web order's customer gets on LINE (www.nattagroup.com → the storefront's order):
//   · "ได้รับคำสั่งซื้อแล้ว" — as soon as the order is saved
//   · "แอดมินยืนยันแล้ว" — once the admin has confirmed it (the order is "done")
// These are the two cards the bot already sends when the customer asks for them ("ขอการ์ดยืนยัน …", app/bot.js). Here the bot
// sends them on its own, once each. Every few seconds it looks at the storefront orders of the last three days (or from shop.json
// webCards.since, if that is later) and records what it sent in orders.line_notify as "c:sent" / "k:sent" — the same tags the
// asking flow writes, so a card is never sent twice. A card LINE refuses for good (403: the customer blocked the shop) is recorded
// as "c:refused" / "k:refused" and not tried again; any other failure is tried again on the next pass.
// Switched by shop.json webCards.mode or WEBCARDS_MODE: off (nothing is sent; the default) · pilot (only the LINE ids in
// pilotUserIds, to try it first) · on. Docs and print requests are not in this pass.
import { createClient } from '@supabase/supabase-js';
import { customerMessages, confirmMessages, orderView, withTag } from './app/cards.js';
import { enabledFor } from './chatorders.js';

const MODES = ['off', 'pilot', 'on'];
const WINDOW_MS = 3 * 24 * 3600_000;
const RECEIVED = /(^|\s)c:(sent|refused)(\s|$)/;
const CONFIRMED = /(^|\s)k:(sent|refused)(\s|$)/;

// shop.json webCards, with WEBCARDS_MODE and WEBCARDS_PILOT_IDS on Render (a value set there wins; anything else is ignored).
export function webCardsFromEnv(cfg, env = {}) {
  const out = { mode: 'off', pilotUserIds: [], ...(cfg ?? {}) };
  const mode = String(env.WEBCARDS_MODE ?? '').trim().toLowerCase();
  if (MODES.includes(mode)) out.mode = mode;
  const ids = String(env.WEBCARDS_PILOT_IDS ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter((x) => /^U[0-9a-f]{32}$/.test(x));
  if (ids.length) out.pilotUserIds = ids;
  return out;
}

// The shop's database (orders, their lines, the schools and the grade bands), read and written with the service key.
export function createWebCardsStore({ url, key }) {
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const must = (res, what) => {
    if (res.error) throw new Error(`${what}: ${res.error.message}`);
    return res.data;
  };
  return {
    // the storefront's orders with a LINE customer, saved since `sinceIso` (oldest first)
    async recent(sinceIso) {
      return (
        must(
          await db
            .from('orders')
            .select('id,order_no,status,line_user_id,line_notify,created_at')
            .eq('channel', 'storefront')
            .not('line_user_id', 'is', null)
            .neq('status', 'cancelled')
            .gte('created_at', sinceIso)
            .order('created_at', { ascending: true })
            .limit(100),
          'web orders',
        ) || []
      );
    },
    // the order with its lines, school and grade bands: the shape orderView() reads (the same as app/store.js getOrder)
    async view(orderNo) {
      const o = must(
        await db.from('orders').select('id,order_no,status,line_user_id,line_notify,orderer_name,org,project,total,school_id').eq('order_no', orderNo).maybeSingle(),
        'order',
      );
      if (!o) return null;
      const items =
        must(await db.from('order_items').select('name,qty,product_id,sort,line_total,set_id,set_name,set_qty,set_unit,set_grp').eq('order_id', o.id).order('sort'), 'order items') || [];
      let school = '';
      if (o.school_id) school = must(await db.from('schools').select('name').eq('id', o.school_id).maybeSingle(), 'school')?.name || '';
      const bands = {};
      const setIds = [...new Set(items.filter((x) => x.set_id).map((x) => String(x.set_id)))];
      if (setIds.length) {
        try {
          const { data } = await db.from('sup_sets').select('id,grade_band').in('id', setIds);
          for (const r of data || []) bands[r.id] = r.grade_band || '';
        } catch {
          /* the grade bands are a nicety */
        }
      }
      return { ...o, school, items, bands };
    },
    async setTags(orderNo, tags) {
      must(await db.from('orders').update({ line_notify: tags }).eq('order_no', orderNo), 'save the web order tags');
    },
  };
}

// store: createWebCardsStore(...) (or a stand-in) · push(to, messages) → throws with .status when LINE refuses
// getConfig() → the webCards settings · shop() → the shop file (only for the card's options) · now() → ms since the epoch
export function createWebCards({ store, push, getConfig, shop = () => ({}), now = () => Date.now(), log = console }) {
  let running = false;

  // one card to one customer → 'sent' · 'refused' (LINE will not take it, for good) · 'retry' (not known yet: the next pass tries again)
  async function deliver(to, msg) {
    try {
      await push(to, [msg.flex]);
      return 'sent';
    } catch (e) {
      const status = Number(e?.status) || 0;
      if (status === 403) return 'refused'; // the customer has blocked the shop, or is no longer its friend
      if (status !== 400) return 'retry'; // a server error, the quota, or no answer at all
      // LINE takes the card's layout as malformed: the plain text goes instead (as the sale outbox does)
      try {
        await push(to, [msg.text]);
        return 'sent';
      } catch (e2) {
        return [400, 403].includes(Number(e2?.status)) ? 'refused' : 'retry';
      }
    }
  }

  async function tick() {
    if (running) return { skipped: 'busy' };
    const cfg = getConfig() ?? {};
    if (cfg.mode !== 'on' && cfg.mode !== 'pilot') return { skipped: 'off' };
    running = true;
    try {
      const since = Math.max(now() - WINDOW_MS, Date.parse(cfg.since) || 0);
      const rows = await store.recent(new Date(since).toISOString());
      const out = { seen: rows.length, sent: 0, refused: 0, retry: 0 };
      for (const row of rows) {
        const to = row.line_user_id;
        if (!enabledFor(cfg, to)) continue;
        const prev = String(row.line_notify ?? '');
        const wantReceived = !RECEIVED.test(prev);
        const wantConfirmed = row.status === 'done' && !CONFIRMED.test(prev);
        if (!wantReceived && !wantConfirmed) continue;
        try {
          const od = await store.view(row.order_no);
          if (!od) continue;
          // the order's lines are written just after the order row: until they are there, the card would be wrong, so wait for the next pass
          if (!od.items || od.items.length === 0) {
            out.retry++;
            continue;
          }
          const view = orderView(od, shop(), '');
          let tags = prev;
          if (wantReceived) {
            const r = await deliver(to, customerMessages({ ...view, pull: false }));
            if (r === 'retry') {
              out.retry++; // nothing is recorded: the next pass sends this card again
              continue;
            }
            tags = withTag(tags, 'c', r === 'sent' ? 'c:sent' : 'c:refused');
            out[r === 'sent' ? 'sent' : 'refused']++;
          }
          if (wantConfirmed) {
            const r = await deliver(to, confirmMessages(view));
            if (r === 'retry') out.retry++;
            else {
              tags = withTag(tags, 'k', r === 'sent' ? 'k:sent' : 'k:refused');
              out[r === 'sent' ? 'sent' : 'refused']++;
            }
          }
          if (tags !== prev) await store.setTags(row.order_no, tags);
        } catch (e) {
          out.retry++;
          log.error?.('[webcards]', row.order_no, String(e?.message ?? e).slice(0, 160));
        }
      }
      return out;
    } finally {
      running = false;
    }
  }

  return { tick };
}
