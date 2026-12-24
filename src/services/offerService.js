import { randomBytes } from 'node:crypto';
import { supabase } from '../config/supabase.js';
import { round2 } from '../utils/currency.js';
import { logger } from './logger.js';

/* ใบเสนอราคาที่ออกให้ลูกค้า — ร้านก็อปราคาจากที่อื่นมาวาง ใส่ % กำไร แล้วออกใบ
 *
 * กติกาเหล็ก
 *  - ยอดเงินทุกตัวเซิร์ฟเวอร์คิดเอง (บรรทัด = จำนวน × ราคาขาย, ยอดรวม = ผลบวก − ส่วนลด)
 *  - ต้นทุน/กำไรอยู่ในคอลัมน์ cost แยกต่างหาก — หน้าลูกค้า (/o/<token>) อ่านเฉพาะคอลัมน์
 *    ฝั่งลูกค้า (CUSTOMER_COLUMNS) จึงเป็นไปไม่ได้ที่ต้นทุนจะรั่วออกไปกับลิงก์ */

export const MAX_OFFER_ITEMS = 60;
const CUSTOMER_COLUMNS = 'id, token, user_id, shop_name, shop_contact, customer_name, subject, issue_date, valid_days, items, discount, total, note, updated_at';

const text = (v, max) => {
  const s = String(v ?? '').replace(/[ \t]+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};
const num = (v, max) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) && n >= 0 && n <= max ? round2(n) : NaN;
};

const todayBkk = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);

/* body → { fields } หรือ { error } · ยอดรวมคิดที่นี่ */
export function sanitizeOffer(body = {}) {
  const raw = Array.isArray(body.items) ? body.items : [];
  if (!raw.length) return { error: 'ใส่รายการอย่างน้อย 1 รายการนะคะ' };
  if (raw.length > MAX_OFFER_ITEMS) return { error: `รายการเยอะเกินไป (ไม่เกิน ${MAX_OFFER_ITEMS})` };

  const items = [];
  const costs = [];
  for (const r of raw) {
    const name = text(r?.name, 200);
    if (!name) return { error: 'มีรายการที่ยังไม่มีชื่อค่ะ' };
    const qty = num(r.qty ?? 1, 99999);
    const price = num(r.price, 10_000_000);
    const cost = num(r.cost, 10_000_000);
    if (Number.isNaN(qty) || qty === null || qty <= 0) return { error: `จำนวนของ "${name}" ไม่ถูกต้อง` };
    if (Number.isNaN(price) || price === null) return { error: `ราคาของ "${name}" ไม่ถูกต้อง` };
    if (Number.isNaN(cost)) return { error: `ต้นทุนของ "${name}" ไม่ถูกต้อง` };
    items.push({ name, qty, unit: text(r.unit, 10), price, amount: round2(qty * price) });
    costs.push(cost);
  }
  const subtotal = round2(items.reduce((s, it) => s + it.amount, 0));
  const discountIn = num(body.discount ?? 0, 100_000_000);
  if (Number.isNaN(discountIn)) return { error: 'ส่วนลดไม่ถูกต้อง' };
  const discount = Math.min(discountIn || 0, subtotal);

  const validDays = body.validDays === '' || body.validDays == null ? 7 : Math.round(Number(body.validDays));
  if (!Number.isFinite(validDays) || validDays < 0 || validDays > 365) return { error: 'จำนวนวันที่ใช้ได้ไม่ถูกต้อง' };
  const issue = /^\d{4}-\d{2}-\d{2}$/.test(String(body.issueDate || '')) ? String(body.issueDate) : todayBkk();
  if (Number.isNaN(Date.parse(issue))) return { error: 'วันที่ไม่ถูกต้อง' };

  const m = body.markupPct === '' || body.markupPct == null ? null : Number(body.markupPct);
  const costBlock = costs.some((c) => c != null) || m != null
    ? { costs, markupPct: Number.isFinite(m) && m >= 0 && m <= 1000 ? m : null, round: ['none', '5', '10'].includes(String(body.round)) ? String(body.round) : 'none' }
    : null;

  return {
    fields: {
      shop_name: text(body.shopName, 100),
      shop_contact: text(body.shopContact, 300),
      customer_name: text(body.customerName, 200),
      subject: text(body.subject, 200),
      issue_date: issue,
      valid_days: validDays,
      items,
      cost: costBlock,
      discount,
      total: round2(subtotal - discount),
      note: text(body.note, 500),
    },
  };
}

export const newOfferToken = () => randomBytes(18).toString('base64url');

export function offerRow(o = {}) {
  return {
    id: o.id,
    shopName: o.shop_name || null,
    url: `/o/${o.token}`,
    customerName: o.customer_name || null,
    subject: o.subject || null,
    issueDate: o.issue_date || null,
    total: o.total == null ? null : Number(o.total),
    updatedAt: o.updated_at || null,
  };
}

export async function listOffers(userId, client = supabase) {
  const { data, error } = await client
    .from('offers')
    .select('id, token, customer_name, subject, issue_date, total, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(50);
  if (error) {
    logger.error('offer.list_failed', { message: error.message });
    throw error;
  }
  return data || [];
}

export async function getOffer(userId, id, client = supabase) {
  const { data, error } = await client.from('offers').select('*').eq('user_id', userId).eq('id', id).maybeSingle();
  if (error) {
    logger.error('offer.get_failed', { message: error.message });
    throw error;
  }
  return data || null;
}

export async function createOffer(userId, fields, client = supabase) {
  const { data, error } = await client
    .from('offers')
    .insert({ user_id: userId, token: newOfferToken(), ...fields })
    .select('*')
    .single();
  if (error) {
    logger.error('offer.create_failed', { message: error.message });
    throw error;
  }
  return data;
}

export async function updateOffer(userId, id, fields, client = supabase) {
  const { data, error } = await client
    .from('offers')
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('id', id)
    .select('*')
    .maybeSingle();
  if (error) {
    logger.error('offer.update_failed', { message: error.message });
    throw error;
  }
  return data || null;
}

export async function deleteOffer(userId, id, client = supabase) {
  const { data, error } = await client.from('offers').delete().eq('user_id', userId).eq('id', id).select('id');
  if (error) {
    logger.error('offer.delete_failed', { message: error.message });
    throw error;
  }
  return Boolean(data?.length);
}

/* หน้าลูกค้า: อ่านด้วยโทเคน เฉพาะคอลัมน์ฝั่งลูกค้า (ไม่มี cost) */
export async function getOfferByToken(token, client = supabase) {
  const t = String(token || '');
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(t)) return null;
  const { data, error } = await client.from('offers').select(CUSTOMER_COLUMNS).eq('token', t).maybeSingle();
  if (error) {
    logger.error('offer.token_failed', { message: error.message });
    throw error;
  }
  return data || null;
}
