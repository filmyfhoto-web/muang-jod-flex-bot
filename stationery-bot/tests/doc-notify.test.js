// doc-notify: เมื่อครูสั่งเอกสารจากลิงก์ครู แอดมินในรายการ line_notify ได้ข้อความเข้า LINE (ลอจิกใน app-patches/doc-notify/core.js)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHandler, docText, parseStaff, LINE_MULTICAST, MAX_TO } from '../app-patches/doc-notify/core.js'

const KEY = 'k'.repeat(32)
const DOC = '11111111-2222-4333-8444-555555555555'
const docRow = (over = {}) => ({
  id: DOC, doc_no: 'TNP-0018', origin: 'web', school_name: 'โรงเรียนบ้านห้วยฟอง',
  project_name: 'ส่งเสริมโภชนาการ', teacher_name: 'ครูรอท', budget: 2000, ...over,
})

function rig({ secrets = {}, docs = {}, staff = ['Ua', 'Ub'], lineStatus = 200, lineThrows = false } = {}) {
  const sec = { push_hook_key: KEY, line_channel_token: 'tok', ...secrets }
  const calls = []
  const store = {
    getSecret: async (k) => sec[k] ?? null,
    getStaffIds: async () => staff,
    getDoc: async (id) => docs[id] ?? null,
  }
  const fetch = async (url, init) => {
    calls.push({ url, init })
    if (lineThrows) throw new Error('network down')
    return { status: lineStatus }
  }
  const handle = createHandler({ store, fetch })
  const post = (b) => handle(new Request('http://x/doc-notify', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b),
  }))
  return { post, calls }
}

test('a web order from the teacher’s link is sent in one LINE multicast to every staff id, with the number, the school, the project, the teacher, the budget and the link', async () => {
  const { post, calls } = rig({ docs: { [DOC]: docRow() } })
  const res = await post({ key: KEY, doc_id: DOC })
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, recipients: 2, batches: 1 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, LINE_MULTICAST)
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok')
  const sent = JSON.parse(calls[0].init.body)
  assert.deepEqual(sent.to, ['Ua', 'Ub'])
  const text = sent.messages[0].text
  for (const part of ['TNP-0018', 'โรงเรียนบ้านห้วยฟอง', 'ส่งเสริมโภชนาการ', 'ครูรอท', '2,000 บาท', 'https://admin.nattagroup.com/?doc=TNP-0018#projdocs']) {
    assert.ok(text.includes(part), `the message has ${part}`)
  }
})

test('a wrong key is refused and nothing is sent', async () => {
  const { post, calls } = rig({ docs: { [DOC]: docRow() } })
  const res = await post({ key: 'wrong', doc_id: DOC })
  assert.equal(res.status, 401)
  assert.equal(calls.length, 0)
})

test('only documents the teacher ordered from the link are announced: one that came from LINE is not', async () => {
  const { post, calls } = rig({ docs: { [DOC]: docRow({ origin: 'line' }) } })
  const body = await (await post({ key: KEY, doc_id: DOC })).json()
  assert.deepEqual(body, { ok: false, error: 'not_web' })
  assert.equal(calls.length, 0)
})

test('no LINE token and no staff list: nothing is sent, and the answer says which is missing', async () => {
  const noToken = rig({ docs: { [DOC]: docRow() }, secrets: { line_channel_token: '' } })
  assert.deepEqual(await (await noToken.post({ key: KEY, doc_id: DOC })).json(), { ok: false, error: 'no_token' })
  assert.equal(noToken.calls.length, 0)
  const noStaff = rig({ docs: { [DOC]: docRow() }, staff: [] })
  assert.deepEqual(await (await noStaff.post({ key: KEY, doc_id: DOC })).json(), { ok: false, error: 'no_recipients' })
  assert.equal(noStaff.calls.length, 0)
})

test('more staff than LINE takes in one call are sent in batches of at most 500', async () => {
  const staff = Array.from({ length: MAX_TO + 1 }, (_, i) => 'U' + String(i).padStart(4, '0'))
  const { post, calls } = rig({ docs: { [DOC]: docRow() }, staff })
  assert.deepEqual(await (await post({ key: KEY, doc_id: DOC })).json(), { ok: true, recipients: MAX_TO + 1, batches: 2 })
  assert.equal(calls.length, 2)
  assert.deepEqual([JSON.parse(calls[0].init.body).to.length, JSON.parse(calls[1].init.body).to.length], [MAX_TO, 1])
})

test('LINE refusing the message is said plainly, with its status, and is not reported as sent', async () => {
  const { post } = rig({ docs: { [DOC]: docRow() }, lineStatus: 500 })
  const res = await post({ key: KEY, doc_id: DOC })
  assert.equal(res.status, 502)
  assert.deepEqual(await res.json(), { ok: false, error: 'line', status: 500, batches: 0 })
})

test('LINE not reachable at all is said as a network failure', async () => {
  const { post } = rig({ docs: { [DOC]: docRow() }, lineThrows: true })
  const res = await post({ key: KEY, doc_id: DOC })
  assert.equal(res.status, 502)
  assert.deepEqual(await res.json(), { ok: false, error: 'network', batches: 0 })
})

test('a document number that is not TNP- or PJ- is refused, so nothing odd reaches the link', async () => {
  const { post, calls } = rig({ docs: { [DOC]: docRow({ doc_no: 'XYZ-1' }) } })
  assert.deepEqual(await (await post({ key: KEY, doc_id: DOC })).json(), { ok: false, error: 'bad_doc' })
  assert.equal(calls.length, 0)
})

test('a document that does not exist is 404; a body without a document id is 400', async () => {
  const missing = rig({ docs: {} })
  assert.equal((await missing.post({ key: KEY, doc_id: DOC })).status, 404)
  const bad = rig({ docs: { [DOC]: docRow() } })
  assert.equal((await bad.post({ key: KEY })).status, 400)
  assert.equal(bad.calls.length, 0)
})

test('the recipients are the doc_notify_staff list: only its ids, each once; a broken, empty or missing list sends to nobody', () => {
  assert.deepEqual(parseStaff('[{"id":"Ua","name":"ฟิล์ม"},{"id":"Ub","name":"หญิง"},{"id":"Ua"}]'), ['Ua', 'Ub'])
  assert.deepEqual(parseStaff('not json'), [])
  assert.deepEqual(parseStaff(''), [])
  assert.deepEqual(parseStaff(null), [])
  assert.deepEqual(parseStaff('{"id":"Ua"}'), [])
  assert.deepEqual(parseStaff('[{"name":"no id"}]'), [])
})

test('the budget line is left out when the document has no budget', () => {
  const text = docText(docRow({ budget: null }))
  assert.ok(!text.includes('งบประมาณ'))
  assert.ok(text.includes('ครู: ครูรอท'))
})
