import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveJobName,
  guessCategory,
  itemIcon,
  classifyItem,
  classifyJob,
  categoryFields,
  jobCategory,
  categoryLabel,
  findGroup,
  findType,
  CATEGORY_GROUPS,
  OTHER_GROUP,
} from '../src/utils/category.js';

test('classifies signage items into งานป้าย and its types', () => {
  assert.equal(classifyItem('ป้ายไวนิล 60x100').type.id, 'vinyl');
  assert.equal(classifyItem('โฟมบอร์ด 40x60').type.id, 'foamboard');
  assert.equal(classifyItem('แบนเนอร์โรลอัพ').type.id, 'banner');
  assert.equal(classifyItem('ป้ายไวนิล').group.id, 'sign');
});

test('ตรายาง is its own kind of work, and "ปั๊ม" alone is not it', () => {
  assert.equal(classifyItem('ตรายาง ชื่อร้าน').type.id, 'stamp');
  assert.equal(classifyItem('ตรายางหมึกในตัว 2 อัน').type.id, 'stamp');
  assert.equal(classifyItem('ตราปั๊มโรงเรียน').type.id, 'stamp');
  assert.equal(classifyItem('ตรายาง').group.id, 'stamp', 'ตรายางเป็นหมวดของตัวเอง ไม่ได้ซ่อนใต้งานพิมพ์');
  // ค่าปั๊มน้ำมันไม่ใช่งานตรายาง คำว่า "ปั๊ม" เดี่ยว ๆ จึงไม่ใช่คำค้น
  assert.equal(classifyItem('ค่าน้ำมัน ปั๊มบางจาก'), null);
});

test('"ปริ้น X" จัดตามตัว X ไม่ใช่ตามคำว่าปริ้น — ใบจริงของร้านเคยโดนมาแล้ว', () => {
  /* ร้านจดว่า "ปริ้นโฟมบอร์ด 1 (โรงเรียนพระธาตุพิทยาคม)" แล้วงานทั้งใบถูกจัดเป็น
   * งานพิมพ์ เลขงานออกเป็น MJ-PRN ทั้งที่มันคืองานป้าย — "ปริ้น" เป็นกริยาที่ร้าน
   * ใช้กับทุกงาน คำบอกวัสดุต้องชนะ และกริยาเหลือเป็นตาข่ายของงานเอกสารจริง ๆ
   */
  assert.equal(classifyItem('ปริ้นโฟมบอร์ด 1 (โรงเรียนพระธาตุพิทยาคม)').type.id, 'foamboard');
  assert.equal(classifyItem('พิมพ์ป้ายไวนิล 60x100').type.id, 'vinyl');
  assert.equal(classifyItem('ปริ้นสติ๊กเกอร์ 20 ดวง').type.id, 'sticker');
  // ของเดิมต้องไม่ขยับ: ปริ้นรูปเป็นงานรูป งานเอกสารยังเป็นงานพิมพ์
  assert.equal(classifyItem('ปริ้นรูป 4x6').type.id, 'photo');
  assert.equal(classifyItem('ปริ้นงานเอกสาร A4 50 แผ่น').type.id, 'print');
  assert.equal(classifyItem('ใบปลิว 1000 ใบ').type.id, 'print');
});

test('สติ๊กเกอร์ฟิวเจอร์บอร์ด wins over both halves it is made of', () => {
  // งานนี้เคยตกไปลงโฟมบอร์ดหรือสติ๊กเกอร์ แล้วแต่ว่าเจอคำไหนก่อน
  assert.equal(classifyItem('สติ๊กเกอร์ฟิวเจอร์บอร์ด 60x90').type.id, 'sticker_board');
  assert.equal(classifyItem('สติกเกอร์ฟิวเจอร์บอร์ด').type.id, 'sticker_board', 'ไม้ตรี ตกหล่นก็ต้องเข้า');
  assert.equal(classifyItem('สติ๊กเกอร์ติดฟิวเจอร์บอร์ด').type.id, 'sticker_board');
  // เขียนสลับลำดับคำก็ยังใช่ — ร้านไม่ได้พิมพ์ตามแบบฟอร์ม
  assert.equal(classifyItem('ฟิวเจอร์บอร์ดติดสติ๊กเกอร์').type.id, 'sticker_board');
  assert.equal(classifyItem('ฟิวเจอร์บอร์ดติดสติ๊กเกอร์').group.id, 'sticker');

  // ของอย่างเดียวยังอยู่หมวดเดิม
  assert.equal(classifyItem('ฟิวเจอร์บอร์ด A1').type.id, 'foamboard');
  assert.equal(classifyItem('สติ๊กเกอร์ไดคัท').type.id, 'sticker');
});

test('classifies print items into งานพิมพ์ and its types', () => {
  assert.equal(classifyItem('ถ่ายเอกสาร 20 แผ่น').type.id, 'copy');
  assert.equal(classifyItem('พิมพ์งาน A4').type.id, 'print');
  assert.equal(classifyItem('เข้าเล่มสันกาว').type.id, 'binding');
  assert.equal(classifyItem('อัดรูปด่วน').type.id, 'photo');
  assert.equal(classifyItem('สแกนเอกสาร').type.id, 'scan');
  assert.equal(classifyItem('ถ่ายเอกสาร').group.id, 'print');
});

