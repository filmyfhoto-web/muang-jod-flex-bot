import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createApiRouter, decodeDataUrl } from '../src/routes/api.js';

// POST /api/jobs is the LIFF form's save button. The thing worth guarding is
// that the browser does not get to decide what a job costs: it sends rows, the
// server adds them up.

// The router refuses everything when LIFF is unconfigured — that guard has its
// own test in liff.test.js; here it just has to be out of the way.
process.env.LIFF_ID = '1234567890-abcdefgh';

// A 1x1 PNG, so the decoder gets real bytes rather than a made-up string.
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// Spin the router up on a real port: it is the only way to exercise the body
// parser, the auth middleware and the handler the way express will run them.
async function serve(deps = {}) {
  const calls = { created: [], attached: [], pushed: [] };
  const app = express();
  app.use(
    '/api',
    createApiRouter({
      verify: async () => ({ userId: 'U-line' }),
      resolveProfile: async () => ({ id: 'user-1', line_user_id: 'U-line' }),
      createJob: async (userId, draft) => {
        calls.created.push({ userId, draft });
        return { id: 'job-1', job_number: 'MJ-0001', ...draft };
      },
      createBill: async () => null,
      saveAttachment: async (userId, job, file) => {
        calls.attached.push({ userId, jobId: job.id, fileType: file.fileType, bytes: file.buffer.length });
        return { id: 'att-1' };
      },
      push: async (to, messages) => {
        calls.pushed.push({ to, messages });
      },
      getTodaySummary: async () => ({ date: '2026-09-09', jobCount: 3, total: 1250, paid: 0, pending: 1250 }),
      ...deps,
    })
  );
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  return {
    calls,
    base,
    post: async (body) => {
      const res = await fetch(`${base}/api/jobs`, {
        method: 'POST',
        headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    },
    close: () => new Promise((r) => server.close(r)),
  };
}

const AREA_ROW = { item_name: 'ไวนิล', size: '160x300 ซม.', quantity: 4.8, unit: 'ตร.ม.', unit_price: 165 };

test('the server adds the job up itself, ignoring any total the browser sends', async (t) => {
  const s = await serve();
  t.after(() => s.close());

  const res = await s.post({
    customerName: 'รพสต.บ้านชี',
    items: [AREA_ROW, { item_name: 'นามบัตร', quantity: 2, unit_price: 250 }],
    total: 999999, // ไม่ควรถูกใช้
    subtotal: 1,
  });

  assert.equal(res.status, 201);
  const { draft } = s.calls.created[0];
  assert.equal(draft.total, 1292, '4.8 × 165 = 792 บวก 2 × 250 = 500');
  assert.equal(draft.subtotal, 1292);
  assert.equal(draft.customerName, 'รพสต.บ้านชี');
  assert.equal(draft.items[0].total, 792, 'a row without a total gets one');
  assert.equal(draft.jobName, 'งานป้าย / ป้ายไวนิล', 'named from the items, as the chat flow does');
});

test('discount and deposit can never exceed the job', async (t) => {
  const s = await serve();
  t.after(() => s.close());

  await s.post({ items: [{ item_name: 'ป้าย', quantity: 1, unit_price: 100 }], discount: 500, paidAmount: 900 });
  const { draft } = s.calls.created[0];
  assert.equal(draft.discount, 100);
  assert.equal(draft.total, 0);
  assert.equal(draft.paidAmount, 0);
});

test('a job with no usable rows is refused, and the reason is in Thai', async (t) => {
  const s = await serve();
  t.after(() => s.close());

  const empty = await s.post({ items: [] });
  assert.equal(empty.status, 400);
  assert.match(empty.body.message, /อย่างน้อย 1 รายการ/);

  const zeroQty = await s.post({ items: [{ item_name: 'ป้าย', quantity: 0, unit_price: 10 }] });
  assert.equal(zeroQty.status, 400);

  assert.equal(s.calls.created.length, 0, 'nothing was saved');
});

test('a photo rides along with the job, and a bad one is refused before saving', async (t) => {
  const s = await serve();
  t.after(() => s.close());

  const ok = await s.post({ items: [{ item_name: 'ป้าย', quantity: 1, unit_price: 100 }], images: [PNG] });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.attached, 1);
  assert.equal(s.calls.attached[0].fileType, 'image/png');
  assert.equal(s.calls.attached[0].jobId, 'job-1');

  const bad = await s.post({ items: [{ item_name: 'ป้าย', quantity: 1, unit_price: 100 }], image: 'not-a-data-url' });
  assert.equal(bad.status, 400);
  assert.equal(s.calls.created.length, 1, 'the job was not saved with an unusable attachment');
});

test('a failed upload never loses the job that was already saved', async (t) => {
  const s = await serve({
    saveAttachment: async () => {
      throw new Error('storage down');
    },
  });
  t.after(() => s.close());

  const res = await s.post({ items: [{ item_name: 'ป้าย', quantity: 1, unit_price: 100 }], images: [PNG] });
  assert.equal(res.status, 201, 'the job is still created');
  assert.equal(res.body.attached, 0);
  assert.equal(res.body.attachmentsFailed, 1, 'and the caller is told');
});

test('decodeDataUrl accepts only the two image types storage knows', () => {
  assert.equal(decodeDataUrl(PNG).fileType, 'image/png');
  assert.ok(decodeDataUrl(PNG).buffer.length > 0);

  assert.match(decodeDataUrl('data:application/pdf;base64,AAAA').error, /JPG หรือ PNG/);
  assert.match(decodeDataUrl('').error, /ไม่ถูกต้อง/);
  assert.match(decodeDataUrl('data:image/png;base64,').error, /ไม่ถูกต้อง/);

  // A photo straight off a phone, un-shrunk, is refused rather than stored.
  const huge = 'data:image/jpeg;base64,' + 'A'.repeat(8 * 1024 * 1024);
  assert.match(decodeDataUrl(huge).error, /5 MB/);
});


// Saving from the form is a web request with no reply token, so nothing lands
// in the chat on its own. The chat is where the shop keeps its record, and a
// job that only exists in the database looks, from the chat, like a save that
// did not happen.
test('a job saved from the form is announced in the chat', async (t) => {
  const s = await serve();
  t.after(() => s.close());

  const { status } = await s.post({ items: [{ item_name: 'ป้ายไวนิล', quantity: 1, unit_price: 150 }] });
  assert.equal(status, 201);

  assert.equal(s.calls.pushed.length, 1, 'nothing reached the chat');
  const [sent] = s.calls.pushed;
  assert.equal(sent.to, 'U-line', 'pushed to the wrong place');

  const json = JSON.stringify(sent.messages);
  assert.ok(json.includes('บันทึกสำเร็จ'), 'not the receipt card');
  assert.ok(json.includes('ป้ายไวนิล'));
  // แถบนับยอดของวันถูกเอาออกตามที่ร้านขอ การ์ดพูดถึงงานใบเดียวที่เพิ่งจด
  assert.ok(!json.includes('วันนี้จดไปแล้ว'), 'the day tally came back');
});

test('a chat that cannot be reached never fails a job that is already saved', async (t) => {
  const s = await serve({
    push: async () => {
      throw new Error('429 too many pushes');
    },
  });
  t.after(() => s.close());

  const { status, body } = await s.post({ items: [{ item_name: 'ป้าย', quantity: 1, unit_price: 150 }] });
  assert.equal(status, 201, 'a failed push must not read as a failed save');
  assert.equal(body.job.total, 150);
});

test('an attachment that did not stick is said out loud, in the chat too', async (t) => {
  const s = await serve({
    saveAttachment: async () => {
      throw new Error('storage down');
    },
  });
  t.after(() => s.close());

  const { status, body } = await s.post({
    items: [{ item_name: 'ป้าย', quantity: 1, unit_price: 150 }],
    images: [PNG],
  });
  assert.equal(status, 201);
  assert.equal(body.attachmentsFailed, 1);
  assert.ok(JSON.stringify(s.calls.pushed[0].messages).includes('แนบรูปไม่สำเร็จ'));
});


test('the pickup date the form sends reaches createJob', async (t) => {
  const s = await serve();
  t.after(() => s.close());

  await s.post({ items: [{ item_name: 'ป้าย', quantity: 1, unit_price: 150 }], dueDate: '2026-09-20' });
  assert.equal(s.calls.created[0].draft.dueDate, '2026-09-20');

  // No pickup date is a normal job, not a broken one.
  await s.post({ items: [{ item_name: 'ป้าย', quantity: 1, unit_price: 150 }] });
  assert.equal(s.calls.created[1].draft.dueDate, null);
});

/* ร้านขอ "จดแล้วออกเอกบิลให้เลยไม่ต้องหลายขั้นตอน" — บันทึกจากฟอร์มปุ๊บ
 * บิลถูกเปิดทันที: คำตอบพกลิงก์ใบไปให้หน้าฟอร์ม และการ์ดที่เด้งเข้าแชต
 * ได้ปุ่มพาเข้าใบตรง ๆ · บิลพังต้องไม่พาการจดล่ม */
test('POST /jobs เปิดบิลให้เลย: response มี receipt และการ์ดแชตมีลิงก์ใบ', async () => {
  process.env.PUBLIC_BASE_URL = 'https://shop.example.com';
  const srv = await serve({
    createBill: async (userId, jobIds) => {
      assert.deepEqual(jobIds, ['job-1']);
      return { id: 'bill-1', share_token: 'tok123', bill_number: 'B6-001', jobs: [] };
    },
  });
  try {
    const { status, body } = await srv.post({
      jobName: 'ป้ายไวนิล',
      customerName: 'โรงเรียนวัดดอนตัน',
      items: [{ item_name: 'ป้ายไวนิล', quantity: 1, unit_price: 700, total: 700 }],
    });
    assert.equal(status, 201);
    assert.equal(body.receipt.url, 'https://shop.example.com/r/tok123');
    assert.match(body.receipt.shopUrl, /^https:\/\/shop\.example\.com\/r\/tok123\?k=/);
    assert.equal(body.receipt.billNumber, 'B6-001');
    const pushed = JSON.stringify(srv.calls.pushed);
    assert.ok(pushed.includes('🧾 เปิดบิล'), 'การ์ดในแชตต้องมีปุ่มเปิดบิล');
    assert.ok(pushed.includes('/r/tok123'), 'ปุ่มต้องชี้เข้าใบจริง');
  } finally {
    delete process.env.PUBLIC_BASE_URL;
    await srv.close();
  }
});

test('บิลเปิดไม่สำเร็จ: งานยังบันทึกปกติ แค่ไม่มีลิงก์แนบ', async () => {
  process.env.PUBLIC_BASE_URL = 'https://shop.example.com';
  const srv = await serve({ createBill: async () => { throw new Error('bills down'); } });
  try {
    const { status, body } = await srv.post({
      jobName: 'ตรายาง',
      items: [{ item_name: 'ตรายาง', quantity: 1, unit_price: 120, total: 120 }],
    });
    assert.equal(status, 201);
    assert.ok(body.job, 'งานต้องถูกบันทึก');
    assert.ok(!body.receipt, 'ไม่มีใบก็ไม่ต้องมีช่อง receipt');
  } finally {
    delete process.env.PUBLIC_BASE_URL;
    await srv.close();
  }
});

/* แนบรูปเข้างานที่มีอยู่แล้วจากหน้าเว็บ (ร้านถาม 8 ธ.ค. 69 "ฉันสามารถแนบไฟล์
 * ด้วยได้ไหมว่างานชิ้นนั้นหน้าตาเป็นยังไง") — ท่อเดียวกับรูปแนบตอนจด */
test('แนบรูปเข้างานเดิม: ท่อเดิม ลิงก์ลายเซ็นตอบกลับทันที และรูปเสียถูกปัดเป็นไทย', async (t) => {
  const s = await serve({
    getJobById: async (userId, id) => (id === 'job-9' ? { id: 'job-9', job_number: 'MJ-0009', job_name: 'ป้ายลุงดำ' } : null),
    signedImageUrl: async () => 'https://signed.example/a.png',
  });
  t.after(() => s.close());
  const base = async (method, path, body) => {
    const res = await fetch(`${s.base}/api${path}`, {
      method,
      headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  const ok = await base('POST', '/jobs/job-9/attachments', { image: PNG });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.image.id, 'att-1');
  assert.equal(ok.body.image.url, 'https://signed.example/a.png');
  assert.equal(s.calls.attached.length, 1);
  assert.equal(s.calls.attached[0].jobId, 'job-9');
  assert.equal(s.calls.attached[0].fileType, 'image/png');

  const bad = await base('POST', '/jobs/job-9/attachments', { image: 'data:text/html;base64,AAAA' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.message, /JPG หรือ PNG/);

  const lost = await base('POST', '/jobs/other/attachments', { image: PNG });
  assert.equal(lost.status, 404, 'งานของคนอื่น/ไม่มีจริง = ไม่เจอ ไม่ใช่แนบให้');
});

test('ลบรูปที่แนบพลาด: ลบได้เฉพาะแถวของงานนั้น และรูปที่ไม่มีตอบ 404', async (t) => {
  const removed = [];
  const s = await serve({
    getJobById: async () => ({ id: 'job-9', job_number: 'MJ-0009' }),
    deleteAttachment: async (jobId, attId) => {
      removed.push({ jobId, attId });
      return attId === 'att-1';
    },
  });
  t.after(() => s.close());
  const del = async (attId) => {
    const res = await fetch(`${s.base}/api/jobs/job-9/attachments/${attId}`, {
      method: 'DELETE', headers: { Authorization: 'Bearer t' },
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  const ok = await del('att-1');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
  assert.deepEqual(removed[0], { jobId: 'job-9', attId: 'att-1' });

  const miss = await del('att-ghost');
  assert.equal(miss.status, 404);
});

test('แสดง/ซ่อนรูปในใบลูกค้า: PATCH {hidden} เฉพาะรูปของงานนั้น · ค่าไม่ใช่ boolean = 400 · ไม่มีรูป = 404', async (t) => {
  const calls = [];
  const s = await serve({
    getJobById: async () => ({ id: 'job-9', job_number: 'MJ-0009' }),
    setImageHidden: async (jobId, attId, hidden) => {
      calls.push({ jobId, attId, hidden });
      return attId === 'att-1';
    },
  });
  t.after(() => s.close());
  const patch = async (attId, body) => {
    const res = await fetch(`${s.base}/api/jobs/job-9/attachments/${attId}`, {
      method: 'PATCH',
      headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };
  const hide = await patch('att-1', { hidden: true });
  assert.equal(hide.status, 200);
  assert.equal(hide.body.hidden, true);
  assert.deepEqual(calls[0], { jobId: 'job-9', attId: 'att-1', hidden: true });
  const show = await patch('att-1', { hidden: false });
  assert.equal(show.body.hidden, false);
  assert.equal((await patch('att-1', { hidden: 'yes' })).status, 400);
  assert.equal((await patch('att-ghost', { hidden: true })).status, 404);
});
