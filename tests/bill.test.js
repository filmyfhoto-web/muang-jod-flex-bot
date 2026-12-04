import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMockSupabase } from './helpers/mockSupabase.js';
import {
  formatBillNumber,
  summarizeBill,
  getBillableJobs,
  getBillableCustomers,
  createBill,
  getBillById,
  getBillByToken,
  recordBillPayment,
  resyncBillFromJobs,
  getOpenBills,
} from '../src/services/billService.js';
import { billFlex, billReceiptFlex, billCustomersFlex, receiptUrl, shareReceiptUrl } from '../src/flex/billFlex.js';
import { jobCardMessage, jobPreviewMessage } from '../src/flex/jobCard.js';
import { renderReceiptHtml, escapeHtml } from '../src/routes/receipt.js';
import { todayISO } from '../src/utils/dates.js';

const USER = 'user-1';
const OTHER = 'user-2';
const today = todayISO();

function job(id, over = {}) {
  return {
    id,
    user_id: USER,
    job_number: `MJ-x-${id}`,
    job_name: `งาน ${id}`,
    customer_name: 'พี่นก',
    job_date: today,
    total: 100,
    paid_amount: 0,
    balance_due: 100,
    payment_status: 'pending',
    status: 'active',
    bill_id: null,
    created_at: `2026-09-08T0${id}:00:00.000Z`,
    ...over,
  };
}

function db(extra = []) {
  return createMockSupabase({
    jobs: [
      job('1'),
      job('2', { total: 200, balance_due: 200 }),
      job('3', { customer_name: 'ร้านกาแฟ', total: 50, balance_due: 50 }),
      job('4', { status: 'cancelled', total: 999 }),
      // งานบนใบที่ "รับเงินแล้ว" — ห้ามดึงมารวม (กติกาเดียวกับแยกบิล)
      job('5', { bill_id: 'paid-bill', total: 888, paid_amount: 888, balance_due: 0, payment_status: 'paid' }),
      { ...job('6', { total: 777 }), user_id: OTHER },
      // งานที่มีใบเดี่ยวอัตโนมัติ (จดแล้วบิลพร้อมเลย) ยังไม่รับเงิน — ต้อง "รวมได้"
      job('8', { bill_id: 'solo-8', total: 300, balance_due: 300 }),
      ...extra,
    ],
    bills: [
      { id: 'paid-bill', user_id: USER, status: 'active', paid_amount: 888 },
      { id: 'solo-8', user_id: USER, status: 'active', paid_amount: 0 },
    ],
  });
}

test('bill numbers and the money summary', () => {
  assert.equal(formatBillNumber('2026-09-08', 3), 'MJ-B-20260908-0003');

  const money = summarizeBill([
    { total: 100, paid_amount: 0 },
    { total: 200, paid_amount: 50 },
  ]);
  assert.equal(money.total, 300);
  assert.equal(money.paid_amount, 50);
  assert.equal(money.balance_due, 250);
  assert.equal(money.payment_status, 'partial');

  assert.equal(summarizeBill([]).total, 0);
  assert.equal(summarizeBill([]).payment_status, 'pending');
});

/* "รอออกบิล" ยุคจดแล้วบิลพร้อมเลย: งานทุกใบมีใบเดี่ยวติดตัว — รวมได้ตราบที่
 * ใบปัจจุบันยังไม่รับเงิน ใบที่รับเงินแล้ว (กับงานบนใบนั้น) ห้ามแตะ */
test('billable jobs exclude cancelled, paid-billed, and other users — unpaid solo bills stay combinable', async () => {
  const jobs = await getBillableJobs(USER, {}, db());
  assert.deepEqual(jobs.map((j) => j.id).sort(), ['1', '2', '3', '8']);

  const nok = await getBillableJobs(USER, { customerName: 'พี่นก' }, db());
  assert.deepEqual(nok.map((j) => j.id).sort(), ['1', '2', '8']);
});

test('billable customers are grouped and ordered by what is owed', async () => {
  const customers = await getBillableCustomers(USER, db());
  assert.equal(customers.length, 2);
  assert.equal(customers[0].customerName, 'พี่นก');
  assert.equal(customers[0].jobCount, 3);
  assert.equal(customers[0].total, 600);
  assert.equal(customers[1].customerName, 'ร้านกาแฟ');
});

