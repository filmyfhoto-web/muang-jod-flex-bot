import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveMenuCommand } from '../src/utils/menuCommands.js';
import { POSTBACK_ACTIONS } from '../src/utils/validation.js';

/* หน้าคิดราคาด่วน /app/price — ร้านส่งภาพระบบคิดราคาต่อ ตร.ม. มาแล้วสั่ง
 * (29 พ.ย. 69): "อยากเพิ่มปุ่มคิดเงินให้ลูกค้าทันที อยากได้ระบบประมาณนี้
 * จำลองให้ดูหน่อย"
 *
 * หลักที่ปักไว้:
 *   1. เป็นหน้าจำลองทั้งใบ อยู่ฝั่งเครื่องล้วน: ไม่ยิง /api สักเส้น ไม่แตะ
 *      คิวงาน/บัญชีจริง — เรทเก็บใน localStorage ของเครื่องนั้น
 *      [แก้ขอบเขต 4 ธ.ค. 69] ร้านอนุมัติ "หน้าเดียวจบ จด+คิดราคา": การคิดเลข
 *      ยังอยู่ฝั่งเครื่องล้วนเหมือนเดิม แต่เพิ่มทางบันทึกเป็นงานจริงตอนกดปุ่ม
 *      (POST /api/jobs สัญญาเดียวกับหน้าจดทุกช่อง) — /api จึงโผล่ได้เฉพาะ
 *      เส้นทางบันทึกเท่านั้น และ LIFF โหลดแบบขี้เกียจเฉพาะตอนบันทึกใน LINE
 *   2. คณิตตามภาพตัวอย่าง: ตร.ม.×เรท + งานเก็บ, ขั้นต่ำ/ชิ้น, ปัดขึ้นทีละ 10
 *      (เคส 108→110 ของภาพ), งานด่วน %, ค่าออกแบบบวกท้าย
 *      (ตัวเลขจริงยืนยันด้วย Playwright smoke: price-smoke.mjs)
 *   3. ปุ่ม "จดเป็นงาน" พาเข้าฟอร์มจดปกติ (quick=1&name=) — คนเป็นผู้ยืนยัน
 *      [ยกเลิก 4 ธ.ค. 69] หน้าจดเดิมเกษียณ — หน้านี้บันทึกเองแล้ว ปุ่มจึงหายไป
 *      และรับหน้าที่กลับทาง: ?draft=1 ดึงร่างจากแชต (ปุ่ม ✏️ แก้ไข บนการ์ดร่าง)
 *   4. ทางเข้า: action open_price + คำพิมพ์ คิดราคา/คิดเงิน ... (ยังไม่แตะ
 *      ริชเมนู — ร้านขอ "จำลองให้ดู" ก่อน ค่อยเลือกที่วางปุ่มจริง)
 */

const page = readFileSync(new URL('../public/liff/price/index.html', import.meta.url), 'utf8');

