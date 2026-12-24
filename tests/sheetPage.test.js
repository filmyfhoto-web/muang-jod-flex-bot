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
  /* เดิมแบนคำว่า paid_amount/payment_status ทั้งหน้า — [4 ธ.ค. 69] โมดัลจัดการงาน
   * ต้อง "อ่าน" ช่องพวกนี้มาโชว์ (ยอด/รับแล้ว/ค้าง ที่เซิร์ฟเวอร์คิดแล้ว) การเขียน
   * เงินยังห้ามผ่าน PATCH เหมือนเดิม (PATCH_KEYS ด้านบนคุมอยู่) — เขียนได้ทาง
   * /status /payments ซึ่งเป็นเส้นเงินเดิมของระบบเท่านั้น */
  assert.ok(!page.includes('subtotal'), 'คีย์เงินที่ไม่มีใครอ่านต้องไม่อยู่ในหน้า');
  assert.ok(!/PATCH_KEYS[^\]]*paid_amount/.test(page), 'ห้ามเงินหลุดเข้า PATCH_KEYS');
  // เพิ่มงาน: สัญญาเดียวกับใบจด (เงินเป็นเรื่องของหน้าม่วงจดเดิม)
  assert.ok(page.includes("clientRef: 'sheet-' + crypto.randomUUID()"));
  assert.ok(page.includes('paidAmount: 0'));
  assert.ok(page.includes('payMethod: null'));
});

test('ตารางใบงาน: สถานะย่อเหลือ 4 ภาษาร้าน — เดินข้ามขั้นผ่านกติกาเกมเดิมทีละก้าว', () => {
  /* เดิมปัก "เฉพาะทางถัดไป" → เปิดครบทุกขั้น → ร้านทักต่อ (4 ธ.ค. 69)
   * "เยอะไปอ่ะ เอาแค่ เตรียมไฟล์ เสร็จแล้ว รับแล้ว รอรับเงิน" — ช่องเลยเหลือ
   * 4 สถานะภาษาร้าน (+ ยกเลิก ท้ายสุดเผื่อจดผิดใบ) · ขั้นละเอียดยังครบในเกม
   * หน้าร้าน · รับแล้ว/รอรับเงิน แยกด้วยกองเงินจริงจาก /pay-states (เจ้าของ) */
  /* [รอบสี่ 4 ธ.ค. 69] ร้านส่งลิสต์สุดท้าย: + รับเงินแล้ว (เลือกแล้วล้างยอดค้าง
   * ให้เองผ่าน /payments ไม่เดาช่องทาง) — ของออกแล้ว ป้ายจริงตามกองเงิน:
   * ค้าง = รอรับเงิน · ครบ = รับเงินแล้ว · สมาชิกทีมเห็นแค่ รับแล้ว */
  /* [9 ธ.ค. 69] ร้านสั่งตัดอีกรอบ (ดูโมดัล ✏️ ที่มีกล่องรับเงินอยู่แล้ว): ช่องสถานะ
   * เหลือ เตรียมไฟล์ · รอปริ้น · เสร็จแล้ว · รับแล้ว — เลิกชุดเงิน (รอรับเงิน/
   * รับเงินแล้ว) และ ยกเลิก (มี 🗑) ออกจากช่อง · แทนที่หมุดรอบสี่ด้านบนทั้งหมด */
  assert.ok(page.includes("import { STATUSES, STATUS, TRANSITIONS } from '/app/game/engine.js'"));
  for (const lb of ["label: 'เตรียมไฟล์', target: 'preparing'", "label: 'รอปริ้น', target: 'producing'",
    "label: 'เสร็จแล้ว', target: 'ready_for_pickup'", "label: 'รับแล้ว', target: 'picked_up'"]) {
    assert.ok(page.includes(lb), lb);
  }
  const states = page.slice(page.indexOf('const SHOP_STATES = ['), page.indexOf('const shopLabelOf'));
  assert.ok(!states.includes("label: 'รอรับเงิน'") && !states.includes("label: 'รับเงินแล้ว'"), 'ไม่มีชุดเงินในช่องสถานะ');
  assert.ok(page.includes('function shopStateOf(j)'));
  assert.ok(page.includes("const PRINT_STAGES = ['producing', 'quality_check', 'out_to_vinyl', 'vinyl_production', 'back_at_shop']"));
  assert.ok(page.includes("s.id !== 'off' || cur === 'off'"), 'ยกเลิกไม่ให้เลือก (โผล่เป็นป้ายอย่างเดียว)');
  assert.ok(!page.includes("if (shopId === 'got')"), 'ช่องสถานะไม่แตะเงินอีก');
  assert.ok(!page.includes('JSON.stringify({ amount: owe })'));
  assert.ok(page.includes('function pathTo(cur, to)'));
  assert.ok(page.includes('for (const step of path) {'), 'ข้ามขั้น = เดินทุกก้าวผ่านกติกาเดิม');
  assert.ok(page.includes("api('/game/jobs/' + encodeURIComponent(id) + '/work'"));
  assert.ok(page.includes("err.code === 'bad_transition'"), 'ย้อนขั้นถูกปัดพร้อมคำอธิบาย ไม่พังเงียบ');
  // รูปใบงานพูดภาษาเดียวกับช่องในตาราง
  assert.ok(page.includes("add('สถานะ', shopLabelOf(j))"));
});

