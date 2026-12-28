import 'dotenv/config';
import express from 'express';
import linebot from '@line/bot-sdk';

const { SignatureValidationFailed, JSONParseError } = linebot;

// --- Validate environment before wiring up anything that needs it ---
const REQUIRED_ENV = [
  'LINE_CHANNEL_ACCESS_TOKEN',
  'LINE_CHANNEL_SECRET',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
];

const missing = REQUIRED_ENV.filter((key) => !process.env[key]);
if (missing.length) {
  console.error('❌ ขาด environment variables ที่จำเป็น:');
  for (const key of missing) console.error(`   - ${key}`);
  console.error('\nคัดลอก .env.example เป็น .env แล้วกรอกค่าให้ครบก่อนรันค่ะ');
  process.exit(1);
}

// Dynamic import AFTER validation so config modules read a populated env.
const { default: webhookRouter } = await import('./routes/webhook.js');
const { supabase } = await import('./config/supabase.js');

const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => res.send('ม่วงจด LINE Bot กำลังทำงานอยู่ค่ะ 💜'));

// Brand assets (e.g. public/brand/mascot.png) served over HTTPS for Flex images.
app.use('/brand', express.static('public/brand', { maxAge: '1d' }));

// LIFF web app (dashboard + edit form) and the JSON API behind it.
const { default: apiRouter } = await import('./routes/api.js');
const { default: receiptRouter } = await import('./routes/receipt.js');
const { default: offerRouter } = await import('./routes/offer.js');
/* หน้าแอปห้ามให้เบราว์เซอร์จำแบบไม่ถาม (no-cache = เช็กกับเซิร์ฟเวอร์ทุกครั้ง
 * ไฟล์ไม่เปลี่ยนได้ 304 ถูก ๆ) — ของเดิม maxAge 5 นาทีทำให้คอมของร้านที่เปิด
 * หน้าเดิมค้างไว้เห็นหน้าตาเก่าหลังอัปเดต ("ทำไมดูในคอมไม่ขึ้น") กดรีเฟรช
 * หนึ่งทีหลังจากนี้ ทุกครั้งต่อไปจะได้ของใหม่เสมอ */
/* เกมหน้าร้านโหมดต่อระบบจริง — ไฟล์ชุดเดียวกับ /game แต่เสิร์ฟใต้ /app ด้วย
 * เพราะ /app คือขอบเขต LIFF endpoint: เปิดที่ /app/game แล้ว liff.init /
 * LINE Login ใช้ได้ทั้งในไลน์และเบราว์เซอร์นอก (ทางเดียวกับหน้าแดชบอร์ด)
 * ตัวหน้าเกมเช็กเองว่าอยู่ใต้ /app แล้วจึงต่อระบบจริง — ที่ /game เดิมยังเป็น
 * โหมดสาธิตในเครื่องเหมือนเดิม */
app.use(
  '/app/game',
  express.static('public/game', {
    extensions: ['html'],
    setHeaders: (res) => res.set('Cache-Control', 'no-cache'),
  })
);
/* หน้าเก่าเกษียณทั้งชุด (ร้านสั่ง 29 พ.ย. 69: "ย้ายไปใช้ระบบใหม่ ลบพวกนี้
 * ทิ้งได้เลยค่ะ") — ปิดทางเข้าที่นี่: ลิงก์เก่าในแชต/ไอคอนที่เคยติดหน้าจอ
 * เด้งเข้าระบบใหม่แทนที่จะแตก 404 · /app/categories (เปิดจากคำสั่ง "จัดหมวด")
 * ยังเสิร์ฟตามเดิม
 * [4 ธ.ค. 69] หน้าจด /app/jot เกษียณตามร้านสั่ง "เอาจดเดิมออกค่ะ" — จด+คิดราคา
 * (/app/price) เป็นหน้าหลักแทน: jot เด้งแบบแปลพารามิเตอร์ (customer→cust,
 * name→job, draft คงไว้ให้หน้าใหม่ดึงร่างจากแชตเอง) จึงอยู่นอกตาราง RETIRED */
/* [28 ธ.ค. 69] ร้านสั่ง "ครั้งแรกที่เปิด ขอให้เป็นหน้ารวมแอพแสดงครั้งแรกเสมอ" — ทางเข้าเปล่า
 * (/app, /app/) พาไปหน้ารวมแอป (ทับของ 4 ธ.ค. ที่เคยพาเข้าตาราง/จด+คิดราคา) ·
 * ปุ่ม/ลิงก์ที่ระบุหน้าตรง ๆ (rich menu, liff.state) ยังไปหน้านั้นเหมือนเดิม */