test('createBill links only this user\'s unbilled jobs and sums them', async () => {
  const client = db();
  const bill = await createBill(USER, ['1', '2'], { customerName: 'พี่นก' }, client);

  assert.match(bill.bill_number, /^MJ-B-\d{8}-\d{4}$/);
  assert.equal(bill.customer_name, 'พี่นก');
  assert.equal(bill.total, 300);
  assert.equal(bill.balance_due, 300);
  assert.equal(bill.jobs.length, 2);
  // The jobs now point at the bill — yet stay "combinable" while that bill is
  // unpaid (รวมใหม่/เพิ่มงานได้เสมอ). Plain createBill without rebill still
  // can't double-link them: it only takes bill_id-null jobs (test below).
  assert.deepEqual((await getBillableJobs(USER, {}, client)).map((j) => j.id).sort(), ['1', '2', '3', '8']);
});

test('createBill refuses jobs that are not the caller\'s to bill', async () => {
  const client = db();
  assert.equal(await createBill(USER, ['6'], {}, client), null); // another user's
  assert.equal(await createBill(USER, ['4'], {}, client), null); // cancelled
  assert.equal(await createBill(USER, ['5'], {}, client), null); // already billed
  assert.equal(await createBill(USER, [], {}, client), null);
  // no orphan bill left behind (ใบที่ seed ไว้ไม่มี bill_number)
  assert.equal(client._store.tables.bills.filter((b) => b.bill_number).length, 0);
});

test('a bill is readable by its owner and by its share token, not by others', async () => {
  const client = db();
  const bill = await createBill(USER, ['1', '2'], {}, client);

  assert.equal((await getBillById(USER, bill.id, client)).id, bill.id);
  assert.equal(await getBillById(OTHER, bill.id, client), null);

  const byToken = await getBillByToken(bill.share_token, client);
  assert.equal(byToken.id, bill.id);
  assert.equal(byToken.jobs.length, 2);

  // A token that is not a token never reaches the database.
  assert.equal(await getBillByToken('', client), null);
  assert.equal(await getBillByToken('../../etc/passwd', client), null);
  assert.equal(await getBillByToken('short', client), null);
  assert.equal(await getBillByToken('a'.repeat(48), client), null); // well-formed, unknown
});

test('paying a bill settles it and its jobs, in instalments', async () => {
  const client = db();
  const bill = await createBill(USER, ['1', '2'], {}, client); // 300

  const partial = await recordBillPayment(USER, bill.id, 150, client);
  assert.equal(partial.payment_status, 'partial');
  assert.equal(partial.paid_amount, 150);
  assert.equal(partial.balance_due, 150);
  // 150 covers the first job (100) and part of the second.
  const jobsAfter = client._store.tables.jobs;
  assert.equal(jobsAfter.find((j) => j.id === '1').payment_status, 'paid');
  assert.equal(jobsAfter.find((j) => j.id === '2').payment_status, 'partial');
  assert.equal(Number(jobsAfter.find((j) => j.id === '2').balance_due), 150);

  const settled = await recordBillPayment(USER, bill.id, 150, client);
  assert.equal(settled.payment_status, 'paid');
  assert.equal(settled.balance_due, 0);
  assert.ok(settled.issued_at, 'issued_at is stamped when the bill is settled');
  assert.ok(jobsAfter.filter((j) => ['1', '2'].includes(j.id)).every((j) => j.payment_status === 'paid'));

  assert.equal(await recordBillPayment(OTHER, bill.id, 50, client), null);
  assert.deepEqual(await getOpenBills(USER, client), []);
});

test('bill card: rows, total and the settle action; receipt link only with a base URL', async () => {
  const client = db();
  const bill = await createBill(USER, ['1', '2'], { customerName: 'พี่นก' }, client);

  const json = JSON.stringify(billFlex(bill, { receiptUrl: 'https://bot.example.com/r/tok' }));
  assert.ok(json.includes('บิลรวมรายการ'));
  assert.ok(json.includes(bill.bill_number));
  assert.ok(json.includes('ลูกค้า: พี่นก'));
  assert.ok(json.includes('฿300'));
  assert.ok(json.includes(`action=bill_payment&billId=${bill.id}`));
  assert.ok(json.includes('https://bot.example.com/r/tok'));

  const noUrl = JSON.stringify(billFlex(bill, { receiptUrl: null }));
  assert.ok(!noUrl.includes('"type":"uri"'));

  assert.equal(receiptUrl(bill, { baseUrl: 'https://bot.example.com' }), `https://bot.example.com/r/${bill.share_token}`);
  assert.equal(receiptUrl(bill, { baseUrl: null }), null);
  assert.equal(receiptUrl({}, { baseUrl: 'https://bot.example.com' }), null);
});

