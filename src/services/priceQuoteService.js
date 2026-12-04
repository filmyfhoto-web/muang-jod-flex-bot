import { supabase } from '../config/supabase.js';
import { round2 } from '../utils/currency.js';
import { logger } from './logger.js';

/* ใบเสนอราคา "รอจัดทำ" — ร้านคิดราคาแล้วลูกค้ายังไม่เคาะ เก็บทั้งใบไว้ก่อน
 * (ร้านขอ 4 ธ.ค. 69: "เพิ่มหน้า ออกใบเสนอราคา รอจัดทำ เผื่อเราจะได้กลับมา
 * แก้ไขทีหลัง")
 *
 * payload คือหัวใบ+ตะกร้าตามที่หน้า จด+คิดราคา เก็บเอง — ที่นี่ไม่อ่านไส้ใน
 * และไม่คิดเงินใด ๆ: ราคากลายเป็นเงินจริงก็ต่อเมื่อร้านกดบันทึกเป็นงาน
 * (เส้น /jobs เดิม) ใบพวกนี้จึงไม่แตะคิวงาน/ยอดรอเก็บเลย
 * customer_name/job_name/total เป็นสำเนาไว้โชว์ในลิสต์เท่านั้น ตัวจริงอยู่ใน payload */

const MAX_PAYLOAD = 20000; // ตัวอักษร JSON — ตะกร้าจริงไม่ถึงเสี้ยว กันใบบวมผิดปกติ

const text = (v, max) => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};

export function sanitizePriceQuote(body = {}) {
  const payload = body.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  let raw;
  try {
    raw = JSON.stringify(payload);
  } catch {
    return null;
  }
  if (raw.length > MAX_PAYLOAD) return null;
  const n = Number(body.total);
  return {
    customer_name: text(body.customerName, 200),
    job_name: text(body.jobName, 200),
    total: Number.isFinite(n) && n >= 0 ? round2(n) : null,
    payload,
  };
}

export async function listPriceQuotes(userId, client = supabase) {
  const { data, error } = await client
    .from('price_quotes')
    .select('id, customer_name, job_name, total, updated_at')
    .eq('user_id', userId)
    .eq('status', 'pending')
    .order('updated_at', { ascending: false })
    .limit(50);
  if (error) {
    logger.error('pquote.list_failed', { message: error.message });
    throw error;
  }
  return data || [];
}

export async function getPriceQuote(userId, id, client = supabase) {
  const { data, error } = await client
    .from('price_quotes')
    .select('*')
    .eq('user_id', userId)
    .eq('id', id)
    .maybeSingle();
  if (error) {
    logger.error('pquote.get_failed', { message: error.message });
    throw error;
  }
  return data || null;
}

export async function createPriceQuote(userId, fields, client = supabase) {
  const { data, error } = await client
    .from('price_quotes')
    .insert({ user_id: userId, ...fields })
    .select('*')
    .single();
  if (error) {
    logger.error('pquote.create_failed', { message: error.message });
    throw error;
  }
  return data;
}

export async function updatePriceQuote(userId, id, fields, client = supabase) {
  const { data, error } = await client
    .from('price_quotes')
    .update({ ...fields, updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('id', id)
    .select('*')
    .maybeSingle();
  if (error) {
    logger.error('pquote.update_failed', { message: error.message });
    throw error;
  }
  return data || null;
}

export async function deletePriceQuote(userId, id, client = supabase) {
  const { data, error } = await client
    .from('price_quotes')
    .delete()
    .eq('user_id', userId)
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (error) {
    logger.error('pquote.delete_failed', { message: error.message });
    throw error;
  }
  return data || null;
}