test('คิดราคา: คิดเลขฝั่งเครื่องล้วน — /api มีได้เฉพาะเส้นทางกดบันทึก และไม่ล็อกอินก่อนเวลา', () => {
  /* เดิมปัก "ไม่ยิง /api สักเส้น / ไม่มี liff.init" — ร้านอนุมัติหน้าเดียวจบ
   * (4 ธ.ค. 69 "ขึ้นระบบเลยค่ะ" หลังดูม็อก) จึงเปิดช่องแคบ ๆ: บันทึกงานจริง
   * เท่านั้นที่แตะระบบ — เปิดหน้ามาคิดราคายังไม่ต้องล็อกอิน/ไม่ยิงอะไรเลย */
  /* [4 ธ.ค. 69] +2 จุดของร่างจากแชต (GET ตอนเปิดด้วย ?draft=1 · DELETE หลังบันทึก)
   * [4 ธ.ค. 69 รอบบ่าย] +5 จุดของใบเสนอราคา รอจัดทำ: ลิสต์ · เปิดใบ · เก็บ/ทับ
   * (POST/PATCH เส้นเดียว) · ลบจากลิสต์ · ลบหลังกลายเป็นงานจริง
   * [9 ธ.ค. 69] +1 จุด: GET /api/jobs/:id ดึงเลขที่เคยคิดไว้โชว์ — ยิงเฉพาะเมื่อมี
   * ?from=<รหัสงาน> (ลิงก์ 🧮 จากตารางที่ล็อกอินแล้ว) ไม่มี from = เปิดหน้ามาไม่ยิงอะไรเหมือนเดิม */
  const apiCalls = page.match(/fetch\('\/api/g) || [];
  assert.equal(apiCalls.length, 10, 'แตะ /api 10 จุดตามรายการในคอมเมนต์ — ห้ามงอกเงียบ ๆ');
  assert.ok(page.includes("fetch('/api/jobs'"), 'บันทึกเป็นงานจริงผ่านสัญญาเดียวกับหน้าจด');
  assert.ok(page.includes("fetch('/api/config')"));
  assert.ok(page.includes("fetch('/api/draft', { headers:"), 'ดึงร่างจากแชต');
  assert.ok(page.includes("fetch('/api/draft', { method: 'DELETE'"), 'บันทึกแล้วลบร่าง กันการ์ดเดิมบันทึกซ้ำ');
  // LIFF ไม่มี <script src> ในหัวหน้า — inject เฉพาะตอนกดบันทึกใน LINE เท่านั้น
  assert.ok(!page.includes('<script src="https://static.line-scdn.net'), 'ห้ามโหลด SDK ตั้งแต่เปิดหน้า');
  assert.ok(page.includes("sc.src = 'https://static.line-scdn.net/liff/edge/2/sdk.js'"));
  assert.ok(page.includes("localStorage.getItem('mj-sess')"), 'เครื่องจับคู่แล้วบันทึกได้เลย ไม่ต้องพึ่ง LINE');
  assert.ok(page.includes("localStorage.setItem(KEY"));
  assert.ok(page.includes("const KEY = 'mj-price-v1'"));
  assert.ok(page.includes('ระบบจำลอง'), 'บอกตรง ๆ บนหน้าว่าเรทที่ตั้งเป็นระบบจำลองของร้าน');
});

test('คิดราคา: กติกาเงินตามภาพตัวอย่างถูกปักไว้ในโค้ด', () => {
  assert.ok(page.includes('const roundUp = (n, step) => Math.ceil((n - 1e-9) / step) * step;'));
  assert.ok(page.includes('roundUp(Math.max(sqm * p.rate + perPieceAddon, S.minPerPiece), S.roundTo)'));
  assert.ok(page.includes('roundTo: 10'));
  assert.ok(page.includes('minPerPiece: 100'));
  assert.ok(page.includes("{ name: 'ไวนิลธรรมดา', rate: 150, cost: 95 }"), 'เรทตั้งต้นตรงเคส 900 บาทในภาพ');
  assert.ok(page.includes("{ name: 'ตอกตาไก่', price: 0, per: 'piece' }"));
  // ค่าออกแบบบวกท้ายหลังงานด่วน (ไม่โดนคูณ %)
  assert.ok(page.includes('total += rushAdd;'));
  assert.ok(page.includes('total += design;'));
});

test('คิดราคา: ของครบตามภาพ — ป้ายราคาใหญ่ ข้อความไลน์ ตารางไซซ์ มุมของร้าน ตั้งค่า', () => {
  // [4 ธ.ค. 69] btn-jot ออกจากลิสต์ — หน้าจดเดิมเกษียณ หน้านี้บันทึกเองแล้ว
  for (const id of ['p-product', 'p-w', 'p-h', 'p-unit', 'p-qty', 'p-addon1', 'p-addon2', 'p-rush', 'p-design',
    'out-total', 'out-break', 'out-line', 'btn-copy', 'pop-table', 'shop-rows', 'set-box', 'set-save', 'set-reset']) {
    assert.ok(page.includes(`id="${id}"`), id);
  }
  assert.ok(!page.includes('btn-jot'), 'ปุ่มจดเป็นงานต้องไม่เหลือซาก');
  assert.ok(page.includes('ราคาไซซ์ยอดนิยม'));
  // จอคอม (ร้านถาม 29 พ.ย. 69): จัดสองคอลัมน์แบบภาพต้นแบบ — ฟอร์มซ้าย ราคาขวา
  assert.ok(page.includes('@media (min-width: 980px)'));
  for (const id of ['card-form', 'card-total', 'card-msg', 'card-shop', 'card-pop']) {
    assert.ok(page.includes(`id="${id}"`), id);
  }
  // ร้านขอสลับข้าง (29 พ.ย. 69): ราคาอยู่ซ้าย ฟอร์มกรอกอยู่ขวามือ (sticky)
  assert.ok(page.includes('grid-template-columns: 1fr 430px'));
  // [4 ธ.ค. 69] เพิ่มการ์ดจ่ายเงินแถว 2 ฝั่งซ้าย — ฟอร์มขวาเลยยืดเป็น span 5
  // [4 ธ.ค. 69 รอบบ่าย] เพิ่มกล่องใบเสนอราคา รอจัดทำ แถว 6 → ฟอร์มยืดเป็น span 6
  assert.ok(page.includes('#card-form { grid-column: 2; grid-row: 1 / span 6; position: sticky; top: 10px; }'));
  assert.ok(page.includes('#card-total { grid-column: 1; grid-row: 1; }'));
  assert.ok(page.includes('#card-pay { grid-column: 1; grid-row: 2; }'));
  assert.ok(page.includes('#card-pq { grid-column: 1; grid-row: 6; }'));
  assert.ok(page.includes('สำหรับร้าน (ไม่ต้องโชว์ลูกค้า)'));
  assert.ok(page.includes('ไม่ต่ำกว่าทุน'));
  // [4 ธ.ค. 69] หน้าจดเดิมเกษียณ — ห้ามมีลิงก์/ทางเด้งไปหน้านั้นเหลือในหน้านี้
  assert.ok(!page.includes('/app/jot'), 'ร่องรอยหน้าจดเดิมต้องหมด');

  /* ร้านขอเพิ่ม (29 พ.ย. 69): กรอกพื้นที่เป็น ตร.ม. ตรง ๆ ได้ · บันทึกเป็น
   * รูปภาพใบเสนอราคา (มีขนาด/รายละเอียดรายบรรทัด + ยอดเป็นตัวอักษรไทย)
   * ตัวเลข/ตัวอักษรยืนยันจริงใน price-smoke.mjs */
  assert.ok(page.includes('<option value="sqm">ตร.ม. (พื้นที่ตรง)</option>'));
  assert.ok(page.includes("const direct = inp.unit === 'sqm';"));
  assert.ok(page.includes('function bahtText(n)'));
  assert.ok(page.includes("'เอ็ด'") && page.includes("'ยี่สิบ'") && page.includes("'สตางค์'"));
  assert.ok(page.includes('function quoteImage()'));
  // 1 ธ.ค. 69: รูปรองรับใบรวมหลายรายการ — ยอดท้ายใบเปลี่ยนชื่อเป็น sum (รวมรายการ หรือชิ้นเดียว)
  assert.ok(page.includes('bahtText(sum)'), 'ยอดตัวอักษรอยู่บนรูป');
  // รูปของลูกค้า (ร้านสั่ง 29 พ.ย. 69): ไม่โชว์เรทต่อ ตร.ม. — เห็นแค่ราคา/ชิ้น
  // หัวรูปเป็น "ร้านนัฐภรณ์ เชียงกลาง" + บรรทัดกำกับว่าเป็นใบเสนอราคา ไม่ใช่เอกสารออกจริง
  assert.ok(page.includes('ราคา ${baht(c.perPiece)} บาท/ชิ้น × ${inp.qty} ชิ้น'));
  // (บนจอของร้านยังโชว์ "คิดเรท" ตามเดิม — ที่ห้ามคือบรรทัดเรทบนรูป ซึ่งเคยลงท้าย "→")
  assert.ok(!page.includes('เรท ${baht(c.p.rate)} บาท/ตร.ม. →'), 'เรทห้ามโผล่บนรูปลูกค้า');
  assert.ok(page.includes("'ร้านนัฐภรณ์ เชียงกลาง'"));
  assert.ok(page.includes('เอกสารนี้เป็นการเสนอราคาก่อนจัดทำงานเท่านั้น ไม่ใช่เอกสารที่ออกจริง'));
  // "งานด่วน" ไม่ขึ้นบนรูป/ข้อความให้ลูกค้า (ร้านสั่ง 29 พ.ย. 69) — ค่าด่วนรวมในยอดเงียบ ๆ
  // (บนจอของร้านยังแจกแจง "งานด่วน +% = ..." ใน out-break ตามเดิม)
  assert.ok(!page.includes('งานด่วน +${S.rushPct}% = ${baht(c.rushAdd)} บาท`]'), 'บรรทัดด่วนบนรูปต้องหาย');
  assert.ok(!page.includes("' (งานด่วน)'"), 'วงเล็บด่วนในข้อความไลน์ต้องหาย');
  for (const id of ['btn-img', 'imgview', 'iv-img', 'iv-share', 'iv-dl', 'iv-close']) {
    assert.ok(page.includes(`id="${id}"`), id);
  }
  assert.ok(page.includes('แตะรูปค้างไว้'), 'ทางหนีทีไล่เมื่อแชร์/ดาวน์โหลดไม่ได้');
});

test('คิดราคา: ทางเข้า open_price ครบวงจร (ปุ่ม/คำพิมพ์/handler)', () => {
  assert.ok(POSTBACK_ACTIONS.includes('open_price'));
  for (const t of ['คิดราคา', 'คิดเงิน', 'เครื่องคิดราคา']) assert.equal(resolveMenuCommand(t), 'open_price', t);
  const links = readFileSync(new URL('../src/actions/webLinks.js', import.meta.url), 'utf8');
  assert.ok(links.includes('export async function openPrice'));
  assert.ok(links.includes("liffPage('price')"));
  const handler = readFileSync(new URL('../src/handlers/postbackHandler.js', import.meta.url), 'utf8');
  assert.match(handler, /case 'open_price':\n\s*return openPrice\(ctx\);/);
});

test('คิดราคา: รายการหลายป้ายรวมยอด + แก้ราคาได้ + บริบทจากตาราง (ร้านขอ 1 ธ.ค. 69)', () => {
  /* "เพิ่มการคิดราคาพร้อมกันหลายๆป้ายแล้วรวมเงินให้หน่อย และสามารถแก้ราคาได้"
   * + "ดูคำนวนราคาพร้อมส่งราคาให้ลูกค้าไม่ได้" — ตัวเลข/พฤติกรรมจริงยืนยันใน price-smoke.mjs */
  for (const id of ['btn-add', 'cartbox', 'list-rows', 'list-n', 'list-total', 'list-clear', 'ctxbar', 'ctx-who', 'ctx-x']) {
    assert.ok(page.includes(`id="${id}"`), id);
  }
  // รายการอยู่ข้ามการสลับหน้า (ปิดแท็บแล้วหาย) — ยังเป็นหน้าจำลองฝั่งเครื่องล้วนเหมือนเดิม
  assert.ok(page.includes("const CART_KEY = 'mj-price-cart'"));
  assert.ok(page.includes('sessionStorage.getItem(CART_KEY'));
  // ข้อความไลน์โหมดหลายรายการ: บรรทัดละป้าย + บรรทัดรวม (ขึ้นบรรทัดจริงด้วย pre-line)
  // [11 ธ.ค. 69] นับรวมบรรทัดที่กำลังคิดบนฟอร์มด้วย (allLines/allTotal) — ไม่ต้องกด ➕ ก่อน
  assert.ok(page.includes('รวม ${lines.length} รายการ = ${baht(allTotal())} บาท'));
  assert.ok(page.includes('white-space: pre-line'));
  // แก้ราคารายบรรทัดด้วยมือ = เลขนั้นคือตัวจริง (ยอดรวม/ข้อความ/รูปตามที่แก้)
  assert.ok(page.includes('cart[i].price = Math.max(0, Number(e.target.value) || 0)'));
  // บริบทจากปุ่ม 🧮 ในตาราง (?cust/?job) ติดหัวข้อความ/รูป และถอดออกได้
  assert.ok(page.includes("qp.get('cust')") && page.includes("qp.get('job')"));
  assert.ok(page.includes('history.replaceState'));
  assert.ok(page.includes("rows.unshift(['cust', `สำหรับ: ${ctxLine()}`])"), 'ชื่อลูกค้าขึ้นบนรูปด้วย');
});

test('คิดราคา: ช่องชื่อลูกค้า/ชื่องาน (ร้านขอ 2 ธ.ค. 69) — หน้าหลักใหม่ แถบ 3 ปุ่ม + รับร่างจากแชต', () => {
  /* "ใส่ชื่อคนที่สั่งละชื่อไวนิลงานตรงนี้เลยได้ไหม หากกดจดเป็นงานจะได้ขึ้นหน้านั้นเลย"
   * [แก้ขอบเขต 4 ธ.ค. 69] การพกเลขไปหน้าจดถูกยกเลิกพร้อมหน้าจดเดิม ("เอาจดเดิม
   * ออกค่ะ") — หน้านี้บันทึกเองจบในตัว และรับช่วงปุ่ม ✏️ แก้ไข บนการ์ดร่างในแชต
   * (รวมร่างที่ม่วงอ่านจากรูป) ผ่าน ?draft=1 · พฤติกรรมกดจริงอยู่ใน price-smoke.mjs */
  assert.ok(page.includes('id="p-cust"') && page.includes('id="p-job"'));
  // ชื่อที่พิมพ์ติดหัวข้อความ/รูปทันที — ลิงก์ ?cust/?job จากตารางเทลงช่องให้
  assert.ok(page.includes("($('#p-cust').value || '').trim()"));
  // แถบล่าง 3 ปุ่ม หน้านี้เป็นแท็บแรก (พินรวมของทั้งแถบอยู่ใน webApp.test.js)
  assert.ok(page.includes('จด+คิดราคา'));
  // ร่างจากแชต: โหลดเมื่อ ?draft=1 เท่านั้น ยอดบรรทัดลงตะกร้าตรง ๆ ไม่คิดทับ
  assert.ok(page.includes("if (qp.get('draft') === '1') loadChatDraft()"));
  assert.ok(page.includes('const total = it.total != null ? Number(it.total) || 0 : r2((Number(it.unit_price) || 0) * qty)'),
    'ยอดจากแชตคือเลขจริง — ห้ามให้ฟอร์มคำนวณทับ (กติกาเดียวกับหน้าจดเดิม)');
  // ไม่เจอร่าง (บันทึก/ยกเลิกไปแล้ว) ต้องบอกตรง ๆ ไม่ใช่เงียบ
  assert.ok(page.includes('ไม่เจอร่างในแชตแล้วค่ะ'));
  // นอกไลน์ยังไม่จับคู่: เด้งไปจับคู่แล้วกลับมาพร้อม ?draft=1 เดิม (ร่างไม่หาย)
  assert.ok(page.includes("encodeURIComponent('/app/price/?draft=1')"));
});

test('คิดราคา: หน้าเดียวจบ — ชิปจ่ายเงิน + บันทึกเป็นงานจริง (ร้านอนุมัติ 4 ธ.ค. 69)', () => {
  /* "เอาเป็นหน้าเดียวกันเลยได้ไหมคะ ชอบการจดแล้วเห็นราคาเลยในภาพแรกมากๆ
   * แต่เพิ่มช้อยลงบัญชีเหมือนภาพ2" → "ขึ้นระบบเลยค่ะ"
   * พฤติกรรมกดจริง (กรอก→เลือกจ่าย→บันทึก→payload) ยืนยันใน price-smoke.mjs */
  for (const id of ['card-pay', 'p-paid', 'p-charge', 'p-jobdate', 'p-due', 'p-ship', 'p-note',
    'btn-save', 'save-total', 'save-chip', 'savedbox', 'pay-got', 'pay-owe']) {
    assert.ok(page.includes(`id="${id}"`), id);
  }
  // ชิปจ่ายเงินชุดเดียวกับหน้าจดเป๊ะ: '' ยังไม่จ่าย · account ลงบัญชี · cash/transfer จ่ายครบ
  for (const v of ['data-pay=""', 'data-pay="account"', 'data-pay="cash"', 'data-pay="transfer"']) {
    assert.ok(page.includes(v), v);
  }
  assert.ok(page.includes("payMethod === 'cash' || payMethod === 'transfer'"), 'จ่ายครบ = รับเท่ายอดเก็บ');
  assert.ok(page.includes('payFull() ? chargeAmt : Math.min('), 'มัดจำห้ามเกินยอดเก็บ (กติกาเดียวกับหน้าจด)');
  // สัญญา /api/jobs แบบเดียวกับหน้าจด: เซิร์ฟเวอร์เป็นคนแสตมป์สถานะเงินเอง — หน้านี้ห้ามเดา
  assert.ok(!page.includes('payment_status'), 'ห้ามส่ง/คิดสถานะเงินเองจากหน้านี้');
  assert.ok(page.includes("'pricejot-' + crypto.randomUUID()"), 'clientRef กันบันทึกซ้ำ');
  assert.ok(page.includes("Authorization: 'Bearer ' + token"));
  // รายการจากตะกร้า = บรรทัดละป้าย จำนวน 1 ราคาเท่าที่เห็น (เลขที่แก้มือคือตัวจริง ไม่มีเศษหาร)
  assert.ok(page.includes('quantity: 1, unit_price: r2(Number(it.price) || 0)'));
  assert.ok(page.includes("item_name: 'ค่าส่ง'"), 'ค่าส่งเป็นรายการแยก เห็นชัดในตาราง');
  // วิธีคิดติดไปในหมายเหตุงาน รูปแบบเดียวกับหน้าจด (ตาราง 🖼 ในหน้าตารางอ่านต่อได้เลย)
  // [4 ธ.ค. 69 รอบค่ำ] หัวเลือกตามของในใบ: ตร.ม. ล้วน (ป้าย/สติ๊กเกอร์) ใช้หัวเดิม
  // มีของคิดต่อใบ/ต่อชิ้นปน (โปสการ์ด/กรอบลอย) ใช้ "วิธีคิด" — หน้าใบงานรู้จักทั้งคู่
  assert.ok(page.includes("works.every((w) => / ตร\\.ม\\. × /.test(w)) ? 'คิดตาม ตร.ม. — ' : 'วิธีคิด — '"));
  assert.ok(page.includes("works.length ? workHead + works.join(' | ')"));
  // ราคาที่ลูกค้าจ่ายจริง (ปัดราคา) → customerTotal; เว้นว่าง = ตามยอดรวม (เซิร์ฟเวอร์เติม)
  assert.ok(page.includes('customerTotal: charge'));
  // นอกไลน์ไม่มีเครื่องจับคู่ → พาไปหน้าจับคู่แล้วกลับมาที่เดิม (ร่างค้างเครื่องไว้แล้ว)
  assert.ok(page.includes("'/app/sheet/?back=' + encodeURIComponent('/app/price/')"));
  assert.ok(page.includes("const HEAD_KEY = 'mj-price-head'"), 'หัวใบร่างค้างเครื่องกันหาย');
});

test('คิดราคา: ใบเสนอราคา รอจัดทำ — เก็บทั้งใบขึ้นระบบ เปิดแก้ได้ แปลงเป็นงานแล้วใบหาย (ร้านขอ 4 ธ.ค. 69)', () => {
  /* "เพิ่มหน้า ออกใบเสนอราคา รอจัดทำ เผื่อเราจะได้กลับมาแก้ไขทีหลัง"
   * ตามแนวหน้าเดียวจบ: กล่อง 📋 อยู่ในหน้านี้เลย + ปุ่ม 📝 ที่แถบล่าง
   * พฤติกรรมกดจริง (เก็บ→ลิสต์→เปิดแก้→ทับ→เป็นงานจริง→ใบถูกลบ) อยู่ใน price-smoke.mjs */
  for (const id of ['card-pq', 'pq-box', 'pq-n', 'pq-list', 'btn-quote']) {
    assert.ok(page.includes(`id="${id}"`), id);
  }
  assert.ok(page.includes("fetch('/api/pquotes'"), 'คุยกับเส้นใบเสนอราคาของตัวเอง');
  // ป้ายเดียวบนฟอร์มยังไม่ได้เก็บ → กด 📝 แล้วเก็บลงรายการให้เองก่อน (ราคานิ่ง ไม่ไหลตามเรท)
  assert.ok(page.includes('if (!cart.length && !pushCurrentLine())'));
  // แก้ใบเดิมอยู่ → ปุ่มกลายเป็น บันทึกทับ (PATCH ใบเดิม ไม่งอกใบใหม่)
  assert.ok(page.includes("method: pqId ? 'PATCH' : 'POST'"));
  assert.ok(page.includes('บันทึกทับ'));
  // กดบันทึกเป็นงานจริงแล้ว ใบรอจัดทำถูกลบ — กันมีสองสำเนาให้งง
  assert.ok(page.includes("fetch('/api/pquotes/' + pqId, { method: 'DELETE'"));
  // ลิสต์โหลดเมื่อจำเป็น: เปิดหน้ามาคิดเลขไม่ล็อกอิน (sess ค่อยโหลดเงียบ ๆ)
  assert.ok(page.includes("$('#pq-box').addEventListener('toggle'"));
  assert.ok(page.includes("if (localStorage.getItem('mj-sess')) pqRefresh()"));
});

test('คิดราคา: หมวดสินค้าตามบอร์ดราคา 3 ใบของร้าน (ร้านส่งบอร์ด 4 ธ.ค. 69)', () => {
  /* "ใส่เรทราคาพวกนี้ให้หน่อยในหน้า จดและคิดราคา โดยแยกเป็นหมวดหมู่ให้หน่อยนะคะ
   * จะได้ใช้งานง่าย ออกแบบให้โอเคน่าใช้ด้วยค่ะ" — แถวแท็บ 4 หมวดบนการ์ดฟอร์ม
   * ป้าย ตร.ม. (เดิม) · โปสการ์ด · สติ๊กเกอร์แผ่น · กรอบลอย — เลขทุกตัวลอกจากบอร์ด
   * พฤติกรรมกดจริง (สลับหมวด คิดเลข ลงตะกร้า บันทึก) อยู่ใน price-smoke.mjs */
  for (const m of ['sign', 'pc', 'st', 'fr']) {
    assert.ok(page.includes(`data-mode="${m}"`), `แท็บหมวด ${m}`);
    assert.ok(page.includes(`id="pane-${m}"`), `ชุดช่องกรอกหมวด ${m}`);
  }
  // โปสการ์ด: บาท/ใบ ตามช่วงจำนวน — ตารางบนบอร์ด "โปสการ์ด UPDATE 2025" ทั้ง 4 แถว
  assert.ok(page.includes('const PC_QTY_STEPS = [100, 300, 500, 1000, 2000]'));
  assert.ok(page.includes("'4x6-1': [7, 6, 5, 4, 3]"));
  assert.ok(page.includes("'4x6-2': [8, 7, 6, 5, 4]"));
  assert.ok(page.includes("'5x7-1': [8, 7, 6, 5, 4]"));
  assert.ok(page.includes("'5x7-2': [9, 8, 7, 6, 5]"));
  assert.ok(page.includes('(ใบละ ${per}) = ${total}'), 'วิธีคิดโปสการ์ดลงหมายเหตุงาน');
  // สติ๊กเกอร์กระดาษ: บาท/ตร.ม. ตามยอดรวม + 6 แผ่น = 1 ตร.ม. ตามบอร์ด
  assert.ok(page.includes('const SHEETS_PER_SQM = 6'));
  assert.ok(page.includes('[15, 180,'));
  assert.ok(page.includes('[10, 200,'));
  assert.ok(page.includes('[4, 250,'));
  assert.ok(page.includes('[0, 300,'));
  // ห้ามปัด ตร.ม. ก่อนคูณ — 20 แผ่น ต้องได้ 1,000 พอดีแบบบอร์ด (ไม่ใช่ 999)
  assert.ok(page.includes('const total = r2(sqmX * rate)'));
  assert.ok(page.includes("stFrom === 'sqm'"), 'ช่องแผ่น/ตร.ม. ผูกกัน ช่องที่พิมพ์เป็นตัวตั้ง');
  // กรอบลอย: ราคาตายตัว 10 ขนาด รวมอัดรูปแล้ว — ครบตามบอร์ด
  for (const pin of ["['4×6', 90]", "['5×7', 120]", "['6×8', 150]", "['8×10', 200]",
    "['8×12', 240]", "['12×18', 400]", "['16×20', 580]", "['16×24', 650]",
    "['20×24', 1000]", "['20×30', 1200]"]) {
    assert.ok(page.includes(pin), `กรอบลอย ${pin}`);
  }
  assert.ok(page.includes('(ชิ้นละ ${p}) = ${total}'), 'วิธีคิดกรอบลอยลงหมายเหตุงาน');
  // ของหมวดใหม่เข้าท่อเดียวกับป้ายทุกจุด: ตะกร้า/ยอดใบ/บันทึก — ไม่มีท่อเงินใหม่
  // [8 ธ.ค. 69] บรรทัดใหม่เริ่มด้วยชื่อว่าง (name: '') — ก่อนหน้านี้เทชื่องานทั้งใบลงทุกแถว
  assert.ok(page.includes("cart.push({ name: '', label: catCalc.label, price: catCalc.price, work: catCalc.work })"));
  assert.ok(page.includes('catCalc ? catCalc.price : 0'), 'ยอดใบนับหมวดใหม่ตอนยังไม่ลงตะกร้า');
  assert.ok(page.includes('item_name: catCalc.label'), 'บันทึกเป็นงานได้โดยไม่ต้องลงตะกร้าก่อน');
  // การ์ดเฉพาะงานป้าย (มุมกำไร/ไซซ์ยอดนิยม) พักตอนอยู่หมวดอื่น — กันงง
  assert.ok(page.includes("$('#card-shop').hidden = mode !== 'sign'"));
  assert.ok(page.includes("$('#card-pop').hidden = mode !== 'sign'"));
  // ตารางเรทอ้างอิงในหน้า วาดจากชุดตัวเลขเดียวกับที่ใช้คิดจริง (ไม่พิมพ์ซ้ำสองที่)
  assert.ok(page.includes("$('#pc-table tbody').innerHTML = Object.entries(PC_PRICE)"));
  assert.ok(page.includes("$('#st-table tbody').innerHTML = ST_TIERS"));
  // จำหมวดล่าสุดไว้ในเครื่อง — เปิดมาเจอหมวดที่ใช้ประจำเลย
  assert.ok(page.includes("localStorage.setItem('mj-price-mode', mode)"));
});

test('คิดราคา: ตารางเรทโปสการ์ด/สติ๊กเกอร์แตะแก้เลขได้ จำไว้ในเครื่อง คืนค่าบอร์ดได้ (ร้านขอ 23 ธ.ค. 69)', () => {
  /* "แก้ไขราคาในตารางได้" — ตัวเลขบอร์ดยังเป็นค่าตั้งต้น (PC_BOARD/ST_BOARD เก็บสำเนา)
   * ที่ร้านแก้เองเก็บเฉพาะช่องที่ต่างจากบอร์ดใน localStorage ไม่ส่งขึ้นเซิร์ฟเวอร์
   * (ราคาในใบยังถูกเซิร์ฟเวอร์คำนวณ/รับตามเดิม — ไม่มีท่อเงินใหม่) */
  assert.ok(page.includes("const RATE_KEY = 'mj-price-rates-v1'"));
  assert.ok(page.includes('const PC_BOARD = JSON.parse(JSON.stringify(PC_PRICE))'));
  assert.ok(page.includes('data-pc="${k}|${i}"') && page.includes('data-st="${i}"'), 'ช่องตัวเลขในตารางเป็น input');
  assert.ok(page.includes("$('#pc-table').addEventListener('change', onRateEdit)"));
  assert.ok(page.includes("$('#st-table').addEventListener('change', onRateEdit)"));
  // ค่าว่าง/ติดลบ/เกินพิกัด ไม่ถูกรับ — ย้อนเป็นค่าเดิม ไม่ปล่อยให้ราคากลายเป็น 0 เงียบ ๆ
  assert.ok(page.includes("inp.value.trim() === '' || !Number.isFinite(v) || v < 0 || v > 1e6"));
  assert.ok(page.includes('id="pc-reset"') && page.includes('id="st-reset"'), 'ปุ่มคืนเรทตามบอร์ด');
  // ไม่ยิง API เพิ่ม (นับ fetch('/api ไม่ขยับ)
  assert.ok(!/fetch\('\/api[^']*rates/.test(page));
});

test('คิดราคา: หมวดบัตรรันนัมเบอร์ — ตารางแบบโปสการ์ด ชื่อแถว/ราคาร้านใส่เอง ไม่มีเลขตั้งต้น (ร้านขอ 23 ธ.ค. 69)', () => {
  assert.ok(page.includes('data-mode="rn"') && page.includes('บัตรรันนัมเบอร์</button>'));
  assert.ok(page.includes('id="pane-rn"') && page.includes('id="rn-table"') && page.includes('id="rn-qty"'));
  // ไม่มีราคาตั้งต้น: แถวเริ่มต้นว่างทั้งแถว ราคาไม่ถูกเดา — ช่องว่างแปลว่ายังไม่มีราคา ไม่ใช่ 0
  assert.ok(page.includes("const RN = { rows: [{ n: '', p: ['', '', '', '', ''] }], sel: 0 }"));
  assert.ok(page.includes("raw === '' || !(per > 0)"), 'ช่วงที่ยังไม่ใส่ราคา ไม่คิดเงินให้เงียบ ๆ');
  // ช่วงจำนวนใช้ขั้นเดียวกับโปสการ์ด และจำตารางไว้ในเครื่อง ไม่ส่งเซิร์ฟเวอร์
  assert.ok(page.includes('const i = pcTierIdx(qty);') && page.includes("const RN_KEY = 'mj-price-rn-v1'"));
  assert.ok(page.includes('work: `บัตรรันนัมเบอร์${nm} × ${qty} ใบ (ใบละ ${per}) = ${total}`'));
  // เป็นหมวดที่ต้องแตะก่อนถึงนับเป็นรายการค้าง (เหมือนโปสการ์ด/สติ๊กเกอร์) เพราะตารางจำราคาข้ามครั้ง
  assert.ok(page.includes("const NEEDS_TOUCH = ['pc', 'st', 'fr', 'rn']"));
});

test('คิดราคา: ปุ่ม 🧹 เริ่มใบใหม่ + ออกใบงานจากใบรอจัดทำแล้วไปหน้าใบงานเลย (ร้านขอ 4 ธ.ค. 69)', () => {
  /* "เพิ่มปุ่มรีเซทหน้าว่าง โดยล้างการคำนวนทั้งหมด" และ "ตรงใบรอจัด หากกด
   * ออกใบงานแล้วควรไปเป็นเอกสารใบงานได้เลย" — พฤติกรรมกดจริงอยู่ใน price-smoke */
  assert.ok(page.includes('id="btn-reset"'), 'ปุ่มเริ่มใบใหม่บนหัวฟอร์ม');
  assert.ok(page.includes('function resetBill()'));
  // ล้างครบทุกก้อนของใบ: หัวใบ ตะกร้า ชิปเงิน ใบที่เปิดแก้ ร่าง ชื่อจากลิงก์
  assert.ok(page.includes("for (const id of HEAD_IDS) $('#' + id).value = ''"));
  assert.ok(page.includes('ล้างใบนี้ทั้งหมดแล้วเริ่มใบใหม่เลยนะคะ'), 'มี confirm กันมือลั่น');
  // เรทตั้งค่าของร้านต้องไม่ถูกแตะ — resetBill ห้ามยุ่งกับ S/persist
  const resetBody = page.slice(page.indexOf('function resetBill()'), page.indexOf("$('#btn-reset').onclick"));
  assert.ok(!resetBody.includes('persist('), 'ห้ามล้างเรทของร้าน');
  assert.ok(!resetBody.includes('S.products'), 'ห้ามแตะสินค้าในตั้งค่า');

  // ออกใบงานหนึ่งแตะจากลิสต์: เปิดใบแบบเงียบ → ท่อบันทึกเดิม → พาไปหน้าใบงาน
  assert.ok(page.includes('class="pq-job"'), 'ปุ่มออกใบงานบนแถวใบรอจัดทำ');
  assert.ok(page.includes('pqOpen(q.id, { quiet: true })'));
  assert.ok(page.includes('await saveAsJob()'));
  assert.ok(page.includes('const fromPq = Boolean(pqId)'));
  assert.ok(page.includes("location.href = '/app/sheet/' + (payload.customerName"), 'เซฟจากใบรอจัดทำแล้วไปหน้าใบงาน');
  // กำลังจะย้ายหน้า — ลบใบ/ร่างต้องรอให้เสร็จก่อน ไม่งั้นใบค้างเป็นซอมบี้
  assert.ok(page.includes("await fetch('/api/pquotes/' + pqId, { method: 'DELETE'"));
  assert.ok(page.includes("await fetch('/api/draft', { method: 'DELETE'"));
});

test('คิดราคา: หมวดตรายาง (คิดเป็นอัน ราคาจำให้) + เรทซิงก์เข้าแอปแชตตอนฝัง (ร้านขอ 5 ธ.ค. 69)', () => {
  const page = readFileSync(new URL('../public/liff/price/index.html', import.meta.url), 'utf8');
  // หมวดตรายาง: ปุ่ม + ช่อง + คิดเป็นอัน และไม่เดาราคาแทนร้าน (ไม่มีเลขราคาตั้งต้น)
  assert.ok(page.includes('data-mode="rs"'), 'ปุ่มหมวดตรายาง');
  assert.ok(page.includes('id="pane-rs"'));
  assert.ok(page.includes('function calcRs()'));
  // [11 ธ.ค. 69] เพิ่มหมวด กรอบรูป (fm) ต่อท้ายรายการ — หมุดเดิมของตรายางปรับตามพร้อมกัน
  assert.ok(page.includes("calcRs() : mode === 'fm' ? calcFm() : mode === 'rn' ? calcRn() : calcFr()"), 'paintCat ต้องรู้จักหมวดตรายาง (+ กรอบรูป)');
  assert.ok(page.includes("['sign', 'pc', 'st', 'fr', 'rs', 'fm', 'rn']"), 'applyMode ซ่อน/โชว์ pane ตรายาง/กรอบรูป');
  const rs = page.slice(page.indexOf('function calcRs()'), page.indexOf('function paintFrGrid()'));
  assert.ok(rs.includes('r2(per * qty)'), 'รวม = ราคาต่ออัน × จำนวน');
  assert.ok(!/DEFAULTS[\s\S]{0,40}stamp/.test(page), 'ห้ามตั้งราคาตรายางแทนร้าน');
  // ราคาล่าสุดต่อชนิดถูกจำไว้กับเรท (persist) — ไม่ต้องตั้งใหม่ทุกครั้ง
  assert.ok(page.includes('S.stamp = {'));
  // เรทซิงก์: ฝังในแอปแชตแล้วขอเรทกลับมา + ส่งเมื่อบันทึก — เฉพาะเว็บที่ฝังเท่านั้น
  assert.ok(page.includes("type: 'rates-get'"));
  assert.ok(page.includes("type: 'rates-set'"));
  assert.ok(page.includes("d.source !== 'natta-chat'"), 'รับเรทเฉพาะจากแอปแชต');
  assert.ok(page.includes('e.origin !== tgt'), 'เช็กต้นทางข้อความก่อนเชื่อ');
});

test('คิดราคา: บรรทัดที่กำลังคิดบนฟอร์มเข้ารายการ/ยอด/ข้อความ/รูป/บันทึกเอง ไม่ต้องกด ➕ (ร้านขอ 11 ธ.ค. 69)', () => {
  const page = readFileSync(new URL('../public/liff/price/index.html', import.meta.url), 'utf8');
  /* [8 ธ.ค. 69] ร้านถาม "ทำไมระบบไม่ขึ้นเวลาคิดเงินจากการกรอก" → แถบเตือน + กล่องถามก่อนบันทึก
   * [11 ธ.ค. 69] ร้านบอกต่อ "ถ้าใส่รายการตรงคิดราคา ในใบคิดหลายอันก็มาพร้อมกันเลย" —
   * แทนที่กล่องถาม (askKeepPending) ทั้งหมด: บรรทัดที่กำลังคิดนับรวมทุกที่ทันที */
  assert.ok(page.includes('id="pend"'), 'แถวสุดท้ายในกล่องรายการ: กำลังคิด');
  assert.ok(page.includes('id="pend-label"'));
  assert.ok(page.includes('id="pend-amt"'));
  assert.ok(page.includes('id="pend-add"'), 'ปุ่มเก็บเป็นรายการ (ล็อกให้แก้ชื่อ-ราคาได้)');
  assert.ok(page.includes("$('#pend-add').onclick = () => $('#btn-add').onclick()"), 'เก็บเป็นรายการ = ปุ่ม ➕ เดิม (ท่อเดียว)');
  assert.ok(!page.includes('askKeepPending'), 'เลิกถามก่อนบันทึก — รวมให้เลย');
  assert.ok(!page.includes('แต่ยังไม่ได้เก็บลงรายการค่ะ'));
  // เงื่อนไข "กำลังคิด": ตะกร้ามีของ + วิธีคิดไม่ซ้ำบรรทัดที่เพิ่งเก็บ + (หมวดมีค่าตั้งต้นต้องมีการแตะ)
  // [23 ธ.ค. 69] เพิ่ม 'rn' บัตรรันนัมเบอร์: ไม่มีเลขตั้งต้น แต่ตารางที่ร้านตั้งไว้จำข้ามครั้ง
  // เปิดหน้ามาก็คิดราคาได้เลย จึงต้องรอให้แตะก่อนถึงนับเป็นรายการค้าง เหมือนหมวดที่มีเรทตั้งต้น
  assert.ok(page.includes("const NEEDS_TOUCH = ['pc', 'st', 'fr', 'rn']"), 'หมวดที่คิดราคาได้ตั้งแต่เปิดหน้าต้องแตะฟอร์มก่อน');
  assert.ok(page.includes(
    "const pendingLine = () => cart.length > 0 && Boolean(curWork()) && curWork() !== lastKeptWork\n  && (!NEEDS_TOUCH.includes(mode) || formTouched);"));
  assert.ok(page.includes('const allLines = () => (pendingLine() ? [...cart, {'));
  assert.ok(page.includes('const allTotal = () => allLines().reduce('));
  assert.ok(page.includes('let formTouched = false'));
  assert.ok(page.includes("pane.addEventListener('input', () => { formTouched = true; }, true)"));
  assert.ok(page.match(/formTouched = false; \/\/ แท็บใหม่/), 'สลับแท็บไม่นับเป็นการคิดใหม่');
  // ทุกจุดที่ใช้ยอด/รายการอ่านจาก allLines/allTotal: ยอดใบ · ข้อความไลน์ · รูปใบเสนอราคา · payload · ใบรอจัดทำ
  assert.ok(page.includes('(cart.length ? allTotal() :'), 'ยอดใบ');
  assert.ok(page.includes('for (const [i, it] of allLines().entries())'), 'รูปใบเสนอราคา');
  assert.ok(page.includes('for (const it of allLines()) lines.push({ item_name: itemText(it)'), 'payload บันทึกงาน');
  assert.ok(page.includes('? allLines().map((it) => it.work).filter(Boolean)'), 'วิธีคิดในหมายเหตุงาน');
  assert.ok(page.includes('payload: { head: collectHead(), cart: allLines() }'), 'ใบรอจัดทำ');
  assert.ok(page.includes("$('#pend').hidden = !pend"));
  assert.ok(page.includes('paintListSum();'), 'จำนวนรายการ/ยอดรวมในกล่องนับบรรทัดที่กำลังคิดด้วย');
  // จำวิธีคิดของบรรทัดที่เก็บล่าสุดคู่ตะกร้า — โหลดซ้ำแล้วเบราว์เซอร์คืนค่าช่อง ไม่นับซ้ำ
  assert.ok(page.includes("const KEPT_KEY = 'mj-price-kept'"));
  assert.ok(page.includes("sessionStorage.setItem(KEPT_KEY, lastKeptWork)"));
  // หลังบันทึก/เปิดใบรอจัดทำ: ค่าที่ค้างบนฟอร์มถูกใช้ไปแล้ว ไม่นับเข้าใบใหม่
  assert.ok((page.match(/lastKeptWork = curWork\(\);/g) || []).length >= 3, 'บันทึกปกติ/ฝังแชต/เปิดใบรอจัดทำ');
  // บรรทัดใหม่จากปุ่ม ✏️ ก็ชื่อว่างเหมือนกัน + ช่องตั้งชื่อรายรายการยังอยู่ (ฟีเจอร์เดิมไม่หาย)
  assert.ok(page.includes("cart.push({ name: '', label: '', price: 0, work: '' })"));
  assert.ok(page.includes("cart[k].name = e.target.value"), 'พิมพ์ชื่อรายแถวยังได้');
});

test('คิดราคา: 📎 รูปงานติดใบ (ร้านถาม 8 ธ.ค. 69 "แนบไฟล์ได้ไหมว่างานชิ้นนั้นหน้าตาเป็นยังไง")', () => {
  const page = readFileSync(new URL('../public/liff/price/index.html', import.meta.url), 'utf8');
  // ช่องแนบ + ภาพย่อ + ปุ่มลบรายรูป
  assert.ok(page.includes('id="attwrap"'));
  assert.ok(page.includes('id="p-files"'));
  assert.ok(page.includes('id="btn-files"'));
  assert.ok(page.includes('id="fthumbs"'));
  // รูปไปท่อ images ของ POST /jobs (ของเดิม) — และไม่ปนไป payload ของแอปแชตที่ฝัง
  assert.ok(page.includes("...(photos.length && !EMBED ? { images: photos.slice(0, 4) } : {})"));
  assert.ok(page.includes("if (EMBED) $('#attwrap').hidden = true"), 'ฝังแชตซ่อนช่องแนบ — ทางนั้นไม่สร้างงานในม่วงจด');
  // ย่อในเครื่องก่อนส่ง (แบบฟอร์มจดเดิม) — รูปกล้องไม่ชนเพดาน 5 MB ของเซิร์ฟเวอร์
  assert.ok(page.includes("canvas.toDataURL('image/jpeg', 0.82)"));
  assert.ok(page.includes('PHOTO_MAX_EDGE'));
  // จำข้ามหน้า (ไปจับคู่เครื่องแล้วกลับมา รูปไม่หาย) + ล้างทุกทางที่ใบเปลี่ยนทั้งใบ
  assert.ok(page.includes("const PHOTO_KEY = 'mj-price-photos'"));
  assert.ok((page.match(/clearPhotos\(\);/g) || []).length >= 3, 'ล้างรูปตอนบันทึกเสร็จ/เริ่มใบใหม่/เปิดใบรอจัดทำ');
  // แนบพลาดต้องบอก ไม่เงียบ (งานบันทึกแล้ว รูปส่งซ้ำในแชตได้)
  assert.ok(page.includes('แนบรูปไม่สำเร็จ ${got.attachmentsFailed} รูป'));
});

test('คิดราคา: การ์ดเลขที่เคยคิดไว้ของงาน เปิดจาก 🧮 ในตาราง + ใช้รายการเดิมจดต่อ (ร้านขอ 9 ธ.ค. 69)', () => {
  const page = readFileSync(new URL('../public/liff/price/index.html', import.meta.url), 'utf8');
  assert.ok(page.includes('id="prevcalc"'));
  assert.ok(page.includes('id="prv-rows"'));
  assert.ok(page.includes('id="prv-use"'));
  // อ่านงานจริงจากเส้นเดิม (ไม่มีเส้น/สูตรเงินใหม่) และไม่ทำงานตอนฝังแชต
  assert.ok(page.includes("qp.get('from')"));
  assert.ok(page.includes("fetch('/api/jobs/' + encodeURIComponent(from)"));
  assert.ok(page.includes('if (!from || EMBED) return;'));
  // ตัวเลขทุกตัวมาจากรายการที่เก็บไว้ — ท่อนวิธีคิดจับคู่เฉพาะเมื่อจำนวนตรง · ค่าส่งไปช่องค่าส่ง
  assert.ok(page.includes('const worksFit = segs.length === goods.length'));
  assert.ok(page.includes("it.item_name !== 'ค่าส่ง'"));
  assert.ok(page.includes("$('#p-ship').value = String(prevJob.ship)"));
  // ใช้รายการเดิม = ลงตะกร้ารูปทรงปัจจุบัน (ชื่อแก้ได้) ผ่าน saveCart/paintCart ท่อเดิม
  assert.ok(page.includes("cart.push({ name: g.name, label: '', price: g.price, work: g.work })"));
  // เริ่มใบใหม่แล้วการ์ดหาย เลขงานเก่าไม่ติดมา
  assert.ok(page.includes("$('#prevcalc').hidden = true; // ใบใหม่เริ่มมือเปล่า"));
});

test('คิดราคา: หมวด กรอบรูป — ขนาดพิมพ์เอง ราคาต่อกรอบใส่เอง ไม่มีราคาตั้งต้น (ร้านขอ 11 ธ.ค. 69)', () => {
  // "เพิ่ม กรอบรูป ขนาดและราคาฉันจะใส่เอง" — คนละหมวดกับ กรอบลอย (เรทตามบอร์ด)
  assert.ok(page.includes('data-mode="fm"'), 'แท็บ กรอบรูป');
  assert.ok(page.includes('id="pane-fm"'));
  for (const id of ['fm-size', 'fm-qty', 'fm-price', 'fm-hint']) assert.ok(page.includes(`id="${id}"`), id);
  assert.ok(page.includes('function calcFm()'));
  const fm = page.slice(page.indexOf('function calcFm()'), page.indexOf('function stampPriceFill()'));
  // ระบบแค่คูณจำนวนให้ — ไม่มีตัวเลขราคาตั้งต้น ไม่จำราคาแทนร้าน
  assert.ok(fm.includes('r2(per * qty)'), 'รวม = ราคาต่อกรอบ × จำนวน');
  assert.ok(!/FM_|DEFAULTS[\s\S]{0,40}fm/.test(page), 'ห้ามตั้งราคากรอบรูปแทนร้าน');
  assert.ok(!page.includes('S.fm'), 'ไม่จำราคากรอบรูป (ขนาดต่างกันราคาต่างกัน)');
  // ขนาดที่พิมพ์เองต้องไม่ทำให้ท่อนวิธีคิดในหมายเหตุแตก (| คั่นท่อน, "= เลข" คือราคาท้ายบรรทัด)
  assert.ok(fm.includes(String.raw`replace(/[|\r\n=]+/g, ' ')`));
  // ต่อท่อเดียวกับหมวดอื่น: ตะกร้า/ยอด/บันทึก ผ่าน catCalc — และเริ่มใบใหม่ล้างช่องกรอบรูปด้วย
  assert.ok(page.includes("$('#fm-size').value = ''"));
  assert.ok(page.includes("$('#fm-price').value = ''"));
  assert.ok(page.includes("['pc', 'st', 'fr', 'rs', 'fm', 'rn'].includes(localStorage.getItem('mj-price-mode'))"), 'จำแท็บล่าสุดข้ามครั้งได้');
  // 6 หมวด = 3 คอลัมน์ 2 แถวเท่ากัน
  assert.ok(page.includes('.pmrow { display: grid; grid-template-columns: repeat(3, 1fr);'));
});