test('receipt card says settled only when the bill actually is', async () => {
  const client = db();
  const bill = await createBill(USER, ['1'], {}, client);

  const partialCard = JSON.stringify(billReceiptFlex({ ...bill, payment_status: 'partial', paid_amount: 40, balance_due: 60 }, { mascotImageUrl: null, receiptUrl: null }));
  assert.ok(partialCard.includes('รับชำระบางส่วน'));
  assert.ok(partialCard.includes('ยังค้าง'));

  const paid = await recordBillPayment(USER, bill.id, 100, client);
  const paidCard = JSON.stringify(billReceiptFlex(paid, { mascotImageUrl: null, receiptUrl: 'https://bot.example.com/r/tok' }));
  assert.ok(paidCard.includes('ออกใบเสร็จแล้ว'));
  assert.ok(paidCard.includes('https://bot.example.com/r/tok'));
});

test('customer picker lists who owes, and says so when nobody does', async () => {
  const customers = await getBillableCustomers(USER, db());
  const json = JSON.stringify(billCustomersFlex(customers));
  assert.ok(json.includes('พี่นก'));
  assert.ok(json.includes('action=create_bill&customer='));

  const empty = billCustomersFlex([]);
  assert.equal(empty.type, 'text');
  assert.ok(empty.text.includes('ยังไม่มีงานที่รอออกบิล'));
});