test('ตารางใบงาน: ตัวหนังสือ เบอร์/รับแบบ/หมายเหตุ ตามโหลดมาเอง ไม่ต้องแตะ ··· (ร้านขอ 4 ธ.ค. 69)', () => {
  // "ปรับแก้ตรงตาราง ขอให้เห็นตัวหนังสือหน่อยค่ะ" — พฤติกรรมจริงยืนยันใน sheet-smoke
  assert.ok(page.includes('async function hydrateAll()'));
  assert.ok(page.includes('.slice(0, 80)'), 'เพดานกันคิวยาวผิดปกติยิงรัว');
  assert.ok(page.includes('hydrateAll(); // ตัวหนังสือ เบอร์/รับแบบ/หมายเหตุ ตามมาเอง'), 'เรียกหลังโหลดคิว');
  assert.ok(page.includes('if (!editing) paintJobs();'), 'ไม่วาดทับตอนกำลังพิมพ์');
  /* [4 ธ.ค. 69 รอบสอง] "ให้อ่านได้ทุกช่อง ไม่ซ้อนกัน" แล้วตามด้วย [รอบสาม]
   * "แบบไม่เลื่อนได้ไหม" — เหลือ 8 คอลัมน์: เบอร์ซ้อนใต้ชื่อลูกค้า รับงานแบบ
   * ซ้อนใต้นัดส่ง (ยังแก้ได้ทุกช่อง) ความกว้างจูนให้ชื่อจริงอ่านครบและพอดี
   * หน้าต่าง ~1280 โดยไม่เลื่อน — ตัวเลขจริงยืนยันใน shot-grid:
   * clipped-fields = 0 และ wrap-overflow = 0 ทั้งจอคอมและมือถือ */
  assert.ok(page.includes('#grid { min-width: 1060px; }'), 'พอดีจอคอมทั่วไปโดยไม่เลื่อน');
  assert.ok(page.includes('td.c-cust input { min-width: 225px; }'));
  assert.ok(page.includes('td.c-title input { min-width: 177px; }'));
  // [6 ธ.ค. 69] เฉือนหมายเหตุ 140→134 ให้ที่ปุ่ม 🗑 ตัวที่สี่ — probe กลับมา 0/0
  assert.ok(page.includes('td.c-note input { min-width: 134px; }'));
  assert.ok(page.includes('td.c-stat select { min-width: 106px; }'), 'ป้ายสถานะยาวสุดต้องไม่ขาด');
  assert.ok(page.includes('<th>ลูกค้า · เบอร์</th>') && page.includes('<th>นัดส่ง · รับแบบ</th>'), 'หัวคอลัมน์ควบ');
  assert.ok(!page.includes('<th>เบอร์</th>') && !page.includes('<th>รับงานแบบ</th>'), 'คอลัมน์เดี่ยวเดิมต้องไม่เหลือ');
  assert.ok(page.includes('<div class="subfield">'), 'ช่องรองซ้อนใต้ช่องหลัก');
  assert.ok(page.includes('#grid, #grid tbody { display: block; min-width: 0; }'), 'โหมดการ์ดมือถือไม่โดนความกว้างจอคอมลาม');
  assert.ok(page.includes('#grid td input, #grid td select { min-width: 0; }'));
});

