import { round2 } from './currency.js';
import { customerKind } from './customerKind.js';
import { jobOwed, groupOf } from './customerBook.js';

/* ใบลงบัญชีประจำวัน — เงินที่ "รับมาจริง" วันนี้ แยกเงินสดกับเงินโอน
 *
 * ร้านบอกว่าอยากได้ "ใบลงบัญชี" คู่กับใบเสร็จ สองใบนี้คนละเรื่องกัน:
 *
 *   ใบเสร็จ      ให้ลูกค้า — งานของเจ้านั้น ยอดของเจ้านั้น
 *   ใบลงบัญชี    ให้คนทำบัญชี — เงินทั้งวันของร้าน ไม่สนว่าใครจ่าย สนว่า
 *                เข้ามาทางไหน เพราะเงินสดอยู่ในลิ้นชัก เงินโอนอยู่ในธนาคาร
 *                ต้องกระทบยอดคนละทาง
 *
 * "รับมาจริงวันนี้" คิดจากงานที่เก็บเงินครบแล้วและลงบัญชีในวันนั้น ส่วนงานที่
 * ส่งของไปแล้วแต่ยังไม่ได้เงิน ไม่ใช่รายรับ — แยกไว้เป็นยอดยกไป ไม่ปนกัน
 */

export const PAY_METHODS = [
  { id: 'cash', label: 'เงินสด' },
  { id: 'transfer', label: 'โอน' },
  { id: 'unknown', label: 'ยังไม่ได้บอก' },
];

export function payMethod(job) {
  const m = job?.pay_method;
  return m === 'cash' || m === 'transfer' ? m : 'unknown';
}

/* งานใบนี้ลงบัญชีวันไหน (ตามเวลาไทย)
 *
 * ตัดวันด้วยเขตเวลาไทย ไม่ใช่ UTC — ร้านปิดสี่ทุ่ม ซึ่งเป็นวันถัดไปแล้วใน UTC
 * ถ้าตัดด้วย UTC ยอดของค่ำวันนี้จะไปโผล่ในใบของพรุ่งนี้
 */
export function bookedDate(job, tz = '+07:00') {
  return dayOf(job?.booked_at, tz);
}

function dayOf(at, tz = '+07:00') {
  if (!at) return null;
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return null;
  const offsetMin = Number(tz.slice(1, 3)) * 60 + Number(tz.slice(4, 6));
  const shifted = new Date(ms + (tz.startsWith('-') ? -offsetMin : offsetMin) * 60_000);
  return shifted.toISOString().slice(0, 10);
}

/* เงินก้อนนี้ "เข้ามือ" วันไหน — วันของใบลงบัญชีที่รายรับควรไปขึ้น
 *
 * งานลงบัญชีที่เพิ่งตามเก็บได้ ต้องขึ้นใบของวันที่เก็บ (paid_at) ไม่ใช่ย้อนไป
 * วันที่ลงบัญชีไว้ — ไม่งั้นเปิด "เงินวันนี้" แล้วไม่เห็นเงินที่เพิ่งรับมาหมาด ๆ
 *
 * งานเก่าก่อนมีช่อง paid_at ใช้วันลงบัญชีแบบเดิมเป๊ะ ๆ ไม่เดาวันให้ (V2 §4)
 */
export function receivedDate(job, tz = '+07:00') {
  return job?.paid_at ? dayOf(job.paid_at, tz) : bookedDate(job, tz);
}

/* ใบลงบัญชีของวันหนึ่ง
 *
 * jobs = งานทั้งหมดที่ยังไม่ถูกยกเลิก · dateISO = วันที่ต้องการ (YYYY-MM-DD)
 */
