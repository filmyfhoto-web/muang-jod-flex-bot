// การ์ด "คิดเงินด่วน" แทนการ์ด "หมวดงาน" (ช่องขวาล่างของตาราง 2×2) บนริชเมนู
//
// ร้านสั่ง (30 พ.ย. 69): "เอาปุ่มคิดเงินด่วนไว้แทนหมวดงานค่ะ" — หมวดงานยังเรียก
// ได้ด้วยการพิมพ์ "หมวดงาน/เลือกหมวด" ในแชต (menuCommands เดิม) แค่สละที่บนเมนู
//
// วางทับภาพเมนูที่ร้านทำ (assets/rich-menu.jpg) เฉพาะการ์ดเดียว ไม่แตะส่วนอื่น
// ขอบการ์ดเดิมวัดจากพิกเซลจริง: x 1879–2407, y 526–990 (มุมโค้ง ~45px)
// การ์ดใหม่ใหญ่กว่าเดิมข้างละ 6px เพื่อกลบขอบเบลอของการ์ดเก่าให้มิด
// พื้นที่กดอยู่ใน scripts/create-rich-menu.js (BUTTONS: คิดเงินด่วน)
//
//   node scripts/add-price-tile.mjs   (รันซ้ำ = วางทับที่เดิม) · ภาพรวมต้องไม่เกิน 1 MB
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import sharp from 'sharp';

const { chromium } = createRequire(import.meta.url)('playwright');

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// ขอบจริงของการ์ดเดิม + ระยะกลบ 6px
const CARD = { x: 1879, y: 526, w: 2407 - 1879, h: 990 - 526 };
const PADC = 6;
const TILE = { x: CARD.x - PADC, y: CARD.y - PADC, w: CARD.w + PADC * 2, h: CARD.h + PADC * 2 };

const b64 = (p) => readFileSync(ROOT + p).toString('base64');
const th700 = b64('adobe/nesting-cut/assets/fonts/noto-sans-thai-looped-thai-700-normal.woff2');

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:'T';src:url(data:font/woff2;base64,${th700}) format('woff2');font-weight:700}
html,body{margin:0;background:transparent}
body{width:${TILE.w}px;height:${TILE.h}px;position:relative;font-family:'T',sans-serif}
/* สไตล์เดียวกับการ์ดพี่น้องในตาราง 2×2: มินต์ #D9F3E1 มุมโค้ง ป้ายหนาสีกรมล่างการ์ด */
.card{position:absolute;inset:0;border-radius:48px;background:#D9F3E1;overflow:hidden}
.ic{position:absolute;left:50%;top:37%;transform:translate(-50%,-50%)}
.t{position:absolute;left:0;right:0;top:71%;text-align:center;font-weight:700;font-size:62px;color:#123A6B;line-height:1}
</style></head><body>
<div class="card">
  <div class="ic"><svg width="190" height="190" viewBox="0 0 100 100">
    <rect x="18" y="8" width="64" height="84" rx="12" fill="#2A4E80"/>
    <rect x="26" y="16" width="48" height="20" rx="5" fill="#EAF3FF"/>
    <text x="70" y="32" text-anchor="end" font-size="14" font-weight="700" fill="#2A4E80" font-family="sans-serif">฿</text>
    <g fill="#F6B73C">
      <circle cx="34" cy="50" r="6.5"/><circle cx="50" cy="50" r="6.5"/><circle cx="66" cy="50" r="6.5"/>
      <circle cx="34" cy="66" r="6.5"/><circle cx="50" cy="66" r="6.5"/>
      <circle cx="34" cy="82" r="6.5"/><circle cx="50" cy="82" r="6.5"/>
    </g>
    <rect x="60" y="60" width="13" height="28" rx="6" fill="#59B88C"/>
  </svg></div>
  <div class="t">คิดเงินด่วน</div>
</div>
</body></html>`;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const page = await browser.newPage({ viewport: { width: TILE.w, height: TILE.h } });
await page.setContent(html, { waitUntil: 'load' });
await page.waitForTimeout(250); // ให้ฟอนต์ไทยเข้าที่ก่อนถ่าย
const tile = await page.screenshot({ omitBackground: true });
await browser.close();

const base = ROOT + 'assets/rich-menu.jpg';
let quality = 86;
let out;
do {
  out = await sharp(base)
    .composite([{ input: tile, left: TILE.x, top: TILE.y }])
    .jpeg({ quality, mozjpeg: true })
    .toBuffer();
  quality -= 4;
} while (out.length > 1_000_000 && quality > 40);

writeFileSync(base, out);
console.log(`เขียน assets/rich-menu.jpg แล้ว (${Math.round(out.length / 1024)} KB, quality ${quality + 4})`);
