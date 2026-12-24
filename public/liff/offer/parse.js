/* แปลงข้อความราคาที่ก็อปมาจากที่อื่น (ไลน์/เว็บ/Excel) เป็นรายการ — ฟังก์ชันล้วน ไม่แตะหน้าเว็บ
 * (ร้านขอ 24 ธ.ค. 69: "ที่ฉันหาราคาจากที่อื่นแล้วมาก็อปวางเปลี่ยนตัวเลขได้")
 *
 * ผลลัพธ์เป็น "ร่าง" ให้ร้านแก้ต่อในตารางเสมอ ไม่เคยเข้าใบเองเงียบ ๆ:
 *   [{ name, qty, unit, cost }]  cost = ราคาต่อหน่วยตามที่เห็นในข้อความ (null = ไม่มีตัวเลข)
 * กติกา: ตัวเลขท้ายบรรทัดคือราคาต่อหน่วย · "A x B = C" คือ จำนวน A ราคา B รวม C ·
 * "รวม C" ในบรรทัดคือยอดรวมของรายการนั้น (หารจำนวนให้) · ขนาด 60x90 ไม่ถูกนับเป็นราคา */

const UNITS = ['ผืน', 'อัน', 'ใบ', 'ชิ้น', 'แผ่น', 'ป้าย', 'ชุด', 'เล่ม', 'ตัว', 'เส้น', 'ม้วน', 'กล่อง', 'แพ็ค', 'แพค', 'ห่อ', 'คู่', 'ดวง', 'ด้าม', 'ถุง', 'ตร.ม.', 'เมตร', 'ม.', 'ชุด', 'หน้า', 'ครั้ง', 'ลูก', 'บาน', 'ต้น', 'ใบละ'];
const SKIP = /^(รวมทั้งสิ้น|รวมทั้งหมด|ยอดรวม|ยอดสุทธิ|รวมเป็นเงิน|รวม\b|ส่วนลด|vat|ภาษี|total|subtotal|grand|ขอบคุณ|สนใจ|ติดต่อ|โทร|เบอร์|line|id|ราคา\s*(?:ดังนี้|ตามนี้)?\s*:?$)/i;

