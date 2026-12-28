// The chat page's "บอทตอบ" switch → the bot. One row (id = 1) of public.sale_bot_settings (migration 017), read every few seconds.
// It only ever SILENCES the bot, exactly like the admin's "ปิดบอท" from LINE (quiet.allPaused): customer messages are still recorded in the
// page and staff replies from the page still go out. If the row cannot be read (no table yet, database down) the bot keeps answering:
// the last good value is kept, and a bot that never read one is "on".
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const mins = (s) => {
  const m = HHMM.exec(String(s ?? ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

// → true when the bot must stay quiet at nowMs (a number) for these settings
export function botOff(s, nowMs) {
  if (!s) return false;
  if (s.enabled === false) return true;
  if (s.paused_until && Date.parse(s.paused_until) > nowMs) return true;
  if (s.off_enabled) {
    const a = mins(s.off_from);
    const b = mins(s.off_to);
    if (a !== null && b !== null && a !== b) {
      const d = new Date(nowMs + 7 * 3600 * 1000); // Bangkok (UTC+7, no daylight saving)
      const c = d.getUTCHours() * 60 + d.getUTCMinutes();
      return a < b ? c >= a && c < b : c >= a || c < b;
    }
  }
  return false;
}

export function createBotSwitch({ db, fetch: doFetch = fetch, now = Date.now, refreshMs = 15_000, seenMs = 60_000, log = console }) {
  let st = null;
  let lastSeen = 0;
  let lastErr = '';
  let timer = null;
  const headers = { apikey: db.key, Authorization: `Bearer ${db.key}` };
  const base = `${String(db.url).replace(/\/+$/, '')}/rest/v1/sale_bot_settings?id=eq.1`;
  async function refresh() {
    try {
      const r = await doFetch(`${base}&select=enabled,paused_until,off_enabled,off_from,off_to`, { headers, signal: AbortSignal.timeout(6000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const rows = await r.json();
      st = Array.isArray(rows) && rows[0] ? rows[0] : null;
      lastErr = '';
      if (now() - lastSeen >= seenMs) {
        lastSeen = now();
        await doFetch(base, {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
          body: JSON.stringify({ bot_seen_at: new Date(now()).toISOString() }),
          signal: AbortSignal.timeout(6000),
        }).catch(() => {});
      }
    } catch (e) {
      if (e.message !== lastErr) log.error('[botswitch]', e.message); // said once per kind of failure, not every refresh
      lastErr = e.message;
    }
  }
  return {
    refresh,
    isOff: () => botOff(st, now()),
    state: () => st,
    start() {
      refresh();
      timer = setInterval(refresh, refreshMs);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
    },
  };
}
