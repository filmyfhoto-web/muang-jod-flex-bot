// The LINE bridge of the "แชตและออเดอร์" page (db/migrations/003_sale_line_bridge.sql):
//   · record()      a customer's message → a message in their chat in the page (silent: the customer gets nothing from this)
//   · tick()        a staff reply queued by the page → LINE, then the result back to the page
//   · beat()        "I am here" every minute — the only thing the page's "LINE OA: connected" is based on
// Nothing in here can stop the bot from answering customers: every call is caught, the database has timeouts, and the work for one
// customer is queued apart from the bot's own per-customer queue, so a slow database never delays an answer.
// It records and sends nothing unless saleChat.mode (shop.json / SALECHAT_MODE) is pilot or on; with a database key present it reports the mode (off included) once a minute.
import { createSerial } from '../serial.js';
import { createSaleChatStore } from './store.js';
import { createSaleChatIngest, transient } from './ingest.js';
import { createSaleOutbox } from './outbox.js';
import { createTeamCards } from './team.js';
import { enabledFor } from '../chatorders.js';

const QUOTA_EVERY_MS = 30 * 60_000;

// what the customer saw, as text for the chat: the text itself; a card, a picture, a sticker… as a short note
export function botText(messages = []) {
  const parts = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || typeof m !== 'object') continue;
    if (m.type === 'text') parts.push(String(m.text ?? ''));
    else if (m.type === 'flex') parts.push(`[การ์ด] ${String(m.altText ?? '').slice(0, 200)}`.trim());
    else if (m.type === 'image') parts.push('[รูปภาพ]');
    else if (m.type === 'sticker') parts.push('[สติกเกอร์]');
    else if (m.type === 'location') parts.push('[ตำแหน่งที่ตั้ง]');
    else if (m.type === 'video') parts.push('[วิดีโอ]');
    else if (m.type === 'audio') parts.push('[ข้อความเสียง]');
    else parts.push('[ข้อความ]');
  }
  return parts.join('\n').slice(0, 4000);
}

// the cards the bot sent, as LINE sent them (the bubble itself, no sender / quick-reply wrapper), so the page can draw the same card;
// one that would be too large to keep is left out (the page then shows the card's text)
export function botFlex(messages = []) {
  const out = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (m && m.type === 'flex' && m.contents && typeof m.contents === 'object') out.push({ alt: String(m.altText ?? '').slice(0, 400), contents: m.contents });
  }
  if (!out.length) return null;
  return JSON.stringify(out).length <= 30000 ? out : null;
}