export function buildLedger(jobs = [], dateISO, tz = '+07:00', { expenses = [] } = {}) {
  const rows = [];
  const byMethod = new Map(PAY_METHODS.map((m) => [m.id, { ...m, jobCount: 0, total: 0 }]));
  let total = 0;

  // เงินเก่าที่ตามเก็บได้วันนี้ (ลงบัญชีไว้วันก่อน เพิ่งจ่ายครบวันนี้) — รวมอยู่ใน
  // ยอดรับข้างบนแล้ว แต่สรุปแยกไว้ให้ร้านเห็นว่าวันนี้ทวงบัญชีเก่ามาได้เท่าไหร่
  const collected = { jobCount: 0, total: 0 };

  let carryOwed = 0;
  let carryCount = 0;

  /* ยอดยกไปแยกสองกอง — ร้านขอ "แยกเงินสดกับลงบัญชีไว้เช็คงานอีกที"
   *
   *   account  ลงบัญชีไว้แล้วแต่ยังไม่ได้รับเงิน (ขายเชื่อ รอวางบิล)
   *   unpaid   ยังไม่ได้รับเงินและยังไม่ได้ลงบัญชี
   *
   * สองกองนี้ต้องตามคนละแบบ กองแรกเก็บตามบิล กองหลังยังไม่รู้ว่าจะเป็นเงินสดหรือ
   * ลงบัญชี จึงต้องกลับมาเช็คและตัดสินใจ
   */
  const carryBy = {
    account: { owed: 0, jobCount: 0, rows: [] },
    unpaid: { owed: 0, jobCount: 0, rows: [] },
  };

  for (const job of jobs) {
    if (!job || job.status === 'cancelled') continue;

    const owedNow = jobOwed(job);

    /* ลงบัญชีแล้วแต่ยังไม่ได้รับเงิน (ขายเชื่อ) ไม่ใช่รายรับ — เงินยังไม่เข้า
     * ไม่ว่าจะเป็นลิ้นชักหรือธนาคาร จึงไปอยู่ในยอดยกไปแทน
     */
    if (receivedDate(job, tz) === dateISO && owedNow <= 0) {
      const amount = round2(Number(job.total) || 0);
      const method = payMethod(job);
      const bucket = byMethod.get(method);
      bucket.jobCount += 1;
      bucket.total = round2(bucket.total + amount);
      total = round2(total + amount);
      // เคยลงบัญชีไว้วันก่อนหน้า แล้วเพิ่งตามเก็บได้วันนี้ — ติดป้ายให้รู้ว่า
      // ก้อนนี้คือเงินเก่าที่เก็บมาได้ ไม่ใช่งานใหม่ของวันนี้
      const booked = bookedDate(job, tz);
      const fromAccount = Boolean(job.paid_at) && Boolean(booked) && booked < dateISO;
      if (fromAccount) {
        collected.jobCount += 1;
        collected.total = round2(collected.total + amount);
      }
      rows.push({
        id: job.id,
        jobNumber: job.job_number || null,
        jobName: job.job_name || null,
        customerName: job.customer_name || null,
        kind: customerKind(job),
        method,
        methodLabel: bucket.label,
        amount,
        fromAccount,
      });
      continue;
    }

    // ยังค้างเงินอยู่ = ยอดยกไป ไม่ใช่รายรับของวันนี้ (ลงบัญชีไว้แล้วหรือยังก็ตาม)
    if (owedNow > 0) {
      carryOwed = round2(carryOwed + owedNow);
      carryCount += 1;
      const bucket = job.booked_at ? carryBy.account : carryBy.unpaid;
      bucket.owed = round2(bucket.owed + owedNow);
      bucket.jobCount += 1;
      bucket.rows.push({
        id: job.id,
        jobNumber: job.job_number || null,
        jobName: job.job_name || null,
        customerName: job.customer_name || null,
        kind: customerKind(job),
        total: round2(Number(job.total) || 0),
        owed: owedNow,
      });
    }
  }

  // ค้างมากอยู่บน — เจ้าที่ต้องตามก่อน
  for (const b of Object.values(carryBy)) b.rows.sort((a, c) => c.owed - a.owed);

  // เรียงตามวิธีจ่ายแล้วค่อยตามยอด — คนทำบัญชีอ่านทีละกอง ไม่ใช่ทีละใบ
  const order = { cash: 0, transfer: 1, unknown: 2 };
  rows.sort((a, b) => order[a.method] - order[b.method] || b.amount - a.amount);

  /* รายจ่ายของวัน (V2 "จดรายรับ–รายจ่าย") — เงินออก คู่กับเงินเข้าข้างบน
   *
   * net = รับจริงวันนี้ ลบ จ่ายวันนี้ — ตัวเลขที่ร้านถามตอนปิดวันว่า "เหลือเท่าไหร่"
   * รายจ่ายไม่แตะกองรับและยอดยกไป มันเป็นคนละสายน้ำกัน แค่สรุปอยู่ท้ายใบเดียวกัน
   */
  const expenseRows = (expenses || [])
    .filter((e) => e && e.status !== 'cancelled')
    .map((e) => ({
      id: e.id,
      item: e.item,
      amount: round2(Number(e.amount) || 0),
      method: e.pay_method === 'cash' || e.pay_method === 'transfer' ? e.pay_method : 'unknown',
    }));
  const expenseTotal = round2(expenseRows.reduce((t, e) => t + e.amount, 0));

  return {
    date: dateISO,
    rows,
    methods: [...byMethod.values()].filter((m) => m.jobCount > 0),
    total,
    jobCount: rows.length,
    collected,
    carry: { owed: carryOwed, jobCount: carryCount, account: carryBy.account, unpaid: carryBy.unpaid },
    expense: { rows: expenseRows, total: expenseTotal, count: expenseRows.length },
    net: round2(total - expenseTotal),
  };
}