test('ตารางใบงาน: ครบตามภาพต้นแบบ — แถวเพิ่มบนหัว แก้ในช่อง แถวรายละเอียดโหลดทีหลัง แท็บลูกค้า', () => {
  for (const id of ['rows', 'q', 'stats', 'n-cust', 'n-phone', 'n-title', 'n-due', 'n-ful', 'n-add',
    'tabb-jobs', 'tabb-acct', 'tabb-cash', 'tabb-cust', 'cust-rows', 'clear-cust']) {
    assert.ok(page.includes(`id="${id}"`), id);
  }
  /* 2 ธ.ค. 69 ร้านเปลี่ยนชื่อแท็บ: ใบงาน → งานหน้าร้าน · ลูกค้า → งานลงบัญชี
   * [แทนที่ 4 ธ.ค. 69] ร้านสั่ง "ด้านบน จะมี งานหน้าร้าน งานลงบัญชี งานจ่ายสด"
   * — ชื่อ งานลงบัญชี ย้ายไปเป็นแท็บกรองกองเงินของตารางงานจริง (คู่กับ
   * งานจ่ายสด) สมุดลูกค้าเดิมเลยกลับมาใช้ชื่อตรงตัว 👤 ลูกค้า */
  assert.ok(page.includes('🏪 งานหน้าร้าน') && page.includes('📒 งานลงบัญชี')
    && page.includes('💵 งานจ่ายสด') && page.includes('👤 ลูกค้า'));
  // กองเงินมาจากเซิร์ฟเวอร์ (/pay-states = jobStatus เดิม ไม่มีจำนวนเงิน) — หน้าไม่คิดเอง
  assert.ok(page.includes("api('/pay-states')"));
  assert.ok(page.includes("const PAID_SET = ['cash', 'transfer', 'paid']"), 'งานจ่ายสด = จ่ายครบทุกช่องทาง');
  assert.ok(page.includes("if (payTab === 'account' && payStates[j.id] !== 'account') return false;"));
  // แท็บเงินซ่อนมาแต่แรก — โผล่เฉพาะเจ้าของที่โหลดกองสำเร็จ (สมาชิกทีม 403 ไม่เห็นเลย)
  assert.ok(page.includes('class="money" aria-selected="false" hidden'));
  // [4 ธ.ค. 69] "ใส่ตัวแก้ไขไว้ด้านหลัง" — ปุ่ม ✏️🧮🖼 ย้ายไปคอลัมน์ท้าย เลขงานโล่ง
  assert.ok(page.includes('<td class="c-no ro no">${esc(j.no || \'\')}</td>'), 'คอลัมน์เลขงานไม่มีปุ่มแล้ว');
  assert.ok(page.includes('<td class="c-act ro no" data-l="แก้ไข">'), 'ปุ่มทั้งชุดอยู่ท้ายแถว');
  assert.ok(page.includes('<th>หมายเหตุ</th><th>แก้ไข</th>'), 'หัวตารางมีคอลัมน์แก้ไขท้ายสุด');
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
  // [4 ธ.ค. 69] 403 เดิมแค่ return — ตอนนี้จำไว้ใน isMember ด้วย ให้โมดัลจัดการงานซ่อนส่วนเงินตาม
  // [6 ธ.ค. 69] จุด 403 ติดคลาส .member ที่ body ด้วย — ปุ่ม 🗑 ซ่อนทันทีด้วย CSS
  assert.ok(page.includes("if (err.status === 403) { isMember = true; document.body.classList.add('member'); return; }"), 'ทีมไม่เห็นแผ่นเงิน');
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
  // [9 ธ.ค. 69] + &from=<รหัสงาน> ให้หน้าคิดเงินดึงเลขที่เคยคิดไว้ของงานนี้มาโชว์
  assert.ok(page.includes("`/app/price/?cust=${encodeURIComponent(j.customer || '')}&job=${encodeURIComponent(j.title || '')}&from=${encodeURIComponent(j.id)}`"));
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
  /* "ทำเป็นตารางให้อ่านง่าย แบ่งชื่องานเป็นข้อๆให้หน่อยค่ะ" — ภาพจริงยืนยันใน sheet-smoke
   * [แก้ 4 ธ.ค. 69] จับโหมดตารางจากบรรทัดวิธีคิด ไม่ใช่แค่ตัวคั่น | เพราะงาน
   * ป้ายเดียวจากหน้า จด+คิดราคา ไม่มี | แล้วเคยหลุดไปโชว์เรทเป็นข้อความดิบ
   * และหมายเหตุที่พิมพ์เองมาเป็นบรรทัดแรกของโน้ต ต้องแยกบรรทัดจริงก่อน */
  // [4 ธ.ค. 69 รอบค่ำ] หน้า จด+คิดราคา มีหมวดคิดต่อใบ/ต่อชิ้น (โปสการ์ด/กรอบลอย)
  // ใบพวกนั้นใช้หัว "วิธีคิด — " — ต้องเข้าโหมดตารางด้วย ไม่งั้นหลุดเป็นข้อความดิบ
  assert.ok(page.includes("l.includes('|') || /^(คิดตาม ตร\\.ม\\.|วิธีคิด) — /.test(l)"), 'จับทั้งหลายป้ายและป้ายเดียว + หัววิธีคิดของหมวดใหม่');
  assert.ok(page.includes("noteRaw.split('\\n')"), 'แยกบรรทัดหมายเหตุที่พิมพ์เองออกจากบรรทัดวิธีคิด');
  assert.ok(page.includes("noteLines[workIdx].split('|')"));
  assert.ok(page.includes("indexOf(' — ')"), 'หัวเรื่องก่อน — แยกบรรทัดของตัวเอง');
  assert.ok(page.includes('${i + 1}) '), 'รายการรันเลขเป็นข้อ');
  assert.ok(page.includes("'nih'"), 'ตัวเลขท้ายข้อชิดขวาแบบตาราง');
});

