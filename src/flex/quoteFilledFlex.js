import { COLORS } from './theme.js';
import { round2, formatBaht } from '../utils/currency.js';

/* การ์ด "ราคามาแล้ว" เด้งหาร้านตอนคู่ค้ากดส่งใบขอราคา — แทนข้อความตัวหนังสือเดิม
 * (ร้านดูม็อกอัปแล้วสั่ง 2 ธ.ค. 69: "เซฟออกมาเป็นรูปภาพ ทำเป็นการ์ดส่งกลับให้ได้ไหม"
 * → "ขึ้นระบบเลยค่ะ")
 *
 * โทนม่วงตามโลกใบขอราคา (หน้า /q และ /app/quote เป็นม่วงอยู่แล้ว) — ตั้งใจให้ต่าง
 * จากการ์ดงานกรม+ส้มใน theme.js: ร้านเห็นปุ๊บรู้ว่าเรื่องราคาคู่ค้า ไม่ใช่คิวงาน */
const PURPLE = '#7c3aed';
const PURPLE_DARK = '#5b21b6';
const PURPLE_PALE = '#E9E3FA';

export function quoteFilledFlex(quote, url) {
  const items = Array.isArray(quote?.items) ? quote.items : [];
  const priced = items.filter((it) => it.price != null).length;
  const partner = quote?.partner_name || 'ร้านคู่ค้า';
  const totalText = quote?.total == null ? 'ยังไม่ครบทุกแถว' : formatBaht(quote.total);

  const rows = items.slice(0, 5).map((it, i) => ({
    type: 'box',
    layout: 'horizontal',
    spacing: 'md',
    contents: [
      { type: 'text', text: `${i + 1}. ${it.name || 'รายการ'}`, size: 'xs', color: COLORS.sub, flex: 5 },
      {
        type: 'text',
        text: it.price == null ? '—' : formatBaht(round2((Number(it.qty) || 1) * it.price)),
        size: 'xs',
        weight: 'bold',
        color: COLORS.ink,
        align: 'end',
        flex: 3,
      },
    ],
  }));
  if (items.length > 5) {
    rows.push({ type: 'text', text: `…และอีก ${items.length - 5} รายการ (อยู่ในใบเต็ม)`, size: 'xxs', color: COLORS.grey, margin: 'sm' });
  }

  const body = [
    { type: 'text', text: partner, weight: 'bold', size: 'md', color: COLORS.title, wrap: true },
    { type: 'text', text: `รายละเอียดงาน ${items.length} รายการ · ใส่ราคาแล้ว ${priced} รายการ`, size: 'xxs', color: COLORS.grey },
    { type: 'separator', margin: 'md', color: COLORS.line },
    { type: 'box', layout: 'vertical', margin: 'md', spacing: 'xs', contents: rows },
    { type: 'separator', margin: 'md', color: COLORS.line },
    {
      type: 'box',
      layout: 'horizontal',
      margin: 'md',
      contents: [
        { type: 'text', text: 'ยอดรวมสุทธิ', size: 'sm', weight: 'bold', color: COLORS.sub, flex: 4, gravity: 'bottom' },
        { type: 'text', text: totalText, size: 'xl', weight: 'bold', color: PURPLE_DARK, align: 'end', flex: 6 },
      ],
    },
    ...(quote?.manual_total
      ? [{ type: 'text', text: 'คู่ค้ากรอกยอดรวมเอง', size: 'xxs', color: COLORS.grey, align: 'end' }]
      : []),
    ...(quote?.partner_note
      ? [{
          type: 'box',
          layout: 'vertical',
          margin: 'md',
          backgroundColor: '#E7F4EC',
          cornerRadius: '8px',
          paddingAll: '10px',
          contents: [{ type: 'text', text: `📝 หมายเหตุจากคู่ค้า: ${quote.partner_note}`, size: 'xs', color: COLORS.green, wrap: true }],
        }]
      : []),
  ];

  const bubble = {
    type: 'bubble',
    size: 'mega',
    header: {
      type: 'box',
      layout: 'vertical',
      backgroundColor: PURPLE,
      paddingAll: '16px',
      spacing: 'xs',
      contents: [
        { type: 'text', text: '💜 ราคามาแล้วค่ะ — ใบขอราคา', weight: 'bold', size: 'md', color: '#FFFFFF' },
        { type: 'text', text: 'คู่ค้ากรอกเสร็จและกดส่งเข้ามา', size: 'xs', color: PURPLE_PALE },
      ],
    },
    body: { type: 'box', layout: 'vertical', paddingAll: '16px', spacing: 'sm', contents: body },
  };

  // ปุ่มลิงก์ต้องเป็น https เต็ม ๆ เท่านั้น (ไม่มี PUBLIC_BASE_URL = ไม่มีปุ่ม การ์ดยังส่งได้)
  if (/^https:\/\//.test(url || '')) {
    bubble.footer = {
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      paddingAll: '12px',
      contents: [
        { type: 'button', style: 'primary', color: PURPLE, height: 'sm', action: { type: 'uri', label: 'เปิดดูใบเต็ม', uri: url } },
        { type: 'button', style: 'secondary', height: 'sm', action: { type: 'uri', label: '🖼 เซฟเป็นรูป', uri: `${url}?img=1` } },
      ],
    };
  }

  return {
    type: 'flex',
    altText: `🧾 ${partner} ส่งราคามาแล้ว — รวม ${totalText}`,
    contents: bubble,
  };
}
