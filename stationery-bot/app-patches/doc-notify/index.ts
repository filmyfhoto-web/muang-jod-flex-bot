// NATTA GROUP · doc-notify (Supabase Edge Function) — ลอจิกอยู่ที่ core.js ไฟล์นี้แค่ต่อฐานข้อมูลด้วยกุญแจบริการ
// สำเนาโค้ดนี้อยู่ในรีโปเพื่อให้ตรงกับที่ deploy · ติดตั้ง/ย้อนกลับ: ดู README.md ในโฟลเดอร์นี้
import { createClient } from 'npm:@supabase/supabase-js@2'
import { createHandler } from './core.js'

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
})

const getSecret = async (k: string): Promise<string | null> => {
  const { data } = await db.from('app_secrets').select('value').eq('key', k).maybeSingle()
  return data?.value ?? null
}

const store = {
  getSecret,
  // รายการ line_notify = [{id, name}] (เก็บใน app_secrets เหมือนการ์ดออเดอร์หน้าเว็บ)
  async getStaffIds(): Promise<string[]> {
    let a: unknown = []
    try {
      a = JSON.parse((await getSecret('line_notify')) || '[]')
    } catch (_e) {
      a = []
    }
    return Array.isArray(a) ? a.filter((x: any) => x && x.id).map((x: any) => String(x.id)) : []
  },
  async getDoc(id: string): Promise<Record<string, unknown> | null> {
    const { data } = await db.from('project_docs').select('*').eq('id', id).maybeSingle()
    return data ?? null
  },
}

Deno.serve(createHandler({ store, fetch }))
