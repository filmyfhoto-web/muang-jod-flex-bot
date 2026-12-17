/* สรุปรายร้านของใบ 2 ฝั่ง (ร้านขอ 17 ธ.ค. 69: "มีใบ 2 ฝั่ง จากร้านดีเยี่ยมโฟโต้ อีกฝั่งจากร้านนัฐภรณ์
 * เราไปจ้างเขา และเขาก็มาจ้างเรา — รวมเงินที่ต้องจ่ายเขา และรวมเงินที่เขาต้องจ่ายเรา")
 *
 * โมดูลบริสุทธิ์ (ไม่แตะ DOM/เครือข่าย) — หน้า /app/quote โหลดด้วย import() และเทสต์ import ตรง ๆ
 * ตัวเลขทุกตัวมาจาก total ของใบที่เซิร์ฟเวอร์คิดไว้แล้ว (จำนวน×ราคา) ที่นี่แค่รวมต่อร้าน:
 *   payThem   = รวมใบ "ราคาจากร้านเขา" (theirs) ที่ยังไม่เคลียร์ → เราต้องจ่ายเขา
 *   theyPayUs = รวมใบ "ราคาจากร้านนัฐภรณ์" (ours) ที่ยังไม่เคลียร์ → เขาต้องจ่ายเรา
 *   net       = theyPayUs − payThem  (บวก = เขาต้องจ่ายเรา · ลบ = เราต้องจ่ายเขา)
 * ใบที่ติด settledAt (เคลียร์/จ่ายกันแล้ว) ไม่นับเป็นยอดคงเหลือ แต่เก็บยอดไว้ใน settled* ให้ดูได้ */

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// ชื่อร้านเดียวกันต่างช่องว่าง/ตัวพิมพ์ ต้องรวมเป็นร้านเดียว ("ร้านดีเยี่ยมโฟโต้ " = "ร้านดีเยี่ยมโฟโต้")
export const shopKey = (name) => String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();

export function summarizeShops(quotes) {
  const shops = new Map();
  for (const q of Array.isArray(quotes) ? quotes : []) {
    if (q?.archivedAt) continue; // ใบที่เก็บเข้าประวัติไม่นับในยอดปัจจุบัน
    const key = shopKey(q.partnerName);
    let s = shops.get(key);
    if (!s) {
      s = {
        key,
        name: String(q.partnerName || '').trim().replace(/\s+/g, ' ') || 'ไม่ระบุร้าน',
        payThem: 0, theyPayUs: 0, settledPayThem: 0, settledTheyPayUs: 0,
        theirsCount: 0, oursCount: 0, unpriced: 0,
      };
      shops.set(key, s);
    }
    const ours = q.direction === 'ours';
    if (ours) s.oursCount += 1; else s.theirsCount += 1;
    if (q.total == null) { s.unpriced += 1; continue; } // ยังไม่มียอด (คู่ค้ายังไม่กรอก) — นับเป็นใบรอราคา
    const t = Number(q.total) || 0;
    if (q.settledAt) {
      if (ours) s.settledTheyPayUs += t; else s.settledPayThem += t;
    } else if (ours) s.theyPayUs += t;
    else s.payThem += t;
  }
  const rows = [...shops.values()].map((s) => ({
    ...s,
    payThem: r2(s.payThem),
    theyPayUs: r2(s.theyPayUs),
    settledPayThem: r2(s.settledPayThem),
    settledTheyPayUs: r2(s.settledTheyPayUs),
    net: r2(s.theyPayUs - s.payThem),
  }));
  rows.sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || a.name.localeCompare(b.name, 'th'));
  const total = rows.reduce((t, s) => ({ payThem: t.payThem + s.payThem, theyPayUs: t.theyPayUs + s.theyPayUs }), { payThem: 0, theyPayUs: 0 });
  return {
    rows,
    total: { payThem: r2(total.payThem), theyPayUs: r2(total.theyPayUs), net: r2(total.theyPayUs - total.payThem) },
  };
}

// ข้อความยอดคงเหลือภาษาร้าน: "เขาต้องจ่ายเรา ฿X" / "เราต้องจ่ายเขา ฿X" / "เคลียร์กันแล้ว"
export function netText(net, fmt = (n) => String(n)) {
  const n = r2(net);
  if (n > 0) return `เขาต้องจ่ายเรา ฿${fmt(n)}`;
  if (n < 0) return `เราต้องจ่ายเขา ฿${fmt(Math.abs(n))}`;
  return 'ไม่มียอดคงเหลือ';
}
