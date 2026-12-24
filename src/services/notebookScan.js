import { round2 } from '../utils/currency.js';
import { todayISO } from '../utils/dates.js';
import { logger } from './logger.js';
import { prepareForVision } from './imagePrep.js';
import { READABLE_TYPES } from './visionService.js';

/* อ่านหน้า "สมุดจดงาน" ที่ร้านพิมพ์ออกมาเขียนมือ → ร่างรายการงานให้ตรวจก่อนบันทึก
 * (ร้านขอ 24 ธ.ค. 69: "สแกนภาพแล้วระบบอ่านให้ได้ไหม ... จะได้มีทั้งในระบบและเวลาเราเขียน")
 *
 * กติกาเหล็ก: ตัวอ่านทำได้แค่ "ร่าง" — ไม่มีเส้นไหนในไฟล์นี้เขียนงานหรือเงินลงฐานข้อมูล
 * ลายมืออ่านผิดได้ ร้านต้องเห็นและแก้ในหน้าตรวจก่อนทุกครั้ง แล้วหน้าเว็บค่อยบันทึก
 * ผ่านท่อ POST /api/jobs เดิม (ที่เซิร์ฟเวอร์คิดยอดเอง)
 *
 * ไม่ผูกกับตำแหน่งช่องของแบบฟอร์มเลย: บอกตัวอ่านว่า "หน้าหนึ่งมีกี่ช่อง แต่ละช่องมีหัวข้อ
 * อะไร" ด้วยคำ ไม่ใช่พิกัด — ปีหน้าร้านทำแบบใหม่ (เปลี่ยนจำนวนแถว/เรียงช่องใหม่) ก็ยังอ่านได้ */

export const MAX_NOTEBOOK_ROWS = 12;

const SYSTEM_PROMPT = `คุณคือตัวช่วยอ่านหน้าสมุดจดงานของร้านป้าย/ร้านพิมพ์ในประเทศไทย
รูปคือกระดาษแบบฟอร์มที่พิมพ์มาแล้วเจ้าของร้านเขียนด้วยลายมือ (หรือถ่ายหน้าเปล่า)
แบบฟอร์มหนึ่งหน้ามีหัวข้อ "วันที่" (มีวงกลมวันจ-อา ให้ดูว่าวงไหนถูกวง/ขีดไว้) แล้วมีรายการงานเป็นแถว ๆ ไล่เลขที่ 1, 2, 3 ...
แต่ละแถวมีช่อง: ชื่อลูกค้า · โรงเรียน/หน่วยงาน · งาน/รายละเอียด · ขนาด · จำนวน · ราคาต่อแผ่น(หน่วย) · รวมทั้งหมด ·
การชำระเงิน (ช่อง "จ่ายแล้ว/มัดจำ" ใส่จำนวนเงิน กับกล่องติ๊ก สด / โอน) · "โครงการ" ·
กล่องติ๊ก "ลงบัญชี" และ "รับแล้ว" ท้ายแถว
ท้ายหน้ามีกล่อง "รวมวันนี้": ยอดรวม · รับเงินสด · รับโอน · ค้าง/ลงบัญชี
ตอบเป็น JSON อย่างเดียว (ห้ามมีข้อความอื่น) รูปแบบ:
{
  "pageDate": string | null,      // วันที่ที่เขียนบนหัวหน้า เป็น YYYY-MM-DD (ค.ศ.) — ปีพุทธศักราชให้ลบ 543, ปีสองหลัก เช่น 69 คือ พ.ศ. 2569
  "rows": [
    {
      "no": number | null,                // เลขแถวที่พิมพ์ไว้
      "customerName": string | null,      // ช่อง "ชื่อลูกค้า"
      "organization": string | null,      // ช่อง "โรงเรียน / หน่วยงาน"
      "jobDetail": string | null,         // ช่อง "งาน / รายละเอียด" (หลายบรรทัดให้ต่อกันด้วย " / ")
      "size": string | null,              // ช่อง "ขนาด"
      "quantity": number | null,          // ช่อง "จำนวน"
      "unitPrice": number | null,         // ช่อง "ราคาต่อแผ่น"
      "total": number | null,             // ช่อง "รวมทั้งหมด"
      "paidAmount": number | null,        // จำนวนเงินในช่อง "จ่ายแล้ว / มัดจำ"
      "payMethod": "cash" | "transfer" | null, // กล่องที่ติ๊กระหว่าง สด / โอน
      "onAccount": boolean,               // ติ๊ก "ลงบัญชี"
      "pickedUp": boolean,                // ติ๊ก "รับแล้ว"
      "project": string | null,           // ช่อง "โครงการ"
      "unsure": boolean                   // true ถ้าแถวนี้มีส่วนที่อ่านลายมือไม่ชัดหรือเดา
    }
  ],
  "footer": { "total": number | null, "cash": number | null, "transfer": number | null, "owed": number | null } | null
}
กติกา:
- แถวที่ไม่มีอะไรเขียนเลยให้ข้ามไป ไม่ต้องใส่ใน rows
- เขียนตามที่เห็นจริง ห้ามเดาหรือแต่งข้อมูลที่ไม่มีในรูป ช่องที่ว่างให้เป็น null (กล่องติ๊กที่ไม่ติ๊กให้เป็น false)
- ตัวเลขเงินเป็นตัวเลขล้วนไม่มีจุลภาค/สัญลักษณ์ ตัวเลขที่อ่านไม่ชัดให้ใส่ที่เห็นแล้วตั้ง "unsure": true
- ถ้ารูปไม่ใช่หน้าสมุดจดงาน (เช่น รูปป้าย สลิป วิว) ให้ตอบ {"pageDate":null,"rows":[],"footer":null}`;

