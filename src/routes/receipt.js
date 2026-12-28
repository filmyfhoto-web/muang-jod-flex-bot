import express from 'express';
import { escapeHtml } from '../utils/html.js';
import { getBillByToken, isCancelledToken } from '../services/billService.js';
import { listImagesForJobs, readJobImage } from '../services/attachmentService.js';
import { getShopProfile, hasShopDetails, defaultQrUrl, readShopLogo } from '../services/shopService.js';
import { isShopKey } from '../utils/receiptLink.js';
import { formatBaht, numText, round2, bahtText } from '../utils/currency.js';
import { formatThaiDate, formatThaiDateTime } from '../utils/dates.js';
import { SHEET_CANVAS_JS } from './sheetCanvas.js';
import { logger } from '../services/logger.js';

// Printable receipt at /r/<share_token>.
//
// The token is the authorisation — whoever holds the link can read that one
// bill, which is exactly what handing a customer a receipt means. So: nothing
// here is user-scoped, nothing but this bill is reachable, and the page is
// marked noindex so a shared link never turns up in a search engine.


export { escapeHtml };

// Draws the receipt onto a canvas and hands back a PNG.
//
// The shop asked for a picture, not a PDF: a picture goes straight into a LINE
// chat, and "พิมพ์ / บันทึกเป็น PDF" was a print dialog on a phone. Nothing is
// loaded from a CDN — a receipt has to work the moment it is needed, so the
// drawing is done by hand on a canvas rather than by an html-to-image library.
export const RECEIPT_IMAGE_JS = String.raw`
(function () {
  var C = {
    purple: '#0b2c66', dark: '#071f4a', soft: '#e6ecf7', ink: '#1f2937',
    grey: '#8e8e93', line: '#ececf0', green: '#22a06b', red: '#e5484d', white: '#fff',
    sub: '#555555',
  };
  // กระดาษแคบลงแต่ตัวหนังสือใหญ่ขึ้น — รูปนี้ถูกดูบนจอมือถือกว้างราว 360 จุด
  // เสมอ ไม่ว่าจะเปิดในหน้านี้หรือถูกส่งเข้าแชต ยิ่งกระดาษกว้างเท่าไหร่ตัวหนังสือ
  // ยิ่งถูกย่อลงเท่านั้น ของเดิมกว้าง 720 แล้วตัวเลขเหลือสูงไม่ถึง 10 จุดบนจอ
  var W = 680, M = 24, P = 28, S = 2;
  var INNER = M + P, CW = W - 2 * M - 2 * P;

  var data;
  try { data = JSON.parse(document.getElementById('bill-data').textContent); } catch (e) { return; }

  // เครื่องมือวาดอยู่ใน SHEET_CANVAS_JS ซึ่งใบสรุปใช้ชุดเดียวกัน — โดยเฉพาะ
  // textRight ที่วัดความกว้างเองแทนการหวังพึ่ง ctx.textAlign (ดูที่มาในไฟล์นั้น)
  var font = MJSheet.font, wrap = MJSheet.wrap, clip = MJSheet.clip;
  var textRight = MJSheet.textRight, textCenter = MJSheet.textCenter, roundRect = MJSheet.roundRect;

  var NAME_W = CW - 34 - 180;
  var LINE_H = 29, ITEM_H = 25, SHOP_H = 66, QR_BLOCK = 196;

  /* QR รับเงิน ต้องอยู่บนรูปด้วย ไม่ใช่แค่บนหน้าเว็บ — รูปคือสิ่งที่ลูกค้า
   * ได้รับในแชต ถ้าสแกนจากรูปไม่ได้ก็เหมือนไม่มี
   *
   * โหลดล่วงหน้าแบบไม่ถ่วงใคร: โหลดไม่ทัน/โดน CORS กั้น → ข้ามเงียบ ใบเสร็จ
   * ออกเหมือนเดิม (ห้ามให้ QR ทำสลิปพังเด็ดขาด) — เช็ก taint ตั้งแต่ตอนโหลด
   * เพราะรูปที่ taint จะไปล้ม toDataURL ตอนท้ายทั้งใบ
   */
  var qrImg = null;
  var qrWait = null;
  if (data.qr && typeof Image !== 'undefined') {
    qrWait = new Promise(function (res) {
      var im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = function () {
        try {
          var t = document.createElement('canvas');
          t.width = t.height = 2;
          t.getContext('2d').drawImage(im, 0, 0, 2, 2);
          t.toDataURL();
          qrImg = im;
        } catch (e) { /* โดนกั้น ก็ไม่วาด */ }
        res();
      };
      im.onerror = function () { res(); };
      setTimeout(res, 1500);
      im.src = data.qr;
    });
  }

  /* รูปงานบนรูปใบเสร็จ/ใบแจ้งยอด/สลิป (ร้านสั่ง 24 ธ.ค. 69: "ทั้งสลิป ใบเสร็จ ใบแจ้งยอด แนบรูปด้วย
   * ไม่ว่าขนาดไหน ไฟล์ไม่ต้องใหญ่มา") — ภาพย่อ ไม่เกิน 5 รูป เรียงแถวเดียวกึ่งกลางใต้ยอดชำระ
   *
   * โหลดผ่านเซิร์ฟเวอร์เราเอง (/r/<token>/photo/<id>) ไม่ใช่ลิงก์ storage ตรง ๆ — รูปคนละโดเมน
   * ที่ไม่ได้รับ CORS จะ taint canvas แล้วล้ม toDataURL ทั้งใบ · โหลดไม่ทัน/พัง → ข้ามเงียบ
   * (ห้ามให้รูปทำใบพัง) */
  /* โลโก้ร้าน (ร้านใส่เอง) — อยู่ที่วงกลมหัวใบแทนเครื่องหมาย ✓ · same-origin (/r/<token>/logo)
   * โหลดไม่ได้ก็ใช้วงกลมเดิม ใบต้องออกเสมอ */
  var logoImg = null;
  var logoWait = null;
  if (data.logo && typeof Image !== 'undefined') {
    logoWait = new Promise(function (res) {
      var im = new Image();
      im.onload = function () { logoImg = im; res(); };
      im.onerror = function () { res(); };
      setTimeout(res, 3000);
      im.src = data.logo;
    });
  }

  var PH_W = 100, PH_H = 133, PH_GAP = 10, PH_BLOCK = 30 + PH_H + 22;
  var photoImgs = [];
  var photoWait = null;
  if (data.photos && data.photos.length && typeof Image !== 'undefined') {
    photoWait = Promise.all(data.photos.slice(0, 5).map(function (src) {
      return new Promise(function (res) {
        var im = new Image();
        im.onload = function () { res(im); };
        im.onerror = function () { res(null); };
        setTimeout(function () { res(null); }, 6000);
        im.src = src;
      });
    })).then(function (list) { photoImgs = list.filter(Boolean); });
  }

  // Measure first: the sheet is as tall as its rows, and a canvas has to be
  // sized before anything is drawn on it.
  function layout(ctx, withShopOnly) {
    font(ctx, '500', 22);
    var rows = data.rows.map(function (r) {
      return { row: r, lines: wrap(ctx, r.name, NAME_W) };
    });
    // 18 above, the name's lines, then the date's own line, then room under it
    // — the separator used to land on the date's baseline and strike it out.
    // A job entered as several items prints those under the date.
    var rowsH = rows.reduce(function (s, r) {
      return s + 18 + r.lines.length * LINE_H + (r.row.items || []).length * ITEM_H + 36 + 1;
    }, 0);
    if (!rows.length) rowsH = 64;
    // ที่อยู่/เบอร์/เลขภาษีของร้าน และข้อความท้ายใบ ต้องกินความสูงของกระดาษ
    // ด้วย ไม่งั้นมันจะถูกวาดทับขอบล่าง
    var headExtra = data.shop.lines.length ? data.shop.lines.length * 22 + 6 : 0;
    var footExtra = data.shop.footer ? 26 : 0;
    var shopExtra = withShopOnly ? SHOP_H + 16 : 0;
    var qrExtra = qrImg && data.qr ? QR_BLOCK : 0;
    var photoExtra = photoImgs.length ? PH_BLOCK : 0;
    // 80 หัวใบ + 28 เส้นคั่น + (92+26) แถบข้อมูล + รายการ + 22 + (92+20) ยอดรวม
    // + (38+20) ชำระ/คงเหลือ + QR (ถ้ามี) + 10 ใต้บรรทัดท้าย
    var h = P + 80 + headExtra + 28 + 92 + 26 + rowsH + 22 + 92 + 20 + shopExtra + 38 + 20 + photoExtra + qrExtra + 10 + footExtra + P;
    return { rows: rows, rowsH: rowsH, sheetH: h, shopOnly: withShopOnly, photos: photoImgs.length };
  }

  // ร้านเลือกเองว่าใบที่ส่งลูกค้าจะมีราคาต่อรายการไหม — ใบของร้านมีเสมอ
  // ไม่มีสวิตช์ (หน้าที่ลูกค้าเปิด) ก็วาดตามที่ข้อมูลมี ซึ่งงานที่ปัดราคาแล้ว
  // จะไม่มียอดย่อยติดมาตั้งแต่ฝั่งเซิร์ฟเวอร์
  function itemPricesOn() {
    var el = document.getElementById('show-items');
    return el ? el.checked : true;
  }

  function draw(withShopOnly, paper) {
    var probe = document.createElement('canvas').getContext('2d');
    var showAmounts = Boolean(withShopOnly) || itemPricesOn();
    var L = layout(probe, Boolean(withShopOnly && data.shopOnly));
    var H = L.sheetH + 2 * M;
    // A5/A4: หน้ากระดาษสัดส่วน 1 : √2 (ทั้งสองขนาดสัดส่วนเดียวกัน) — เนื้อหาไม่ยืด แค่หน้ายาวพอดีกระดาษ
    if (paper) H = Math.max(H, Math.round(W * 1.4142));

    var cv = document.createElement('canvas');
    cv.width = W * S;
    cv.height = H * S;
    var ctx = cv.getContext('2d');
    ctx.scale(S, S);
    ctx.textBaseline = 'alphabetic';

    ctx.fillStyle = paper ? '#ffffff' : '#f3f5fa';
    ctx.fillRect(0, 0, W, H);
    roundRect(ctx, M, M, W - 2 * M, L.sheetH, 18, C.white);

    var y = M + P;

    // หัวใบเสร็จ: วงกลม ✓ หรือ ฿ (มีโลโก้ร้านก็ใช้โลโก้แทน) แล้วตามด้วยชื่อเอกสาร
    var drewLogo = false;
    if (logoImg) {
      try {
        // โลโก้ใส่ในกรอบ 60x60 ทั้งภาพ (ไม่ตัดมุม ไม่ครอบวงกลม — โลโก้มีตัวหนังสือ)
        var lw = logoImg.naturalWidth || 60, lh = logoImg.naturalHeight || 60, ls = Math.min(60 / lw, 60 / lh);
        ctx.drawImage(logoImg, INNER + 30 - (lw * ls) / 2, y + 26 - (lh * ls) / 2, lw * ls, lh * ls);
        drewLogo = true;
      } catch (e) { /* วาดไม่ได้ก็ใช้วงกลมเดิม */ }
    }
    if (!drewLogo) {
      ctx.beginPath();
      ctx.arc(INNER + 26, y + 26, 26, 0, Math.PI * 2);
      ctx.fillStyle = data.paid ? C.purple : '#e8833a';
      ctx.fill();
      font(ctx, '700', 26);
      ctx.fillStyle = C.white;
      textCenter(ctx, data.paid ? '✓' : '฿', INNER + 26, y + 35);
    }

    font(ctx, '700', 27);
    ctx.fillStyle = C.dark;
    ctx.fillText(data.title, INNER + 68, y + 26);
    // ชื่อร้านมาก่อนชื่อผู้ช่วย ใบเสร็จที่ยื่นให้ลูกค้าต้องบอกว่ามาจากร้านไหน
    if (data.shop.name) {
      font(ctx, '700', 19);
      ctx.fillStyle = C.ink;
    } else {
      font(ctx, '400', 17);
      ctx.fillStyle = C.grey;
    }
    // ไม่มีชื่อร้านก็ไม่เขียนอะไร — ชื่อผู้ช่วยในระบบจดไม่ขึ้นบนใบที่ยื่นให้ลูกค้า (ร้านสั่ง 28 ธ.ค. 69)
    if (data.shop.name) ctx.fillText(data.shop.name, INNER + 68, y + 52);

    y += 80;
    if (data.shop.lines.length) {
      font(ctx, '400', 16);
      ctx.fillStyle = C.grey;
      data.shop.lines.forEach(function (line, i) {
        clip(ctx, line, CW, 1).forEach(function (l) { ctx.fillText(l, INNER, y + 15 + i * 22); });
      });
      y += data.shop.lines.length * 22 + 6;
    }
    ctx.fillStyle = C.line;
    ctx.fillRect(INNER, y, CW, 1);
    y += 28;

    // แถบข้อมูล: เลขที่ / วันที่ / ลูกค้า
    roundRect(ctx, INNER, y, CW, 92, 12, C.soft);
    var colW = CW / 3;
    [['เลขที่', data.number], ['วันที่', data.date], ['ลูกค้า', data.customer]].forEach(function (pair, i) {
      var x = INNER + 16 + i * colW;
      font(ctx, '700', 16);
      ctx.fillStyle = C.dark;
      ctx.fillText(pair[0], x, y + 29);
      font(ctx, '400', 17);
      ctx.fillStyle = C.ink;
      clip(ctx, pair[1], colW - 24, 2).forEach(function (line, k) {
        ctx.fillText(line, x, y + 54 + k * 23);
      });
    });
    y += 92 + 26;

    // รายการ
    if (!L.rows.length) {
      font(ctx, '400', 20);
      ctx.fillStyle = C.grey;
      ctx.fillText('ไม่มีรายการ', INNER, y + 32);
      y += 64;
    } else {
      L.rows.forEach(function (r) {
        y += 18;
        font(ctx, '700', 20);
        ctx.fillStyle = C.purple;
        ctx.fillText(String(L.rows.indexOf(r) + 1), INNER, y + 21);

        font(ctx, '500', 22);
        ctx.fillStyle = C.ink;
        r.lines.forEach(function (line, k) { ctx.fillText(line, INNER + 34, y + 21 + k * LINE_H); });

        font(ctx, '400', 17);
        ctx.fillStyle = C.grey;
        ctx.fillText(r.row.date, INNER + 34, y + 21 + r.lines.length * LINE_H);

        font(ctx, '600', 22);
        ctx.fillStyle = C.ink;
        textRight(ctx, r.row.amount, INNER + CW, y + 21, INNER + 34 + NAME_W + 8);

        // แต่ละรายการย่อยในงานเดียว: ชื่อซ้าย ยอดขวา สีอ่อนกว่าบรรทัดหลัก
        // เพื่อให้อ่านออกว่าเป็นของที่รวมอยู่ในยอดข้างบน ไม่ใช่ยอดเพิ่ม
        var itemY = y + 21 + r.lines.length * LINE_H;
        (r.row.items || []).forEach(function (it, k) {
          var ly = itemY + (k + 1) * ITEM_H;
          var amount = showAmounts && it.amount ? it.amount : '';
          font(ctx, '400', 17);
          ctx.fillStyle = C.sub;
          clip(ctx, '• ' + it.text, CW - 34 - (amount ? 130 : 8), 1).forEach(function (line) {
            ctx.fillText(line, INNER + 34, ly);
          });
          if (amount) {
            ctx.fillStyle = C.grey;
            textRight(ctx, amount, INNER + CW, ly);
          }
        });

        y += r.lines.length * LINE_H + (r.row.items || []).length * ITEM_H + 36;
        ctx.fillStyle = C.line;
        ctx.fillRect(INNER, y, CW, 1);
        y += 1;
      });
    }

    y += 22;
    roundRect(ctx, INNER, y, CW, 92, 12, C.soft);
    font(ctx, '700', 25);
    ctx.fillStyle = C.ink;
    ctx.fillText('รวมทั้งสิ้น', INNER + 18, y + 57);
    font(ctx, '700', 42);
    ctx.fillStyle = C.purple;
    textRight(ctx, data.total, INNER + CW - 18, y + 60);
    y += 92 + 20;

    // แถบเฉพาะร้าน — วาดเฉพาะใบที่ร้านเก็บไว้ดูเอง ใบที่ส่งให้ลูกค้าไม่มีบรรทัดนี้
    // สีส้มไม่ใช่ม่วง เพื่อให้เห็นแต่ไกลว่านี่ไม่ใช่ใบที่ส่งต่อได้
    if (L.shopOnly) {
      roundRect(ctx, INNER, y, CW, SHOP_H, 12, '#fff7ed');
      font(ctx, '700', 15);
      ctx.fillStyle = '#b45309';
      ctx.fillText(data.shopOnly.tag, INNER + 16, y + 24);
      font(ctx, '600', 20);
      ctx.fillStyle = C.ink;
      ctx.fillText('ราคายังไม่ปัด ' + data.shopOnly.listed, INNER + 16, y + 51);
      font(ctx, '700', 20);
      ctx.fillStyle = data.shopOnly.up ? C.green : C.red;
      textRight(ctx, data.shopOnly.gapText, INNER + CW - 16, y + 51);
      y += SHOP_H + 16;
    }

    font(ctx, '600', 21);
    ctx.fillStyle = C.green;
    ctx.fillText('รับชำระแล้ว ' + data.paidAmount, INNER, y + 21);
    ctx.fillStyle = C.red;
    textRight(ctx, 'คงเหลือ ' + data.balance, INNER + CW, y + 21);
    y += 38 + 20;

    // รูปงาน: ภาพย่อ 3:4 เรียงแถวเดียวกึ่งกลาง (1–5 รูป จัดเองตามจำนวน) · รูปใหญ่แค่พอให้เห็นว่างานไหน
    if (L.photos) {
      var pw = L.photos * PH_W + (L.photos - 1) * PH_GAP;
      var px = (W - pw) / 2;
      font(ctx, '600', 15);
      ctx.fillStyle = C.grey;
      textCenter(ctx, 'รูปงาน', W / 2, y + 14);
      photoImgs.forEach(function (im, i) {
        var bx = px + i * (PH_W + PH_GAP), by = y + 28;
        roundRect(ctx, bx, by, PH_W, PH_H, 8, C.soft);
        var k = Math.min(PH_W / im.naturalWidth, PH_H / im.naturalHeight);
        var dw = im.naturalWidth * k, dh = im.naturalHeight * k;
        try { ctx.drawImage(im, bx + (PH_W - dw) / 2, by + (PH_H - dh) / 2, dw, dh); } catch (e) { /* วาดไม่ได้ก็เว้นช่อง */ }
      });
      y += PH_BLOCK;
    }

    // QR รับเงินบนรูป — เฉพาะใบที่ยังค้างจ่ายและโหลดรูปสำเร็จ (กติกาเดียวกับหน้า)
    if (qrImg && data.qr) {
      roundRect(ctx, INNER, y, CW, QR_BLOCK - 16, 12, C.soft);
      font(ctx, '700', 17);
      ctx.fillStyle = C.dark;
      textCenter(ctx, 'สแกนจ่ายยอดคงเหลือ ' + data.balance, W / 2, y + 28);
      var qs = 124;
      try { ctx.drawImage(qrImg, (W - qs) / 2, y + 42, qs, qs); } catch (e) { /* วาดไม่ได้ก็เว้นช่อง ใบต้องออก */ }
      y += QR_BLOCK;
    }

    font(ctx, '400', 17);
    ctx.fillStyle = C.grey;
    textCenter(ctx, 'ขอบคุณที่ใช้บริการค่ะ 🙏', W / 2, y);
    if (data.shop.footer) {
      y += 26;
      font(ctx, '400', 15);
      ctx.fillStyle = C.grey;
      clip(ctx, data.shop.footer, CW, 1).forEach(function (l) { textCenter(ctx, l, W / 2, y); });
    }

    // มีรูปถ่ายติดมา → JPEG (ไฟล์เล็กกว่า PNG หลายเท่า ร้านบอก "ไฟล์ไม่ต้องใหญ่") · ไม่มี → PNG คมเหมือนเดิม
    return L.photos ? cv.toDataURL('image/jpeg', 0.86) : cv.toDataURL('image/png');
  }

  var btn = document.getElementById('make');
  var btnShop = document.getElementById('make-shop');
  var showItems = document.getElementById('show-items');

  // สวิตช์ "ให้ลูกค้าเห็นราคาต่อรายการ" — ใบบนจอเปลี่ยนตามทันที ร้านจะได้เห็น
  // ว่ากำลังจะส่งอะไรออกไป ไม่ต้องทำรูปก่อนแล้วค่อยรู้
  var ITEMS_KEY = 'muangjod.receipt.itemPrices';
  if (showItems) {
    try {
      var saved = localStorage.getItem(ITEMS_KEY);
      if (saved === '1' || saved === '0') showItems.checked = saved === '1';
    } catch (e) { /* ปิด storage ไว้ก็ใช้ค่าตั้งต้นของบิลนี้ */ }

    var warn = document.getElementById('show-items-warn');
    var paint = function () {
      document.body.classList.toggle('no-li', !showItems.checked);
      if (warn) warn.hidden = !(showItems.checked && data.shopOnly);
    };
    showItems.onchange = function () {
      try { localStorage.setItem(ITEMS_KEY, showItems.checked ? '1' : '0'); } catch (e) { /* ไม่เป็นไร */ }
      paint();
    };
    paint();
  }

  var shot = document.getElementById('shot');
  var img = document.getElementById('shot-img');
  var dl = document.getElementById('shot-dl');
  var share = document.getElementById('shot-share');
  var hint = document.getElementById('shot-hint');
  var badge = document.getElementById('shot-badge');
  var frame = document.getElementById('shot-frame');
  var baseName = dl.getAttribute('download') || 'receipt.png';

  // แตะรูปเพื่อสลับ "พอดีจอ" กับ "ขนาดจริง" — ย่อให้พอดีจอกว้าง 360 จุด ตัวเลข
  // เหลือครึ่งเดียวของที่วาดไว้ ซึ่งร้านบอกว่ามองไม่เห็น กดแล้วเลื่อนดูได้
  //
  // ขยายแล้วเลื่อนไปทางขวาสุด ไม่ใช่กึ่งกลาง — ที่ร้านกดขยายเพราะอยากอ่านตัวเลข
  // และตัวเลขอยู่ชิดขวาทั้งหมด กึ่งกลางคือช่องว่างระหว่างชื่อของกับราคา
  frame.onclick = function () {
    if (!img.src) return;
    var zoomed = frame.classList.toggle('zoom');
    if (zoomed) frame.scrollLeft = frame.scrollWidth - frame.clientWidth;
  };

  // กรอบสูงเท่าสัดส่วนของรูปจริง เพื่อให้ object-fit:contain มีที่พอดีใบ ไม่มี
  // ขอบว่างบนล่าง และที่สำคัญคือไม่มีวันตัดขอบขวาทิ้งไม่ว่ากรอบจะกว้างเท่าไหร่
  function fitFrame() {
    if (!img.naturalWidth || !img.naturalHeight) return;
    // ตั้งเป็นตัวแปร ไม่ใช่ style ตรง ๆ ไม่งั้นตอนกดขยาย inline style จะชนะ
    // กฎ .zoom แล้วกรอบจะยังสูงเท่าเดิมทั้งที่รูปกว้างขึ้นเป็นสองเท่า
    frame.style.setProperty('--ar', img.naturalWidth + ' / ' + img.naturalHeight);
  }
  img.addEventListener('load', fitFrame);

  // เบราว์เซอร์ในแอป LINE ไม่ยอมให้ดาวน์โหลดจาก data: URL — มันอ่านว่ากำลังจะ
  // เปิดแอปข้างนอก แล้วเด้งถามว่า "อนุญาต / ไม่อนุญาต" ซึ่งกดยังไงก็ไม่ได้ไฟล์
  // ทางที่มีอยู่จริงบนมือถือคือ share sheet ของเครื่อง ซึ่งมีทั้ง "บันทึกรูป"
  // และ "ส่งเข้าแชตไลน์" ในที่เดียว — ตรงกับสิ่งที่ร้านจะทำต่ออยู่แล้ว
  function fileOf(dataUrl) {
    var bin = atob(dataUrl.split(',')[1]);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var mime = (dataUrl.slice(5, dataUrl.indexOf(';')) || 'image/png');
    return new File([bytes], (dl.getAttribute('download') || 'receipt.png'), { type: mime });
  }

  function canShareFiles(file) {
    try {
      return Boolean(navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share);
    } catch (e) {
      return false;
    }
  }

  share.onclick = async function () {
    if (!img.src) return;
    var file;
    try {
      file = fileOf(img.src);
    } catch (e) {
      file = null;
    }

    if (file && canShareFiles(file)) {
      try {
        await navigator.share({ files: [file], title: 'ใบเสร็จ' });
        return;
      } catch (e) {
        // กดยกเลิกเองไม่ใช่ความผิดพลาด อย่าไปบอกว่าพัง
        if (e && e.name === 'AbortError') return;
      }
    }

    // แชร์ไม่ได้ ก็ลองดาวน์โหลดตรง ๆ ซึ่งได้ผลบนคอมและ Chrome ของแอนดรอยด์
    // ถ้าเครื่องไหนไม่ได้อีก ยังเหลือวิธีแตะรูปค้างไว้ที่เขียนบอกไว้ข้างบน
    dl.click();
    hint.innerHTML =
      'ถ้ายังบันทึกไม่ได้ ให้ <b>แตะรูปค้างไว้</b> แล้วเลือก “บันทึกรูปภาพ” ค่ะ<br />' +
      'หรือเปิดหน้านี้ในเบราว์เซอร์ปกติ (ปุ่ม ⋯ มุมขวาบน) แล้วกดอีกครั้งนะคะ';
  };

  async function make(source, withShopOnly, paper) {
    source.disabled = true;
    var label = source.textContent;
    source.textContent = 'กำลังทำรูป…';
    try {
      // วาดหลังฟอนต์ไทยมาแล้ว ไม่งั้นตัวหนังสือจะกลายเป็นฟอนต์สำรอง
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      // และหลังรูป QR มาแล้ว (หรือยอมแพ้ใน 1.5 วิ) — ความสูงใบขึ้นกับว่ามี QR ไหม
      if (qrWait) { try { await qrWait; } catch (e) { /* ไม่มี QR ก็วาดต่อ */ } }
      // และหลังรูปงานมาแล้ว (หรือยอมแพ้ใน 6 วิ)
      if (photoWait) { try { await photoWait; } catch (e) { /* ไม่มีรูปก็วาดต่อ */ } }
      if (logoWait) { try { await logoWait; } catch (e) { /* ไม่มีโลโก้ก็วาดต่อ */ } }
      var url = draw(withShopOnly, paper);
      var ext = url.indexOf('data:image/jpeg') === 0 ? 'jpg' : 'png';
      img.src = url;
      dl.href = url;
      var nm = baseName.replace(/\.png$/, '') + (paper ? '-' + paper.toUpperCase() : '') + (withShopOnly ? '-ร้าน' : '');
      dl.setAttribute('download', nm + '.' + ext);
      frame.classList.remove('zoom');
      if (badge) badge.hidden = !withShopOnly;
      shot.hidden = false;
      shot.scrollTop = 0;
    } catch (e) {
      source.textContent = 'ทำรูปไม่สำเร็จ ลองใหม่อีกครั้งนะคะ';
      setTimeout(function () { source.textContent = label; source.disabled = false; }, 2200);
      return;
    }
    source.textContent = label;
    source.disabled = false;
  }

  /* ขนาดใบ: สลิป = รูป PNG เส้นเดิม · A5/A4 = สั่งพิมพ์หน้านี้ลงกระดาษ
   *
   * @page กำหนดขนาดกระดาษจาก CSS ที่ฉีดตอนกดพิมพ์ (เลือกตาม class ตรง ๆ
   * ไม่ได้ เพราะ @page ไม่รับ selector) — จำขนาดที่เลือกไว้ให้เหมือนสวิตช์
   * ราคาต่อรายการ ทุกอย่างครอบกันพังไว้: เปิดในสภาพแวดล้อมที่ไม่มี window
   * (เช่นตัวเทสต์) แถบนี้แค่ไม่ทำงาน ปุ่มทำรูปยังทำงานเหมือนเดิมทุกประการ
   */
  var sizeNow = 'slip';
  var btnPaper = document.getElementById('make-paper');
  var makeLabel = btn.textContent;

  function printPaper(size) {
    if (typeof window === 'undefined' || !window.print) return;
    try {
      var st = document.getElementById('page-size-style');
      if (!st) {
        st = document.createElement('style');
        st.id = 'page-size-style';
        (document.head || document.body).appendChild(st);
      }
      // [28 ธ.ค. 69] ร้านบอก "ปริ้น A4/A5 ขอให้กระชับแล้วใหญ่หน่อย กว้างและอ่านยากไป" — เนื้อหาใบกว้าง
      // 520px ยืดเต็มหน้ากระดาษแต่ตัวหนังสือยังขนาดจอ ได้ใบโล่งตัวจิ๋ว → ขยายทั้งใบ (zoom) ให้ตัวโตขึ้น
      // เนื้อหาแคบลงพอดีหน้า: A4 ×1.45 · A5 ×1.25 (ความกว้างหน้าที่พิมพ์ได้ 186mm / 124mm)
      st.textContent = '@page{size:' + (size === 'a5' ? 'A5' : 'A4') + ';margin:10mm}' +
        '@media print{.layout{zoom:' + (size === 'a5' ? '1.25' : '1.45') + '}}';
    } catch (e) { /* ตั้งขนาดหน้าไม่ได้ ก็พิมพ์ตามค่าเครื่อง */ }
    window.print();
  }

  try {
    var SIZE_KEY = 'muangjod.receipt.size';
    var sizeBtns = { slip: document.getElementById('size-slip'), a5: document.getElementById('size-a5'), a4: document.getElementById('size-a4') };
    var canSize = Boolean(sizeBtns.slip && sizeBtns.a5 && sizeBtns.a4 && sizeBtns.slip.classList);

    var applySize = function (size) {
      if (!sizeBtns[size]) size = 'slip';
      sizeNow = size;
      Object.keys(sizeBtns).forEach(function (k) { sizeBtns[k].classList.toggle('on', k === size); });
      btn.textContent = size === 'slip' ? makeLabel : '🖨 พิมพ์ใบเสร็จขนาด ' + size.toUpperCase();
      if (btnPaper) {
        btnPaper.hidden = size === 'slip';
        btnPaper.textContent = '💾 บันทึกเป็นรูป · สัดส่วน ' + size.toUpperCase();
      }
      try { localStorage.setItem(SIZE_KEY, size); } catch (e) { /* ไม่เป็นไร */ }
    };

    if (canSize) {
      Object.keys(sizeBtns).forEach(function (k) {
        sizeBtns[k].onclick = function () { applySize(k); };
      });
      var keep = null;
      try { keep = localStorage.getItem(SIZE_KEY); } catch (e) { /* ค่าตั้งต้นคือสลิป */ }
      if (keep === 'a5' || keep === 'a4') applySize(keep);
    }
  } catch (e) { /* แถบขนาดพังก็เหลือสลิปตามเดิม */ }

  btn.onclick = function () { return sizeNow === 'slip' ? make(btn, false) : printPaper(sizeNow); };
  if (btnShop) btnShop.onclick = function () { return make(btnShop, true, sizeNow === 'slip' ? null : sizeNow); };
  if (btnPaper) btnPaper.onclick = function () { return make(btnPaper, false, sizeNow === 'slip' ? null : sizeNow); };

  document.getElementById('shot-close').onclick = function () { shot.hidden = true; };
})();
`;