test('รูปกับกรอบอยู่หมวดเดียวกัน และไม่ได้อยู่ใต้งานพิมพ์', () => {
  // ร้านบอกว่า "งานกรอบรูปไม่ได้อยู่ในงานพิมพ์ แยกให้หน่อยค่ะ งานรูปกับกรอบอยู่ด้วยกัน"
  assert.equal(classifyItem('กรอบรูป 8x10').group.id, 'photo');
  assert.equal(classifyItem('รูปหน้างานพร้อมกรอบ').type.id, 'frame');
  assert.equal(classifyItem('อัดรูป 4x6').group.id, 'photo');
  // "ปริ้นรูป" เคยตกไปลงงานพิมพ์เพราะเจอคำว่า "ปริ้น" ก่อน
  assert.equal(classifyItem('ปริ้นรูป 5 ใบ').type.id, 'photo');
  assert.equal(classifyItem('ปริ้นงาน A4').group.id, 'print', 'งานพิมพ์ธรรมดาต้องไม่ถูกดึงไปเป็นงานรูป');
});

test('classifies design and shipping; food is gone', () => {
  assert.equal(classifyItem('ค่าออกแบบโลโก้').group.id, 'design');
  // ร้านบอกว่า "เอาอาหารเครื่องดื่มออก" — ไม่ใช่ของที่ร้านขาย
  assert.equal(classifyItem('กาแฟเย็น'), null);
  assert.equal(findGroup('food'), null);
  assert.equal(classifyItem('ค่าจัดส่ง').group.id, 'shipping');
  assert.equal(classifyItem('ของแปลก'), null);
  assert.equal(classifyItem(''), null);
});

test('a job takes the category of its first recognised item', () => {
  const items = [{ item_name: 'ของแปลก' }, { item_name: 'ป้ายไวนิล' }, { item_name: 'ถ่ายเอกสาร' }];
  assert.equal(classifyJob(items).type.id, 'vinyl');
  assert.deepEqual(categoryFields(items), { category: 'sign', category_type: 'vinyl' });
  assert.deepEqual(categoryFields([{ item_name: 'ของแปลก' }]), { category: 'other', category_type: null });
  assert.deepEqual(categoryFields([]), { category: 'other', category_type: null });
});

test('a stored category wins over re-classifying the items', () => {
  const job = { category: 'print', category_type: 'copy', items: [{ item_name: 'ป้ายไวนิล' }] };
  assert.equal(jobCategory(job).group.id, 'print');
  assert.equal(categoryLabel(job), 'งานพิมพ์ / ถ่ายเอกสาร');

  // งานที่จดไว้ก่อนตรายาง/สติ๊กเกอร์แยกออกมาเป็นหมวดของตัวเอง ยังมีหมวดเก่าติดอยู่
  // ประเภทเจาะจงกว่า จึงชนะ ไม่งั้นงานเดิมโชว์ผิดหมวดตลอดไป
  assert.equal(jobCategory({ category: 'print', category_type: 'stamp' }).group.id, 'stamp');
  assert.equal(categoryLabel({ category: 'sign', category_type: 'sticker' }), 'สติ๊กเกอร์');
  // หมวดที่มีประเภทเดียวชื่อเดียวกัน ไม่ต้องพูดสองครั้ง
  assert.equal(categoryLabel({ category: 'stamp', category_type: 'stamp' }), 'ตรายาง');

  // No stored category: fall back to the items.
  assert.equal(categoryLabel({ items: [{ item_name: 'ป้ายไวนิล' }] }), 'งานป้าย / ป้ายไวนิล');
  // Nothing at all: the catch-all group, never a crash.
  assert.equal(categoryLabel({}), OTHER_GROUP.label);
});

test('group and type lookups', () => {
  assert.equal(findGroup('sign').label, 'งานป้าย');
  assert.equal(findGroup('other').label, OTHER_GROUP.label);
  assert.equal(findGroup('nope'), null);
  assert.equal(findType('vinyl').label, 'ป้ายไวนิล');
  assert.equal(findType('nope'), null);
});

test('every group and type has an id, label, icon — and unique ids', () => {
  const groupIds = new Set();
  const typeIds = new Set();
  for (const g of CATEGORY_GROUPS) {
    assert.ok(g.id && g.label && g.icon && g.color, `group ${g.id} incomplete`);
    assert.ok(!groupIds.has(g.id), `duplicate group id ${g.id}`);
    groupIds.add(g.id);
    for (const t of g.types) {
      assert.ok(t.id && t.label && t.icon && t.keys.length, `type ${t.id} incomplete`);
      // The picker shows this to a shop owner, so it must read as a
      // description, never as the keyword list used for matching.
      assert.ok(t.hint, `type ${t.id} has no hint`);
      assert.ok(!t.keys.includes(t.hint), `type ${t.id} hint looks like a keyword`);
      assert.ok(!typeIds.has(t.id), `duplicate type id ${t.id}`);
      typeIds.add(t.id);
    }
  }
});

