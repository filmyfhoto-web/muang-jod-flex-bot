import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveMenuCommand } from '../src/utils/menuCommands.js';
import { POSTBACK_ACTIONS } from '../src/utils/validation.js';

/* ใบงานแบบตาราง /app/sheet — ร้านส่งภาพแท็บ "ใบงาน" ของระบบต้นแบบมาแล้วขอ
 * (29 พ.ย. 69): "ระบบของม่วงกดเยอะซับซ้อนเกินไป อยากได้แค่ 2 หน้า
 * คล้าย ๆ ไฟล์ excel ไม่ต้องซับซ้อน ไม่ต้องมีหลายหน้า"
 *
 * หลักที่ปักไว้:
 *   1. ข้อมูลคือคิวจริงชุดเดียวกับทุกหน้า: อ่านจาก /game/jobs (ไม่มีช่องเงิน
 *      ตั้งแต่ต้นทาง) เพิ่มงานด้วยสัญญาเดียวกับใบจด แก้ช่องด้วย PATCH ปกติ
 *   2. เงินไม่อยู่บนหน้านี้: ช่องที่หน้าส่งได้มีแต่ข้อมูลงาน (PATCH_KEYS)
 *      และตัวเลขสโมคยืนยันซ้ำว่าไม่มีคีย์เงินหลุดสักคำขอ (sheet-smoke.mjs)
 *   3. สถานะเดินผ่านเส้นทางเกม (engine TRANSITIONS กฎเดียวทั้งระบบ
 *      ตัวเลือกบนจอมีเฉพาะทางที่ไปได้ เซิร์ฟเวอร์ตรวจซ้ำเสมอ)
 *   4. ตารางเลื่อนในกรอบตัวเอง — ทั้งหน้าไม่ล้นขวา (กติกา "จอไม่ล้น")
 */

const page = readFileSync(new URL('../public/liff/sheet/index.html', import.meta.url), 'utf8');

test('ตารางใบงาน: คิวจริง ไม่มีเงิน และช่องที่แก้ได้ถูกจำกัดเป็นรายชื่อชัดเจน', () => {
  assert.ok(page.includes("api('/game/jobs')"), 'อ่านคิวจากเส้นทางเกม (ไม่มีช่องเงินตั้งแต่ต้นทาง)');
  // 2 ธ.ค. 69: เพิ่ม job_date (วันที่รับ) — ร้านขอ "แก้ไขได้ด้วยค่ะ" · ยังไม่มีคีย์เงิน
  assert.ok(page.includes("const PATCH_KEYS = ['customer_name', 'customer_phone', 'job_name', 'job_date', 'due_date', 'fulfillment', 'note']"));
  assert.ok(page.includes('data-k="job_date" type="date"'), 'ช่องวันที่รับแก้ในตารางได้');
  assert.ok(page.includes('if (!PATCH_KEYS.includes(key)) return;'));
  for (const bad of ['paid_amount', 'payment_status', 'subtotal']) {
    assert.ok(!page.includes(bad), `คีย์เงินต้องไม่อยู่ในหน้า: ${bad}`);
  }
  // เพิ่มงาน: สัญญาเดียวกับใบจด (เงินเป็นเรื่องของหน้าม่วงจดเดิม)
  assert.ok(page.includes("clientRef: 'sheet-' + crypto.randomUUID()"));
  assert.ok(page.includes('paidAmount: 0'));
  assert.ok(page.includes('payMethod: null'));
});

test('ตารางใบงาน: สถานะใช้กฎของเกมไฟล์เดียวกัน และตัวเลือกมีเฉพาะทางที่ไปได้', () => {
  assert.ok(page.includes("import { STATUSES, STATUS, TRANSITIONS } from '/app/game/engine.js'"));
  assert.ok(page.includes('const nexts = TRANSITIONS[cur] || []'));
  assert.ok(page.includes("api('/game/jobs/' + encodeURIComponent(id) + '/work'"));
  assert.ok(page.includes("err.code === 'bad_transition'"), 'ข้ามขั้นถูกปัดพร้อมคำอธิบาย ไม่พังเงียบ');
});