function extractJsonObject(text) {
  const s = String(text || '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    return JSON.parse(s.slice(a, b + 1));
  } catch {
    return null;
  }
}

const str = (v, max = 200) => {
  const t = String(v ?? '').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};
const money = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[,฿\s]/g, ''));
  return Number.isFinite(n) && n >= 0 && n < 100_000_000 ? round2(n) : null;
};

/* วันที่ → YYYY-MM-DD ค.ศ. เท่านั้น (ปี พ.ศ. หรือสองหลักที่ตัวอ่านหลุดมาก็แปลงให้) */
export function normalizePageDate(v) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(v ?? '').trim());
  if (!m) return null;
  let y = Number(m[1]);
  if (y >= 2400) y -= 543;
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

/* ผลดิบของตัวอ่าน → ร่างที่หน้าเว็บใช้ได้เลย (ไม่เชื่อรูปแบบที่มาจากโมเดล) */
export function normalizeNotebookPage(raw) {
  const rows = [];
  for (const r of Array.isArray(raw?.rows) ? raw.rows : []) {
    if (rows.length >= MAX_NOTEBOOK_ROWS) break;
    if (!r || typeof r !== 'object') continue;
    const row = {
      no: Number.isFinite(Number(r.no)) ? Number(r.no) : rows.length + 1,
      customerName: str(r.customerName, 100),
      organization: str(r.organization, 100),
      jobDetail: str(r.jobDetail, 300),
      size: str(r.size, 60),
      quantity: money(r.quantity),
      unitPrice: money(r.unitPrice),
      total: money(r.total),
      paidAmount: money(r.paidAmount),
      payMethod: r.payMethod === 'cash' || r.payMethod === 'transfer' ? r.payMethod : null,
      onAccount: r.onAccount === true,
      pickedUp: r.pickedUp === true,
      project: str(r.project, 100),
      unsure: r.unsure === true,
    };
    // แถวว่างทั้งแถว = ข้าม (ตัวอ่านมักคืนแถวที่ยังไม่ได้เขียนมาด้วย)
    const hasAny = row.customerName || row.organization || row.jobDetail
      || row.total != null || row.unitPrice != null || row.paidAmount != null;
    if (!hasAny) continue;
    // จำนวน × ราคาต่อหน่วย ไม่ตรงกับยอดรวมที่เขียน → ติดธงให้ร้านดูเอง (ไม่แก้ตัวเลขให้)
    row.mathMismatch = row.quantity != null && row.unitPrice != null && row.total != null
      && Math.abs(round2(row.quantity * row.unitPrice) - row.total) > 0.5;
    rows.push(row);
  }

  const f = raw?.footer && typeof raw.footer === 'object' ? raw.footer : null;
  const footer = f
    ? { total: money(f.total), cash: money(f.cash), transfer: money(f.transfer), owed: money(f.owed) }
    : null;
  const summed = round2(rows.reduce((s, r) => s + (r.total || 0), 0));
  return {
    pageDate: normalizePageDate(raw?.pageDate),
    rows,
    footer,
    // เทียบยอดรวมท้ายหน้าที่ร้านเขียน กับผลบวกแถวที่อ่านได้ — ไม่ตรง = มีแถวที่อ่านผิด/ตกหล่น
    footerCheck: footer && footer.total != null
      ? { written: footer.total, summed, match: Math.abs(footer.total - summed) <= 0.5 }
      : null,
  };
}

async function defaultExtract(buffer, mimeType, hooks = {}) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey });
  const model = process.env.VISION_MODEL || 'claude-sonnet-5-5';
  const res = await client.messages.create({
    model,
    max_tokens: 4096,
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mimeType, data: buffer.toString('base64') } },
          { type: 'text', text: `วันนี้คือ ${todayISO()} อ่านหน้าสมุดนี้แล้วตอบเป็น JSON ตามรูปแบบที่กำหนด` },
        ],
      },
    ],
  });
  try {
    hooks.onUsage?.({ model, usage: res.usage });
  } catch (err) {
    logger.warn('notebook.on_usage_failed', { message: err?.message });
  }
  return extractJsonObject((res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''));
}

/* คืน { page } หรือ { error } — ไม่ throw: error = 'unsupported' | 'too_big' | 'unavailable' | 'unreadable' */
export async function readNotebookPage(buffer, mimeType, deps = {}) {
  if (!READABLE_TYPES.includes(mimeType)) return { error: 'unsupported' };
  const extract = deps.extract || defaultExtract;
  const prepare = deps.prepareForVision || prepareForVision;
  try {
    const ready = await prepare(buffer, mimeType);
    if (!ready) return { error: 'too_big' };
    const raw = await extract(ready.buffer, ready.mimeType, { onUsage: deps.onUsage });
    if (!raw) return { error: 'unavailable' };
    return { page: normalizeNotebookPage(raw) };
  } catch (err) {
    logger.warn('notebook.read_failed', { message: err?.message });
    return { error: 'unreadable' };
  }
}