test('receipt page: renders the bill and escapes what customers typed', async () => {
  const client = db([job('7', { customer_name: '<script>alert(1)</script>', total: 10, balance_due: 10 })]);
  const bill = await createBill(USER, ['7'], { customerName: '<script>alert(1)</script>' }, client);
  const paid = await recordBillPayment(USER, bill.id, 10, client);

  const html = renderReceiptHtml(paid);
  assert.ok(html.includes('ใบเสร็จรับเงิน'));
  assert.ok(html.includes(bill.bill_number));
  assert.ok(html.includes('noindex'));
  assert.ok(!html.includes('<script>alert(1)</script>'), 'customer text must not reach the page as markup');
  assert.ok(html.includes('&lt;script&gt;'));

  // An unpaid bill is a statement, not a receipt.
  assert.ok(renderReceiptHtml({ ...bill, payment_status: 'pending', jobs: [] }).includes('ใบแจ้งยอด'));
  assert.equal(escapeHtml(`<a href="x">&'`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
});


test('a finished receipt can be handed to the customer without a push', () => {
  // The shop sends it themselves through LINE's own friend picker, so the bot
  // never needs to know who the customer is on LINE, and never spends a push.
  const bill = {
    id: 'b1',
    bill_number: 'MJ-B-20260910-0001',
    customer_name: 'รพ.สต.บ้านชี',
    total: 1200,
    paid_amount: 1200,
    balance_due: 0,
    payment_status: 'paid',
    created_at: '2026-09-10T03:00:00Z',
    share_token: 'tok123',
    jobs: [],
  };
  const url = shareReceiptUrl(bill, { baseUrl: 'https://bot.example' });
  assert.ok(url.startsWith('https://line.me/R/share?text='), 'not the LINE share picker');

  const text = decodeURIComponent(url.slice('https://line.me/R/share?text='.length));
  assert.match(text, /ใบเสร็จรับเงิน/);
  assert.match(text, /MJ-B-20260910-0001/);
  assert.match(text, /รพ\.สต\.บ้านชี/);
  assert.match(text, /฿1,200/);
  assert.ok(text.includes('https://bot.example/r/tok123'), 'the receipt link is missing');

  // Both cards offer it, and both also keep the plain "open it" button.
  for (const card of [billFlex(bill, { baseUrl: 'https://bot.example' }), billReceiptFlex(bill, { baseUrl: 'https://bot.example' })]) {
    const json = JSON.stringify(card);
    assert.ok(json.includes('📤 ส่งให้ลูกค้า'), 'no share button');
    assert.ok(json.includes('🧾 เปิดใบเสร็จ'), 'no open button');
  }

  // With no public URL there is no link to share, so neither button appears
  // rather than one that goes nowhere.
  const nowhere = JSON.stringify(billReceiptFlex(bill, { baseUrl: null }));
  assert.ok(!nowhere.includes('ส่งให้ลูกค้า'));
  assert.ok(!nowhere.includes('เปิดใบเสร็จ'));
});

test('a saved job can be billed on its own, from its own card', () => {
  const job = {
    id: 'job-9',
    job_name: 'ป้ายไวนิล',
    job_date: '2026-09-10',
    total: 792,
    payment_status: 'pending',
    items: [],
  };
  const json = JSON.stringify(jobCardMessage(job));
  assert.ok(json.includes('action=bill_job&jobId=job-9'), 'no per-job receipt button');
  assert.ok(json.includes('🧾 ออกใบเสร็จ'));

  // A draft has no id and nothing to bill yet.
  assert.ok(!JSON.stringify(jobPreviewMessage(job)).includes('bill_job'));
});

test('a bill carries the lines inside each job, not just the job totals', async () => {
  // The shop fills several items into one job, saves, and issues the receipt.
  // The bill loaded only its jobs, so three items came out as one amount with
  // the job's name on it — a receipt the customer cannot check.
  const client = createMockSupabase({
    jobs: [job('1', { total: 850, bill_id: 'bill-1' })],
    bills: [
      {
        id: 'bill-1',
        user_id: USER,
        bill_number: 'MJ-B-20260908-0001',
        customer_name: 'พี่นก',
        status: 'active',
        total: 850,
        paid_amount: 0,
        balance_due: 850,
        payment_status: 'pending',
        created_at: '2026-09-08T04:00:00.000Z',
      },
    ],
    job_items: [
      { id: 'i1', job_id: '1', item_name: 'ป้ายไวนิล', size: '160 × 300 ซม.', quantity: 2, total: 600, created_at: '2026-09-08T04:00:00.000Z' },
      { id: 'i2', job_id: '1', item_name: 'ค่าตอกตาไก่', quantity: 1, total: 250, created_at: '2026-09-08T04:00:01.000Z' },
    ],
  });

  const bill = await getBillById(USER, 'bill-1', client);
  assert.equal(bill.jobs.length, 1);
  assert.deepEqual(bill.jobs[0].items.map((i) => i.item_name), ['ป้ายไวนิล', 'ค่าตอกตาไก่']);

  // And they reach the paper.
  const html = renderReceiptHtml(bill);
  assert.ok(html.includes('ป้ายไวนิล · 160 × 300 ซม. × 2'), 'the receipt lost the item lines');
  assert.ok(html.includes('ค่าตอกตาไก่'));
});

// ร้านส่งรูปบิล MJ-B-20260910-0001 มา: ลูกค้า "ไม่ระบุ" แต่ข้างในมี ช่างฟิวส์ ฿9,900
// · พี่น้อย ฿1,100 · งานเกษียณ ฿1,200 · งานเกษีณ ฿1,000 รวม ฿12,828 — สี่งานของ
// คนละคน อยู่ในใบเดียว แล้วบอกว่า "ออกใบเสร็จเฉพาะคนค่ะ ไม่รวม"

test('picking the unnamed pile does not sweep in everybody else', async () => {
  const job = (id, over = {}) => ({
    id,
    user_id: 'u1',
    job_name: 'งาน ' + id,
    customer_name: null,
    status: 'active',
    bill_id: null,
    total: 100,
    balance_due: 100,
    created_at: `2026-09-1${id}T00:00:00.000Z`,
    ...over,
  });
  const client = createMockSupabase({
    jobs: [
      job('1'),
      job('2', { customer_name: 'พี่น้อย' }),
      job('3'),
      job('4', { customer_name: 'ช่างฟิวส์' }),
    ],
  });

  // เลือกกลุ่ม "ไม่ระบุ" → ได้เฉพาะงานที่ไม่มีชื่อจริง ๆ
  const unnamed = await getBillableJobs('u1', { customerName: null }, client);
  assert.deepEqual(unnamed.map((j) => j.id).sort(), ['1', '3'], 'บิลของ "ไม่ระบุ" กวาดงานของคนอื่นมาด้วย');

  // เลือกชื่อ → ได้เฉพาะของคนนั้น
  const nid = await getBillableJobs('u1', { customerName: 'พี่น้อย' }, client);
  assert.deepEqual(nid.map((j) => j.id), ['2']);

  // ไม่ได้ขอให้กรองเลย (หน้ารวมรายชื่อลูกค้า) → ได้ทั้งหมด ซึ่งยังต้องเป็นแบบนั้น
  const all = await getBillableJobs('u1', {}, client);
  assert.equal(all.length, 4, 'หน้ารวมรายชื่อลูกค้าต้องยังเห็นงานครบทุกคน');

  // และรายชื่อที่เอาไปให้เลือก ก็ต้องแยกกองถูก
  const customers = await getBillableCustomers('u1', client);
  const pile = customers.find((c) => c.customerName === null);
  assert.equal(pile.jobCount, 2, 'กองที่ยังไม่ได้ใส่ชื่อนับผิด');
});

/* [4 ธ.ค. 69] ใบเสร็จร้านขึ้น "รับชำระ 1,400" ทั้งที่บิล 700 — เงินงานถูกบันทึกซ้ำ
 * จนเกินยอด แล้ว createBill อบเลขนั้นเข้าบิล · สองเทสต์นี้ปักกติกากันเกิดซ้ำ:
 * บันทึกรับเกินยอดบิลไม่ได้ และบิลดึงกลับมาตรงกับผลรวมของงานได้เสมอ */
test('บันทึกรับเกินยอดบิลไม่ได้ — กดซ้ำยอดต้องนิ่ง และของเกินยุคเก่าไม่ถูกลดเองเงียบ ๆ', async () => {
  const client = db();
  const bill = await createBill(USER, ['1', '2'], {}, client); // 300

  const over = await recordBillPayment(USER, bill.id, 999, client);
  assert.equal(over.paid_amount, 300, 'เพดานคือยอดบิล');
  assert.equal(over.payment_status, 'paid');
  assert.equal(over.balance_due, 0);

  // การ์ดเก่าในแชตกดซ้ำได้เรื่อย ๆ — ยอดต้องนิ่ง ไม่ใช่โตเป็น 600
  const again = await recordBillPayment(USER, bill.id, 300, client);
  assert.equal(again.paid_amount, 300);

  // ข้อมูลที่เกินค้างมาก่อนมีเพดาน: ห้ามถูกลดเองเงียบ ๆ จากการบันทึกครั้งใหม่
  client._store.tables.bills.find((b) => b.id === bill.id).paid_amount = 1400;
  const legacy = await recordBillPayment(USER, bill.id, 50, client);
  assert.equal(legacy.paid_amount, 1400);
});

test('resyncBillFromJobs: ดึงบิลกลับมาเท่าผลรวมของงาน — ทั้งเลขผีบนบิล และเงินที่จ่ายผ่านตารางหลังออกบิล', async () => {
  const client = db();
  const bill = await createBill(USER, ['1', '2'], {}, client); // 300 ยังไม่จ่าย

  // เคสจริง 4 ธ.ค. 69: บิลค้างเลขผีที่งานไม่มีจริง → กลับมาเท่างาน (ยังไม่จ่าย)
  Object.assign(client._store.tables.bills.find((b) => b.id === bill.id), {
    paid_amount: 1400, balance_due: 0, payment_status: 'paid',
  });
  const fixed = await resyncBillFromJobs(USER, bill.id, client);
  assert.equal(fixed.paid_amount, 0);
  assert.equal(fixed.payment_status, 'pending');
  assert.equal(fixed.balance_due, 300);

  // จ่ายครบที่ตัวงาน (ทางตาราง/โมดัล ✏️) → บิลครบตาม + ได้วันออกใบเสร็จ
  for (const j of client._store.tables.jobs) {
    if (['1', '2'].includes(j.id)) Object.assign(j, { paid_amount: j.total, balance_due: 0, payment_status: 'paid' });
  }
  const settled = await resyncBillFromJobs(USER, bill.id, client);
  assert.equal(settled.paid_amount, 300);
  assert.equal(settled.payment_status, 'paid');
  assert.ok(settled.issued_at, 'ครบผ่านเส้นงานก็ต้องประทับวันออกใบเสร็จ');

  // ขอบเขต: บิลของคนอื่น/ไม่บอกบิล → ไม่แตะอะไร
  assert.equal(await resyncBillFromJobs(OTHER, bill.id, client), null);
  assert.equal(await resyncBillFromJobs(USER, null, client), null);
});
