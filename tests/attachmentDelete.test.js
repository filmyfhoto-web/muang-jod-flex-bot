import { test } from 'node:test';
import assert from 'node:assert/strict';

/* ลบรูปที่แนบพลาด (ร้านขอแนบไฟล์จากหน้าเว็บ 8 ธ.ค. 69) — กติกาที่ต้องนิ่ง:
 * ลบได้เฉพาะแถวของงานที่ระบุ (job_id + id ต้องตรงคู่) · ไฟล์ใน storage ถูกลบ
 * ด้วย path ที่แกะจากลิงก์ลายเซ็น · ลิงก์นอก bucket ของเราไม่พาไปลบไฟล์ใคร */

process.env.SUPABASE_URL ||= 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'dummy-local-render-only';
const { deleteAttachment } = await import('../src/services/attachmentService.js');

const SIGNED =
  'https://x.supabase.co/storage/v1/object/sign/job-evidence/user-1/job-9/aa.jpg?token=abc';

function stubClient(rows) {
  const client = {
    removed: [],
    rowsDeleted: [],
    from() {
      const b = {
        _filters: {},
        _op: 'select',
        select() { return b; },
        delete() { b._op = 'delete'; return b; },
        eq(c, v) { b._filters[c] = v; return b; },
        async maybeSingle() {
          const row = rows.find((r) => Object.entries(b._filters).every(([c, v]) => r[c] === v));
          return { data: row || null, error: null };
        },
        // `await client.from(...).delete().eq(...)` จบที่ builder — จำลองด้วย thenable
        then(resolve, reject) {
          if (b._op === 'delete') client.rowsDeleted.push({ ...b._filters });
          return Promise.resolve({ error: null }).then(resolve, reject);
        },
      };
      return b;
    },
    storage: {
      from: () => ({
        remove: async (paths) => {
          client.removed.push(...paths);
          return { error: null };
        },
      }),
    },
  };
  return client;
}

test('ลบรูป: ไฟล์ใน storage หายตาม และลบเฉพาะคู่ job_id+id ที่ตรงจริง', async () => {
  const c = stubClient([{ id: 'att-1', job_id: 'job-9', file_url: SIGNED }]);
  assert.equal(await deleteAttachment('job-9', 'att-1', c), true);
  assert.deepEqual(c.removed, ['user-1/job-9/aa.jpg'], 'path แกะจากลิงก์ลายเซ็น');
  assert.deepEqual(c.rowsDeleted, [{ id: 'att-1' }]);

  // งานคนละใบ (หรือรูปผี) — ไม่เจอ ไม่ลบ
  const c2 = stubClient([{ id: 'att-1', job_id: 'job-9', file_url: SIGNED }]);
  assert.equal(await deleteAttachment('job-OTHER', 'att-1', c2), false);
  assert.equal(await deleteAttachment('job-9', 'att-ghost', c2), false);
  assert.equal(c2.removed.length, 0);
  assert.equal(c2.rowsDeleted.length, 0);
});

test('ลิงก์ที่ไม่ใช่ bucket ของเรา: แถวหายได้ แต่ห้ามสั่งลบไฟล์นอกบ้าน', async () => {
  const c = stubClient([{ id: 'att-2', job_id: 'job-9', file_url: 'https://evil.example.com/x.jpg' }]);
  assert.equal(await deleteAttachment('job-9', 'att-2', c), true);
  assert.equal(c.removed.length, 0, 'ไม่มี path ใน bucket เรา = ไม่แตะ storage');
  assert.deepEqual(c.rowsDeleted, [{ id: 'att-2' }]);
});
