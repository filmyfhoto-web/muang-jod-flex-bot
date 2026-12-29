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
    // ใบ 2 ฝั่ง (17 ธ.ค. 69): ours = ราคาจากร้านนัฐภรณ์ ร้านกรอกราคาเอง — หน้านี้อ่านอย่างเดียว
    direction: quote.direction === 'ours' ? 'ours' : 'theirs',
  };
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const oursTitle = quote.direction === 'ours';
  const title = oursTitle
    ? (shopName ? `ใบเสนอราคา — ${shopName}` : 'ใบเสนอราคา')
    : (shopName ? `ใบขอราคา — ${shopName}` : 'ใบขอราคา');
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
  /* แถวรายการแบบกระชับ (ร้านขอ 2 ธ.ค. 69 "ปรับตารางจอให้กระชับ ดูดีทั้งคอมและมือถือ") */
  /* [29 ธ.ค. 69] ร้านสั่ง "ทั้งหน้าเขาและหน้าเรา" กระชับเหมือนฟอร์มสร้างใบ: เลขลำดับวงกลม + ชื่อ / ขนาด·จำนวน / ช่องราคา
     จอคอมกางเป็นคอลัมน์ ที่ | รายการ | ขนาด | จำนวน | ราคา/หน่วย | รวม */
  .item { border-top: 1px solid var(--line); padding: 9px 10px 8px; margin: 0 -10px;
    display: grid; grid-template-columns: 26px minmax(0, 1fr); column-gap: 8px; }
  .inum { grid-column: 1; grid-row: 1; width: 24px; height: 24px; border-radius: 50%; background: var(--purple); color: #fff;
    font-size: 12.5px; font-weight: 800; display: grid; place-items: center; margin-top: 1px; }
  .iname, .isub, .irow { grid-column: 2; }
  .isub .isize:not(:empty)::after { content: ' · '; }
  .item:first-of-type { border-top: 0; }
  #items .item:nth-child(even of .item) { background: #FBFAFF; }
  .iname { font-weight: 700; font-size: 15px; grid-row: 1; }
  .isub { font-size: 12.5px; color: var(--sub); }
  .irow { display: flex; align-items: center; gap: 8px; margin-top: 5px; }
  .irow label { font-size: 12.5px; color: var(--sub); flex: none; }
  .thead { display: none; }
  input[type="number"], textarea { font: inherit; color: var(--ink); background: #fff;
    border: 1.5px solid var(--line); border-radius: 10px; padding: 10px 12px; width: 100%; }
  input[type="number"]:focus, textarea:focus { outline: none; border-color: var(--purple); }
  .price { max-width: 130px; text-align: right; font-weight: 700; font-size: 16px; padding: 8px 10px; }
  /* กรอกแล้วติดสีม่วงอ่อน — กวาดตาแล้วรู้ว่าเหลือช่องไหน */
  .price:not(:placeholder-shown) { background: #FAF7FF; border-color: #C9B3F5; }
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
  /* จอคอม: กางเป็นตาราง แถวเดียวต่อรายการ กว้างขึ้น ไม่ต้องเลื่อนยาว (2 ธ.ค. 69) */
  @media (min-width: 860px) {
    main, .head .in { max-width: 900px; }
    .thead { display: grid; grid-template-columns: 30px minmax(0, 1fr) 140px 110px 130px 130px; column-gap: 12px;
      padding: 0 10px 7px; margin: 0 -10px; border-bottom: 1.5px solid var(--line);
      font-size: 12.5px; font-weight: 700; color: var(--sub); }
    .thead span:nth-child(5), .thead span:nth-child(6) { text-align: right; }
    .thead span:nth-child(5) { padding-right: 10px; }
    .item { grid-template-columns: 30px minmax(0, 1fr) 140px 110px 130px 130px;
      grid-template-areas: 'num name size qty price total'; column-gap: 12px; align-items: center; }
    .inum { grid-area: num; grid-row: auto; grid-column: auto; margin: 0; }
    .iname { grid-area: name; grid-row: auto; grid-column: auto; }
    .isub { display: contents; }
    .isub .isize:not(:empty)::after { content: none; }
    .isize { grid-area: size; font-size: 13.5px; }
    .iqty { grid-area: qty; font-size: 13.5px; }
    .qw { display: none; }
    .irow { display: contents; }
    .irow label { display: none; }
    .price { grid-area: price; justify-self: end; width: 130px; margin: 0; }
    .ltotal { grid-area: total; margin-left: 0; text-align: right; }
  }
  /* แถบยอดลอยท้ายจอ: เห็นรวมสดตลอด + ปุ่มพาไปช่องส่ง (หลบเมื่อการ์ดสรุปอยู่ในจอ) */
  .stick { position: fixed; left: 0; right: 0; bottom: 0; z-index: 40; background: #fff;
    border-top: 1.5px solid var(--line); box-shadow: 0 -4px 14px rgba(31, 27, 58, .08);
    padding: 8px 14px calc(8px + env(safe-area-inset-bottom, 0px)); }
  .stick .in2 { max-width: 480px; margin: 0 auto; display: flex; align-items: center; gap: 10px; }
  .stick b { font-size: 18px; color: var(--dark); }
  .stick .in2 span { font-size: 12px; color: var(--sub); display: block; }
  .stick button { margin-left: auto; border: 0; border-radius: 10px; background: var(--purple); color: #fff;
    font: inherit; font-weight: 700; font-size: 14px; padding: 9px 16px; cursor: pointer; }
  @media (min-width: 860px) { .stick .in2 { max-width: 900px; } }
  /* เซฟใบนี้เป็นรูป (ร้านอนุมัติดีไซน์ 2 ธ.ค. 69 "ขึ้นระบบเลยค่ะ") */
  .imgbtn { display: block; width: 100%; margin-top: 10px; border: 1.5px solid var(--purple); background: #fff;
    color: var(--purple); font: inherit; font-weight: 700; font-size: 14px; border-radius: 10px; padding: 9px 6px; cursor: pointer; }
  .imgview { position: fixed; inset: 0; z-index: 60; background: rgba(31, 27, 58, .93); display: flex;
    flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 16px; }
  .imgview img { max-width: min(94vw, 430px); max-height: 60vh; background: #fff; border: 4px solid #fff; }
  .imgview p { margin: 0; color: #fff; font-size: 12.5px; opacity: .9; text-align: center; max-width: min(94vw, 430px); }
  .ivb { display: flex; gap: 8px; width: min(94vw, 430px); }
  .ivb button, .ivb a { flex: 1; border: 0; border-radius: 10px; font: inherit; font-weight: 700; font-size: 13.5px;
    padding: 11px 6px; cursor: pointer; text-align: center; text-decoration: none; background: #fff; color: var(--ink); }
  #iv-share { background: var(--purple); color: #fff; }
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
    <button type="button" class="imgbtn" id="btn-img">🖼 เซฟใบนี้เป็นรูปภาพ</button>
  </div>

  <div class="card" id="items">
    <div class="thead"><span>ที่</span><span>รายการ</span><span>ขนาด</span><span>จำนวน</span><span>ราคา/หน่วย</span><span>รวม</span></div>
  </div>

  <div class="card" id="sumcard">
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

<div class="stick" id="stick" hidden><div class="in2">
  <div><b id="stick-total">—</b><span id="stick-n"></span></div>
  <button type="button" id="stick-go">ไปกดส่ง ↓</button>
</div></div>

<div class="imgview" id="imgview" hidden>
  <img id="iv-img" alt="ใบขอราคาเป็นรูป" />
  <p>เซฟรูปนี้เก็บไว้/ส่งต่อได้เลยค่ะ — ปุ่มใช้ไม่ได้ให้<b>แตะรูปค้างไว้</b>แล้วเลือก "บันทึกรูปภาพ"</p>
  <div class="ivb">
    <button type="button" id="iv-share">📤 แชร์รูป</button>
    <a id="iv-dl" download="ใบขอราคา.png">⬇️ ดาวน์โหลด</a>
    <button type="button" id="iv-close">ปิด</button>
  </div>
</div>

<script type="application/json" id="quote-data">${json}</script>
<script>
(function () {
  var $ = function (s) { return document.querySelector(s); };
  var data = JSON.parse(document.getElementById('quote-data').textContent);
  var manual = !!data.manualTotal;
  // ใบราคาจากร้านนัฐภรณ์ (เขาจ้างเรา): อ่านอย่างเดียว ไม่มีช่องกรอก/ปุ่มส่ง (17 ธ.ค. 69)
  var ours = data.direction === 'ours';
  if (ours) {
    document.querySelector('.head h1').textContent = '🧾 ใบเสนอราคา';
    $('#btn-img').textContent = '🖼 เซฟใบนี้เป็นรูปภาพ';
  }

  var baht = function (n) {
    return '฿' + Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };
  var num = function (v) {
    if (v === '' || v == null) return null;
    var n = Number(v);
    return isFinite(n) && n >= 0 && n <= 9999999 ? Math.round(n * 100) / 100 : null;
  };

  $('#from-shop').textContent = ours
    ? (data.shopName ? 'ราคาจาก ' + data.shopName : 'ใบเสนอราคา')
    : (data.shopName ? 'จาก ' + data.shopName : 'กรอกราคาแล้วกดส่งได้เลยค่ะ');
  $('#meta').innerHTML = (data.partnerName ? 'ถึง <b></b> · ' : '') + 'รายละเอียดงาน ' + data.items.length + ' รายการ';
  if (data.partnerName) $('#meta b').textContent = data.partnerName;
  if (data.note) { $('#shop-note').textContent = '📝 ' + data.note; $('#shop-note').hidden = false; }
  if (!ours && data.status === 'filled' && data.filledAt) {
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
    d.innerHTML = '<span class="inum"></span><div class="iname"></div><div class="isub"><span class="isize"></span><span class="iqty"></span></div>' +
      '<div class="irow"><label>ราคา/หน่วย</label>' +
      '<input type="number" inputmode="decimal" min="0" step="0.01" class="price" data-i="' + i + '" placeholder="0.00" />' +
      '<span class="ltotal">= <b>—</b></span></div>';
    d.querySelector('.inum').textContent = String(i + 1);
    d.querySelector('.iname').textContent = it.name;
    d.querySelector('.isize').textContent = it.size || '';
    d.querySelector('.iqty').innerHTML = '<span class="qw">จำนวน </span><span class="qv"></span>';
    d.querySelector('.qv').textContent = qtyText;
    if (it.price != null) d.querySelector('.price').value = it.price;
    if (ours) { d.querySelector('.price').readOnly = true; d.querySelector('.price').tabIndex = -1; }
    itemsBox.appendChild(d);
  });

  function recompute() {
    var sum = 0, any = false, filled = 0;
    document.querySelectorAll('.price').forEach(function (inp) {
      var i = Number(inp.dataset.i);
      var p = num(inp.value);
      var line = inp.parentElement.querySelector('.ltotal b');
      if (p == null) { line.textContent = '—'; return; }
      var qty = Number(data.items[i].qty) || 1;
      var t = Math.round(qty * p * 100) / 100;
      line.textContent = baht(t);
      sum += t; any = true; filled++;
    });
    var auto = any ? Math.round(sum * 100) / 100 : null;
    $('#auto-total').textContent = auto == null ? '—' : baht(auto);
    if (!manual) $('#total').value = auto == null ? '' : auto;
    $('#manual-note').hidden = !manual;
    // แถบยอดลอยท้ายจอ (2 ธ.ค. 69) — เลขเดียวกับช่องรวมอัตโนมัติ
    $('#stick-total').textContent = auto == null ? '—' : baht(auto);
    $('#stick-n').textContent = 'กรอกแล้ว ' + filled + '/' + data.items.length + ' รายการ';
    return auto;
  }

  // แถบลอยโผล่เฉพาะตอนการ์ดสรุป/ปุ่มส่งหลุดจากจอ — กดแล้วพาเลื่อนลงไปส่ง
  var sumCard = document.getElementById('sumcard');
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (es) {
      $('#stick').hidden = ours || es[0].isIntersecting;
    }, { threshold: 0.2 }).observe(sumCard);
  }
  $('#stick-go').addEventListener('click', function () {
    sumCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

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
  if (ours) {
    $('#total').readOnly = true;
    document.querySelector('.sumline').hidden = true;
    ['#manual-note', '#pnote', '#send', '#stick'].forEach(function (sel) { $(sel).hidden = true; });
    document.querySelector('footer').textContent = 'ใบเสนอราคาจากร้านที่ส่งลิงก์ให้ — มีอะไรสอบถามติดต่อร้านได้เลยค่ะ';
  }

  /* ── เซฟใบนี้เป็นรูปภาพ (ร้านอนุมัติดีไซน์ 2 ธ.ค. 69 "ขึ้นระบบเลยค่ะ")
     วาดจากเลขที่เห็นบนจอตอนนี้: ราคาแถว ยอดสุทธิ หมายเหตุ ตามช่องจริง
     เปิดด้วยปุ่มบนหน้า หรือพ่วง ?img=1 มากับลิงก์ (ปุ่มบนการ์ดในไลน์) ── */
  function bahtWords(n) {
    var T = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
    var P = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
    function read(numV) {
      if (!numV) return '';
      var d = String(numV).split('');
      var len = d.length, out = '';
      d.forEach(function (ch, i) {
        var v = Number(ch), pos = len - i - 1;
        if (!v) return;
        if (pos === 0 && v === 1 && len > 1) out += 'เอ็ด';
        else if (pos === 1 && v === 2) out += 'ยี่สิบ';
        else if (pos === 1 && v === 1) out += 'สิบ';
        else out += T[v] + P[pos];
      });
      return out;
    }
    function whole(numV) { return (numV < 1e6 ? read(numV) : whole(Math.floor(numV / 1e6)) + 'ล้าน' + read(numV % 1e6)) || 'ศูนย์'; }
    var bt = Math.floor(n), st = Math.round((n - bt) * 100);
    if (!bt && !st) return 'ศูนย์บาทถ้วน';
    return (bt ? whole(bt) + 'บาท' : '') + (st ? read(st) + 'สตางค์' : 'ถ้วน');
  }

  function quoteImage() {
    var W = 680, M = 40, SCALE = 2;
    var F = function (w, s) { return w + ' ' + s + "px 'Noto Sans Thai', 'Thonburi', sans-serif"; };
    var meas = document.createElement('canvas').getContext('2d');
    function wrapText(text, font, max) {
      meas.font = font;
      var out = [], cur = '';
      // หน้านี้เกิดจาก template literal ฝั่งเซิร์ฟเวอร์ — \s ต้องพิมพ์เป็น \\s
      // ไม่งั้นถูก cook เหลือ "s" แล้ว split ด้วยตัวอักษร s (บั๊กบรรทัดล้นขอบ 2 ธ.ค. 69)
      String(text).trim().split(/\\s+/).forEach(function (w2) {
        var t = cur ? cur + ' ' + w2 : w2;
        if (!cur || meas.measureText(t).width <= max) cur = t;
        else { out.push(cur); cur = w2; }
      });
      if (cur) out.push(cur);
      return out.length ? out : [''];
    }
    var priceInputs = document.querySelectorAll('.price');
    var any = false;
    var seg = [];
    data.items.forEach(function (it, i) {
      var p = num(priceInputs[i] ? priceInputs[i].value : null);
      var qty = Number(it.qty) || 1;
      if (p != null) any = true;
      var priceText = p == null ? '—' : baht(Math.round(qty * p * 100) / 100);
      meas.font = F(700, 22);
      var nameW = W - 2 * M - meas.measureText(priceText).width - 18;
      var nl = wrapText((i + 1) + '. ' + (it.name || 'รายการ'), F(400, 22), nameW);
      seg.push(['ihead', nl[0], priceText]);
      nl.slice(1).forEach(function (l) { seg.push(['iwrap', l]); });
      var subBits = [];
      if (it.size) subBits.push(it.size);
      subBits.push('จำนวน ' + (it.qty || 1) + (it.unit ? ' ' + it.unit : ''));
      if (p != null && qty > 1) subBits.push(baht(p) + '/หน่วย');
      seg.push(['isub', subBits.join(' · ')]);
    });
    var totalVal = num($('#total').value);
    var pn = ours ? String(data.note || '').trim() : $('#pnote').value.trim();
    var top = [
      ['top', ours ? 'ราคาจาก: ' + (data.shopName || 'ร้านนัฐภรณ์') : (any ? 'ราคาจาก: ' : 'ถึง: ') + (data.partnerName || '—')],
      ['hsub', ours ? 'ถึง ' + (data.partnerName || '—') : (any ? 'ราคาที่คู่ค้ากรอกส่งกลับมา' : 'ยังรอคู่ค้ากรอกราคา')],
    ];
    var tail = [['div', ''], ['total', totalVal == null ? 'ยังไม่สรุปยอด' : baht(totalVal)]];
    if (totalVal != null) tail.push(['words', '( ' + bahtWords(totalVal) + ' )']);
    if (pn) {
      wrapText((ours ? '📝 หมายเหตุ: ' : '📝 หมายเหตุจากคู่ค้า: ') + pn, F(400, 20), W - 2 * M)
        .forEach(function (l) { tail.push(['note', l]); });
    }
    wrapText((ours ? 'ราคาจากร้านเรา ณ ' : any ? 'ราคาจากคู่ค้า ณ ' : 'ใบขอราคา ณ ') +
      new Date().toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) +
      (ours ? ' · ขอบคุณที่ใช้บริการค่ะ 💜' : ' · เอกสารภายในร้าน ใช้เทียบราคา/ทำต้นทุน · ขอบคุณค่ะ 💜'), F(400, 18), W - 2 * M)
      .forEach(function (l) { tail.push(['foot', l]); });
    var all = top.concat(seg, tail);
    var HK = { top: 36, hsub: 32, ihead: 32, iwrap: 30, isub: 30, div: 26, total: 58, words: 34, note: 30, foot: 28 };
    var H = 128 + all.reduce(function (s, r) { return s + HK[r[0]]; }, 0) + 30;
    var cv = document.createElement('canvas');
    cv.width = W * SCALE;
    cv.height = H * SCALE;
    var g = cv.getContext('2d');
    g.scale(SCALE, SCALE);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#7c3aed'; g.fillRect(0, 0, W, 86);
    g.fillStyle = '#ffffff'; g.font = F(700, 28); g.textBaseline = 'middle';
    g.fillText(ours ? 'ใบเสนอราคา' : 'ใบขอราคา', M, 32);
    g.font = F(400, 19); g.fillText(data.shopName || '', M, 62);
    g.textAlign = 'right';
    g.fillText(new Date().toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' }), W - M, 32);
    g.fillText(data.items.length + ' รายการ', W - M, 62);
    g.textAlign = 'left';
    var y = 128;
    all.forEach(function (r) {
      var kind = r[0], text = r[1], right = r[2];
      if (kind === 'top') { g.fillStyle = '#1f2937'; g.font = F(700, 22); g.fillText(text, M, y); }
      else if (kind === 'hsub') { g.fillStyle = '#8e8e93'; g.font = F(400, 18); g.fillText(text, M, y); }
      else if (kind === 'ihead') {
        g.fillStyle = '#1f2937'; g.font = F(400, 22); g.fillText(text, M, y);
        g.font = F(700, 22); g.textAlign = 'right'; g.fillText(right, W - M, y); g.textAlign = 'left';
      } else if (kind === 'iwrap') { g.fillStyle = '#1f2937'; g.font = F(400, 22); g.fillText(text, M + 18, y); }
      else if (kind === 'isub') { g.fillStyle = '#8e8e93'; g.font = F(400, 17); g.fillText(text, M + 18, y); }
      else if (kind === 'div') {
        g.strokeStyle = '#ececf0'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(M, y); g.lineTo(W - M, y); g.stroke();
      } else if (kind === 'total') {
        g.fillStyle = '#1f2937'; g.font = F(700, 26); g.fillText('ยอดรวมสุทธิ', M, y + 8);
        g.fillStyle = '#5b21b6'; g.font = F(800, 40); g.textAlign = 'right'; g.fillText(text, W - M, y + 8); g.textAlign = 'left';
      } else if (kind === 'words') { g.fillStyle = '#555555'; g.font = F(400, 20); g.fillText(text, M, y); }
      else if (kind === 'note') { g.fillStyle = '#2E7D5B'; g.font = F(400, 20); g.fillText(text, M, y); }
      else { g.fillStyle = '#8e8e93'; g.font = F(400, 18); g.fillText(text, M, y); }
      y += HK[kind];
    });
    return cv.toDataURL('image/png');
  }

  function openImg() {
    var src;
    try { src = quoteImage(); } catch (e) { return; }
    $('#iv-img').src = src;
    $('#iv-dl').href = src;
    $('#iv-dl').setAttribute('download', (ours ? 'ใบเสนอราคา-' : 'ใบขอราคา-') + (data.partnerName || 'คู่ค้า') + '.png');
    $('#imgview').hidden = false;
  }
  $('#btn-img').addEventListener('click', openImg);
  $('#iv-close').addEventListener('click', function () { $('#imgview').hidden = true; });
  $('#iv-share').addEventListener('click', function () {
    try {
      var src = $('#iv-img').src;
      var bytes = atob(src.split(',')[1]);
      var buf = new Uint8Array(bytes.length);
      for (var i = 0; i < bytes.length; i++) buf[i] = bytes.charCodeAt(i);
      var file = new File([buf], 'ใบขอราคา.png', { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file] });
        return;
      }
    } catch (e) {}
    alert('เครื่องนี้แชร์ตรงไม่ได้ค่ะ — กดดาวน์โหลด หรือแตะรูปค้างไว้แล้วบันทึกนะคะ');
  });
  if (new URLSearchParams(location.search).get('img')) openImg();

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