const RETIRED = {
  '': 'home/', book: 'sheet/?tab=cust', ledger: 'sheet/',
  pos: 'sheet/', note: 'sheet/', orders: 'sheet/',
};
app.use('/app', (req, res, next) => {
  /* ทางเข้า LIFF: liff.line.me/<id>/<หน้า> เปิด endpoint (/app) พร้อมพกชื่อหน้า
   * มาใน liff.state — เดิมหน้าแดชบอร์ดที่ endpoint ให้ liff.init พาไปต่อ
   * พอแดชบอร์ดเกษียณ 302 ด้านล่างเคยกลืน state จนทุกลิงก์เด้งเข้าตาราง
   * (ร้านเจอ 30 พ.ย. 69: "เข้าแล้วเด้ง") — เซิร์ฟเวอร์พาไปหน้าที่ขอเองตรงนี้
   * รับเฉพาะเส้นทางภายใน /app รูปทรงปกติ กันเด้งออกนอกบ้าน */
  // no-store ทุกคำตอบเด้งของประตู — เบราว์เซอร์ใน LINE เคยจำ 302 ยุคที่กลืน
  // state ไว้ แล้วเสิร์ฟคำตอบเก่าซ้ำแม้เซิร์ฟเวอร์แก้แล้ว (ร้านเจอ "ยังเด้งอยู่")
  const bounce = (to) => { res.set('Cache-Control', 'no-store'); return res.redirect(302, to); };
  const raw = req.query['liff.state'];
  if (typeof raw === 'string' && raw) {
    // บางทาง state มาแบบไม่มี / นำหน้า — เติมให้ก่อนตรวจรูปทรง
    const state = raw.startsWith('/') ? raw : '/' + raw;
    if (/^\/[A-Za-z0-9_\-./]*(\?[^#]*)?$/.test(state) && !state.startsWith('//') && !state.includes('..')) {
      /* ในแอปไลน์: SDK ของ LIFF ต้องเป็นคนพาไปหน้าปลายทางเอง (liff.init บน
       * หน้า endpoint) — ถ้าเซิร์ฟเวอร์ชิง 302 แทน liff.init บนหน้าปลายทาง
       * จะค้างหมุนไม่จบ (ร้านเจอ 30 พ.ย. 69 "ในมือถือหมุนๆๆๆตลอด") จึงเสิร์ฟ
       * หน้าสะพานเล็ก ๆ ให้ SDK ทำงานตามพิธีของมัน · นอกแอปไลน์ไม่มี SDK
       * มาช่วย — 302 ฝั่งเซิร์ฟเวอร์ตรงไปเลยเหมือนเดิม */
      if (/\bLine\//i.test(String(req.get('user-agent') || ''))) {
        res.set('Cache-Control', 'no-store');
        const dest = JSON.stringify('/app' + state).replace(/</g, '\\u003c');
        return res.type('html').send('<!doctype html><html lang="th"><meta charset="utf-8">' +
          '<meta name="viewport" content="width=device-width, initial-scale=1">' +
          '<title>ม่วงจดให้</title>' +
          '<body style="font-family:sans-serif;color:#5E6E8C;text-align:center;padding-top:40vh;margin:0">กำลังเปิดหน้า…' +
          '<script src="https://static.line-scdn.net/liff/edge/2/sdk.js"><\/script>' +
          '<script>fetch("/api/config").then(function(r){return r.json()})' +
          '.then(function(c){return liff.init({liffId:c.liffId})})' +
          '.then(function(){location.replace(' + dest + ')})' +
          '.catch(function(){location.replace(' + dest + ')});<\/script>');
      }
      return bounce('/app' + state);
    }
  }
  const seg = (req.path.split('/').filter(Boolean)[0] || '').replace(/\.html$/, '');
  if (seg === 'jot') {
    // ทางเข้าเดิมทุกแบบมาลงนี่: ปุ่มในแชต (ผ่านชีต LIFF_ID_QUICK ที่ endpoint
    // ยังชี้ /app/jot?quick=1 ใน LINE console) และบุ๊กมาร์ก/ลิงก์ที่ร้านเคยแชร์
    const q = new URLSearchParams();
    if (typeof req.query.customer === 'string' && req.query.customer) q.set('cust', req.query.customer);
    if (typeof req.query.name === 'string' && req.query.name) q.set('job', req.query.name);
    if (req.query.draft === '1') q.set('draft', '1');
    const qs = q.toString();
    return bounce('/app/price/' + (qs ? '?' + qs : ''));
  }
  const dest = RETIRED[seg === 'index' ? '' : seg];
  if (dest !== undefined) return bounce('/app/' + dest);
  next();
});
app.use(
  '/app',
  express.static('public/liff', {
    extensions: ['html'],
    setHeaders: (res) => res.set('Cache-Control', 'no-cache'),
  })
);
app.use('/api', apiRouter);

/* NATTAPRON 8-BIT AUTO SHOP — เกม+บอร์ดงานจำลองของหน้าร้าน (โหมดสาธิตในเครื่อง
 * ไม่แตะฐานข้อมูลม่วงจด) ติดตั้งเป็นแอปแยกได้ scope /game/ */
app.use(
  '/game',
  express.static('public/game', {
    extensions: ['html'],
    setHeaders: (res) => res.set('Cache-Control', 'no-cache'),
  })
);

/* นัดพอน Sign Mockup — จำลองป้ายไวนิล/โฟมบอร์ด/โรลอัพให้ลูกค้าดูก่อนสั่ง
 * ไฟล์นิ่งล้วนใน sign-mockup/ ติดตั้งเป็นแอปแยกจากม่วงจดได้ (scope /sign/)
 * + ลิงก์ดูป้าย 3 มิติส่งลูกค้า (/sign/api/share, /sign/v/:id) */
const { default: signShareRouter } = await import('./routes/signShare.js');
// งานจากม่วงจด → แอปจำลองป้าย (ตั๋วจาก /api/jobs/:id/mockup): อ่านงาน/รูปที่แนบ + บันทึกภาพจำลองกลับเข้างาน
const { default: signJobRouter } = await import('./routes/signJob.js');
app.use('/sign/api/job', signJobRouter);
app.use('/sign', signShareRouter);
app.use(
  '/sign',
  express.static('sign-mockup', {
    setHeaders: (res) => res.set('Cache-Control', 'no-cache'),
  })
);

/* ปลั๊กอิน Illustrator "นัดพอน Nesting Cut": หน้าดาวน์โหลดตัวติดตั้ง + ระบบอัปเดตในแผง
 * (/nesting-cut, /nesting-cut/update.json, /nesting-cut/file/…, /nesting-cut/nesting-cut.zip) */
const { default: nestingCutRouter } = await import('./routes/nestingCut.js');
app.use('/nesting-cut', nestingCutRouter);

// Printable receipt, readable by anyone holding the bill's share token.
app.use('/r', receiptRouter);
// ใบเสนอราคาที่ลูกค้าเปิดด้วยลิงก์ (โทเคนคือสิทธิ์ · ไม่มีต้นทุนในหน้านี้)
app.use('/o', offerRouter);

// ใบขอราคาคู่ค้า — ใครถือลิงก์ /q/<share_token> เปิดกรอกราคาใบนั้นได้ (แบบเดียวกับ /r)
const { default: quotePageRouter } = await import('./routes/quote.js');
app.use('/q', quotePageRouter);

/* ใบสรุปใบสั่ง — บิลใบเดียวกัน มองคนละมุม
 *
 * ใบเสร็จตอบว่า "ต้องจ่ายเท่าไหร่" ใบสรุปตอบว่า "สั่งอะไรไปบ้าง วันไหน กี่แผ่น"
 * ใช้โทเคนเดียวกัน เพราะเป็นบิลใบเดียวกัน
 */
const { default: summaryRouter } = await import('./routes/summary.js');
app.use('/s', summaryRouter);

// Owner-only setup page (installing the Rich Menu). Serves 404 unless
// ADMIN_TOKEN is set and the request carries it.
const { default: adminRouter, adminToken } = await import('./routes/admin.js');
app.use('/admin', adminRouter);

// Health: also probes the database so setup problems (migration not run,
// wrong key, wrong URL) are visible from a browser instead of only in logs.
// A real GET, not HEAD: a HEAD 404 has no body and reads as success.
app.get('/health', async (req, res) => {
  // `build` and `admin` answer the question a plain 404 cannot: is the running
  // code the code you just pushed, and is the setup page switched on? Without
  // them "not found" could equally mean an old build or a mistyped key.
  const body = {
    status: 'ok',
    service: 'muang-jod',
    build: (process.env.RENDER_GIT_COMMIT || 'local').slice(0, 7),
    admin: adminToken() ? 'on' : 'off',
    db: 'unknown',
    line: 'unknown',
  };
  try {
    const { error } = await supabase.from('profiles').select('id').limit(1);
    if (error) {
      body.db = 'error';
      body.dbError = `${error.code || ''} ${error.message || ''}`.trim();
    } else {
      body.db = 'ok';
    }
  } catch (err) {
    body.db = 'error';
    body.dbError = err?.message || String(err);
  }

  // The channel token is the other thing that silently stops the bot: LINE
  // invalidates the old one the moment a new one is issued, and from the chat
  // that looks exactly like a bot that has nothing to say.
  try {
    const { client } = await import('./services/lineService.js');
    const info = await client.getBotInfo();
    body.line = 'ok';
    body.botName = info?.displayName;
  } catch (err) {
    body.line = 'error';
    body.lineError = `${err?.statusCode ?? err?.status ?? ''} ${err?.message || ''}`.trim();
  }

  // The secret is separate from the token and fails separately: a wrong one
  // makes every webhook fail its signature, so LINE gets a 401 and stops
  // delivering. Report its shape — never the value.
  const { channelSecretShape } = await import('./config/line.js');
  const secret = channelSecretShape();
  body.secret = secret.ok ? 'ok' : `bad: ${secret.why} (ยาว ${secret.length})`;
  if (secret.trimmed) body.secretHadWhitespace = true;

  // Without a LIFF id the dashboard has nowhere to open, and the bot quietly
  // falls back to a chat card — worth seeing here rather than wondering why
  // the button does something else.
  const { liffId } = await import('./utils/liff.js');
  body.liff = liffId() ? 'on' : 'off';

  // What the bar above the keyboard will carry on the next reply. The bar on a
  // phone is whatever the LAST message brought, so after a deploy it still
  // shows the old buttons until something new arrives — and there is no way to
  // tell "not deployed yet" from "deployed and wrong" by looking at it. This
  // says what the running code would send.
  try {
    const { quickReplyBlock } = await import('./flex/quickReply.js');
    body.quickReply = quickReplyBlock().items.map((i) => i.action.label);
  } catch (err) {
    body.quickReply = `error: ${err?.message || err}`;
  }

  // Reading a photographed slip or work order needs the Anthropic key. Without
  // it the bot still works — it just attaches the picture instead of reading
  // it — and that difference is invisible from the chat.
  body.vision = process.env.ANTHROPIC_API_KEY ? 'on' : 'off';

  res.json(body);
});

// Did LINE actually call us? Every processed event leaves a row, so this
// separates "LINE is not delivering" from "we are failing to answer" — which
// look identical from the chat, where both are a bot that says nothing.
app.get('/health/webhook', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('webhook_events')
      .select('event_type, processed_at')
      .order('processed_at', { ascending: false })
      .limit(5);
    if (error) throw new Error(`${error.code || ''} ${error.message || ''}`.trim());

    const last = data?.[0];
    const minutesAgo = last ? Math.round((Date.now() - new Date(last.processed_at)) / 60000) : null;
    res.json({
      status: last ? 'ok' : 'no events yet',
      lastEventAt: last?.processed_at ?? null,
      minutesAgo,
      recent: (data || []).map((e) => ({ type: e.event_type, at: e.processed_at })),
      hint: last
        ? 'LINE ส่งเข้ามาถึงบอตแล้ว ถ้าบอตยังไม่ตอบ ให้ดู log ใน Render'
        : 'ยังไม่เคยมี event เข้ามาเลย — ตรวจ Webhook URL, "Use webhook" และโหมดตอบกลับใน OA Manager',
    });
  } catch (err) {
    res.status(500).json({ status: 'error', message: err?.message || String(err) });
  }
});