test('ตารางใบงาน: รูปใบงานไม่ขึ้นเรท ตร.ม. เว้นแต่ติ๊กฉบับร้าน (ร้านสั่ง 4 ธ.ค. 69)', () => {
  /* "ไม่ขึ้นราคาตรม ได้ไหม หรือสร้างปุ่มเพิ่มว่าเลือกขึ้นหรือไม่ขึ้น" — ทำทั้งคู่:
   * ค่าเริ่มต้นคือฉบับลูกค้า (ตัดท่อน "6.75 ตร.ม. × 165" + หัว "คิดตาม ตร.ม.")
   * ติ๊ก ji-work ค่อยได้ฉบับร้านเต็ม ๆ — กติกาเดิม 29 พ.ย.: ลูกค้าไม่เห็นราคา ตร.ม. */
  assert.ok(page.includes('id="ji-work"'));
  assert.ok(page.includes('function jobImage(j, d, price, showWork)'));
  assert.ok(page.includes("label.replace(/:\\s*[\\d.,]+\\s*ตร\\.ม\\.\\s*×\\s*[\\d.,]+\\s*$/, '')"),
    'ตัดวิธีคิดออกจากข้อ เหลือ ชื่อป้าย = ราคา');
  // [4 ธ.ค. 69 รอบค่ำ] หัว "วิธีคิด" ของหมวดใหม่ซ่อนจากฉบับลูกค้าแบบเดียวกัน
  assert.ok(page.includes("showWork || !(/ตร\\.ม\\./.test(head) || head === 'วิธีคิด')"), 'หัว "คิดตาม ตร.ม."/"วิธีคิด" ซ่อนตามกัน');
  // เปิดโมดัลใหม่ต้องกลับเป็นฉบับลูกค้าเสมอ — เรทห้ามหลุดเพราะค้างจากครั้งก่อน
  assert.ok(page.includes("$('#ji-work').checked = false;"));
  assert.ok(page.includes("$('#ji-work').addEventListener('change', drawJobImg)"));
  assert.ok(page.includes('อย่าส่งแบบนี้ให้ลูกค้า'), 'ป้ายกำกับเตือนบนสวิตช์');
});