const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
const toArabic = (s) => s.replace(/[๐-๙]/g, (d) => String(THAI_DIGITS.indexOf(d)));
const clean = (s) => toArabic(String(s ?? '')).replace(/(\d),(?=\d{3}(?!\d))/g, '$1');
const num = (s) => {
  const n = Number(String(s).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
const unitRe = UNITS.map((u) => u.replace(/\./g, '\\.')).join('|');

function parseTabLine(cells) {
  const nums = [];
  const words = [];
  for (const c of cells) {
    const t = c.trim().replace(/[฿,]|บาท/g, '').trim();
    if (!t) continue;
    if (/^\d+(\.\d+)?$/.test(t)) nums.push(Number(t));
    else words.push(c.trim());
  }
  if (!words.length) return null;
  const name = words.join(' ');
  if (nums.length >= 3) return { name, qty: nums[0], unit: '', cost: nums[1] };
  if (nums.length === 2) return { name, qty: nums[0], unit: '', cost: nums[1] };
  if (nums.length === 1) return { name, qty: 1, unit: '', cost: nums[0] };
  return { name, qty: 1, unit: '', cost: null };
}

export function parseOfferLine(raw) {
  if (/\t/.test(raw)) {
    const r = parseTabLine(clean(raw).split('\t'));
    return r && !SKIP.test(r.name) ? r : null;
  }
  let s = clean(raw).trim();
  if (!s) return null;
  // ตัดหัวข้อลำดับ ("1." "2)" "-" "•") — เลขนำหน้าที่ไม่มีจุด/วงเล็บอาจเป็นจำนวน จึงไม่ตัด
  s = s.replace(/^\s*(?:[-–—•·●▪✅✔☑*]+\s*|\(?\d{1,2}[.)]\s+)/u, '').trim();
  if (!s || SKIP.test(s)) return null;

  let qty = 1;
  let unit = '';
  let cost = null;

  // A x B = C : จำนวน × ราคาต่อหน่วย = รวม
  const eq = new RegExp(`^(.*?)(\\d+(?:\\.\\d+)?)\\s*(${unitRe})?\\s*(?:x|X|×|\\*|คูณ)\\s*(\\d+(?:\\.\\d+)?)\\s*=\\s*(\\d+(?:\\.\\d+)?)\\s*(?:บาท|฿|บ\\.?|\\.-|-)?\\s*$`).exec(s);
  if (eq) {
    const [, head, a, u, b, c] = eq;
    unit = (u || '').replace(/^ใบละ$/, 'ใบ');
    const A = Number(a), B = Number(b), C = Number(c);
    if (Math.abs(A * B - C) <= 0.5) {
      qty = A;
      cost = B;
    } else {
      qty = A;
      cost = A ? C / A : B;
    }
    return { name: tidy(head) || tidy(s), qty, unit, cost };
  }

  // "รวม C" ในบรรทัด = ยอดรวมของรายการ → หารจำนวนเป็นราคาต่อหน่วยทีหลัง
  let isTotal = false;
  let body = s;
  const tot = /(.*?)(?:รวม|เป็นเงิน|total)\s*:?\s*(\d+(?:\.\d+)?)\s*(?:บาท|฿|บ\.?|\.-|-)?\s*$/i.exec(body);
  if (tot) {
    body = `${tot[1]} ${tot[2]}`;
    isTotal = true;
  }

  // ตัวเลขท้ายบรรทัด (฿/บาท/.- ได้) = ราคา · ยกเว้นเป็นส่วนหนึ่งของขนาด 60x90
  const m = /(?:฿\s*)?(\d+(?:\.\d+)?)\s*(?:บาท|฿|บ\.?|\.-|-)?\s*(?:\/\s*[^\s\d]+)?\s*$/.exec(body);
  if (m && Number(m[1]) > 0) {
    const before = body.slice(0, m.index);
    const isDimension = /\d\s*(?:x|X|×|\*)\s*$/.test(before);
    if (!isDimension) {
      cost = Number(m[1]);
      body = before;
    }
  }

  // จำนวน + หน่วย ในชื่อ ("3 ผืน", "10ชิ้น") — เอาออกจากชื่อ
  const q = new RegExp(`(?:^|\\s)(\\d+(?:\\.\\d+)?)\\s*(${unitRe})(?![\\u0E00-\\u0E7F])`).exec(body);
  if (q && !/[xX×*]\s*$/.test(body.slice(0, q.index))) {
    qty = Number(q[1]) || 1;
    unit = q[2].replace(/^ใบละ$/, 'ใบ');
    body = `${body.slice(0, q.index)} ${body.slice(q.index + q[0].length)}`;
  }
  if (isTotal && cost != null && qty > 0) cost = Math.round((cost / qty) * 100) / 100;

  const name = tidy(body);
  if (!name) return null;
  return { name, qty, unit, cost };
}

function tidy(s) {
  return String(s ?? '').replace(/[:：\-–—=]+\s*$/u, '').replace(/\s{2,}/g, ' ').trim();
}

export function parseOfferText(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((l) => parseOfferLine(l))
    .filter(Boolean)
    .slice(0, 60);
}

/* ราคาขาย = ต้นทุน + % กำไร แล้วปัดขึ้นตามที่เลือก ('none' | '5' | '10') — ค่าแสดงผลฝั่งหน้าเว็บเท่านั้น
 * ยอดที่ลงใบจริงเซิร์ฟเวอร์คิดใหม่จากราคาขายที่ส่งไป */
export function sellFromCost(cost, markupPct, round = 'none') {
  if (cost == null || !Number.isFinite(Number(cost))) return null;
  const raw = Number(cost) * (1 + (Number(markupPct) || 0) / 100);
  const step = round === '5' ? 5 : round === '10' ? 10 : 0;
  const v = step ? Math.ceil(raw / step - 1e-9) * step : Math.round(raw * 100) / 100;
  return v;
}
