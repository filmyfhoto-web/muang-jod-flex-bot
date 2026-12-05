import { logger } from './logger.js';

// ส่งงานที่จดจากหน้า จด+คิดเงิน ไปเปิดเป็นใบออเดอร์ในแอปแชต (จดครั้งเดียว)
// ตั้งค่าด้วย JOT_BRIDGE_URL + JOT_BRIDGE_SECRET — ไม่ตั้งก็ข้ามไปเฉย ๆ
// ห้าม throw: งานบันทึกเสร็จแล้ว แอปแชตล่มต้องไม่ทำให้การจดล้ม
export function bridgePayload(job, draft = {}) {
  const items = (Array.isArray(draft.items) ? draft.items : []).map((i) => ({
    name: [i.item_name, i.size].filter(Boolean).join(' ').trim(),
    qty: Number(i.quantity) || 1,
    unit: i.unit || null,
    unit_price: Number(i.unit_price) || 0,
  }));
  return {
    job_id: String(job?.id || ''),
    job_number: job?.job_number || null,
    customer_name: String(job?.customer_name || draft.customerName || '').trim(),
    phone: job?.customer_phone || draft.customerPhone || null,
    job_date: job?.job_date || draft.jobDate || null,
    due_date: job?.due_date || draft.dueDate || null,
    items,
    total: Number(job?.total ?? draft.total) || 0,
    paid_amount: Number(job?.paid_amount ?? draft.paidAmount) || 0,
    pay_method: job?.pay_method || draft.payMethod || null,
    note: job?.note || draft.note || null,
  };
}

export async function sendJobToChat(job, draft, { env = process.env, fetchImpl = fetch } = {}) {
  const url = String(env.JOT_BRIDGE_URL || '').trim();
  const secret = String(env.JOT_BRIDGE_SECRET || '').trim();
  if (!url || !secret) return { skipped: true };
  const body = bridgePayload(job, draft);
  if (!body.job_id || !body.customer_name || !body.items.length) return { skipped: true };
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bridge-secret': secret },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      logger.warn('chatbridge.failed', { jobId: body.job_id, status: res.status });
      return { ok: false, status: res.status };
    }
    return { ok: true };
  } catch (err) {
    logger.warn('chatbridge.error', { jobId: body.job_id, message: err?.message });
    return { ok: false };
  }
}
