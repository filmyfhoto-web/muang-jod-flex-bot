import { randomBytes } from 'node:crypto';
import { supabase } from '../config/supabase.js';
import { round2, formatBaht } from '../utils/currency.js';
import { logger } from './logger.js';

/* ใบขอราคาคู่ค้า — ร้านกรอกรายละเอียดงาน คู่ค้ากรอกราคาผ่านลิงก์ (29 พ.ย. 69
 * "อยากสร้างลิงก์ส่งให้ร้านค้าที่เป็นคู่ค้ากรอกจำนวนเงินให้ เรากรอกรายละเอียด
 * ทำช่องให้เขาใส่ราคา แล้วคิดเงินอัตโนมัติหรือจะกรอกเลขเองได้")
 *
 * ลิงก์คือสิทธิ์ — ปรัชญาเดียวกับใบเสร็จ /r: ใครถือ share_token ก็เปิด/กรอก
 * "ใบนั้นใบเดียว" ได้ นั่นคือความหมายของการยื่นใบขอราคาให้คู่ค้า
 * เงินในใบนี้คือราคาที่คู่ค้าเสนอ (ต้นทุนของร้าน) ไม่แตะช่องเงินของงานในคิวใด ๆ */

const MAX_ITEMS = 40;
const MAX_PRICE = 9_999_999;

export function newQuoteToken() {
  return randomBytes(24).toString('hex'); // 48 ตัวอักษร เดาไม่ได้ (แบบเดียวกับบิล)
}

const text = (v, max) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};
const money = (v) => {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= MAX_PRICE ? round2(n) : null;
};

export function sanitizeQuoteItems(items) {
  if (!Array.isArray(items)) return [];
  const out = [];
  for (const it of items.slice(0, MAX_ITEMS)) {
    const name = text(it?.name, 200);
    if (!name) continue; // แถวไม่มีรายละเอียดคือแถวว่าง — ไม่เก็บ
    const qty = Number(it?.qty);
    out.push({
      name,
      size: text(it?.size, 120),
      qty: Number.isFinite(qty) && qty > 0 && qty <= 99999 ? round2(qty) : 1,
      unit: text(it?.unit, 40),
      price: money(it?.price), // ปกติว่างตอนร้านสร้าง — ช่องนี้ของคู่ค้า
    });
  }
  return out;
}

// ยอดอัตโนมัติ = ผลรวม จำนวน×ราคา เฉพาะแถวที่กรอกราคาแล้ว (ยังไม่กรอกสักแถว = null)
export function autoTotal(items) {
  let sum = 0;
  let any = false;
  for (const it of items || []) {
    if (it?.price == null) continue;
    any = true;
    sum += (Number(it.qty) || 1) * Number(it.price);
  }
  return any ? round2(sum) : null;
}

/* ใบ 2 ฝั่ง (17 ธ.ค. 69 "เราไปจ้างเขา และเขาก็มาจ้างเรา"):
 *   theirs = ราคาจากร้านเขา — เราจ้างเขา คู่ค้ากรอกราคาเอง ยอดนี้คือที่เราต้องจ่ายเขา
 *   ours   = ราคาจากร้านนัฐภรณ์ — เขาจ้างเรา ร้านกรอกราคาเอง หน้าลิงก์อ่านอย่างเดียว
 *            ยอดนี้คือที่เขาต้องจ่ายเรา (เงินคิดที่เซิร์ฟเวอร์เหมือนกัน: จำนวน×ราคา) */
export const normDirection = (d) => (d === 'ours' ? 'ours' : 'theirs');