test('ตารางใบงาน: ✏️ จัดการงานตามลำดับ — สถานะ → เงิน (จ่ายแล้ว/ลงบัญชี) → ใบแจ้งยอด/ใบเสร็จ (ร้านขอ 4 ธ.ค. 69)', () => {
  /* "ขอปุ่มการแก้ไข หน้านี้ด้วยค่ะ และเพิ่มให้ไปเลือกว่า จ่ายแล้ว ลงบัญชี และช่วยออก
   * หน้าใบแจ้งยอดและใบเสร็จให้ด้วยค่ะ ทำให้มันเป็นตามลำดับงานอ่ะคะ"
   * สมองเงินอยู่ฝั่งเซิร์ฟเวอร์เดิมทั้งหมด (statusPatch/recordPayment/bill) —
   * หน้านี้แค่เรียกเส้นที่มีอยู่ 3 เส้น · พฤติกรรมกดจริงยืนยันใน sheet-smoke.mjs */
  for (const id of ['jobman', 'jm-no', 'jm-sub', 'jm-statwrap', 'jm-pay', 'jm-total', 'jm-paid', 'jm-owe',
    'jm-amt', 'jm-amt-save', 'jm-doc', 'jm-pic', 'jm-doc-links', 'jm-member', 'jm-close']) {
    assert.ok(page.includes(`id="${id}"`), id);
  }
  assert.ok(page.includes('class="rowman" data-man'), 'ปุ่ม ✏️ ประจำแถว');
  // ชิปเงินสี่ตัวตรงกับ MONEY_CHOICES ของเซิร์ฟเวอร์เป๊ะ
  for (const m of ['data-money="cash"', 'data-money="transfer"', 'data-money="account"', 'data-money="unpaid"']) {
    assert.ok(page.includes(m), m);
  }
  // สามเส้นเดิมของระบบ — หน้าห้ามคิดสูตรเงินเอง แค่โชว์ช่องที่เซิร์ฟเวอร์คิดแล้ว
  assert.ok(page.includes("encodeURIComponent(jmJob) + '/status'"));
  assert.ok(page.includes("encodeURIComponent(jmJob) + '/payments'"));
  assert.ok(page.includes("encodeURIComponent(jmJob) + '/receipt'"));
  assert.ok(page.includes('jmMoneyState'), 'ไฮไลต์ชิปสะท้อน jobStatus ของเซิร์ฟเวอร์');
  // ใบเดียวสองหน้าที่: ค้างอยู่ = ใบแจ้งยอด · ครบแล้ว = ใบเสร็จรับเงิน (หน้า /r สลับหัวเอง)
  assert.ok(page.includes('ออกใบเสร็จรับเงิน') && page.includes('ออกใบแจ้งยอด'));
  // ลำดับงานบนโมดัล: สถานะ → เงิน → เอกสาร
  assert.ok(page.indexOf('id="jm-statwrap"') < page.indexOf('id="jm-pay"')
    && page.indexOf('id="jm-pay"') < page.indexOf('id="jm-docwrap"'), 'เรียงตามลำดับงาน');
  // สมาชิกทีม: ส่วนเงิน/เอกสารถูกซ่อน (เงินเป็นของเจ้าของ — กติกาเดิมของหน้านี้)
  assert.ok(page.includes("$('#jm-pay').hidden = isMember"));
  assert.ok(page.includes('isMember = true'));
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

test('ตารางใบงาน: ปุ่ม 🗑 ลบงานท้ายแถว — ยกเลิกแบบนิ่มท่อเดิม เจ้าของร้านเท่านั้น (ร้านขอ 6 ธ.ค. 69)', () => {
  /* "เพิ่มตัวลบหน่อยค่ะ" — พฤติกรรมกดจริง (ยืนยัน → แถวหาย → แดชบอร์ด/แท็บเงิน
   * ขยับ) อยู่ใน sheet-smoke · เส้นหลังบ้านคือ POST /jobs/:id/cancel ตัวเดิมของ
   * ปุ่ม ✕ ในแชต (ยกเลิกแบบนิ่ม ประวัติอยู่ เลขงานไม่ถูกเวียนกลับมาใช้) */
  assert.ok(page.includes('class="rowdel" data-del'), 'ปุ่ม 🗑 ประจำแถว');
  assert.ok(page.includes("api('/jobs/' + encodeURIComponent(id) + '/cancel', { method: 'POST' })"), 'ท่อยกเลิกเดิม ไม่มีเส้นลบใหม่');
  assert.ok(page.includes('งานจะถูกยกเลิกและหายจากตาราง'), 'มี confirm กันมือลั่น');
  // ลบแล้วหน้าตามความจริงทันที: แถวหาย ยอดแดชบอร์ด/ตัวนับแท็บเงินคิดใหม่
  assert.ok(page.includes('jobs = jobs.filter((x) => x.id !== id)'));
  const delBody = page.slice(page.indexOf('async function delJob'), page.indexOf("$('#rows').addEventListener('click'"));
  assert.ok(delBody.includes('paintJobs()') && delBody.includes('loadLedger()') && delBody.includes('loadPayStates()'));
  // สมาชิกทีมไม่เห็นปุ่ม (route กัน 403 อีกชั้นอยู่แล้ว) — ซ่อนด้วยคลาสที่ body
  // ไม่ต้องรอ repaint รอบไหน
  assert.ok(page.includes('.member .rowdel { display: none; }'));
  assert.ok(page.includes("document.body.classList.add('member')"));
  assert.ok(page.includes('ลบงานได้เฉพาะเจ้าของร้านค่ะ'), 'เผื่อหลุดถึงเซิร์ฟเวอร์ก็บอกตรง ๆ');
  // มือถือ: ปุ่มใหญ่พอแตะ เหมือนชุด ✏️🧮🖼
  assert.ok(page.includes('#grid .rowdel { font-size: 17px'));
  assert.ok(page.includes('#grid .c-act .rowman, #grid .c-act .rowcalc, #grid .c-act .rowpic, #grid .c-act .rowdel'));
});

test('ตาราง: 📎 รูปงานในโมดัลจัดการงาน — ดู/แนบ/ลบ (ร้านถาม 8 ธ.ค. 69)', () => {
  const page = readFileSync(new URL('../public/liff/sheet/index.html', import.meta.url), 'utf8');
  // แกลเลอรี + ปุ่มแนบ + ตัวดูเต็มจอ (คนละใบกับใบงานวาด #jobimg)
  assert.ok(page.includes('id="jm-attwrap"'));
  assert.ok(page.includes('id="jm-imgs"'));
  assert.ok(page.includes('id="jm-attach"'));
  assert.ok(page.includes('id="jm-file"'));
  assert.ok(page.includes('id="attview"'));
  assert.ok(page.includes('id="av-img"'));
  // เปิดโมดัลแล้วรูปโหลดเอง และเส้นที่ใช้คือของจริงทั้งคู่
  assert.ok(page.includes('loadJmImages(id)'));
  assert.ok(page.includes("api('/jobs/' + encodeURIComponent(id) + '/images')"));
  assert.ok(page.includes("'/attachments', {\n        method: 'POST'") || page.includes("+ '/attachments', {"), 'แนบผ่าน POST /jobs/:id/attachments');
  assert.ok(page.includes("'/attachments/' + encodeURIComponent(del.dataset.ximg), { method: 'DELETE' }"));
  // ปุ่มแสดง/ซ่อนรูปในใบลูกค้า (24 ธ.ค. 69): ใต้ภาพย่อแต่ละรูป สลับด้วย PATCH {hidden}
  assert.ok(page.includes('data-vimg='));
  assert.ok(page.includes("method: 'PATCH', body: JSON.stringify({ hidden: next })"));
  assert.ok(page.includes("im.hidden ? '🙈 ซ่อน' : '👁 แสดง'"));
  assert.ok(page.includes('.mi.is-hidden img'), 'รูปที่ซ่อนจางลงให้เห็นว่าซ่อนอยู่');
  // ย่อในเครื่องก่อนส่ง + ลบเป็นของเจ้าของร้าน (ฝั่งสมาชิกซ่อนปุ่ม)
  assert.ok(page.includes("canvas.toDataURL('image/jpeg', 0.82)"));
  assert.ok(page.includes('.member .mimgs .mi-del { display: none; }'));
  assert.ok(page.includes('ลบรูปนี้ออกจากงานเลยนะคะ?'));
});

test('ตาราง: เลขที่คิดไว้ตอนจดโชว์ในโมดัลตรงช่องเงิน อ่านอย่างเดียว (ร้านขอ 9 ธ.ค. 69)', () => {
  const page = readFileSync(new URL('../public/liff/sheet/index.html', import.meta.url), 'utf8');
  // "ตรงช่องคิดเงินควรมีเลขที่คิดไว้ที่พิมพ์ไว้ให้ดูอีกรอบนึง เผื่อเรามาจดอีกรอบ"
  assert.ok(page.includes('id="jm-calc"'));
  assert.ok(page.includes('id="jm-calc-rows"'));
  assert.ok(page.includes('function paintJmCalc(d, j)'));
  // ตัวเลขคือที่เซิร์ฟเวอร์เก็บไว้ (รายการงาน) — ไม่คิดเองใหม่ · ค่าส่งไม่นับเป็นรายการป้าย
  assert.ok(page.includes("Array.isArray(d.items) ? d.items : []"));
  assert.ok(page.includes("it.item_name !== 'ค่าส่ง'"));
  // ท่อนวิธีคิดจากหมายเหตุจับคู่ตามลำดับเฉพาะเมื่อจำนวนตรงกัน (ไม่เดา)
  assert.ok(page.includes('segs.length === goods.length'));
  // ปุ่มพาไปคิดต่อพกรหัสงาน และมีเฉพาะเจ้าของ (อยู่ใต้ ② ที่สมาชิกถูกซ่อน)
  assert.ok(page.includes('&from=${encodeURIComponent(j.id)}'));
  assert.ok(page.includes('paintJmCalc(d, j);'));
});

test('ตารางงานเรียงตามวันที่รับ (ร้านถาม 24 ธ.ค. 69 "ทำไมไม่เรียงวันที่") · แตะหัวคอลัมน์สลับ · ไม่มีวันที่ไปท้าย', () => {
  const page = readFileSync(new URL('../public/liff/sheet/index.html', import.meta.url), 'utf8');
  assert.ok(page.includes('id="th-date"'));
  assert.ok(page.includes('}).sort(byReceived);'));
  // เอาฟังก์ชันเรียงมารันจริง: เก่า→ใหม่ เลขงานตามในวันเดียวกัน ไม่มีวันที่ไปท้าย
  const src = page.slice(page.indexOf('function byReceived'), page.indexOf('function paintDateArrow'));
  const make = (dir) => new Function('dateSort', `${src}; return byReceived;`)(dir);
  const rows = [
    { no: 'B', received: '2026-12-15' }, { no: 'X', received: '' }, { no: 'A', received: '2026-12-15' },
    { no: 'C', received: '2026-11-29' }, { no: 'D', received: '2026-12-20' },
  ];
  assert.deepEqual([...rows].sort(make('asc')).map((r) => r.no), ['C', 'A', 'B', 'D', 'X']);
  assert.deepEqual([...rows].sort(make('desc')).map((r) => r.no), ['D', 'B', 'A', 'C', 'X']);
});
