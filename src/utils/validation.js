import { z } from 'zod';

export const PAYMENT_STATUSES = ['pending', 'paid', 'partial'];
export const JOB_STATUSES = ['active', 'completed', 'cancelled'];
export const FULFILLMENTS = ['pickup', 'delivery'];
export const CHAT_DIRECTIONS = ['in', 'out'];

// Known postback actions. Kept in sync with postbackHandler's router.
export const POSTBACK_ACTIONS = [
  'home',
  'add_job',
  'confirm_add_job',
  'edit_new_job',
  'cancel_new_job',
  'attach_evidence',
  'recent_jobs',
  'today_summary',
  'edit_latest',
  'cancel_latest',
  'edit_job',
  'delete_job',
  'pick_category',
  'create_bill',
  'bill_all',
  'bill_job',
  'bill_payment',
  'view_receipt',
  'open_dashboard',
  'open_game',
  'open_sign',
  'open_quote',
  'open_price',
  'open_sheet',
  'remind_job',
  'set_reminder',
  'cancel_reminder',
  'my_reminders',
  'confirm_cancel',
  'cancel_cancel',
  'pending_payment',
  'record_payment',
  'search_jobs',
  'report_menu',
  'report_daily',
  'report_weekly',
  'report_monthly',
  'export_csv',
  'quick_job',
  'checkin_has_work',
  'checkin_today',
  'checkin_no_work',
  'checkin_snooze',
  'checkin_mute_today',
  'checkin_off',
  'help',
];

// A single parsed job item.
export const jobItemSchema = z.object({
  item_name: z.string().trim().min(1, 'ต้องมีชื่อรายการ').max(200),
  size: z.string().trim().max(100).nullable().optional(),
  quantity: z.coerce.number().positive('จำนวนต้องมากกว่า 0'),
  unit: z.string().trim().max(50).nullable().optional(),
  unit_price: z.coerce.number().min(0, 'ราคาต้องไม่ติดลบ'),
  total: z.coerce.number().min(0).optional(),
});

// A job draft ready to be saved.
export const jobDraftSchema = z.object({
  jobName: z.string().trim().min(1, 'ต้องมีชื่องาน').max(200),
  customerName: z.string().trim().max(200).nullable().optional(),
  items: z.array(jobItemSchema).min(1, 'ต้องมีอย่างน้อย 1 รายการ'),
  subtotal: z.coerce.number().min(0),
  discount: z.coerce.number().min(0).default(0),
  total: z.coerce.number().min(0),
  paymentStatus: z.enum(PAYMENT_STATUSES).default('pending'),
  note: z.string().trim().max(500).nullable().optional(),
});

// A job the LIFF form asks the server to create. Deliberately NOT the same as
// jobDraftSchema: the browser sends what the person typed (items, customer,
// deposit) and the server does the arithmetic itself — a total that arrived
// over the wire is a number nobody checked.
export const jobCreateSchema = z.object({
  jobName: z.string().trim().max(200).nullable().optional(),
  customerName: z.string().trim().max(200).nullable().optional(),
  jobDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'รูปแบบวันที่ต้องเป็น YYYY-MM-DD')
    .optional(),
  // วันนัดรับ/ส่งงาน — คนละอย่างกับ jobDate ซึ่งคือวันที่จด ว่างได้
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'รูปแบบวันที่ต้องเป็น YYYY-MM-DD')
    .nullable()
    .optional(),
  items: z.array(jobItemSchema).min(1, 'ต้องมีอย่างน้อย 1 รายการ').max(50, 'รายการเยอะเกินไป'),
  discount: z.coerce.number().min(0).default(0),
  // ราคาที่คิดได้ก่อนปัด — ปกติเซิร์ฟเวอร์บวกจากรายการเอง ส่งมาได้เมื่อร้าน
  // พิมพ์ทับ ซึ่งเป็นตัวเลขของร้าน ไม่เคยขึ้นใบที่ลูกค้าถือ
  listedTotal: z.coerce.number().min(0).finite().nullable().optional(),
  // ราคาที่ร้านจะเก็บลูกค้าจริง — ว่างไว้ก็คือเท่ากับที่คิดได้จากรายการ
  // ร้านปัดขึ้นเป็นเลขกลม ๆ ได้ ส่วนราคาที่คิดได้ยังเก็บไว้ให้ร้านเห็นเอง
  customerTotal: z.coerce.number().min(0).finite().nullable().optional(),
  paidAmount: z.coerce.number().min(0).default(0),
  // วิธีจ่ายที่ร้านบอกไว้ตั้งแต่ในแชต ("สด" / "โอน" / ท้ายประโยค "ลงบัญชี") —
  // เดินทางผ่านฟอร์มกลับมาเฉย ๆ ร้านไม่ได้กรอกใหม่ เซิร์ฟเวอร์เป็นคนแสตมป์
  // pay_method / booked_at / paid_at จากค่านี้แบบเดียวกับทางแชตเป๊ะ
  payMethod: z.enum(['cash', 'transfer', 'account']).nullable().optional(),
  // ข้อมูลออเดอร์จากหน้าแชต (migration 022) — ว่างได้ทั้งหมด
  customerPhone: z.string().trim().max(30).nullable().optional(),
  fulfillment: z.enum(FULFILLMENTS).nullable().optional(),
  handlerName: z.string().trim().max(100).nullable().optional(),
  // รหัสอ้างอิงจากฟอร์ม กันการบันทึกซ้ำ — ส่งซ้ำด้วยรหัสเดิมจะได้งานเดิมกลับไป
  clientRef: z.string().trim().min(8).max(64).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