// Deep health: probes every table the bot writes to, so a half-applied
// migration shows up as one failing table instead of a generic chat error.
app.get('/health/db', async (req, res) => {
  const TABLES = ['profiles', 'jobs', 'job_items', 'attachments', 'user_states', 'webhook_events', 'nudge_state', 'ai_usage', 'customer_orgs', 'category_settings', 'chat_messages'];
  const tables = {};
  for (const table of TABLES) {
    try {
      const { error } = await supabase.from(table).select('id').limit(1);
      tables[table] = error ? `error: ${`${error.code || ''} ${error.message || ''}`.trim()}` : 'ok';
    } catch (err) {
      tables[table] = `error: ${err?.message || String(err)}`;
    }
  }
  const failed = Object.entries(tables).filter(([, v]) => v !== 'ok').map(([k]) => k);
  res.json({ status: failed.length ? 'error' : 'ok', tables, failed });
});

// Mount webhook. NOTE: no express.json() before this — the LINE middleware
// needs the raw body to verify the signature.
app.use('/webhook', webhookRouter);

// Nothing matched. Express's own 404 in production is the bare words "Not
// Found", which does not say whether the path was wrong or the route missing —
// so say which path arrived here.
app.use((req, res) => {
  res.status(404).json({
    error: 'not found',
    path: req.path,
    hint: 'path ที่ใช้ได้: /health, /health/webhook, /health/db, /admin/rich-menu?key=...',
  });
});