test('ตารางใบงาน: ครบตามภาพต้นแบบ — แถวเพิ่มบนหัว แก้ในช่อง แถวรายละเอียดโหลดทีหลัง แท็บลูกค้า', () => {
  for (const id of ['rows', 'q', 'stats', 'n-cust', 'n-phone', 'n-title', 'n-due', 'n-ful', 'n-add',
    'tabb-jobs', 'tabb-cust', 'cust-rows', 'clear-cust']) {
    assert.ok(page.includes(`id="${id}"`), id);
  }
  // 2 ธ.ค. 69 ร้านเปลี่ยนชื่อแท็บ: ใบงาน → งานหน้าร้าน · ลูกค้า → งานลงบัญชี (id เดิมทุกตัว)
  assert.ok(page.includes('🏪 งานหน้าร้าน') && page.includes('📒 งานลงบัญชี'));
  assert.ok(page.includes('data-hydrate'), 'เบอร์/รับแบบ/หมายเหตุ โหลดเมื่อถูกแตะ (คิวโหลดไว)');
  // 2 ธ.ค. 69 เพิ่ม border-radius (โฉมน่าใช้) — กรอบเลื่อนในตัวเองเหมือนเดิม
  assert.ok(page.includes('.wrap { background: var(--card); border: 1px solid var(--line); overflow-x: auto; border-radius: 12px; }'),
    'ตารางเลื่อนในกรอบตัวเอง');
  assert.ok(page.includes('overflow-x: clip'), 'ทั้งหน้าไม่ล้นขวา');
  // มือถือ (ร้านขอ 29 พ.ย. 69: "ปรับให้พอดีกับมือถือ" พร้อมภาพจอล้น):
  // ตารางเก้าคอลัมน์พับเป็นการ์ดแนวตั้งครบทุกช่อง ไม่ต้องเลื่อนข้าง —
  // จอกว้าง ≥740px ยังเป็นตารางแบบ excel เดิม
  assert.ok(page.includes('@media (max-width: 739px)'));
  assert.ok(page.includes('#grid thead { display: none; }'));
  assert.ok(page.includes('#grid tr { display: grid; grid-template-columns: 1fr 1fr;'));
  assert.ok(page.includes('content: attr(data-l)'), 'การ์ดมือถือมีป้ายชื่อช่องของตัวเอง');
  // (29 พ.ย. 69 หน้าม่วงจดเดิมเกษียณ — ข้อความชี้ไปที่แชตแทน แต่ใจความเดิม:
  //  หน้านี้แก้เงินไม่ได้)
  assert.ok(page.includes('เรื่องเงินจดกับม่วงในแชต'), 'บอกบนหน้าตรง ๆ ว่าแก้เงินที่นี่ไม่ได้');

  // แดชบอร์ดหัวหน้า (30 พ.ย. 69 "มีแดชบอร์ดบอกรวมงานเงิน"): งานในมือ +
  // เงินเข้าวันนี้ + รอเก็บทั้งหมด — เงินอ่านอย่างเดียวจาก /ledger ที่
  // เซิร์ฟเวอร์คิด (แหล่งเดียวกับใบลงบัญชี ไม่คำนวณเอง V2 §4) และสมาชิกทีม
  // เจอ 403 = แผ่นเงินสองใบซ่อนทั้งคู่
  for (const id of ['d-open', 'd-got', 'd-owe']) assert.ok(page.includes(`id="${id}"`), id);
  assert.ok(page.includes("await api('/ledger')"));
  assert.ok(!/api\('\/ledger'[^)]*method/.test(page), 'เส้นเงินเป็นการอ่านอย่างเดียว');
  assert.ok(page.includes('if (err.status === 403) return;'), 'ทีมไม่เห็นแผ่นเงิน');
  // ทางลัดเทสต์ ?e2e-token เป็นของสโมคเท่านั้น — เซิร์ฟเวอร์ยังตรวจโทเคนจริงทุกคำขอ
  assert.ok(page.includes("get('e2e-token')"));
});

test('ตารางใบงาน: ทางเข้า open_sheet ครบวงจร (ปุ่ม/คำพิมพ์/handler)', () => {
  assert.ok(POSTBACK_ACTIONS.includes('open_sheet'));
  for (const t of ['ตารางงาน', 'ใบงานตาราง', 'ตารางใบงาน']) assert.equal(resolveMenuCommand(t), 'open_sheet', t);
  const links = readFileSync(new URL('../src/actions/webLinks.js', import.meta.url), 'utf8');
  assert.ok(links.includes('export async function openSheet'));
  assert.ok(links.includes("liffPage('sheet')"));
  const handler = readFileSync(new URL('../src/handlers/postbackHandler.js', import.meta.url), 'utf8');
  assert.match(handler, /case 'open_sheet':\n\s*return openSheet\(ctx\);/);
});

