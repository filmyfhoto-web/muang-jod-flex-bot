import { randomBytes, randomInt, createHash } from 'node:crypto';
import { supabase } from '../config/supabase.js';
import { logger } from './logger.js';

/* จับคู่คอมกับม่วง (30 พ.ย. 69: "เด้งเข้าไลน์ตลอดเลยค่ะ ใช้งานไม่ได้เลย")
 *
 * หน้าเว็บนอกไลน์เคยพึ่งหน้าล็อกอินของ LINE ซึ่งบนเครื่องร้านเด้งเข้าแอปไลน์
 * ทุกครั้ง — แทนที่ด้วยการจับคู่ผ่านแชตที่ร้านใช้เป็นอยู่แล้ว:
 *   1. คอมขอรหัส (startPair) → ได้เลข 6 หลักโชว์บนจอ + โทเคนโพลล์ลับของคอม
 *   2. ร้านพิมพ์ "จับคู่ 123456" ให้ม่วงในไลน์มือถือ (claimPair ผูก line user id
 *      — ผ่านด่านผู้ใช้ของแชตมาแล้ว คนนอกคุยกับม่วงไม่ได้อยู่แล้ว)
 *   3. คอมโพลล์ (consumePair) → ได้โทเคนเซสชัน sess_... ใช้แทนโทเคน LIFF
 *
 * ความปลอดภัย: เลข 6 หลักเดี่ยว ๆ ขโมยเซสชันไม่ได้ (คนเคลมต้องเป็นผู้ใช้
 * ที่ม่วงรู้จัก และโทเคนโพลล์อยู่กับคอมเท่านั้น) · รหัสอายุ 5 นาที ใช้ครั้งเดียว
 * · เซสชันเก็บเป็นแฮชในฐานข้อมูล อายุ 60 วัน เครื่องละไม่เกิน 8 เซสชันต่อคน */

const PAIR_TTL_MS = 5 * 60_000;
const SESSION_DAYS = 60;
const MAX_PENDING = 300; // กันหน่วยความจำบวมจากการสแปมขอรหัส
const MAX_SESSIONS_PER_USER = 8;

const pendings = new Map(); // code -> { token, lineUserId|null, expires }
const byToken = new Map(); // token -> code
const sessionCache = new Map(); // token -> { userId, until }
const SESSION_CACHE_MS = 60_000;

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function sweep(now = Date.now()) {
  for (const [code, p] of pendings) {
    if (p.expires <= now) {
      pendings.delete(code);
      byToken.delete(p.token);
    }
  }
}

export function startPair(now = Date.now()) {
  sweep(now);
  while (pendings.size >= MAX_PENDING) {
    const oldest = pendings.keys().next().value;
    byToken.delete(pendings.get(oldest).token);
    pendings.delete(oldest);
  }
  let code;
  do {
    code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  } while (pendings.has(code));
  const token = randomBytes(24).toString('hex');
  pendings.set(code, { token, lineUserId: null, expires: now + PAIR_TTL_MS });
  byToken.set(token, code);
  return { code, token, expiresInSec: Math.round(PAIR_TTL_MS / 1000) };
}

// ฝั่งแชต: "จับคู่ 123456" — ผูกรหัสกับคนที่พิมพ์ (ผ่านด่านผู้ใช้ของม่วงแล้ว)
export function claimPair(code, lineUserId, now = Date.now()) {
  sweep(now);
  const p = pendings.get(String(code || '').trim());
  if (!p || p.expires <= now || p.lineUserId) return false;
  p.lineUserId = String(lineUserId);
  return true;
}

// ฝั่งคอมโพลล์ด้วยโทเคนลับ — จับคู่แล้วได้เซสชันและรหัสถูกเผาทิ้งทันที
export async function consumePair(token, { db = supabase, now = Date.now() } = {}) {
  sweep(now);
  const code = byToken.get(String(token || ''));
  if (!code) return { status: 'expired' };
  const p = pendings.get(code);
  if (!p || p.expires <= now) return { status: 'expired' };
  if (!p.lineUserId) return { status: 'waiting' };
  pendings.delete(code);
  byToken.delete(token);
  const session = await createBrowserSession(p.lineUserId, { db, now });
  return { status: 'ok', session };
}

export async function createBrowserSession(lineUserId, { db = supabase, now = Date.now() } = {}) {
  const token = 'sess_' + randomBytes(24).toString('hex');
  const { error } = await db.from('browser_sessions').insert({
    token_hash: sha256(token),
    line_user_id: lineUserId,
    expires_at: new Date(now + SESSION_DAYS * 86_400_000).toISOString(),
  });
  if (error) throw new Error('browser_session_insert: ' + error.message);
  trimSessions(lineUserId, db).catch((err) => logger.warn('pair.trim_failed', { message: err?.message }));
  return token;
}

// เครื่องเก่า ๆ เกินโควตาหลุดเอง — เครื่องที่ใช้อยู่ไม่สะดุด (เรียงตามวันสร้าง)
async function trimSessions(lineUserId, db) {
  const { data } = await db
    .from('browser_sessions')
    .select('id')
    .eq('line_user_id', lineUserId)
    .order('created_at', { ascending: false });
  const extra = (data || []).slice(MAX_SESSIONS_PER_USER).map((r) => r.id);
  if (extra.length) await db.from('browser_sessions').delete().in('id', extra);
}

/* ด่านตรวจโทเคนเซสชัน — รูปร่างคำตอบเดียวกับ verifyLineAccessToken ({userId})
 * เพื่อเสียบแทนกันได้ตรง ๆ ที่ด่านล็อกอินของ API */
export async function resolveBrowserSession(token, { db = supabase, now = Date.now() } = {}) {
  if (!token || !token.startsWith('sess_')) return null;
  const hit = sessionCache.get(token);
  if (hit && hit.until > now) return { userId: hit.userId };
  const { data, error } = await db
    .from('browser_sessions')
    .select('id, line_user_id, expires_at')
    .eq('token_hash', sha256(token))
    .maybeSingle();
  if (error) {
    logger.warn('pair.resolve_failed', { message: error.message });
    return null;
  }
  if (!data || new Date(data.expires_at).getTime() <= now) return null;
  sessionCache.set(token, { userId: data.line_user_id, until: now + SESSION_CACHE_MS });
  if (sessionCache.size > 200) sessionCache.delete(sessionCache.keys().next().value);
  db.from('browser_sessions')
    .update({ last_used_at: new Date(now).toISOString() })
    .eq('id', data.id)
    .then(() => {}, () => {}); // แค่ปั๊มเวลาใช้ล่าสุด พลาดได้ไม่เป็นไร
  return { userId: data.line_user_id };
}

// สำหรับเทสต์ — ล้างสถานะในหน่วยความจำ
export function _resetPairState() {
  pendings.clear();
  byToken.clear();
  sessionCache.clear();
}