// Signature / parse error handler for the webhook.
app.use((err, req, res, next) => {
  if (err instanceof SignatureValidationFailed) {
    // LINE stops delivering after this, so name the cause rather than the symptom:
    // the signature is computed from LINE_CHANNEL_SECRET, not the access token.
    console.error(
      '[server] invalid LINE signature — LINE_CHANNEL_SECRET does not match this channel ' +
        '(it is on the Basic settings tab, not Messaging API)'
    );
    return res.status(401).json({
      error: 'invalid signature',
      hint: 'LINE_CHANNEL_SECRET ไม่ตรงกับ channel นี้ — ดูที่ LINE Developers > Basic settings > Channel secret',
    });
  }
  if (err instanceof JSONParseError) {
    console.error('[server] JSON parse error:', err.message);
    return res.status(400).json({ error: 'invalid payload' });
  }
  console.error('[server] unhandled error:', err?.message || err);
  return res.status(500).json({ error: 'internal error' });
});

app.listen(PORT, async () => {
  console.log(`💜 ม่วงจด LINE Bot listening on port ${PORT}`);
  console.log(`   Webhook URL: <your-domain>/webhook`);

  // Reminders are sent from this process on a timer. REMINDER_DISPATCH=0 turns
  // it off (e.g. when running more than one instance and only one should send).
  if (String(process.env.REMINDER_DISPATCH ?? '1') !== '0') {
    const { startReminderDispatcher } = await import('./services/reminderDispatcher.js');
    startReminderDispatcher();
  }

  // Hosts that sleep an idle instance leave the first tap of the day
  // unanswered and reminders unsent. KEEP_ALIVE=0 turns this off.
  const { startKeepAlive } = await import('./services/keepAlive.js');
  startKeepAlive();

  // ม่วงทักก่อนเมื่อร้านหายไปหลายวัน — ชั่วโมงละครั้ง และไม่ทักนอกเวลาทำการ
  // NUDGE_ENABLED=0 ปิดทั้งระบบ ส่วนร้านปิดของตัวเองได้จากในแชต
  if (String(process.env.REMINDER_DISPATCH ?? '1') !== '0') {
    const { startNudgeDispatcher } = await import('./services/nudgeDispatcher.js');
    startNudgeDispatcher();
  }

  // ม่วงแวะมาถามว่ามีงานให้จดไหม ตามเวลาที่ร้านตั้งไว้ — คนละเรื่องกับการทัก
  // ตอนหายไปหลายวันข้างบน อันนี้เป็นนัดประจำวัน ส่งเฉพาะร้านที่เปิดไว้เองเท่านั้น
  // CHECKIN_ENABLED=0 ปิดทั้งระบบ
  if (String(process.env.REMINDER_DISPATCH ?? '1') !== '0') {
    const { startCheckinDispatcher } = await import('./services/checkinDispatcher.js');
    startCheckinDispatcher();
  }

  // หมวดงานที่ร้านตั้งเอง — โหลดไว้ตั้งแต่เริ่ม และรีเฟรชทุก 10 นาที เพื่อให้ข้อความที่บอท
  // ส่งเอง (เตือนงาน เช็กอิน) โชว์ชื่อหมวดที่ร้านตั้งไว้ ไม่ใช่ชื่อตั้งต้น
  const { startTaxonomyRefresh } = await import('./services/categoryService.js');
  startTaxonomyRefresh();

  // Put the current Rich Menu live if it is not already. Does nothing when it
  // matches, so this is not an upload on every restart. RICH_MENU_AUTO_INSTALL=0
  // turns it off; /admin/rich-menu still installs on demand either way.
  const { ensureRichMenu } = await import('./services/richMenuInstaller.js');
  ensureRichMenu();
});