test('ตารางใบงาน: ปุ่ม 🧮 ท้ายเลขงานพาไปคิดราคาพร้อมชื่อลูกค้า/ชื่องาน (ร้านขอ 1 ธ.ค. 69)', () => {
  // "ดูคำนวนราคาพร้อมส่งราคาให้ลูกค้าไม่ได้อ่ะ" — สะพานจากแถวงาน → เครื่องคิดราคา
  assert.ok(page.includes('class="rowcalc"'));
  assert.ok(page.includes("`/app/price/?cust=${encodeURIComponent(j.customer || '')}&job=${encodeURIComponent(j.title || '')}`"));
  assert.ok(page.includes('#grid .rowcalc'), 'โหมดการ์ดมือถือต้องมีปุ่มนี้แบบแตะง่ายด้วย');
});

test('ตารางใบงาน: 🖼 ใบงานเป็นรูป — รายละเอียดเต็ม+ราคาพิมพ์ลงรูป ไม่บันทึกเข้าระบบ (ร้านขอ 1 ธ.ค. 69)', () => {
  // "มันควรจะดูรายละเอียดเป็นรูปภาพได้เพราะส่งราคาให้ลูกค้าค่ะ"
  for (const id of ['jobimg', 'ji-img', 'ji-price', 'ji-share', 'ji-dl', 'ji-close']) {
    assert.ok(page.includes(`id="${id}"`), id);
  }
  assert.ok(page.includes('class="rowpic" data-pic'));
  assert.ok(page.includes('function jobImage'));
  // ช่องราคาเป็นของรูปอย่างเดียว: เปิดใหม่ล้างว่างทุกครั้ง และไม่มีทางไป API
  assert.ok(page.includes('ราคา (ขึ้นบนรูป · ไม่บันทึก)'));
  assert.ok(page.includes("$('#ji-price').value = ''; // ราคาเริ่มว่างทุกครั้ง — ไม่จำ ไม่บันทึก"));
  // ชื่อไฟล์ดาวน์โหลดพกเลขงาน
  assert.ok(page.includes('`ใบงาน-${j.no || \'งาน\'}.png`'));
});

test('ตารางใบงาน: หมายเหตุหลายท่อน (|) บนรูปแตกเป็นข้อ ๆ แบบตาราง (ร้านขอ 2 ธ.ค. 69)', () => {
  // "ทำเป็นตารางให้อ่านง่าย แบ่งชื่องานเป็นข้อๆให้หน่อยค่ะ" — ภาพจริงยืนยันใน sheet-smoke
  assert.ok(page.includes("noteRaw.includes('|')"), 'โหมดตารางจับจากตัวคั่น |');
  assert.ok(page.includes("noteRaw.split('|')"));
  assert.ok(page.includes("indexOf(' — ')"), 'หัวเรื่องก่อน — แยกบรรทัดของตัวเอง');
  assert.ok(page.includes('${i + 1}) '), 'รายการรันเลขเป็นข้อ');
  assert.ok(page.includes("'nih'"), 'ตัวเลขท้ายข้อชิดขวาแบบตาราง');
});

test('ตารางใบงาน: เรียลไทม์ — ดึงของใหม่เองทุก 15 วิ + ตอนสลับกลับมา โดยไม่ทับที่กำลังพิมพ์ (3 ธ.ค. 69)', () => {
  // "เรียลไทม์อัพเดตระบบค่ะ" — พฤติกรรมจริงยืนยันใน sheet-smoke.mjs
  assert.ok(page.includes('setInterval(refreshLive, 15000)'));
  assert.ok(page.includes("window.addEventListener('focus', refreshLive)"));
  assert.ok(page.includes("document.addEventListener('visibilitychange'"));
  // กันข้อมูลหาย: กำลังแก้ช่อง/มีร่างงานใหม่ค้าง → ไม่วาดตารางทับ
  assert.ok(page.includes("document.activeElement.closest('#rows')"));
  assert.ok(page.includes("['n-cust', 'n-phone', 'n-title', 'n-due'].some"));
  // วาดใหม่เฉพาะเมื่อข้อมูลเปลี่ยนจริง
  assert.ok(page.includes('if (snap !== liveSnap)'));
});
