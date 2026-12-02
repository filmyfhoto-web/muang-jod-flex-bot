import test from 'node:test';
import assert from 'node:assert/strict';
import { botOff, createBotSwitch } from '../src/salechat/botswitch.js';

const at = (iso) => Date.parse(iso); // UTC; Bangkok = +7h
test('on by default and when nothing was read', () => {
  assert.equal(botOff(null, Date.now()), false);
  assert.equal(botOff({ enabled: true }, Date.now()), false);
});
test('enabled=false silences it', () => assert.equal(botOff({ enabled: false }, Date.now()), true));
test('paused_until in the future silences it, in the past does not', () => {
  const now = at('2026-12-02T05:00:00Z');
  assert.equal(botOff({ enabled: true, paused_until: '2026-12-02T06:00:00Z' }, now), true);
  assert.equal(botOff({ enabled: true, paused_until: '2026-12-02T04:00:00Z' }, now), false);
});
test('daily window in Bangkok time, also across midnight', () => {
  const s = { enabled: true, off_enabled: true, off_from: '18:00', off_to: '08:00' };
  assert.equal(botOff(s, at('2026-12-02T12:00:00Z')), true); // 19:00 Bangkok
  assert.equal(botOff(s, at('2026-12-02T20:30:00Z')), true); // 03:30 Bangkok next day
  assert.equal(botOff(s, at('2026-12-02T03:00:00Z')), false); // 10:00 Bangkok
  assert.equal(botOff({ ...s, off_from: '09:00', off_to: '12:00' }, at('2026-12-02T03:00:00Z')), true); // 10:00 inside 09–12
  assert.equal(botOff({ ...s, off_enabled: false }, at('2026-12-02T12:00:00Z')), false);
  assert.equal(botOff({ ...s, off_from: '08:00', off_to: '08:00' }, at('2026-12-02T12:00:00Z')), false); // an empty window is not "all day"
});
test('a failed read keeps the last good value and never throws', async () => {
  let ok = true;
  const calls = [];
  const f = async (u, init = {}) => {
    calls.push(init.method ?? 'GET');
    if (!ok) throw new Error('down');
    return { ok: true, json: async () => [{ enabled: false }] };
  };
  const errs = [];
  const sw = createBotSwitch({ db: { url: 'https://x.supabase.co', key: 'k' }, fetch: f, log: { error: (...a) => errs.push(a.join(' ')) } });
  assert.equal(sw.isOff(), false);
  await sw.refresh();
  assert.equal(sw.isOff(), true);
  assert.ok(calls.includes('PATCH')); // tells the page it was read
  ok = false;
  await sw.refresh();
  await sw.refresh();
  assert.equal(sw.isOff(), true);
  assert.equal(errs.length, 1);
});
