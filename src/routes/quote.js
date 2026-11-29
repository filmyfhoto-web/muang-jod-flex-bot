import express from 'express';
import { escapeHtml } from '../utils/html.js';
import { getQuoteByToken } from '../services/quoteService.js';
import { getShopProfile } from '../services/shopService.js';
import { logger } from '../services/logger.js';

/* หน้าใบขอราคาสำหรับคู่ค้า ที่ /q/<share_token>
 *
 * ลิงก์คือสิทธิ์ (ปรัชญาเดียวกับใบเสร็จ /r): ใครถือลิงก์เปิด/กรอกใบนั้นได้
 * ใบเดียว ไม่ต้องมีบัญชี ไม่ต้องมี LINE — คู่ค้าเปิดจากมือถือ/คอมได้เลย
 * หน้า noindex เสมอ ลิงก์ที่ส่งต่อกันต้องไม่โผล่ในผลค้นหา
 *
 * ราคาเป็นช่องของคู่ค้า: กรอกราคาต่อหน่วยแล้วระบบคูณจำนวนรวมยอดให้สด ๆ
 * หรือสลับเป็น "กรอกยอดรวมเอง" ก็ได้ (ร้านขอไว้ตรง ๆ) เซิร์ฟเวอร์คิดเลขซ้ำ
 * อีกรอบเสมอตอนบันทึก — เลขบนจอเป็นแค่พรีวิว */