/* เงินของวันหนึ่งแบบย่อ — ไว้แปะบนการ์ด "สรุปวันนี้" ในแชต
 *
 * สามก้อนที่ร้านขอให้แยก: เก็บแล้ว (สด/โอน) · เก็บจากบัญชีเก่าได้วันนี้ ·
 * ลงบัญชีรอเก็บ (ของวันนี้ และค้างสะสมทั้งหมด) — เลขทุกตัวมาจาก buildLedger
 * ตัวเดียวกับหน้าใบลงบัญชี ไม่มีสูตรที่สอง
 */
export function moneyToday(jobs = [], dateISO, tz = '+07:00') {
  const led = buildLedger(jobs, dateISO, tz);
  const method = (id) => led.methods.find((m) => m.id === id)?.total || 0;

  const bookedToday = { jobCount: 0, total: 0 };
  for (const job of jobs) {
    if (!job || job.status === 'cancelled') continue;
    const owed = jobOwed(job);
    if (owed > 0 && bookedDate(job, tz) === dateISO) {
      bookedToday.jobCount += 1;
      bookedToday.total = round2(bookedToday.total + owed);
    }
  }

  return {
    received: led.total,
    cash: method('cash'),
    transfer: method('transfer'),
    unknown: method('unknown'),
    collected: led.collected,
    bookedToday,
    accountCarry: { jobCount: led.carry.account.jobCount, owed: led.carry.account.owed },
  };
}

/* วันจันทร์ของสัปดาห์ที่วันนั้นอยู่ — สัปดาห์ของร้านเริ่มวันจันทร์แบบปฏิทินไทย
 * คิดบนตัวหนังสือวันที่ล้วน ๆ (ไม่แตะเขตเวลา เพราะ dateISO เป็นวันไทยอยู่แล้ว) */