// Fields the LIFF edit form may change on an existing job.
export const jobPatchSchema = z
  .object({
    job_name: z.string().trim().min(1, 'ต้องมีชื่องาน').max(200),
    customer_name: z.string().trim().max(200).nullable(),
    total: z.coerce.number().min(0, 'ยอดต้องไม่ติดลบ').finite(),
    // ราคายังไม่ปัด — ของร้าน ไม่ได้อยู่บนใบที่ลูกค้าถือ ร้านจึงพิมพ์ทับได้
    subtotal: z.coerce.number().min(0, 'ยอดต้องไม่ติดลบ').finite(),
    paid_amount: z.coerce.number().min(0, 'ยอดต้องไม่ติดลบ').finite(),
    payment_status: z.enum(PAYMENT_STATUSES),
    job_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'รูปแบบวันที่ต้องเป็น YYYY-MM-DD'),
    due_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'รูปแบบวันที่ต้องเป็น YYYY-MM-DD')
      .nullable(),
    category: z.string().trim().max(40).nullable(),
    category_type: z.string().trim().max(40).nullable(),
    // ข้อมูลติดต่อและการรับของ (migration 022) — ว่างได้ทุกช่อง
    customer_phone: z.string().trim().max(30).nullable(),
    fulfillment: z.enum(FULFILLMENTS).nullable(),
    handler_name: z.string().trim().max(100).nullable(),
    note: z.string().trim().max(500).nullable(),
    // The lines inside the job. Sent whole or not at all: a job of two items
    // edited down to one is expressed by sending the one that is left, so
    // there is no way to say "patch the second row" and no way to half-apply
    // it. The money is recomputed from these rather than trusted.
    items: z.array(jobItemSchema).min(1, 'ต้องมีอย่างน้อย 1 รายการ').max(50, 'รายการเยอะเกินไป'),
  })
  .partial()
  .strict()
  .refine((p) => Object.keys(p).length > 0, { message: 'ไม่มีข้อมูลที่จะแก้ไข' });

// A chat entry saved from the chat page. Customer name is required because it
// is the key the entry is filed under; a message needs text or a picture.
export const chatMessageSchema = z
  .object({
    customerName: z.string().trim().min(1, 'ต้องบอกชื่อลูกค้าก่อนค่ะ').max(200),
    direction: z.enum(CHAT_DIRECTIONS),
    body: z.string().trim().max(2000, 'ข้อความยาวเกินไป (ไม่เกิน 2000 ตัวอักษร)').default(''),
    image: z.string().nullable().optional(),
  })
  .refine((v) => v.body.length > 0 || Boolean(v.image), { message: 'ต้องมีข้อความหรือรูปค่ะ' });

// A payment amount entered by the user.
export const paymentAmountSchema = z.coerce
  .number({ invalid_type_error: 'กรุณาพิมพ์เป็นตัวเลขค่ะ' })
  .positive('จำนวนเงินต้องมากกว่า 0')
  .finite();

// A free-text search query.
export const searchQuerySchema = z.string().trim().min(1, 'พิมพ์คำค้นก่อนนะคะ').max(100);

export const postbackActionSchema = z.enum(POSTBACK_ACTIONS);

// Convenience: return { ok, data } | { ok:false, error } instead of throwing.
export function safe(schema, value) {
  const result = schema.safeParse(value);
  if (result.success) return { ok: true, data: result.data };
  const first = result.error.issues[0];
  return { ok: false, error: first?.message || 'ข้อมูลไม่ถูกต้อง' };
}
