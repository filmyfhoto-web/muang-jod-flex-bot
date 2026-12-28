// NATTA GROUP · doc-notify — แจ้งแอดมินเข้า LINE เมื่อครูสั่งเอกสารจากลิงก์ครู (project_docs.origin = 'web')
// ลอจิกล้วน ๆ (ใช้ได้ทั้ง Deno และ Node) · deps = { store, fetch }
//   store.getSecret(name)  → ค่าใน app_secrets หรือ null
//   store.getStaffIds()    → รหัส LINE ของผู้รับ (รายการ doc_notify_staff เท่านั้น แยกจากการ์ดออเดอร์หน้าเว็บ)
//   store.getDoc(id)       → แถวใน project_docs หรือ null
// ผู้รับ 1 คน = 1 ข้อความจากโควตา LINE · LINE รับผู้รับได้ไม่เกิน 500 คนต่อการเรียก ระบบแบ่งให้เอง
// ทำงานเฉพาะเมื่อมีคีย์ push_hook_key ตรงกับฐานข้อมูลเท่านั้น (เรียกจากทริกเกอร์ 011 ไม่ได้จากภายนอก)

export const LINE_MULTICAST = 'https://api.line.me/v2/bot/message/multicast'
export const MAX_TO = 500
const APP_URL = 'https://admin.nattagroup.com'
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const DOC_NO = /^(TNP|PJ)-\d{3,8}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } })
const str = (v, n) => String(v == null ? '' : v).slice(0, n)
const money = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })

// ข้อความที่แอดมินเห็นในไลน์ (ตัวหนังสือล้วน · มีเลขใบและลิงก์เปิดในแอป)
export function docText(doc) {
  const no = String(doc.doc_no)
  const lines = [
    '📄 เอกสารโครงการใหม่จากลิงก์ครู ' + no,
    str(doc.school_name, 120) || null,
    'โครงการ: ' + (str(doc.project_name, 160) || '-'),
    'ครู: ' + (str(doc.teacher_name, 80) || '-'),
    doc.budget != null && doc.budget !== '' ? 'งบประมาณ: ' + money(doc.budget) + ' บาท' : null,
    'เปิดในแอป: ' + APP_URL + '/?doc=' + no + '#projdocs',
  ]
  return lines.filter(Boolean).join('\n')
}

// เทียบคีย์แบบไม่บอกจากความยาวของการเทียบ (เหมือนที่ push-notify ใช้)
export function sameKey(a, b) {
  a = String(a || '')
  b = String(b || '')
  if (!a || !b || a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

// รายชื่อผู้รับจากข้อความ JSON ใน app_secrets (รูปแบบ [{id, name}]) · ตัดรายการที่ไม่มีรหัสและรหัสซ้ำ · ผิดรูปแบบ = ไม่มีผู้รับ
export function parseStaff(raw) {
  let a = []
  try {
    a = JSON.parse(raw || '[]')
  } catch (_e) {
    a = []
  }
  if (!Array.isArray(a)) return []
  const seen = new Set()
  const out = []
  for (const x of a) {
    const id = x && x.id ? String(x.id).trim() : ''
    if (id && !seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  return out
}

export function createHandler(deps) {
  const store = deps.store
  const doFetch = deps.fetch

  return async function handle(req) {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
    if (req.method !== 'POST') return json({ error: 'method' }, 405)

    let body
    try {
      body = await req.json()
    } catch (_e) {
      return json({ error: 'bad_request' }, 400)
    }

    const key = await store.getSecret('push_hook_key')
    if (!key || !sameKey(body && body.key, key)) return json({ error: 'auth' }, 401)

    const id = str(body && body.doc_id, 80)
    if (!UUID.test(id)) return json({ error: 'bad_request' }, 400)

    const doc = await store.getDoc(id)
    if (!doc) return json({ ok: false, error: 'not_found' }, 404)
    if (doc.origin !== 'web') return json({ ok: false, error: 'not_web' })
    if (!DOC_NO.test(String(doc.doc_no || ''))) return json({ ok: false, error: 'bad_doc' })

    const token = await store.getSecret('line_channel_token')
    if (!token) return json({ ok: false, error: 'no_token' })
    const ids = await store.getStaffIds()
    if (!ids.length) return json({ ok: false, error: 'no_recipients' })

    const text = docText(doc)
    let batches = 0
    for (let i = 0; i < ids.length; i += MAX_TO) {
      const to = ids.slice(i, i + MAX_TO)
      let r
      try {
        r = await doFetch(LINE_MULTICAST, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify({ to, messages: [{ type: 'text', text }] }),
        })
      } catch (_e) {
        return json({ ok: false, error: 'network', batches }, 502)
      }
      if (!(r.status >= 200 && r.status < 300)) return json({ ok: false, error: 'line', status: r.status, batches }, 502)
      batches++
    }
    return json({ ok: true, recipients: ids.length, batches })
  }
}