export function mondayISO(dateISO) {
  const d = new Date(`${dateISO}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateISO;
  const dow = d.getUTCDay() || 7; // อาทิตย์ = 7
  d.setUTCDate(d.getUTCDate() - (dow - 1));
  return d.toISOString().slice(0, 10);
}

/* ยอดต่อเดือน แยกตามหมวดงาน (ร้านขอ 28 ธ.ค. 69: "แยกหมวดหมู่ให้ในแต่ละอย่างแต่ละเดือน
 * จะได้เข้าไปดูยอดแต่ละงานแต่ละเดือนได้")
 *
 * นับตามเดือนที่ "รับงาน" (job_date, ไม่มีก็วันที่สร้าง) — ดูว่าเดือนนั้นมีงานอะไรเข้ามา
 * เท่าไหร่ รับเงินแล้วเท่าไหร่ ค้างเท่าไหร่ · ยอดค้างใช้ jobOwed ตัวเดียวกับสมุดลูกค้า
 * ไม่มีสูตรเงินใหม่ · ส่งรายการงานรายใบกลับไปด้วย กดดูในแต่ละหมวดได้ */
export function buildMonthByGroup(jobs = [], monthISO, tz = '+07:00') {
  const month = /^\d{4}-\d{2}$/.test(String(monthISO || '')) ? monthISO : null;
  const groups = new Map();
  let total = 0;
  let paid = 0;
  let owed = 0;
  let jobCount = 0;
  const months = new Set();

  for (const job of jobs) {
    if (!job || job.status === 'cancelled') continue;
    const day = String(job.job_date || '').slice(0, 10) || dayOf(job.created_at, tz) || '';
    if (/^\d{4}-\d{2}/.test(day)) months.add(day.slice(0, 7));
    if (!month || day.slice(0, 7) !== month) continue;

    const g = groupOf(job);
    const amount = round2(Number(job.total) || 0);
    const due = round2(Math.min(jobOwed(job), amount));
    const got = round2(amount - due);
    const bucket = groups.get(g.id) || {
      id: g.id, label: g.label, icon: g.icon || '', color: g.color || null,
      jobCount: 0, total: 0, paid: 0, owed: 0, jobs: [],
    };
    bucket.jobCount += 1;
    bucket.total = round2(bucket.total + amount);
    bucket.paid = round2(bucket.paid + got);
    bucket.owed = round2(bucket.owed + due);
    bucket.jobs.push({
      id: job.id, no: job.job_number || '', date: day, customer: job.customer_name || '',
      name: job.job_name || '', total: amount, paid: got, owed: due,
    });
    groups.set(g.id, bucket);
    total = round2(total + amount);
    paid = round2(paid + got);
    owed = round2(owed + due);
    jobCount += 1;
  }

  for (const b of groups.values()) b.jobs.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : String(x.no).localeCompare(String(y.no))));
  return {
    month,
    total, paid, owed, jobCount,
    groups: [...groups.values()].sort((a, b) => b.total - a.total),
    // เดือนที่มีงานอยู่ (ใหม่ → เก่า) ให้ปุ่มเลือกเดือนข้ามเดือนที่ว่างได้
    months: [...months].sort().reverse(),
  };
}

/* ยอดต่อสัปดาห์ แยกตามหมวดงาน — ร้านถาม "ถ้าเราแยกงานแค่ชื่องาน เพื่อดูว่า
 * เราได้กี่บาทต่อสัปดาห์"
 *
 * เงินเข้าใช้กติกาเดียวกับใบลงบัญชีเป๊ะ: งานที่รับเงินครบแล้ว นับตามวันที่เงิน
 * เข้ามือจริง (receivedDate) — แค่กวาดทั้ง 7 วันของสัปดาห์ แล้วจัดกองตามหมวด
 * ของงาน (ชุดเดียวกับสมุดลูกค้า/ใบจด) ไม่มีการคิดเงินสูตรใหม่ (V2 §4)
 */
export function buildWeekByGroup(jobs = [], startISO, tz = '+07:00') {
  const days = [];
  const base = new Date(`${startISO}T00:00:00Z`);
  for (let i = 0; i < 7; i += 1) {
    days.push(new Date(base.getTime() + i * 86_400_000).toISOString().slice(0, 10));
  }
  const want = new Set(days);

  const groups = new Map();
  let total = 0;
  let jobCount = 0;

  for (const job of jobs) {
    if (!job || job.status === 'cancelled') continue;
    if (jobOwed(job) > 0) continue; // ยังค้าง = ยังไม่ใช่รายรับ (กติกาใบลงบัญชี)
    const got = receivedDate(job, tz);
    if (!got || !want.has(got)) continue;

    const g = groupOf(job);
    const bucket = groups.get(g.id) || {
      id: g.id,
      label: g.label,
      icon: g.icon || '',
      color: g.color || null,
      jobCount: 0,
      total: 0,
    };
    const amount = round2(Number(job.total) || 0);
    bucket.jobCount += 1;
    bucket.total = round2(bucket.total + amount);
    groups.set(g.id, bucket);
    total = round2(total + amount);
    jobCount += 1;
  }

  return {
    start: days[0],
    end: days[6],
    days,
    total,
    jobCount,
    // หมวดที่ทำเงินมากสุดอยู่บน — คำถามของร้านคือ "ได้กี่บาท" ไม่ใช่เรียงชื่อ
    groups: [...groups.values()].sort((a, b) => b.total - a.total),
  };
}
