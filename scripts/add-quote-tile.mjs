// การ์ด "ขอราคาคู่ค้า" กลางแถวล่างของริชเมนู — วางทับภาพเมนูที่ร้านทำ (assets/rich-menu.jpg) ไม่แตะส่วนอื่น
//
// ร้านสั่ง "เพิ่มในริชเมนูให้หน่อย" (29 พ.ย. 69) หลังได้ฟีเจอร์ลิงก์ขอราคาคู่ค้า —
// ช่วงกลางแถวล่างเดิมเป็นแถบแบรนด์ (ของประดับที่กดได้) โลโก้ม่วงจดให้ยังอยู่ใน
// การ์ดจดงานใหญ่ จึงยกช่วงกลางให้ปุ่มที่ทำงานจริง เรขาคณิตคู่กับการ์ดเกม/ป้าย 3D
// พื้นที่กดอยู่ใน scripts/create-rich-menu.js (QUOTE) · ภาพตัวแทนใน build-rich-menu.mjs วาดการ์ดเดียวกัน
//
//   npm i --no-save playwright sharp   (ถ้ายังไม่มี)
//   node scripts/add-quote-tile.mjs
//
// รันครั้งเดียวกับภาพของร้าน (รันซ้ำ = วางการ์ดทับที่เดิม) · ภาพต้องไม่เกิน 1 MB ตามเพดานของ LINE
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import sharp from 'sharp';

const { chromium } = createRequire(import.meta.url)('playwright');

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const W = 2500;
const H = 1686;
const FOOT_Y = 1418; // ต้องตรงกับ build-rich-menu.mjs / create-rich-menu.js
const FOOT_H = H - FOOT_Y;
const SIGN_W = 840;
const GAME_W = 840;
const QUOTE_W = W - SIGN_W - GAME_W; // 820 — ช่วงกลางระหว่างการ์ดป้ายกับการ์ดเกม

const b64 = (p) => readFileSync(ROOT + p).toString('base64');
const th400 = b64('adobe/nesting-cut/assets/fonts/noto-sans-thai-looped-thai-400-normal.woff2');
const th700 = b64('adobe/nesting-cut/assets/fonts/noto-sans-thai-looped-thai-700-normal.woff2');

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:'T';src:url(data:font/woff2;base64,${th400}) format('woff2');font-weight:400}
@font-face{font-family:'T';src:url(data:font/woff2;base64,${th700}) format('woff2');font-weight:700}
html,body{margin:0;background:transparent}
body{width:${QUOTE_W}px;height:${FOOT_H}px;position:relative;font-family:'T',sans-serif}
/* การ์ดใหญ่กว่าเพื่อนบ้านนิดเดียว: ต้องคลุมตัวหนังสือแบรนด์เดิมในภาพให้มิด
 * (ข้อความกินเกือบเต็มช่วง 820px) — ยังเหลือร่องห่างการ์ดข้างละ ~52px */
.card{position:absolute;left:12px;top:16px;width:${QUOTE_W - 24}px;height:${FOOT_H - 32}px;box-sizing:border-box;
  border-radius:36px;background:linear-gradient(150deg,#6FD0B2 0%,#1E8F6E 100%);
  box-shadow:0 14px 30px rgba(0,0,0,.3);display:flex;align-items:center;justify-content:center;gap:26px;padding:0 30px}
.ic{width:140px;height:140px;border-radius:24px;background:#fff;display:flex;align-items:center;justify-content:center;flex:none}
.ic svg{width:110px;height:110px}
.t{font-weight:700;font-size:60px;color:#fff;line-height:1.1;white-space:nowrap}
.s{font-weight:400;font-size:34px;color:#DFF6ED;margin-top:4px;white-space:nowrap}
.spark{position:absolute;right:26px;top:22px;font-size:40px;color:#C9F7E4}
</style></head><body>
<div class="card">
  <div class="ic"><svg viewBox="0 0 100 100">
    <path d="M14 14h36l36 36-36 36-36-36z" fill="#1E8F6E"/><circle cx="32" cy="32" r="8" fill="#fff"/>
    <text x="56" y="70" text-anchor="middle" font-size="38" font-weight="700" fill="#fff" font-family="sans-serif">฿</text>
  </svg></div>
  <div><div class="t">ขอราคาคู่ค้า</div><div class="s">ส่งลิงก์ให้คู่ค้ากรอกราคา · แตะเปิด</div></div>
  <div class="spark">✦</div>
</div>
</body></html>`;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const page = await browser.newPage({ viewport: { width: QUOTE_W, height: FOOT_H } });
await page.setContent(html, { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(300);
const tile = await page.screenshot({ type: 'png', omitBackground: true });
await browser.close();

const src = ROOT + 'assets/rich-menu.jpg';
const meta = await sharp(src).metadata();
if (meta.width !== W || meta.height !== H) throw new Error(`rich-menu.jpg ต้องเป็น ${W}x${H} (ได้ ${meta.width}x${meta.height})`);
let out = null;
for (const quality of [92, 90, 88, 86, 84]) {
  out = await sharp(src)
    .composite([{ input: tile, left: SIGN_W, top: FOOT_Y }])
    .jpeg({ quality, chromaSubsampling: '4:4:4', mozjpeg: true })
    .toBuffer();
  if (out.length < 1000 * 1024) {
    console.log(`quality ${quality} · ${Math.round(out.length / 1024)} KB`);
    break;
  }
}
if (out.length >= 1000 * 1024) throw new Error('ภาพใหญ่เกิน 1 MB');
writeFileSync(src, out);
console.log('วางการ์ดขอราคาคู่ค้าแล้ว →', src);
