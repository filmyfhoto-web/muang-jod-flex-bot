// NATTA GROUP · doc-notify (Supabase Edge Function) — ลอจิกอยู่ที่ core.js ไฟล์นี้แค่ต่อฐานข้อมูลด้วยกุญแจบริการ
// สำเนาโค้ดนี้อยู่ในรีโปเพื่อให้ตรงกับที่ deploy · ติดตั้ง/ย้อนกลับ: ดู README.md ในโฟลเดอร์นี้
import { createClient } from 'npm:@supabase/supabase-js@2'
import { createHandler, parseStaff } from './core.js'

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
})

const getSecret = async (k: string): Promise<string | null> => {
  const { data } = await db.from('app_secrets').select('value').eq('key', k).maybeSingle()
  return data?.value ?? null
}

const store = {
  getSecret,
  // ผู้รับ = รายการ doc_notify_staff เท่านั้น [{id, name}] · ไม่ตั้ง = ไม่ส่งเลย (ไม่ใช้รายการ line_notify ของการ์ดออเดอร์หน้าเว็บ)
  async getStaffIds(): Promise<string[]> {
    return parseStaff(await getSecret('doc_notify_staff'))
  },
  async getDoc(id: string): Promise<Record<string, unknown> | null> {
    const { data } = await db.from('project_docs').select('*').eq('id', id).maybeSingle()
    return data ?? null
  },
}

Deno.serve(createHandler({ store, fetch }))