export async function createQuote(userId, { partnerName, note, items, direction } = {}, client = supabase) {
  const clean = sanitizeQuoteItems(items);
  if (!clean.length) {
    const err = new Error('no_items');
    err.code = 'no_items';
    throw err;
  }
  const dir = normDirection(direction);
  const now = new Date().toISOString();
  const { data, error } = await client
    .from('partner_quotes')
    .insert({
      user_id: userId,
      share_token: newQuoteToken(),
      partner_name: text(partnerName, 120),
      note: text(note, 500),
      items: clean,
      direction: dir,
      // ฝั่งเรา: ร้านกรอกราคาเองตั้งแต่สร้าง — ยอดคิดเลย ไม่มีขั้น "รอคู่ค้ากรอก"
      ...(dir === 'ours' ? { total: autoTotal(clean), status: 'filled', filled_at: now } : {}),
    })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

// เจ้าของร้านเพิ่ม/แก้รายการในใบเดิม (ลิงก์เดิมใช้ต่อ) — ยอดคิดใหม่ที่เซิร์ฟเวอร์เสมอ
// ยกเว้นใบฝั่งเขาที่คู่ค้าพิมพ์ยอดรวมเอง (manual_total) ซึ่งเก็บยอดนั้นไว้ไม่ทับ
// เพิ่มแถวที่ยังไม่มีราคาในใบฝั่งเขา → กลับเป็น "รอคู่ค้ากรอก" ให้เขาเห็นว่ามีแถวใหม่
export async function updateQuote(userId, id, { partnerName, note, items } = {}, client = supabase) {
  const clean = sanitizeQuoteItems(items);
  if (!clean.length) {
    const err = new Error('no_items');
    err.code = 'no_items';
    throw err;
  }
  const { data: row, error: readErr } = await client
    .from('partner_quotes')
    .select('*')
    .eq('user_id', userId)
    .eq('id', id)
    .maybeSingle();
  if (readErr) throw readErr;
  if (!row) return null;
  const ours = row.direction === 'ours';
  const keepManual = !ours && row.manual_total && row.total != null;
  const patch = {
    partner_name: partnerName === undefined ? row.partner_name : text(partnerName, 120),
    note: note === undefined ? row.note : text(note, 500),
    items: clean,
    total: keepManual ? Number(row.total) : autoTotal(clean),
    updated_at: new Date().toISOString(),
  };
  if (!ours && clean.some((it) => it.price == null)) patch.status = 'waiting';
  const { data, error } = await client
    .from('partner_quotes')
    .update(patch)
    .eq('user_id', userId)
    .eq('id', id)
    .select('*')
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

// เคลียร์/จ่ายกันแล้ว — ใบที่เคลียร์แล้วไม่นับเป็นยอดคงเหลือในสรุปรายร้าน (กดยกเลิกได้)
export async function settleQuote(userId, id, settled = true, client = supabase) {
  const { data, error } = await client
    .from('partner_quotes')
    .update({ settled_at: settled ? new Date().toISOString() : null })
    .eq('user_id', userId)
    .eq('id', id)
    .select('*')
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

export async function listQuotes(userId, limit = 200, client = supabase, { archived = false } = {}) {
  let q = client.from('partner_quotes').select('*').eq('user_id', userId);
  q = archived ? q.not('archived_at', 'is', null) : q.is('archived_at', null);
  const { data, error } = await q.order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return data || [];
}

export async function getQuoteByToken(token, client = supabase) {
  const t = String(token || '').trim();
  if (!/^[0-9a-f]{48}$/.test(t)) return null; // รูปทรงไม่ใช่โทเคนก็ไม่ต้องถามฐานข้อมูล
  const { data, error } = await client.from('partner_quotes').select('*').eq('share_token', t).maybeSingle();
  if (error) throw error;
  return data || null;
}

/* คู่ค้ากรอกราคา — เซิร์ฟเวอร์คิดยอดรวมเองเสมอจากราคารายแถว ไม่เชื่อเลขรวม
 * จากหน้าเว็บ ยกเว้นโหมด "กรอกยอดรวมเอง" ซึ่งร้านขอไว้ตรง ๆ ว่าให้ทำได้
 * (ธง manual_total บอกร้านชัด ๆ ว่ายอดนี้คู่ค้าพิมพ์มากับมือ)
 * กรอกซ้ำได้ — ใบเสนอราคาแก้ตัวเลขกันไปมาเป็นเรื่องปกติของการต่อรอง */
export async function fillQuote(token, { prices, total, manualTotal, partnerNote } = {}, client = supabase) {
  const row = await getQuoteByToken(token, client);
  if (!row) return null;
  if (row.direction === 'ours') return null; // ใบราคาจากร้านนัฐภรณ์ — คู่ค้าดูได้อย่างเดียว กรอกทับไม่ได้
  const items = sanitizeQuoteItems(row.items).map((it, i) => ({
    ...it,
    price: money(Array.isArray(prices) ? prices[i] : undefined),
  }));
  const auto = autoTotal(items);
  const manual = Boolean(manualTotal) && money(total) != null;
  const { data, error } = await client
    .from('partner_quotes')
    .update({
      items,
      total: manual ? money(total) : auto,
      manual_total: manual,
      partner_note: text(partnerNote, 500),
      status: 'filled',
      filled_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', row.id)
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

/* ปุ่ม "ลบ" = เก็บเข้าประวัติ ไม่ลบทิ้งถาวร (17 ธ.ค. 69 ร้านถาม "ทำไมไม่มีประวัติใบขอราคา" —
 * ใบเก่า 10 ใบหายถาวรเพราะลบจริงในฐานข้อมูล) ลิงก์ที่ส่งไปแล้วยังเปิดได้ กู้คืนได้จากหน้าร้าน */
export async function deleteQuote(userId, id, client = supabase) {
  const { data, error } = await client
    .from('partner_quotes')
    .update({ archived_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('id', id)
    .is('archived_at', null)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function restoreQuote(userId, id, client = supabase) {
  const { data, error } = await client
    .from('partner_quotes')
    .update({ archived_at: null })
    .eq('user_id', userId)
    .eq('id', id)
    .not('archived_at', 'is', null)
    .select('id')
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

// line_user_id ของเจ้าของใบ — ไว้เด้งบอกร้านตอนคู่ค้ากรอกเสร็จ (หาไม่เจอ = ไม่เด้ง ไม่พัง)
export async function quoteOwnerLineId(userId, client = supabase) {
  try {
    const { data, error } = await client.from('profiles').select('line_user_id').eq('id', userId).maybeSingle();
    if (error) throw error;
    return data?.line_user_id || null;
  } catch (err) {
    logger.warn('quote.owner_lookup_failed', { message: err?.message });
    return null;
  }
}

// ข้อความแจ้งร้านในไลน์ตอนคู่ค้าส่งราคามา — สรุปพอเห็นยอดโดยไม่ต้องเปิดลิงก์
export function quoteFilledMessage(quote, url) {
  const items = Array.isArray(quote?.items) ? quote.items : [];
  const lines = items.slice(0, 8).map((it) => {
    const qty = `${it.qty || 1}${it.unit ? ` ${it.unit}` : ''}`;
    const price = it.price == null ? 'ยังไม่กรอก' : `${formatBaht(round2((it.qty || 1) * it.price))} (@${formatBaht(it.price)})`;
    return `· ${it.name} ×${qty} — ${price}`;
  });
  if (items.length > 8) lines.push(`…และอีก ${items.length - 8} รายการ`);
  const total = quote?.total == null ? 'ยังไม่ครบทุกแถว' : formatBaht(quote.total);
  return [
    `🧾 ${quote?.partner_name || 'ร้านคู่ค้า'} กรอกราคามาแล้วค่ะ`,
    ...lines,
    `รวม: ${total}${quote?.manual_total ? ' (คู่ค้ากรอกยอดรวมเอง)' : ''}`,
    ...(quote?.partner_note ? [`หมายเหตุจากคู่ค้า: ${quote.partner_note}`] : []),
    ...(url ? [`เปิดดูใบ: ${url}`] : []),
  ].join('\n');
}