// db → { url, key } · getConfig() → the current saleChat settings (read each time, so a change on Render applies at once)
// lineApi → { profile, content, quota } · push(to, messages, token, retryKey) → LINE's answer · tokenFor(channelKey) → access token (or a promise of it)
export function createSaleChat({ db, store = createSaleChatStore({ url: db.url, key: db.key }), getConfig, lineApi, push, tokenFor, build = '', onSent, log = console, tickMs = 5000, beatMs = 60_000, teamTickMs = 10_000, teamIds = () => [], shopName = () => '', now = () => Date.now(), retries, backfillMs = 30_000 }) {
  const cfg = () => getConfig() ?? {};
  const serial = createSerial(); // this bridge's own queue: one customer's messages in order, apart from the bot's answers
  const ingest = createSaleChatIngest({ store, lineApi, getConfig: cfg, log, ...(retries ? { retries } : {}) });
  const outbox = createSaleOutbox({ store, push, tokenFor, getConfig: cfg, onSent, log, shopName });
  const team = createTeamCards({ store, push, tokenFor, getConfig: cfg, teamIds, shopName, log, now });
  let quota = null;
  let quotaAt = 0;
  let timers = [];
  // a database that is not ready (migration 003 not applied yet, the key wrong) must not fill the log once a few seconds: say each
  // problem once, and say when it is over
  const lastErr = new Map();
  const failed = (what, e) => {
    if (lastErr.get(what) !== e.message) {
      lastErr.set(what, e.message);
      log.error?.(`[salechat] ${what}:`, e.message);
    }
  };
  const worked = (what) => {
    if (lastErr.delete(what)) log.log?.(`[salechat] ${what}: working again`);
  };

  // a database that does not answer for a moment: a note is asked again the way a message is (ingest.js), and given up only after that
  const unsendWaits = retries ?? [1000, 5000, 15000];
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  async function withRetry(fn) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        if (attempt >= unsendWaits.length || !transient(e)) throw e;
        await pause(unsendWaits[attempt]);
      }
    }
  }

  // fire and forget: never awaited by the webhook, never throws
  function record(channelKey, ev, token) {
    const who = ev?.source?.userId;
    if (!who) return;
    const mode = cfg().mode;
    if (mode !== 'on' && mode !== 'pilot') return;
    if (ev.type === 'unsend') {
      // the customer took a message back (LINE's unsend event): a note under that message in their chat (migration 013); the message stays
      const mid = String(ev.unsend?.messageId ?? '');
      if (!mid || !enabledFor(cfg(), who)) return;
      serial
        .run(`${channelKey}:${who}`, () => withRetry(() => store.unsend({ channel_key: channelKey, line_message_id: mid })))
        .catch((e) => log.error?.('[salechat] unsend not saved:', e.message));
      return;
    }
    serial
      .run(`${channelKey}:${who}`, () => ingest.handle({ channelKey, token, ev }))
      .catch((e) => log.error?.('[salechat] message not saved:', e.message));
  }

  async function beat() {
    const c = cfg();
    const channel = c.channelKey || 'main';
    if ((c.mode === 'on' || c.mode === 'pilot') && lineApi.quota && now() - quotaAt > QUOTA_EVERY_MS) {
      quotaAt = now(); // set first: a slow or failed answer from LINE is not asked again every minute
      const q = await lineApi.quota(await tokenFor(channel)).catch(() => null);
      if (q) quota = { ...q, at: new Date(now()).toISOString() };
    }
    // which order cards are on (the page's "ดูที่ Render" check): customer card · team card
    const cards = { card: c.card?.mode ?? 'off', teamCard: c.teamCard?.mode ?? 'off' };
    await store.beat(channel, c.mode, build, { ...(quota ? { quota } : {}), cards });
  }

  function start() {
    stop();
    const pass = () => outbox.tick().then((r) => (r?.skipped ? undefined : worked('send pass')), (e) => failed('send pass', e));
    const pulse = () => beat().then(() => worked('heartbeat'), (e) => failed('heartbeat', e));
    const teamPass = () => team.tick().then((r) => (r?.skipped ? undefined : worked('team cards')), (e) => failed('team cards', e));
    const savePass = () => saveRequested().then(() => worked('saving files'), (e) => failed('saving files', e));
    timers = [setInterval(pass, tickMs), setInterval(pulse, beatMs), setInterval(teamPass, teamTickMs), setInterval(savePass, 4000)];
    for (const t of timers) t.unref?.();
    pulse();
    if (backfillMs >= 0) {
      const t = setTimeout(() => backfillFiles().catch((e) => failed('keeping earlier files', e)), backfillMs);
      t.unref?.();
      timers.push(t);
    }
  }
  // once after start: keep the files customers sent in the last two weeks that were only noted by name (their path is empty)
  async function backfillFiles(days = 14) {
    const c = cfg();
    if (c.mode !== 'on' && c.mode !== 'pilot') return { skipped: 'off' };
    const channel = c.channelKey || 'main';
    const since = new Date(now() - days * 86400_000).toISOString();
    const msgs = await store.unsavedFiles(since, 50);
    if (!msgs.length) return { saved: 0, gone: 0 };
    const r = await ingest.backfill({ channelKey: channel, token: await tokenFor(channel), msgs });
    log.log?.(`[salechat] earlier files kept: ${r.saved}, no longer at LINE: ${r.gone}`);
    return r;
  }
  // "เซฟไฟล์" pressed in the page: fetch that customer file from LINE now (looked at every few seconds; nothing to do costs one small query)
  let savingFiles = false;
  async function saveRequested() {
    const c = cfg();
    if (savingFiles || (c.mode !== 'on' && c.mode !== 'pilot')) return { skipped: true };
    savingFiles = true;
    try {
      const channel = c.channelKey || 'main';
      const msgs = await store.requestedFiles(10);
      if (!msgs.length) return { saved: 0, gone: 0 };
      return await ingest.backfill({ channelKey: channel, token: await tokenFor(channel), msgs });
    } finally {
      savingFiles = false;
    }
  }
  function stop() {
    for (const t of timers) clearInterval(t);
    timers = [];
  }

  // the bot answered this customer (LINE accepted it): shown in their chat as the bot's answer, if the customer has a chat
  // (the same customers the bridge takes: all in "on", the pilot list in "pilot"; a customer without a chat is simply not recorded)
  function recordBot(userId, messages, channelKey = 'main') {
    if (!userId || !enabledFor(cfg(), userId)) return Promise.resolve();
    const body = botText(messages);
    if (!body) return Promise.resolve();
    const at = new Date(now()).toISOString();
    const flex = botFlex(messages);
    return serial
      .run(`${channelKey}:${userId}`, () => (flex ? store.botOut(channelKey, userId, body, at, { flex }) : store.botOut(channelKey, userId, body, at)))
      .then(() => worked('the bot answers in the chat'), (e) => failed('the bot answers in the chat', e));
  }

  return { record, backfillFiles, saveRequested, tick: outbox.tick, teamTick: team.tick, beat, start, stop, recordBot, mode: () => cfg().mode ?? 'off' };
}
