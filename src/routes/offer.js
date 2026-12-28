import express from 'express';
import { escapeHtml } from '../utils/html.js';
import { getOfferByToken } from '../services/offerService.js';
import { getShopProfile } from '../services/shopService.js';
import { formatBaht, round2 } from '../utils/currency.js';
import { formatThaiDate } from '../utils/dates.js';
import { SHEET_CANVAS_JS, SHEET_SHOT_JS, SHEET_SHOT_CSS } from './sheetCanvas.js';
import { logger } from '../services/logger.js';

/* เอกสารเสนอราคาเบื้องต้นที่ลูกค้าเปิดได้ด้วยลิงก์ /o/<token> (ร้านขอ 24 ธ.ค. 69)
 * โทเคนคือสิทธิ์ — ถือลิงก์ = อ่านใบนั้นใบเดียว · หน้านี้อ่านเฉพาะคอลัมน์ฝั่งลูกค้า
 * (ไม่มีต้นทุน/กำไรในข้อมูลที่หน้านี้ได้รับเลย — ไม่ใช่มีแล้วซ่อน)
 * ปริ้น A4/A5 จากหน้าจริง · บันทึกเป็นรูปวาดบน canvas เองแบบเดียวกับใบเสร็จ */

const jsonScript = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export function validUntil(offer = {}) {
  const days = Number(offer.valid_days) || 0;
  if (!days || !offer.issue_date) return null;
  const d = new Date(`${offer.issue_date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function offerData(offer, shop = {}) {
  const until = validUntil(offer);
  // ร้านเลือกชื่อหัวใบเองได้ (24 ธ.ค. 69): ตั้งชื่อเองแล้ว ใช้เฉพาะชื่อ+บรรทัดติดต่อที่พิมพ์ใบนี้
  // ไม่เอาที่อยู่/เบอร์/เลขภาษีของร้านหลักมาปน (คนละชื่อร้านอาจคนละข้อมูล)
  const own = Boolean(offer.shop_name);
  return {
    shop: own
      ? { name: offer.shop_name, phone: null, address: offer.shop_contact || null, taxId: null, footer: null }
      : {
          name: shop.shop_name || null,
          phone: shop.phone || null,
          address: shop.address || null,
          taxId: shop.tax_id || null,
          footer: shop.footer_note || null,
        },
    customer: offer.customer_name || null,
    subject: offer.subject || null,
    date: formatThaiDate(offer.issue_date),
    until: until ? formatThaiDate(until) : null,
    items: (offer.items || []).map((it) => ({
      name: String(it.name || ''),
      qty: Number(it.qty) || 1,
      unit: it.unit || '',
      price: Number(it.price) || 0,
      amount: Number(it.amount) || 0,
    })),
    subtotal: round2((offer.items || []).reduce((s, it) => s + (Number(it.amount) || 0), 0)),
    discount: Number(offer.discount) || 0,
    total: Number(offer.total) || 0,
    note: offer.note || null,
  };
}

const OFFER_IMAGE_JS = String.raw`
(function () {
  var d;
  try { d = JSON.parse(document.getElementById('offer-data').textContent); } catch (e) { return; }
  var W = 680, S = 2, M = 28;
  var font = MJSheet.font, wrap = MJSheet.wrap, textRight = MJSheet.textRight, roundRect = MJSheet.roundRect;
  var baht = function (n) { return Number(n).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); };
  var X_QTY = W - M - 250, X_PRICE = W - M - 120, X_AMT = W - M;

  function paint(ctx, go) {
    var y = 34;
    function t(txt, x, size, weight, color, maxW) {
      font(ctx, weight, size);
      var lines = maxW ? wrap(ctx, txt, maxW) : [txt];
      for (var i = 0; i < lines.length; i++) {
        if (go) { ctx.fillStyle = color; ctx.fillText(lines[i], x, y); }
        if (i < lines.length - 1) y += size * 1.45;
      }
    }
    if (d.shop.name) { t(d.shop.name, M, 24, '700', '#5b21b6', W - 2 * M); y += 26; }
    var info = [d.shop.address, d.shop.phone ? 'โทร ' + d.shop.phone : '', d.shop.taxId ? 'เลขผู้เสียภาษี ' + d.shop.taxId : ''].filter(Boolean).join(' · ');
    if (info) { t(info, M, 13, '400', '#555', W - 2 * M); y += 20; }
    if (go) { ctx.fillStyle = '#ececf0'; ctx.fillRect(M, y - 4, W - 2 * M, 2); }
    y += 30;
    t('เสนอราคาเบื้องต้น', M, 30, '700', '#7c3aed');
    if (go) { font(ctx, '400', 14); ctx.fillStyle = '#555'; textRight(ctx, 'วันที่ ' + d.date, W - M, y); }
    y += 26;
    if (d.customer) { t('เรียน ' + d.customer, M, 16, '700', '#1f2937', W - 2 * M); y += 24; }
    if (d.subject) { t('เรื่อง ' + d.subject, M, 15, '400', '#1f2937', W - 2 * M); y += 24; }
    if (d.until) { t('ราคานี้ใช้ได้ถึง ' + d.until, M, 13, '400', '#8e8e93'); y += 22; }
    y += 6;
    if (go) { roundRect(ctx, M, y - 18, W - 2 * M, 30, 8, '#ede9fe'); }
    if (go) {
      font(ctx, '700', 13); ctx.fillStyle = '#5b21b6';
      ctx.fillText('รายการ', M + 10, y + 2);
      textRight(ctx, 'จำนวน', X_QTY + 40, y + 2); textRight(ctx, 'ราคา/หน่วย', X_PRICE + 4, y + 2); textRight(ctx, 'รวม', X_AMT - 10, y + 2);
    }
    y += 34;
    for (var i = 0; i < d.items.length; i++) {
      var it = d.items[i];
      font(ctx, '400', 15);
      var lines = wrap(ctx, (i + 1) + '. ' + it.name, X_QTY - M - 34);
      var h = Math.max(lines.length * 22, 24);
      if (go) {
        ctx.fillStyle = '#1f2937';
        for (var k = 0; k < lines.length; k++) ctx.fillText(lines[k], M + 10, y + k * 22);
        font(ctx, '400', 14);
        textRight(ctx, baht(it.qty) + (it.unit ? ' ' + it.unit : ''), X_QTY + 40, y);
        textRight(ctx, baht(it.price), X_PRICE + 4, y);
        font(ctx, '700', 15); textRight(ctx, baht(it.amount), X_AMT - 10, y);
        ctx.fillStyle = '#ececf0'; ctx.fillRect(M, y + h - 12, W - 2 * M, 1);
      }
      y += h + 8;
    }
    y += 6;
    if (d.discount > 0) {
      if (go) { font(ctx, '400', 14); ctx.fillStyle = '#555'; ctx.fillText('รวมเป็นเงิน', X_QTY - 20, y); textRight(ctx, baht(d.subtotal), X_AMT - 10, y); }
      y += 24;
      if (go) { font(ctx, '400', 14); ctx.fillStyle = '#e5484d'; ctx.fillText('ส่วนลด', X_QTY - 20, y); textRight(ctx, '-' + baht(d.discount), X_AMT - 10, y); }
      y += 28;
    }
    if (go) { roundRect(ctx, X_QTY - 34, y - 22, W - M - X_QTY + 34, 40, 10, '#7c3aed'); font(ctx, '700', 18); ctx.fillStyle = '#fff'; ctx.fillText('ยอดรวมสุทธิ', X_QTY - 20, y + 4); textRight(ctx, '฿' + baht(d.total), X_AMT - 12, y + 4); }
    y += 46;
    if (d.note) { t('หมายเหตุ: ' + d.note, M, 13, '400', '#555', W - 2 * M); y += 26; }
    t('เอกสารนี้เป็นการเสนอราคาเบื้องต้นเท่านั้น ไม่ใช่ใบเสนอราคาฉบับจริง — ทางร้านจะจัดทำใบเสนอราคาฉบับจริงให้อีกครั้งก่อนเริ่มงาน', M, 13, '700', '#B3402F', W - 2 * M); y += 30;
    if (d.shop.footer) { t(d.shop.footer, M, 13, '400', '#8e8e93', W - 2 * M); y += 24; }
    return y + 10;
  }

  function draw() {
    var probe = document.createElement('canvas').getContext('2d');
    var h = Math.ceil(paint(probe, false));
    var c = document.createElement('canvas');
    c.width = W * S; c.height = h * S;
    var ctx = c.getContext('2d');
    ctx.scale(S, S);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, h);
    paint(ctx, true);
    return c.toDataURL('image/png');
  }
  MJShot.mount({ draw: draw, button: 'make', title: 'เสนอราคาเบื้องต้น' });

  function printAs(size) {
    document.getElementById('pg').textContent = '@page{size:' + size + ';margin:10mm}@media print{.doc{zoom:' + (size === 'A5' ? '1' : '1.3') + '}}';
    document.body.classList.toggle('a5', size === 'A5');
    window.print();
  }
  document.getElementById('p-a4').onclick = function () { printAs('A4'); };
  document.getElementById('p-a5').onclick = function () { printAs('A5'); };
})();
`;

export function renderOfferHtml(offer, shop = {}) {
  const d = offerData(offer, shop);
  const rows = d.items
    .map(
      (it, i) => `<tr><td class="n">${i + 1}</td><td>${escapeHtml(it.name)}</td>
        <td class="r">${escapeHtml(numFmt(it.qty))}${it.unit ? ' ' + escapeHtml(it.unit) : ''}</td>
        <td class="r">${escapeHtml(numFmt(it.price))}</td><td class="r b">${escapeHtml(numFmt(it.amount))}</td></tr>`
    )
    .join('');
  const letter = [d.shop.address, d.shop.phone ? `โทร ${d.shop.phone}` : '', d.shop.taxId ? `เลขผู้เสียภาษี ${d.shop.taxId}` : '']
    .filter(Boolean)
    .join(' · ');
  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>เสนอราคาเบื้องต้น${d.customer ? ' ' + escapeHtml(d.customer) : ''}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Thai:wght@400;500;700&display=swap" rel="stylesheet" />
<style id="pg">@page{size:A4;margin:12mm}</style>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#f7f4ff;color:#1f2937;font-family:'Noto Sans Thai',-apple-system,sans-serif;font-size:15px;line-height:1.55;padding:18px}
  .doc{max-width:720px;margin:0 auto;background:#fff;border-radius:18px;padding:26px;box-shadow:0 3px 18px rgba(91,33,182,.09)}
  .shop{border-bottom:2px solid #ececf0;padding-bottom:10px;margin-bottom:14px}
  .shop b{display:block;font-size:22px;color:#5b21b6}
  .shop small{color:#555}
  .head{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap}
  h1{margin:0;font-size:28px;color:#7c3aed}
  .meta{color:#555;font-size:14px}
  .to{margin:10px 0 4px;font-size:16px}
  table{width:100%;border-collapse:collapse;margin-top:12px}
  th{background:#ede9fe;color:#5b21b6;font-size:13px;padding:7px 8px;text-align:left}
  td{padding:8px;border-bottom:1px solid #ececf0;vertical-align:top}
  .r{text-align:right;white-space:nowrap}.n{width:30px;color:#8e8e93}.b{font-weight:700}
  .tot{margin:12px 0 0 auto;max-width:300px}
  .tot div{display:flex;justify-content:space-between;padding:3px 0;color:#555}
  .tot .grand{background:#7c3aed;color:#fff;border-radius:10px;padding:9px 12px;font-weight:700;font-size:18px;margin-top:6px}
  .note{margin-top:14px;color:#555;font-size:14px;white-space:pre-wrap}
  .prelim{margin-top:16px;padding:10px 12px;border:1.5px dashed #B3402F;border-radius:10px;color:#B3402F;font-weight:700;font-size:13.5px}
  .print{max-width:720px;margin:16px auto 0;display:flex;gap:8px;flex-wrap:wrap}
  .print button{flex:1;min-width:130px;padding:13px;border:0;border-radius:12px;font:inherit;font-weight:700;font-size:15px;background:#fff;color:#1f2937;box-shadow:0 1px 6px rgba(0,0,0,.08)}
  .print #make{background:#7c3aed;color:#fff}
  @media print{body{background:#fff;padding:0}.doc{box-shadow:none;border-radius:0;max-width:none;padding:0}.print,.shot{display:none}}
  body.a5 .doc{font-size:12px}
  ${SHEET_SHOT_CSS}
</style>
</head>
<body>
  <div class="doc">
    ${d.shop.name || letter ? `<div class="shop">${d.shop.name ? `<b>${escapeHtml(d.shop.name)}</b>` : ''}${letter ? `<small>${escapeHtml(letter)}</small>` : ''}</div>` : ''}
    <div class="head"><h1>เสนอราคาเบื้องต้น</h1><span class="meta">วันที่ ${escapeHtml(d.date)}</span></div>
    ${d.customer ? `<div class="to"><b>เรียน</b> ${escapeHtml(d.customer)}</div>` : ''}
    ${d.subject ? `<div><b>เรื่อง</b> ${escapeHtml(d.subject)}</div>` : ''}
    ${d.until ? `<div class="meta">ราคานี้ใช้ได้ถึง ${escapeHtml(d.until)}</div>` : ''}
    <table>
      <thead><tr><th>#</th><th>รายการ</th><th class="r">จำนวน</th><th class="r">ราคา/หน่วย</th><th class="r">รวม (บาท)</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="tot">
      ${d.discount > 0 ? `<div><span>รวมเป็นเงิน</span><span>${escapeHtml(formatBaht(d.subtotal))}</span></div><div><span>ส่วนลด</span><span>-${escapeHtml(formatBaht(d.discount))}</span></div>` : ''}
      <div class="grand"><span>ยอดรวมสุทธิ</span><span>${escapeHtml(formatBaht(d.total))}</span></div>
    </div>
    ${d.note ? `<div class="note">หมายเหตุ: ${escapeHtml(d.note)}</div>` : ''}
    ${d.shop.footer ? `<div class="note">${escapeHtml(d.shop.footer)}</div>` : ''}
    <div class="prelim">เอกสารนี้เป็นการเสนอราคาเบื้องต้นเท่านั้น ไม่ใช่ใบเสนอราคาฉบับจริง — ทางร้านจะจัดทำใบเสนอราคาฉบับจริงให้อีกครั้งก่อนเริ่มงาน</div>
  </div>
  <div class="print">
    <button type="button" id="make">💾 บันทึกเป็นรูป</button>
    <button type="button" id="p-a4">🖨 ปริ้น A4</button>
    <button type="button" id="p-a5">🖨 ปริ้น A5</button>
  </div>
  <div class="shot" id="shot" hidden>
    <div class="wrap">
      <div class="frame" id="shot-frame"><img id="shot-img" alt="เสนอราคาเบื้องต้น" /></div>
      <div class="bar">
        <p id="shot-hint">แตะรูปเพื่อขยาย · แตะค้างไว้เพื่อ “บันทึกรูปภาพ” แล้วส่งให้ลูกค้าในไลน์ได้เลยค่ะ 💜</p>
        <div class="row">
          <button type="button" id="shot-share">📤 ส่ง / บันทึกรูป</button>
          <a id="shot-dl" hidden download="เสนอราคาเบื้องต้น.png">⬇️ บันทึกลงเครื่อง</a>
          <button type="button" id="shot-close">ปิด</button>
        </div>
      </div>
    </div>
  </div>
<script id="offer-data" type="application/json">${jsonScript(d)}</script>
<script>${SHEET_CANVAS_JS}</script>
<script>${SHEET_SHOT_JS}</script>
<script>${OFFER_IMAGE_JS}</script>
</body>
</html>`;
}

const numFmt = (n) => Number(n).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

const router = express.Router();

router.get('/:token', async (req, res) => {
  try {
    const offer = await getOfferByToken(req.params.token);
    if (!offer) {
      return res.status(404).type('html').send('<!doctype html><meta charset="utf-8"><p>ไม่พบใบเสนอราคานี้ค่ะ</p>');
    }
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.set('Cache-Control', 'no-store');
    const shop = await getShopProfile(offer.user_id);
    res.type('html').send(renderOfferHtml(offer, shop));
  } catch (err) {
    logger.error('offer.render_failed', { message: err?.message });
    res.status(500).type('html').send('<!doctype html><meta charset="utf-8"><p>เปิดใบเสนอราคาไม่สำเร็จค่ะ</p>');
  }
});

export default router;