test('job headings and item icons', () => {
  assert.equal(deriveJobName([{ item_name: 'ป้ายไวนิล' }, { item_name: 'โฟมบอร์ด' }]), 'งานป้าย / ป้ายไวนิล');
  assert.equal(deriveJobName([{ item_name: 'ถ่ายเอกสาร' }]), 'งานพิมพ์ / ถ่ายเอกสาร');
  assert.equal(deriveJobName([{ item_name: 'ของแปลก' }]), 'ของแปลก');
  assert.equal(deriveJobName([{ item_name: 'ของแปลก' }, { item_name: 'อีกอัน' }]), 'ของแปลก +1 รายการ');
  assert.equal(deriveJobName([]), null);

  assert.equal(guessCategory([{ item_name: 'ป้ายไวนิล' }]).groupLabel, 'งานป้าย');
  assert.equal(guessCategory([{ item_name: 'ของแปลก' }]), null);
  assert.equal(itemIcon('สติ๊กเกอร์'), '🏷️');
  assert.equal(itemIcon('อะไรก็ไม่รู้'), '📦');
});

/* pricingEntries — ตัวจับคำ "หน่วยราคา" ที่ส่งให้ฟอร์มจดบนเบราว์เซอร์
 * ต้องครบทุกประเภท เรียงลำดับเดียวกับ classifyItem และไม่มีวันมี tier
 */
test('pricingEntries: ทุกประเภทมีหน่วยราคา และเป็นชุดที่ฟอร์มใช้ได้จริง', async () => {
  const { BASE_TAXONOMY } = await import('../src/utils/category.js');
  const entries = BASE_TAXONOMY.pricingEntries;
  const typeCount = CATEGORY_GROUPS.reduce((s, g) => s + g.types.length, 0);
  assert.equal(entries.length, typeCount, 'บางประเภทไม่มีหน่วยราคา (หรือมีรายการเกิน)');

  for (const e of entries) {
    assert.ok(Array.isArray(e.keys) && e.keys.length, `entry "${e.label}" ไม่มีคำค้น`);
    assert.ok(['sqm', 'sheet', 'piece'].includes(e.price.mode), `${e.label}: mode ${e.price.mode}`);
    assert.ok(e.price.unit && typeof e.price.unit === 'string', `${e.label}: ไม่มีคำนับ`);
    assert.notEqual(e.price.mode, 'tier', 'ตารางช่วงราคาห้ามตั้งอัตโนมัติ');
  }

  // ตัวหลักของร้าน — ตารางเดียวกับที่ตกลงกันไว้
  const of = (key) => entries.find((e) => e.keys.includes(key)).price;
  assert.deepEqual(of('กรอบรูป'), { mode: 'piece', unit: 'บาน' });
  assert.deepEqual(of('ตรายาง'), { mode: 'piece', unit: 'อัน' });
  assert.deepEqual(of('อัดรูป'), { mode: 'piece', unit: 'ใบ' });
  assert.deepEqual(of('ไวนิล'), { mode: 'sqm', unit: 'ผืน' });
  assert.deepEqual(of('โฟมบอร์ด'), { mode: 'sqm', unit: 'แผ่น' });
  assert.deepEqual(of('สติ๊กเกอร์ฟิวเจอร์'), { mode: 'sheet', unit: 'แผ่น' });
  assert.deepEqual(of('ถ่ายเอกสาร'), { mode: 'sheet', unit: 'แผ่น' });
  assert.deepEqual(of('เข้าเล่ม'), { mode: 'piece', unit: 'เล่ม' });
});

/* [5 ธ.ค. 69] ร้านสั่ง "ปรับหมวดงานให้สอดคล้องกับระบบ" — สองหมวดขายหลักบนหน้า
 * จด+คิดราคา ต้องมีบ้านชัด ๆ ในแชตด้วย: โปสการ์ดเป็นประเภทของตัวเอง (เลขงาน PRN
 * เหมือนงานพิมพ์ตามเดิม) และกรอบเรียกตามบอร์ดร้านว่า "กรอบลอย" */
test('โปสการ์ด/การ์ด จัดเข้าประเภทของตัวเอง — กรอบลอยเข้าหมวดรูป&กรอบ', () => {
  assert.equal(classifyItem('โปสการ์ดงานแต่ง 4x6 500 ใบ').type.id, 'postcard');
  assert.equal(classifyItem('การ์ดเชิญงานบวช 300 ใบ').type.id, 'postcard');
  assert.equal(classifyItem('โปสการ์ดงานแต่ง 4x6 500 ใบ').group.id, 'print', 'เลขงานยังรันสาย PRN เดิม');
  // "นามบัตร" ไม่ใช่การ์ดเชิญ — ยังเป็นงานพิมพ์ทั่วไปเหมือนเดิม
  assert.equal(classifyItem('นามบัตร 2 กล่อง').type.id, 'print');
  assert.equal(classifyItem('กรอบลอย 8x12 พร้อมอัดรูป').type.id, 'frame');
  assert.equal(classifyItem('กรอบลอย 8x12 พร้อมอัดรูป').group.id, 'photo');
});
