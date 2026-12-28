// Format a number as Thai Baht, e.g. 1250 -> "฿1,250"
export function formatBaht(amount) {
  const n = Number(amount) || 0;
  const formatted = n.toLocaleString('th-TH', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `฿${formatted}`;
}

// Parse a price token like "150", "1,250", "150บาท" into a number.
export function parsePrice(text) {
  if (text == null) return 0;
  const cleaned = String(text).replace(/[^0-9.]/g, '');
  const value = parseFloat(cleaned);
  return Number.isFinite(value) ? value : 0;
}

// Round to 2 decimals to avoid floating point noise.
export function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

// A plain number with no trailing zeros: 4.80 -> "4.8", 160 -> "160".
// Used where a quantity sits inside a sentence ("4.8 ตร.ม. × 165").
export function numText(n) {
  return String(round2(n));
}

// ยอดเงินเป็นตัวอักษรไทย: 537 → "ห้าร้อยสามสิบเจ็ดบาทถ้วน" · 1250.5 → "...บาทห้าสิบสตางค์"
const TH_DIGIT = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const TH_UNIT = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
function thaiBelowMillion(n) {
  const s = String(n);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const d = Number(s[i]);
    const pos = s.length - i - 1;
    if (d === 0) continue;
    if (pos === 0 && d === 1 && s.length > 1) out += 'เอ็ด';
    else if (pos === 1 && d === 2) out += 'ยี่สิบ';
    else if (pos === 1 && d === 1) out += 'สิบ';
    else out += TH_DIGIT[d] + TH_UNIT[pos];
  }
  return out;
}
function thaiInt(n) {
  if (n === 0) return 'ศูนย์';
  const million = Math.floor(n / 1_000_000);
  const rest = n % 1_000_000;
  return (million ? thaiInt(million) + 'ล้าน' : '') + (rest ? thaiBelowMillion(rest) : '');
}
export function bahtText(amount) {
  const v = Math.round(Math.abs(Number(amount) || 0) * 100);
  const baht = Math.floor(v / 100);
  const satang = v % 100;
  return thaiInt(baht) + 'บาท' + (satang ? thaiBelowMillion(satang) + 'สตางค์' : 'ถ้วน');
}