export function createQuotePageRouter(deps = {}) {
  const quoteByToken = deps.getQuoteByToken || getQuoteByToken;
  const shopOf = deps.getShopProfile || getShopProfile;
  const router = express.Router();

function pageHtml(quote, shopName) {
  const data = {
    token: quote.share_token,
    shopName: shopName || null,
    partnerName: quote.partner_name,
    note: quote.note,
    items: Array.isArray(quote.items) ? quote.items : [],
    total: quote.total == null ? null : Number(quote.total),
    manualTotal: Boolean(quote.manual_total),
    partnerNote: quote.partner_note,
    status: quote.status,
    filledAt: quote.filled_at,
  };
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const title = shopName ? `ใบขอราคา — ${shopName}` : 'ใบขอราคา';
  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="robots" content="noindex, nofollow" />
<meta name="theme-color" content="#f4f1fa" />
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light; --purple: #7c3aed; --dark: #5b21b6; --soft: #ede9fe;
    --ink: #1f2937; --sub: #6b7280; --line: #e5e7eb; --bg: #f4f1fa; --green: #22a06b; --red: #e5484d; }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  [hidden] { display: none !important; }
  html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
  body { margin: 0; background: var(--bg); color: var(--ink); font-size: 16px; line-height: 1.55;
    font-family: -apple-system, 'SF Pro Text', 'Thonburi', BlinkMacSystemFont, 'Noto Sans Thai', 'Sarabun', 'Segoe UI', sans-serif;
    padding-bottom: 40px; overflow-x: clip; }
  main { max-width: 480px; margin: 0 auto; padding: 0 14px; }
  .head { background: var(--purple); color: #fff; padding: 18px 14px 16px; }
  .head .in { max-width: 480px; margin: 0 auto; }
  .head h1 { margin: 0 0 2px; font-size: 20px; }
  .head p { margin: 0; font-size: 13.5px; opacity: .9; }
  .card { background: #fff; border: 1px solid var(--line); border-radius: 14px; padding: 14px; margin-top: 12px; }
  .meta { font-size: 14px; color: var(--sub); }
  .meta b { color: var(--ink); }
  .note { background: var(--soft); border-radius: 10px; padding: 10px 12px; margin-top: 8px; font-size: 14.5px; }
  .item { border-top: 1px solid var(--line); padding: 12px 0 10px; }
  .item:first-of-type { border-top: 0; padding-top: 2px; }
  .iname { font-weight: 700; }
  .isub { font-size: 13.5px; color: var(--sub); margin-top: 1px; }
  .irow { display: flex; align-items: center; gap: 10px; margin-top: 8px; }
  .irow label { font-size: 13.5px; color: var(--sub); flex: none; }
  input[type="number"], textarea { font: inherit; color: var(--ink); background: #fff;
    border: 1.5px solid var(--line); border-radius: 10px; padding: 10px 12px; width: 100%; }
  input[type="number"]:focus, textarea:focus { outline: none; border-color: var(--purple); }
  .price { max-width: 150px; text-align: right; font-weight: 700; font-size: 17px; }
  .ltotal { margin-left: auto; font-size: 14.5px; color: var(--sub); white-space: nowrap; }
  .ltotal b { color: var(--ink); font-size: 16px; }
  .sumline { display: flex; justify-content: space-between; align-items: center; font-size: 15px; margin-top: 6px; }
  .sumline .auto { color: var(--sub); }
  .grand { display: flex; align-items: center; gap: 10px; margin-top: 10px; }
  .grand label { font-weight: 700; flex: none; }
  #total { text-align: right; font-weight: 800; font-size: 20px; color: var(--dark); max-width: 190px; margin-left: auto; }
  .manual-note { font-size: 13px; color: var(--sub); margin-top: 6px; }
  .manual-note button { border: 0; background: none; color: var(--purple); font: inherit; font-size: 13px;
    font-weight: 700; cursor: pointer; padding: 0; text-decoration: underline; }
  textarea { resize: vertical; min-height: 64px; margin-top: 8px; }
  .send { display: block; width: 100%; border: 0; border-radius: 12px; background: var(--purple); color: #fff;
    font: inherit; font-weight: 800; font-size: 17px; padding: 15px 10px; margin-top: 14px; cursor: pointer; }
  .send:disabled { opacity: .55; }
  .done { background: #e8f6ef; border: 1.5px solid var(--green); color: #14532d; border-radius: 12px;
    padding: 12px 14px; margin-top: 12px; font-size: 14.5px; }
  .err { background: #fdecec; border: 1.5px solid var(--red); color: #7f1d1d; border-radius: 12px;
    padding: 12px 14px; margin-top: 12px; font-size: 14.5px; }
  .filled { background: #fff7e8; border: 1px solid #f0cf8e; border-radius: 10px; padding: 9px 12px;
    margin-top: 10px; font-size: 13.5px; color: #7a5310; }
  footer { text-align: center; color: var(--sub); font-size: 12.5px; margin-top: 22px; }
</style>
</head>
<body>
<div class="head"><div class="in">
  <h1>🧾 ใบขอราคา</h1>
  <p id="from-shop"></p>
</div></div>

<main>
  <div class="card">
    <div class="meta" id="meta"></div>
    <div class="note" id="shop-note" hidden></div>
    <div class="filled" id="filled-note" hidden></div>
  </div>

  <div class="card" id="items"></div>

  <div class="card">
    <div class="sumline"><span class="auto">รวมจากราคาที่กรอก (อัตโนมัติ)</span><b id="auto-total">—</b></div>
    <div class="grand">
      <label for="total">ยอดรวมสุทธิ</label>
      <input id="total" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00" />
    </div>
    <div class="manual-note" id="manual-note" hidden>
      ✏️ กำลังใช้ยอดที่พิมพ์เอง — <button type="button" id="use-auto">กลับไปใช้ยอดอัตโนมัติ</button>
    </div>
    <textarea id="pnote" placeholder="หมายเหตุถึงร้าน (ถ้ามี) เช่น ราคานี้รวมส่ง / งานเสร็จกี่วัน"></textarea>
    <button type="button" class="send" id="send">ส่งราคาให้ร้าน</button>
    <div class="done" id="done" hidden></div>
    <div class="err" id="err" hidden></div>
  </div>

  <footer>เปิดจากลิงก์ที่ร้านส่งให้ — กรอกและแก้ได้จนกว่าร้านจะปิดใบนี้</footer>
</main>

<script type="application/json" id="quote-data">${json}</script>
<script>
(function () {
  var $ = function (s) { return document.querySelector(s); };
  var data = JSON.parse(document.getElementById('quote-data').textContent);
  var manual = !!data.manualTotal;

  var baht = function (n) {
    return '฿' + Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  var num = function (v) {
    if (v === '' || v == null) return null;
    var n = Number(v);
    return isFinite(n) && n >= 0 && n <= 9999999 ? Math.round(n * 100) / 100 : null;
  };

  $('#from-shop').textContent = data.shopName ? 'จาก ' + data.shopName : 'กรอกราคาแล้วกดส่งได้เลยค่ะ';
  $('#meta').innerHTML = (data.partnerName ? 'ถึง <b></b> · ' : '') + 'รายละเอียดงาน ' + data.items.length + ' รายการ';
  if (data.partnerName) $('#meta b').textContent = data.partnerName;
  if (data.note) { $('#shop-note').textContent = '📝 ' + data.note; $('#shop-note').hidden = false; }
  if (data.status === 'filled' && data.filledAt) {
    $('#filled-note').textContent = 'เคยกรอกส่งไปแล้วเมื่อ ' +
      new Date(data.filledAt).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) +
      ' — แก้ตัวเลขแล้วกดส่งใหม่ได้ค่ะ';
    $('#filled-note').hidden = false;
  }

  // แถวรายการ: รายละเอียดจากร้าน + ช่องราคาของคู่ค้า + ยอดแถว (จำนวน×ราคา) สด ๆ
  var itemsBox = $('#items');
  data.items.forEach(function (it, i) {
    var d = document.createElement('div');
    d.className = 'item';
    var qtyText = (it.qty || 1) + (it.unit ? ' ' + it.unit : '');
    d.innerHTML = '<div class="iname"></div><div class="isub"></div>' +
      '<div class="irow"><label>ราคา/หน่วย</label>' +
      '<input type="number" inputmode="decimal" min="0" step="0.01" class="price" data-i="' + i + '" placeholder="0.00" />' +
      '<span class="ltotal">= <b>—</b></span></div>';
    d.querySelector('.iname').textContent = (i + 1) + '. ' + it.name;
    d.querySelector('.isub').textContent = (it.size ? it.size + ' · ' : '') + 'จำนวน ' + qtyText;
    if (it.price != null) d.querySelector('.price').value = it.price;
    itemsBox.appendChild(d);
  });

  function recompute() {
    var sum = 0, any = false;
    document.querySelectorAll('.price').forEach(function (inp) {
      var i = Number(inp.dataset.i);
      var p = num(inp.value);
      var line = inp.parentElement.querySelector('.ltotal b');
      if (p == null) { line.textContent = '—'; return; }
      var qty = Number(data.items[i].qty) || 1;
      var t = Math.round(qty * p * 100) / 100;
      line.textContent = baht(t);
      sum += t; any = true;
    });
    var auto = any ? Math.round(sum * 100) / 100 : null;
    $('#auto-total').textContent = auto == null ? '—' : baht(auto);
    if (!manual) $('#total').value = auto == null ? '' : auto;
    $('#manual-note').hidden = !manual;
    return auto;
  }

  itemsBox.addEventListener('input', function (e) {
    if (e.target.classList.contains('price')) recompute();
  });

  // พิมพ์ในช่องยอดรวมเอง = สลับเป็นโหมดกรอกเอง (ร้านขอให้ทำได้)
  $('#total').addEventListener('input', function () { manual = true; $('#manual-note').hidden = false; });
  $('#use-auto').addEventListener('click', function () { manual = false; recompute(); });

  if (data.partnerNote) $('#pnote').value = data.partnerNote;
  if (manual && data.total != null) $('#total').value = data.total;
  recompute();
  if (!manual && data.total != null && $('#total').value === '') $('#total').value = data.total;

  $('#send').addEventListener('click', function () {
    var btn = $('#send');
    var prices = Array.prototype.map.call(document.querySelectorAll('.price'), function (inp) { return num(inp.value); });
    var body = { prices: prices, manualTotal: manual, total: num($('#total').value), partnerNote: $('#pnote').value };
    btn.disabled = true;
    $('#done').hidden = true; $('#err').hidden = true;
    fetch('/api/quotes/shared/' + encodeURIComponent(data.token), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(function (res) {
      if (!res.ok) throw new Error('ส่งไม่สำเร็จ ลองใหม่อีกครั้งนะคะ');
      return res.json();
    }).then(function () {
      $('#done').textContent = '✅ ส่งราคาให้ร้านแล้วค่ะ ขอบคุณมากนะคะ — แก้ตัวเลขแล้วกดส่งซ้ำได้';
      $('#done').hidden = false;
    }).catch(function (e) {
      $('#err').textContent = (e && e.message) || 'ส่งไม่สำเร็จ ลองใหม่อีกครั้งนะคะ';
      $('#err').hidden = false;
    }).then(function () { btn.disabled = false; });
  });
})();
</script>
</body>
</html>`;
}

  router.get('/:token', async (req, res) => {
    try {
      const quote = await quoteByToken(req.params.token);
      if (!quote) {
        return res
          .status(404)
          .set('X-Robots-Tag', 'noindex')
          .type('html')
          .send('<!doctype html><meta charset="utf-8"><title>ไม่พบใบขอราคา</title><p style="font-family:sans-serif;text-align:center;margin-top:40px">ไม่พบใบขอราคานี้ค่ะ — ลิงก์อาจถูกลบไปแล้ว ลองติดต่อร้านที่ส่งลิงก์ให้นะคะ</p>');
      }
      const shop = await shopOf(quote.user_id);
      res.set('X-Robots-Tag', 'noindex').set('Cache-Control', 'no-store').type('html').send(pageHtml(quote, shop?.shop_name));
    } catch (err) {
      logger.error('quote.page_failed', { message: err?.message });
      res.status(500).type('html').send('<!doctype html><meta charset="utf-8"><p style="font-family:sans-serif;text-align:center;margin-top:40px">หน้านี้มีปัญหาชั่วคราว ลองรีเฟรชอีกครั้งนะคะ</p>');
    }
  });

  return router;
}

export default createQuotePageRouter();