// JSON safe to drop inside a <script> tag: only "<" can end the block early.
function jsonScript(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/* The lines inside one job, as the customer should read them.
 *
 * A shop taking three things from one customer in one visit enters them as
 * three items on one job — and the receipt used to print that as a single
 * amount against the job's name, which is not something you can hand to
 * anyone.
 *
 * งานที่มีรายการเดียวเคยถูกข้ามทั้งใบ ด้วยเหตุผลว่ารายการเดียว "คือ" ตัวงาน
 * พิมพ์อีกรอบก็ได้บรรทัดที่พูดซ้ำกับบรรทัดบน — จริงเฉพาะ "ชื่อ" เท่านั้น
 *
 * ร้านบอกว่า "พิมพ์รายละเอียดงานก็ไม่ขึ้นในใบเสร็จนะ" ซึ่งถูกต้อง: ขนาด
 * รายละเอียด และจำนวน ไม่เคยอยู่บนแถวของงานเลย งานหนึ่งรายการจึงพิมพ์ออกมา
 * เหลือแค่ชื่อกับวันที่ ทั้งที่ร้านอุตส่าห์พิมพ์ "ตอกตาไก่ 4 มุม" ไว้ให้ลูกค้าอ่าน
 *
 * กติกาใหม่: รายการเดียวยังพิมพ์ ถ้ามันบอกอะไรที่แถวของงานไม่ได้บอก และตัด
 * ชื่อที่ซ้ำกับชื่องานทิ้ง เพราะนั่นคือส่วนที่พูดซ้ำจริง ๆ
 */
export function receiptItemLines(job = {}, opts = {}) {
  const items = job.items || [];
  if (!items.length) return [];

  // ถ้าร้านปัดราคาไปแล้ว ยอดย่อยจะบวกกันไม่เท่ากับยอดที่เก็บจริง ใบของลูกค้า
  // จึงบอกแค่ "ได้อะไรไปบ้าง" ไม่บอกราคาต่อชิ้น — เพราะเลขที่บวกแล้วไม่ตรงกับ
  // ยอดข้างล่างคือเลขที่ทำให้ลูกค้าคิดว่าร้านคิดเกิน ส่วนใบของร้านโชว์ครบ
  const showAmounts = opts.shopView || !jobWasAdjusted(job);
  const only = items.length === 1;
  const jobName = String(job.job_name || '').trim();

  const lines = items.map((it) => {
    const qty = Number(it.quantity) || 0;
    const name = String(it.item_name || 'รายการ').trim();
    // รายการเดียวที่ชื่อเดียวกับงาน ไม่ต้องพิมพ์ชื่อซ้ำ เหลือไว้แต่ส่วนที่ใหม่
    const parts = only && name === jobName ? [] : [name];
    if (it.size) parts.push(String(it.size));
    // The count hangs off the end of what it counts — a "·" in front of it
    // reads as another attribute of the item rather than how many there are.
    const unit = it.unit && !/^(ชิ้น|อัน)$/.test(it.unit) ? ` ${it.unit}` : '';
    const text = parts.join(' · ') + (qty > 1 ? ` × ${numText(qty)}${unit}` : '');
    // ยอดของรายการเดียวเท่ากับยอดของงานที่อยู่ข้าง ๆ พิมพ์ซ้ำก็ไม่ได้บอกอะไรเพิ่ม
    return { text: text.replace(/^ × /, '× ').trim(), amount: only || !showAmounts ? '' : formatBaht(Number(it.total) || 0) };
  });

  // เหลือบรรทัดว่างเปล่า = รายการเดียวที่ไม่มีอะไรนอกจากชื่อซ้ำ ข้ามไปตามเดิม
  return lines.filter((l) => l.text);
}

// งานที่ยอดย่อยบวกกันแล้วไม่เท่ากับยอดที่เก็บลูกค้า
//
// เทียบกับ "ผลบวกของรายการ" ไม่ใช่ subtotal เพราะสิ่งที่ลูกค้าบวกเองได้คือ
// ตัวเลขที่พิมพ์อยู่บนใบ ส่วน subtotal ร้านพิมพ์ทับเองได้ และไม่เคยขึ้นใบลูกค้า
export function jobWasAdjusted(job = {}) {
  const items = job.items || [];
  const listed = items.length
    ? round2(items.reduce((s, it) => s + (Number(it.total) || 0), 0))
    : round2(Number(job.subtotal) || 0);
  const charged = round2(Number(job.total) || 0);
  // ไม่มียอดที่เก็บก็ไม่มีอะไรให้ขัดกัน (งานที่โหลดมาเฉพาะรายการ ยังไม่ใช่บิล)
  if (!(listed > 0) || !(charged > 0)) return false;
  return Math.abs(listed - charged) >= 0.01;
}

// ราคาที่คิดได้จากรายการ เทียบกับราคาที่ร้านเก็บลูกค้าจริง
//
// ร้านบอกว่า "บางทีเราอยากแก้ราคาปัดขึ้น" — ปัด 4,931.43 เป็น 5,000 แล้วลูกค้า
// เห็นแค่ 5,000 ส่วนร้านยังต้องรู้ว่าของจริงเท่าไหร่ ไม่งั้นพอมาดูย้อนหลังก็
// แยกไม่ออกว่าเลขนี้มาจากไหน ตัวเลขทั้งสองอยู่ในบิลอยู่แล้ว: subtotal คือที่คิดได้
// total คือที่เก็บ ตรงนี้แค่เอามาเทียบ และคืน null เมื่อไม่มีส่วนต่างให้พูดถึง
export function shopOnlyPrice(bill = {}) {
  const listed = round2(Number(bill.subtotal) || 0);
  const charged = round2(Number(bill.total) || 0);
  const gap = round2(charged - listed);
  if (!listed || Math.abs(gap) < 0.01) return null;
  const up = gap > 0;
  return {
    tag: '🔒 เฉพาะร้าน · ใบที่ส่งลูกค้าไม่มีบรรทัดนี้',
    listed: formatBaht(listed),
    charged: formatBaht(charged),
    up,
    gapText: `${up ? 'ปัดขึ้น +' : 'ลดให้ −'}${formatBaht(Math.abs(gap))}`,
  };
}

// What the canvas needs to draw the receipt, so the picture and the page are
// built from one set of numbers rather than two.
// บรรทัดวันที่ใต้ชื่องาน — ใส่เลขงานนำหน้า (ร้านขอ 28 ธ.ค. 69 "เลขงานตอนออกใบเสร็จ")
// ลูกค้าอ้างเลขนี้ตอนโทรถามงานได้ · งานเก่าไม่มีเลขก็ขึ้นแค่วันที่เหมือนเดิม
export function jobDateLine(j = {}) {
  const no = String(j.job_number || '').trim();
  return (no ? `เลขงาน ${no} · ` : '') + formatThaiDate(j.job_date);
}

export function receiptData(bill, shop = {}, shopView = false, qrUrl = null, photos = []) {
  const paid = bill.payment_status === 'paid';
  return {
    paid,
    // รูปงานที่จะวาดลงรูปใบ (ทางเซิร์ฟเวอร์เราเอง ไม่ใช่ลิงก์ storage) ไม่เกิน 5
    photos: (photos || []).slice(0, MAX_BILL_IMAGES),
    // QR รับเงิน ติดไปกับรูปใบเสร็จด้วย — กติกาเดียวกับบนหน้า: ค้างจ่ายเท่านั้น
    qr: Number(bill.balance_due) > 0 ? qrUrl : null,
    // มีเฉพาะตอนเปิดด้วยกุญแจร้าน ลิงก์ที่ลูกค้าถือไม่มีฟิลด์นี้ติดไปเลย —
    // ไม่ใช่ซ่อนด้วย CSS ที่กดดูซอร์สก็เห็น
    shopOnly: shopView ? shopOnlyPrice(bill) : null,
    shop: {
      name: shop.shop_name || null,
      lines: [shop.address, shop.phone ? `โทร. ${shop.phone}` : null, shop.tax_id ? `เลขประจำตัวผู้เสียภาษี ${shop.tax_id}` : null].filter(Boolean),
      footer: shop.footer_note || null,
    },
    // โลโก้ร้าน: ส่งทางเซิร์ฟเวอร์เราเอง (/r/<token>/logo) วาดลงรูปใบได้ไม่ติด CORS
    logo: bill.share_token ? `/r/${encodeURIComponent(bill.share_token)}/logo` : null,
    title: paid ? 'ใบเสร็จรับเงิน' : 'ใบแจ้งยอด',
    number: bill.bill_number || '-',
    date: formatThaiDateTime(bill.issued_at || bill.created_at),
    customer: bill.customer_name || 'ไม่ระบุ',
    rows: (bill.jobs || []).map((j) => ({
      name: j.job_name || 'งาน',
      date: jobDateLine(j),
      amount: formatBaht(Number(j.total) || 0),
      items: receiptItemLines(j, { shopView }),
    })),
    total: formatBaht(Number(bill.total) || 0),
    paidAmount: formatBaht(Number(bill.paid_amount) || 0),
    balance: formatBaht(Number(bill.balance_due) || 0),
  };
}

// รูปงานที่โชว์ข้างใบได้สูงสุดกี่รูป (ร้านสั่ง 24 ธ.ค. 69)
export const MAX_BILL_IMAGES = 5;

export function renderReceiptHtml(bill, shop = {}, opts = {}) {
  const jobs = bill.jobs || [];
  // รูปที่แนบกับงานในใบนี้ (ลิงก์เซ็นแล้ว) — แสดงฝั่งขวาของใบ · https เท่านั้น กันลิงก์แปลกปลอม
  // ไม่เกิน 5 รูป (MAX_BILL_IMAGES) — ร้านสั่ง 24 ธ.ค. 69
  const images = (opts.images || []).filter((im) => im && /^https:\/\//.test(String(im.url || ''))).slice(0, MAX_BILL_IMAGES);
  const paid = bill.payment_status === 'paid';
  const shopView = Boolean(opts.shopView);
  // แบบใบเสร็จ: ?s=card|formal ทับค่าที่ร้านตั้งไว้ (auto = การ์ดบนจอ · ทางการตอนพิมพ์)
  const style = ['auto', 'formal', 'card'].includes(opts.style) ? opts.style : ['formal', 'card'].includes(shop.receipt_style) ? shop.receipt_style : 'auto';
  const logoSrc = bill.share_token ? `/r/${encodeURIComponent(bill.share_token)}/logo` : null;
  /* QR รับเงิน ขึ้นเฉพาะใบที่ยังค้างจ่าย
   *
   * ใบที่จ่ายครบแล้วไม่มีอะไรให้สแกน การโชว์ QR บนใบที่จ่ายแล้วมีแต่จะทำให้
   * ลูกค้าจ่ายซ้ำ
   */
  const qrUrl = Number(bill.balance_due) > 0 ? opts.qrUrl || null : null;
  const shopOnly = shopView ? shopOnlyPrice(bill) : null;
  const rows = jobs
    .map((j, i) => {
      const lines = receiptItemLines(j, { shopView })
        .map(
          (it) =>
            `<span class="li"><span>${escapeHtml(it.text)}</span><span>${escapeHtml(it.amount)}</span></span>`
        )
        .join('');
      return `<tr>
        <td class="n">${i + 1}</td>
        <td>${escapeHtml(j.job_name || 'งาน')}<small>${escapeHtml(jobDateLine(j))}</small>${lines}</td>
        <td class="amt">${escapeHtml(formatBaht(Number(j.total) || 0))}</td>
      </tr>`;
    })
    .join('');

  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>ใบเสร็จ ${escapeHtml(bill.bill_number || '')}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Thai:wght@400;500;700&display=swap" rel="stylesheet" />
<style>
  :root { --purple:#0b2c66; --purple-dark:#071f4a; --purple-soft:#e6ecf7; --ink:#1f2937; --sub:#555; --grey:#8e8e93; --line:#ececf0; --green:#22a06b; --red:#e5484d; }
  *{box-sizing:border-box}
  body{margin:0;background:#f3f5fa;color:var(--ink);font-family:'Noto Sans Thai',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:15px;line-height:1.55;padding:18px}
  .sheet{max-width:520px;margin:0 auto;background:#fff;border-radius:18px;padding:24px;box-shadow:0 3px 18px rgba(7,31,74,.10)}
  /* [23 ธ.ค. 69] ร้านขอ "แสดงรูปที่แนบไปด้วย ใบแจ้งอยู่ฝั่งซ้าย รูปอยู่ฝั่งขวา" — จอกว้างวางเคียงกัน
     จอแคบ (มือถือ) รูปลงไปอยู่ใต้ใบ · ไม่มีรูปแนบ = หน้าเดิมเป๊ะ (ใบอยู่กลาง) · ตอนพิมพ์ซ่อนรูป */
  .layout{display:flex;flex-wrap:wrap;gap:18px;justify-content:center;align-items:flex-start;max-width:1100px;margin:0 auto}
  .layout>.sheet{flex:1 1 440px;max-width:520px;margin:0}
  /* [24 ธ.ค. 69] ร้านสั่ง: "รูปไม่ต้องใหญ่ พอให้เห็นเฉย ๆ ว่าเป็นงานไหน · ไม่เกิน 5 รูป · จัดอัตโนมัติ
     ถ้ามีรูปเดียวหรือไม่ถึง 5" — ภาพย่อ 3:4 เรียงเป็นช่อง: 1 รูป=ช่องเดียว · 2=สองช่อง ·
     3=สามช่อง · 4=สองแถวสองช่อง · 5=สามช่องบน สองช่องล่าง (กว้างตามจำนวนรูป ไม่ยืดเต็ม) */
  .gallery{flex:0 1 250px;background:#fff;border-radius:18px;padding:14px;box-shadow:0 3px 18px rgba(7,31,74,.10)}
  .gallery h2{margin:0 0 10px;font-size:13.5px;color:var(--purple-dark)}
  .gal{display:grid;gap:8px;grid-template-columns:repeat(2,1fr)}
  .gal[data-n="1"]{grid-template-columns:minmax(0,150px)}
  .gal[data-n="3"],.gal[data-n="5"]{grid-template-columns:repeat(6,1fr)}
  .gal[data-n="3"] a{grid-column:span 2}
  .gal[data-n="5"] a{grid-column:span 2}
  .gal[data-n="5"] a:nth-child(4){grid-column:2/span 2}
  .gal[data-n="5"] a:nth-child(5){grid-column:4/span 2}
  .gallery a{display:block;border-radius:8px;overflow:hidden;background:var(--purple-soft);aspect-ratio:3/4}
  .gallery img{display:block;width:100%;height:100%;object-fit:contain}
  /* พิมพ์ลงกระดาษ (A4/A5): ใบซ้าย รูปย่อขวา ไม่มีกรอบ/หัวข้อ — ขนาดย่อเดียวกับบนจอ */
  @media print{
    .layout{display:flex;flex-wrap:nowrap;gap:5mm;max-width:none;align-items:flex-start}
    .layout>.sheet{flex:1 1 auto;min-width:0;max-width:none}
    .gallery{flex:0 0 30%;padding:0;border-radius:0;box-shadow:none;background:none}
    .gallery h2{display:none}
    .gallery a{break-inside:avoid}
  }
  .head{display:flex;align-items:center;gap:12px;border-bottom:1px solid var(--line);padding-bottom:16px}
  .mark{width:46px;height:46px;border-radius:50%;background:${paid ? 'var(--purple)' : '#e8833a'};color:#fff;display:grid;place-items:center;font-size:22px;font-weight:700;flex:none}
  h1{margin:0;font-size:19px;color:var(--purple-dark)}
  .head p{margin:0;font-size:12px;color:var(--grey)}
  .meta{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;background:var(--purple-soft);border-radius:12px;padding:12px;margin:16px 0}
  .meta div{font-size:12.5px}
  .meta b{display:block;color:var(--purple-dark)}
  table{width:100%;border-collapse:collapse;margin-top:6px}
  td{padding:10px 4px;border-bottom:1px solid var(--line);vertical-align:top}
  td.n{width:26px;color:var(--purple);font-weight:700}
  td small{display:block;color:var(--grey);font-size:11.5px}
  /* บรรทัดย่อยของงานที่มีหลายรายการ ลูกค้าจะได้เห็นว่ายอดมาจากอะไรบ้าง */
  .li{display:flex;justify-content:space-between;gap:10px;color:var(--sub);font-size:12.5px;margin-top:3px}
  .li>span:last-child{color:var(--grey);white-space:nowrap}
  td.amt{text-align:right;white-space:nowrap;font-weight:600}
  .total{display:flex;justify-content:space-between;align-items:center;background:var(--purple-soft);border-radius:12px;padding:14px;margin-top:16px}
  .total b{font-size:22px;color:var(--purple)}
  .pay{display:flex;justify-content:space-between;font-size:13.5px;margin-top:10px}
  .paid{color:var(--green);font-weight:600}
  .due{color:var(--red);font-weight:600}
  footer{margin-top:20px;text-align:center;color:var(--grey);font-size:12px}
  .head .who{font-size:14px;color:var(--ink);font-weight:700}
  .shopinfo{margin-top:10px;color:var(--grey);font-size:12px;line-height:1.7}
  .shopfoot{margin-top:6px;white-space:pre-wrap}

  /* QR รับเงินของร้าน — อยู่ท้ายใบ ตรงที่ลูกค้าเพิ่งเห็นยอดที่ต้องจ่าย
     กว้างคงที่ ไม่ยืดตามจอ รหัสที่ถูกยืดจนเบลอคือรหัสที่สแกนไม่ติด */
  .qr{margin-top:14px;padding:12px;border-radius:14px;background:var(--purple-soft);text-align:center}
  .qr-tag{font-size:13px;font-weight:700;color:var(--purple-dark)}
  .qr img{display:block;margin:8px auto 6px;width:210px;max-width:100%;height:auto;
        border-radius:10px;background:#fff;image-rendering:crisp-edges}
  .qr-due{font-size:14px;font-weight:700;color:var(--ink)}
  .print[hidden]{display:none}
  .print{display:block;width:100%;margin-top:18px;padding:12px;border:0;border-radius:12px;background:var(--purple);color:#fff;font:inherit;font-weight:700}
  .print:disabled{opacity:.6}
  /* เลือกขนาดใบ — สลิป (รูป) หรือกระดาษ A5/A4 (พิมพ์) จำขนาดที่เลือกไว้ให้ */
  .size{display:flex;gap:8px;margin-top:16px}
  .size button{flex:1;padding:10px 0;border:0;border-radius:10px;font:inherit;font-weight:700;
        background:var(--purple-soft);color:var(--purple-dark)}
  .size button.on{background:var(--purple);color:#fff}
  .size-hint{margin:6px 0 0;font-size:12.5px;color:var(--ink);opacity:.72;text-align:center}
  /* ตอนพิมพ์ลงกระดาษ: ของที่เป็นปุ่ม/สวิตช์/ราคาภายในร้านไม่ต้องติดไป แต่ QR
     คงไว้ — ลูกค้าสแกนจากกระดาษได้ (ขนาดหน้ากระดาษ A5/A4 ตั้งจาก JS ตอนกดพิมพ์) */
  @media print{body{background:#fff;padding:0}.sheet{box-shadow:none;border-radius:0;max-width:none}.print,.shot,.size,.size-hint,.pick,.warn,.mine{display:none}}

  /* รูปใบเสร็จที่วาดเสร็จแล้ว — เปิดทับหน้าจอ กดค้างที่รูปเพื่อเซฟลงเครื่อง
     ได้เลย ซึ่งเป็นวิธีที่ใช้ได้จริงในเบราว์เซอร์ของ LINE

     ของเดิมจับรูปยัดให้พอดีจอด้วย max-height:70vh ซึ่งบนมือถือแปลว่ารูปกว้าง
     1440 จุดถูกย่อเหลือ ~354 จุด ตัวหนังสือเลยเล็กจนอ่านไม่ออก ตอนนี้ให้รูป
     เต็มความกว้าง แล้วเลื่อนดูส่วนที่เกินจอแทน — ยาวไม่ใช่ปัญหา เล็กสิเป็น

     ร้านส่งรูปมาให้ดูว่าเลขทางขวา (฿5,030 / ฿4,931.43 / คงเหลือ) ถูกตัดหายไป
     ทั้งที่กรอบกว้างถูกต้อง — ของเดิมวางกรอบเป็นลูกของ flex แล้วให้ความกว้าง
     เป็นเปอร์เซ็นต์ พร้อม overflow-x:auto และรูปที่ไม่มี max-width เลย ถ้า
     เบราว์เซอร์คิดความกว้างของกรอบพลาดไปแม้นิดเดียว รูปจะกว้างเกินกรอบแล้วถูก
     ตัดทิ้งเงียบ ๆ ตรงขอบขวา ซึ่งคือฝั่งที่ตัวเลขอยู่พอดี

     ตอนนี้ไม่เดาความกว้างอีกแล้ว: กรอบเป็นบล็อกธรรมดาในกล่องที่จัดกึ่งกลาง และ
     รูปใช้ object-fit:contain ในกรอบที่มีอัตราส่วนเท่ารูปจริง — ต่อให้กรอบกว้าง
     ผิดไปเท่าไหร่ ทั้งใบก็ยังอยู่ในกรอบเสมอ อย่างแย่ที่สุดคือมีขอบว่าง ไม่ใช่เลขหาย */
  .shot{position:fixed;inset:0;background:rgba(31,41,55,.97);z-index:9;overflow:auto;
        overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:14px 14px 0}
  .shot .wrap{max-width:560px;margin:0 auto}
  .shot .frame{overflow:hidden;border-radius:12px;aspect-ratio:var(--ar,auto);
        box-shadow:0 8px 30px rgba(0,0,0,.35);background:#fff;line-height:0}
  .shot .frame img{width:100%;max-width:100%;height:100%;object-fit:contain;display:block}
  /* แตะรูป = ขยายเป็นสองเท่าแล้วเลื่อนซ้ายขวาดู สำหรับตอนอยากเห็นเลขชัด ๆ
     (ขนาดจริงคือ 4 เท่าของจอ ซึ่งใหญ่จนหาตัวเองไม่เจอ) */
  .shot .frame.zoom{overflow-x:auto;aspect-ratio:auto}
  .shot .frame.zoom img{width:200%;max-width:none;height:auto;object-fit:fill}
  .shot .frame{cursor:zoom-in}
  .shot .frame.zoom{cursor:zoom-out}
  .shot p{margin:0;color:#fff;font-size:13.5px;text-align:center}
  .shot .bar{position:sticky;bottom:0;padding:12px 0 14px;
        display:flex;flex-direction:column;gap:10px;align-items:center;
        background:linear-gradient(180deg,rgba(31,41,55,0),rgba(31,41,55,.94) 30%)}
  .shot .row{display:flex;gap:10px;width:100%}
  .shot a,.shot button{flex:1;text-align:center;padding:12px;border:0;border-radius:12px;font:inherit;
        font-weight:700;font-size:14.5px;text-decoration:none}
  .shot a{background:var(--purple);color:#fff}
  .shot button{background:#fff;color:var(--ink)}
  /* ปุ่มแชร์คือทางหลัก ปุ่มดาวน์โหลดเป็นทางสำรองที่ซ่อนไว้จนกว่าจะได้ใช้ */
  .shot #shot-share{background:var(--purple);color:#fff}
  .shot .badge{margin:0 0 10px;background:#fff7ed;color:#b45309;
        border-radius:10px;padding:8px 12px;font-size:13px;font-weight:700;text-align:center}
  .shot [hidden]{display:none}

  /* ราคาที่คิดได้จริง ก่อนร้านปัด — มีเฉพาะตอนร้านเปิดเอง */
  .mine{margin-top:12px;background:#fff7ed;border-radius:12px;padding:12px 14px}
  .mine .tag{display:block;color:#b45309;font-size:12px;font-weight:700}
  .mine .num{display:flex;justify-content:space-between;gap:10px;margin-top:4px;font-weight:700;font-size:16px}
  .mine .up{color:var(--green)}
  .mine .down{color:var(--red)}
  .print.ghost{background:#fff;color:var(--purple-dark);box-shadow:inset 0 0 0 2px var(--purple-soft);margin-top:10px}

  /* ร้านเลือกเองว่าใบของลูกค้าจะมีราคาต่อรายการไหม ใบบนจอเปลี่ยนตามทันที */
  .pick{display:flex;align-items:center;gap:10px;margin-top:14px;font-size:14px;font-weight:600;cursor:pointer}
  .pick input{width:20px;height:20px;accent-color:var(--purple);flex:none}
  .warn{margin:6px 0 0;color:#b45309;font-size:12.5px;line-height:1.5}
  body.no-li .li>span:last-child{display:none}
  [hidden]{display:none!important}
  /* ── แบบใบเสร็จ [28 ธ.ค. 69 ร้านสั่ง "ใบเสร็จทางการแต่ยังน่ารัก เอาทั้งสองแบบ · ชื่อร้าน/โลโก้/ข้อมูลร้านใส่เอง"] ──
     data-eff="card" = การ์ดน่ารัก (ค่าตั้งต้นบนจอ) · "formal" = ทางการ (ค่าตั้งต้นตอนพิมพ์ A4/A5)
     ส่วนของแบบทางการ (ยอดตัวอักษร/ตราชำระแล้ว/ช่องเซ็น/หัวตาราง/ลายน้ำ) ซ่อนไว้ในแบบการ์ด */
  .logo{height:62px;width:auto;max-width:96px;border-radius:8px;object-fit:contain;background:#fff;padding:2px;flex:none}
  .th,.words,.stamp,.sig,.wm{display:none}
  .stbar{margin-top:14px;gap:8px}
  .stbar button{flex:1;padding:9px 0;border:0;border-radius:10px;font:inherit;font-weight:700;background:var(--purple-soft);color:var(--purple-dark)}
  .stbar button.on{background:var(--purple);color:#fff}
  .sheet{position:relative;overflow:hidden}
  body[data-eff="card"] .sheet{padding-top:0}
  body[data-eff="card"] .head{margin:0 -24px;padding:20px 24px 26px;border-bottom:0;color:#fff;background:linear-gradient(160deg,#0b2c66,#2a5aa8)}
  body[data-eff="card"] .head h1,body[data-eff="card"] .head p,body[data-eff="card"] .head .who{color:#fff}
  body[data-eff="card"] .head .mark{background:rgba(255,255,255,.22)}
  body[data-eff="formal"] .head .logo{height:74px;max-width:110px;padding:0}
  body[data-eff="card"] .shopinfo{margin-top:12px}
  body[data-eff="formal"] .sheet{border-radius:6px;padding:30px 28px 26px}
  body[data-eff="formal"] .sheet:before{content:"";position:absolute;left:0;right:0;top:0;height:9px;background:linear-gradient(90deg,#0b2c66,#2a5aa8 60%,#e53a2f)}
  body[data-eff="formal"] .head{border-bottom:0;padding-bottom:4px;align-items:center}
  body[data-eff="formal"] .head .mark{display:none}
  body[data-eff="formal"] .head>div:last-child{display:flex;flex-direction:column}
  body[data-eff="formal"] .head .who{order:-1;font-size:21px;line-height:1.25;color:var(--purple-dark)}
  body[data-eff="formal"] .head h1{font-size:13px;letter-spacing:.14em;color:var(--purple);font-weight:600}
  body[data-eff="formal"] .head h1:after{content:" · " attr(data-en)}
  body[data-eff="formal"] .shopinfo{margin:2px 0 0;font-size:11.5px;color:#5b6784;line-height:1.55}
  body[data-eff="formal"] .meta{background:#f6f8fc;border:1px solid #dbe3f1;border-top:2px solid var(--purple-dark);border-radius:6px 6px 12px 12px;margin:14px 0 10px}
  body[data-eff="formal"] .th{display:table-row}
  body[data-eff="formal"] .th th{background:var(--purple-dark);color:#fff;font-size:12px;font-weight:600;padding:7px 8px;text-align:left}
  body[data-eff="formal"] .th th:first-child{border-radius:8px 0 0 0;width:30px}
  body[data-eff="formal"] .th th:last-child{border-radius:0 8px 0 0;text-align:right}
  body[data-eff="formal"] td{border-bottom:1px dashed #c9d4e8;padding:9px 8px}
  body[data-eff="formal"] .total{background:linear-gradient(135deg,#0b2c66,#1e4c9a);color:#fff;border-radius:12px}
  body[data-eff="formal"] .total b{color:#fff}
  body[data-eff="formal"] .words{display:block;margin-top:10px;font-size:12px;color:#5b6784}
  body[data-eff="formal"] .words b{display:block;margin-top:3px;background:#eef2f9;border-radius:8px;padding:7px 10px;color:var(--ink);font-size:13px}
  body[data-eff="formal"] .stamp{display:block;width:max-content;margin:14px 0 0 6px;transform:rotate(-8deg);border:3px solid var(--green);color:var(--green);border-radius:14px;padding:2px 16px;font-weight:700;font-size:19px;opacity:.85}
  body[data-eff="formal"] .stamp small{display:block;font-size:9px;letter-spacing:.25em;text-align:center}
  body[data-eff="formal"] .sig{display:flex;gap:30px;margin-top:42px;font-size:12px;color:#5b6784;text-align:center}
  body[data-eff="formal"] .sig div{flex:1;border-top:1px solid #a9b8d4;padding-top:5px}
  body[data-eff="formal"] .wm{display:block;position:absolute;right:-30px;bottom:70px;width:260px;opacity:.035;transform:rotate(-12deg);pointer-events:none}
  body[data-eff="formal"] footer{color:var(--purple)}
</style>
</head>
<body data-style="${style}" data-eff="${style === 'formal' ? 'formal' : 'card'}">
  <div class="layout">
  <div class="sheet">
    <div class="head">
      ${logoSrc ? `<img class="logo" src="${escapeHtml(logoSrc)}" alt="" />` : ''}<div class="mark"${logoSrc ? ' hidden' : ''}>${paid ? '✓' : '฿'}</div>
      <div>
        <h1 data-en="${paid ? 'RECEIPT' : 'INVOICE'}">${paid ? 'ใบเสร็จรับเงิน' : 'ใบแจ้งยอด'}</h1>
        ${shop.shop_name ? `<p class="who">${escapeHtml(shop.shop_name)}</p>` : ''}
      </div>
    </div>

    ${
      hasShopDetails(shop) && (shop.address || shop.phone || shop.tax_id)
        ? `<div class="shopinfo">${[
            shop.address,
            shop.phone ? `โทร. ${shop.phone}` : '',
            shop.tax_id ? `เลขประจำตัวผู้เสียภาษี ${shop.tax_id}` : '',
          ]
            .filter(Boolean)
            .map((line) => `<div>${escapeHtml(line)}</div>`)
            .join('')}</div>`
        : ''
    }

    <div class="meta">
      <div><b>เลขที่</b>${escapeHtml(bill.bill_number || '-')}</div>
      <div><b>วันที่</b>${escapeHtml(formatThaiDateTime(bill.issued_at || bill.created_at))}</div>
      <div><b>ลูกค้า</b>${escapeHtml(bill.customer_name || 'ไม่ระบุ')}</div>
    </div>

    <table><tr class="th"><th>ที่</th><th>รายการ</th><th>จำนวนเงิน</th></tr>${rows || '<tr><td colspan="3">ไม่มีรายการ</td></tr>'}</table>

    <div class="total"><span>รวมทั้งสิ้น</span><b>${escapeHtml(formatBaht(Number(bill.total) || 0))}</b></div>
    <div class="pay">
      <span class="paid">รับชำระแล้ว ${escapeHtml(formatBaht(Number(bill.paid_amount) || 0))}</span>
      <span class="due">คงเหลือ ${escapeHtml(formatBaht(Number(bill.balance_due) || 0))}</span>
    </div>
    <div class="words">จำนวนเงินตัวอักษร<b>(${escapeHtml(bahtText(Number(bill.total) || 0))})</b></div>
    ${paid ? '<div class="stamp">ชำระแล้ว<small>PAID</small></div>' : ''}
    <div class="sig"><div>ผู้รับเงิน</div><div>ผู้ชำระเงิน</div></div>
    ${logoSrc ? `<img class="wm" src="${escapeHtml(logoSrc)}" alt="" />` : ''}

    ${
      shopOnly
        ? `<div class="mine">
      <span class="tag">🔒 เฉพาะร้าน · ลูกค้าไม่เห็นส่วนนี้</span>
      <div class="num"><span>ราคายังไม่ปัด ${escapeHtml(shopOnly.listed)}</span><span class="${
        shopOnly.up ? 'up' : 'down'
      }">${escapeHtml(shopOnly.gapText)}</span></div>
    </div>`
        : ''
    }

    ${
      shopView
        ? `<label class="pick">
      <input type="checkbox" id="show-items"${shopOnly ? '' : ' checked'} />
      <span>ให้ลูกค้าเห็นราคาต่อรายการ</span>
    </label>
    <p class="warn" id="show-items-warn" hidden>ยอดย่อยรวมได้ ${escapeHtml(
      shopOnly ? shopOnly.listed : ''
    )} ซึ่งไม่เท่ากับยอดที่เก็บ ${escapeHtml(formatBaht(Number(bill.total) || 0))} นะคะ</p>`
        : ''
    }

    ${
      qrUrl
        ? `<div class="qr">
      <div class="qr-tag">📱 สแกนจ่ายได้เลยค่ะ</div>
      <img src="${escapeHtml(qrUrl)}" alt="QR รับเงินของร้าน" />
      <div class="qr-due">ยอดที่ต้องโอน ${escapeHtml(formatBaht(Number(bill.balance_due) || 0))}</div>
    </div>`
        : ''
    }

    <!-- ขนาดใบ: สลิป = รูปส่งในแชต (เส้นเดิม) · A5/A4 = สั่งพิมพ์จากหน้านี้
         ร้านขอไว้ตรง ๆ ว่า "ใบเสร็จขอมีให้เลือก A5 A4 และสลิปเหมือนเดิม" -->
    ${shopView ? `<div class="size stbar" id="stbar" style="display:flex">
      <button type="button" data-st="card">🧾 แบบการ์ด</button>
      <button type="button" data-st="formal">📄 แบบทางการ</button>
    </div>` : ''}
    <div class="size" id="size">
      <button type="button" id="size-slip" class="on">🧾 สลิป</button>
      <button type="button" id="size-a5">📄 A5</button>
      <button type="button" id="size-a4">📄 A4</button>
    </div>
    <p class="size-hint">สลิป = รูปส่งในแชต · A5 / A4 = พิมพ์ลงกระดาษจากหน้านี้</p>

    <button class="print" id="make">📸 ใบของลูกค้า · บันทึกเป็นรูป</button>
    <button class="print ghost" id="make-paper" hidden>💾 บันทึกเป็นรูป</button>
    ${shopOnly ? '<button class="print ghost" id="make-shop">🔒 ใบของร้าน · มีราคายังไม่ปัด</button>' : ''}
    <footer>ขอบคุณที่ใช้บริการค่ะ 🙏${
      shop.footer_note ? `<div class="shopfoot">${escapeHtml(shop.footer_note)}</div>` : ''
    }</footer>
  </div>
${
  images.length
    ? `  <aside class="gallery" id="gallery" aria-label="รูปงานที่แนบ">
    <h2>🖼️ รูปงาน</h2>
    <div class="gal" data-n="${images.length}">
${images
  .map(
    (im, i) =>
      `    <a href="${escapeHtml(im.url)}" target="_blank" rel="noopener"><img src="${escapeHtml(im.url)}" alt="รูปงาน ${i + 1}" /></a>`
  )
  .join('\n')}
    </div>
  </aside>
`
    : ''
}  </div>

  <div class="shot" id="shot" hidden>
    <div class="wrap">
    ${shopOnly ? '<p class="badge" id="shot-badge" hidden>🔒 ใบนี้มีราคายังไม่ปัด — เก็บไว้ดูเอง อย่าส่งให้ลูกค้านะคะ</p>' : ''}
    <div class="frame" id="shot-frame">
      <img id="shot-img" alt="ใบเสร็จ ${escapeHtml(bill.bill_number || '')}" />
    </div>
    <div class="bar">
      <p id="shot-hint">แตะรูปเพื่อขยายให้เห็นตัวเลขชัด ๆ · แตะค้างไว้เพื่อ “บันทึกรูปภาพ”<br />แล้วส่งให้ลูกค้าในไลน์ได้เลยค่ะ</p>
      <div class="row">
        <button type="button" id="shot-share">📤 ส่ง / บันทึกรูป</button>
        <a id="shot-dl" hidden download="ใบเสร็จ-${escapeHtml(bill.bill_number || 'muangjod')}.png">⬇️ บันทึกลงเครื่อง</a>
        <button type="button" id="shot-close">ปิด</button>
      </div>
    </div>
    </div>
  </div>

<script id="bill-data" type="application/json">${jsonScript(receiptData(bill, shop, shopView, qrUrl, images.filter((im) => im.id && bill.share_token).map((im) => `/r/${encodeURIComponent(bill.share_token)}/photo/${encodeURIComponent(im.id)}`)))}</script>
<script>${SHEET_CANVAS_JS}</script>
<script>${RECEIPT_IMAGE_JS}</script>
<script>
/* สลับแบบใบ (การ์ด/ทางการ) · แบบ auto = การ์ดบนจอ ทางการตอนพิมพ์ */
(function () {
  var b = document.body;
  var bar = document.getElementById('stbar');
  function eff(v) { b.setAttribute('data-eff', v); }
  function mark() {
    if (!bar) return;
    [].forEach.call(bar.querySelectorAll('button'), function (x) {
      x.classList.toggle('on', x.getAttribute('data-st') === b.getAttribute('data-eff'));
    });
  }
  if (bar) {
    [].forEach.call(bar.querySelectorAll('button'), function (x) {
      x.onclick = function () { var v = x.getAttribute('data-st'); b.setAttribute('data-style', v); eff(v); mark(); };
    });
  }
  window.addEventListener('beforeprint', function () { if (b.getAttribute('data-style') === 'auto') eff('formal'); });
  window.addEventListener('afterprint', function () { if (b.getAttribute('data-style') === 'auto') eff('card'); mark(); });
  mark();
})();
</script>
</body>
</html>`;
}

const router = express.Router();

router.get('/:token', async (req, res) => {
  try {
    const bill = await getBillByToken(req.params.token);
    if (!bill) {
      // ใบที่ถูกยกเลิก (เช่นโดนแยกเป็นบิลของแต่ละคน) ลูกค้าอาจถือลิงก์อยู่จริง
      // บอกว่าเกิดอะไรขึ้น ดีกว่าทำเป็นว่าไม่เคยมีใบนี้
      const cancelled = await isCancelledToken(req.params.token);
      const note = cancelled
        ? 'ใบเสร็จนี้ถูกยกเลิกแล้วค่ะ ทางร้านจะออกใบใหม่ให้นะคะ'
        : 'ไม่พบใบเสร็จนี้ค่ะ';
      return res
        .status(404)
        .type('html')
        .send(`<!doctype html><meta charset="utf-8"><p>${escapeHtml(note)}</p>`);
    }
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.set('Cache-Control', 'no-store');
    // The letterhead belongs to whoever issued the bill, and this page is
    // read by the customer with no login — so the shop is looked up from the
    // bill's own owner, never from a session.
    const shop = await getShopProfile(bill.user_id);
    // ?k=... คือกุญแจของร้าน ซึ่งมีอยู่ในลิงก์ที่ร้านได้จากในแอปตัวเองเท่านั้น
    // ลิงก์ที่ยื่นให้ลูกค้าไม่มีติดไปด้วย ใบที่ลูกค้าเปิดจึงไม่มีราคายังไม่ปัดอยู่ใน
    // หน้าเลย — ไม่ใช่มีแล้วซ่อน
    const shopView = isShopKey(req.params.token, String(req.query.k || ''));
    // ลิงก์รูป QR เซ็นสดตอนเปิดหน้า ไม่ได้เก็บลิงก์ไว้ในฐานข้อมูล — ลิงก์ที่เซ็น
    // ไว้มีวันหมดอายุ เก็บไว้แล้ว QR จะหายไปเงียบ ๆ ตอนหมดอายุ
    const qrUrl = Number(bill.balance_due) > 0 ? await defaultQrUrl(bill.user_id) : null;
    // รูปแนบของงานในบิล แสดงข้างใบ — ดึงไม่สำเร็จก็ไม่ทำให้ใบพัง (ไม่มีรูป = หน้าเดิม)
    let images = [];
    try {
      images = await listImagesForJobs((bill.jobs || []).map((j) => j.id), MAX_BILL_IMAGES);
    } catch (err) {
      logger.warn('receipt.images_failed', { message: err?.message });
    }
    res.type('html').send(renderReceiptHtml(bill, shop, { shopView, qrUrl, images, style: String(req.query.s || '') }));
  } catch (err) {
    logger.error('receipt.render_failed', { message: err?.message });
    res.status(500).type('html').send('<!doctype html><meta charset="utf-8"><p>เปิดใบเสร็จไม่สำเร็จค่ะ</p>');
  }
});

/* รูปงานแบบ same-origin ให้ canvas วาดลงรูปใบได้ไม่ติด CORS/taint
 * ต้องมี token ของบิล และรูปต้องเป็นของงานในบิลนั้น (ใน 5 รูปแรกเท่านั้น) — ลิงก์ที่ลูกค้าถือเปิดได้เฉพาะรูปของใบตัวเอง */
/* โลโก้ร้าน same-origin ให้ canvas วาดลงรูปใบได้ · ต้องมี token ของบิล (โลโก้ของร้านที่ออกบิลนี้เท่านั้น) */
router.get('/:token/logo', async (req, res) => {
  try {
    const bill = await getBillByToken(req.params.token);
    if (!bill) return res.status(404).end();
    const file = await readShopLogo(bill.user_id);
    if (!file) return res.status(404).end();
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.set('Cache-Control', 'private, max-age=300');
    res.type(file.fileType).send(file.buffer);
  } catch (err) {
    logger.warn('receipt.logo_failed', { message: err?.message });
    res.status(500).end();
  }
});

router.get('/:token/photo/:id', async (req, res) => {
  try {
    const bill = await getBillByToken(req.params.token);
    if (!bill) return res.status(404).end();
    const jobIds = (bill.jobs || []).map((j) => j.id);
    const list = await listImagesForJobs(jobIds, MAX_BILL_IMAGES);
    const hit = list.find((im) => String(im.id) === String(req.params.id));
    if (!hit) return res.status(404).end();
    const file = await readJobImage(hit.jobId, hit.id);
    if (!file) return res.status(404).end();
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.set('Cache-Control', 'private, max-age=600');
    res.type(file.fileType).send(file.buffer);
  } catch (err) {
    logger.warn('receipt.photo_failed', { message: err?.message });
    res.status(500).end();
  }
});

export default router;
