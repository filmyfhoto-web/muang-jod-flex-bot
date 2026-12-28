import express from 'express';
import { getOrCreateProfile } from '../services/userService.js';
import { getDashboard, breakdownByCategory } from '../services/dashboardService.js';
import {
  getRecentJobs,
  getPendingJobs,
  getJobById,
  updateJob,
  cancelJob,
  recordPayment,
  getJobsInPeriod,
  getJobsByCategory,
  getQueueJobs,
  getBookJobs,
  replaceJobItems,
  buildReport,
} from '../services/jobService.js';
import { createJob, getCustomerDirectory, getFrequentItems } from '../services/jobService.js';
import { missingColumn } from '../utils/dbErrors.js';
import { listCustomerOrgs, setCustomerOrg } from '../services/customerOrgService.js';
import { ensureTaxonomy, loadCategoryConfig, updateCategories } from '../services/categoryService.js';
import { listExpenses } from '../services/expenseService.js';
import { editorModel, buildTaxonomy } from '../utils/taxonomy.js';
import { parseNaturalJob } from '../utils/nlParser.js';
import { splitDump, looksLikeDump } from '../utils/dumpSplit.js';
import { makeDraft } from '../utils/jobDraft.js';
import { extractDueDate } from '../utils/thaiDate.js';
import { saveAttachment, deleteAttachment, setImageHidden, listJobImages, signedImageUrl } from '../services/attachmentService.js';
import { push } from '../services/lineService.js';
import { sendJobToChat } from '../services/chatBridge.js';
import { receiptFlex } from '../flex/receiptFlex.js';
import { receiptUrl } from '../flex/billFlex.js';
import { withShopKey } from '../utils/receiptLink.js';
import { mintTicket } from '../utils/mockupTicket.js';
import { createBill, getBillById, resyncBillFromJobs } from '../services/billService.js';
import { derivePaymentFields, paidAtPatch } from '../utils/payment.js';
import { pickupPatch, jobState, stagePatch, jobStage, JOB_STAGES, statusPatch, jobStatus } from '../utils/jobState.js';
import { sanitizeOffer, offerRow, listOffers, getOffer, createOffer, updateOffer, deleteOffer } from '../services/offerService.js';
import { readNotebookPage } from '../services/notebookScan.js';
import { visionEnabled } from '../services/visionService.js';
import { recordAiUsage } from '../services/aiUsageService.js';
import { gameJob, gameStatusOf, workPatch } from '../utils/gameBridge.js';
import { findTeamFor } from '../services/teamService.js';
import { memberApiAllowed, stripMemberPatch } from '../utils/teamGate.js';
import { round2 } from '../utils/currency.js';
import { buildBook, buildAccount } from '../utils/customerBook.js';
import { buildLedger, buildWeekByGroup, buildMonthByGroup, mondayISO } from '../utils/ledger.js';
import { deriveJobName } from '../utils/category.js';
import { getState as readState, clearState as dropState, STATES } from '../services/stateService.js';
import { todayISO } from '../utils/dates.js';
import { safe, jobPatchSchema, jobCreateSchema, paymentAmountSchema, chatMessageSchema } from '../utils/validation.js';
import { liffId, liffChannelId } from '../utils/liff.js';
import { CATEGORY_GROUPS, OTHER_GROUP, BASE_TAXONOMY, findGroup } from '../utils/category.js';
import { logger, maskUserId } from '../services/logger.js';
import { getShopProfile, saveShopProfile, SHOP_FIELDS, defaultQrUrl, setShopLogo, removeShopLogo, shopLogoUrl } from '../services/shopService.js';
import {
  createQuote, listQuotes, deleteQuote, getQuoteByToken, fillQuote, quoteOwnerLineId,
  updateQuote, settleQuote, restoreQuote,
} from '../services/quoteService.js';
import { sanitizePriceQuote, listPriceQuotes, getPriceQuote, createPriceQuote, updatePriceQuote, deletePriceQuote } from '../services/priceQuoteService.js';
import { quoteFilledFlex } from '../flex/quoteFilledFlex.js';
import { startPair, consumePair, resolveBrowserSession } from '../services/pairService.js';
import { publicBaseUrl } from '../utils/brand.js';
import { saveHandNote, listHandNotes, deleteHandNote } from '../services/noteService.js';
import { getCheckinSettings, saveCheckinSettings } from '../services/checkinService.js';
import { normalizeSettings, toMinutes, toHHMM, DEFAULT_TZ } from '../utils/checkinSchedule.js';
import { isAllowed, allowedUserIds } from '../utils/access.js';
import { timingSafeEqual } from 'node:crypto';
import { listBranches, setJobBranch } from '../services/branchService.js';
import {
  listChatCustomers,
  listChatMessages,
  listCustomerJobs,
  addChatMessage,
  markChatRead,
  saveChatImage,
  findJobByClientRef,
  ORDER_COLUMNS,
} from '../services/chatService.js';

// JSON API behind the LIFF dashboard. Every request carries the LIFF access
// token; LINE tells us which channel issued it and whose it is, and from that
// LINE user id we resolve the same profile the chat bot uses — so the web view
// can never see another person's jobs.

const VERIFY_URL = 'https://api.line.me/oauth2/v2.1/verify';
const PROFILE_URL = 'https://api.line.me/v2/profile';

// Short-lived cache so one screen of the dashboard doesn't re-verify per call.
const tokenCache = new Map(); // token -> { userId, until }
const CACHE_MS = 60_000;

export async function verifyLineAccessToken(token, { fetchImpl = fetch, channelId, now = Date.now() } = {}) {
  if (!token) return null;
  const hit = tokenCache.get(token);
  if (hit && hit.until > now) return { userId: hit.userId };

  const v = await fetchImpl(`${VERIFY_URL}?access_token=${encodeURIComponent(token)}`);
  if (!v.ok) return null;
  const info = await v.json();
  if (channelId && String(info.client_id) !== String(channelId)) return null;
  if (!(Number(info.expires_in) > 0)) return null;

  const p = await fetchImpl(PROFILE_URL, { headers: { Authorization: `Bearer ${token}` } });
  if (!p.ok) return null;
  const profile = await p.json();
  if (!profile?.userId) return null;

  tokenCache.set(token, { userId: profile.userId, until: now + Math.min(CACHE_MS, Number(info.expires_in) * 1000) });
  if (tokenCache.size > 500) tokenCache.delete(tokenCache.keys().next().value);
  return { userId: profile.userId, displayName: profile.displayName, pictureUrl: profile.pictureUrl };
}

function bearer(req) {
  const h = req.get('authorization') || '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1].trim() : null;
}

/* ฐานข้อมูลยังไม่มีช่อง picked_up_at (ยังไม่ได้รัน migration 014)
 *
 * PostgREST ตอบรหัส PGRST204 พร้อมชื่อช่องในข้อความ ดูทั้งสองอย่างเพราะรหัส
 * เดียวกันใช้กับช่องอื่นได้ และข้อความอย่างเดียวก็เปลี่ยนถ้อยคำได้ตามเวอร์ชัน
 */
export function missingPickupColumn(err) {
  return missingColumn(err, 'picked_up_at');
}

export { missingColumn };

const STAGE_COLUMNS = ['done_at', 'booked_at', 'pay_method'];

// A photo from the form, as a data: URL. Only the two types the storage
// bucket already knows, and small enough that the browser must downscale
// first — the client does that, this is the backstop.
const IMAGE_TYPES = { 'image/jpeg': true, 'image/png': true };
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_IMAGES = 4;
// ออกบิลทีละไม่เกินเท่านี้ — กันการกดพลาดที่กวาดงานทั้งปีเข้าบิลเดียว
const MAX_BILL_JOBS = 60;

export function decodeDataUrl(value) {
  const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(value || ''));
  if (!m) return { error: 'ไฟล์แนบไม่ถูกต้อง' };
  const fileType = m[1].toLowerCase();
  if (!IMAGE_TYPES[fileType]) return { error: 'แนบได้เฉพาะรูป JPG หรือ PNG' };
  const buffer = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length) return { error: 'ไฟล์แนบว่างเปล่า' };
  if (buffer.length > MAX_IMAGE_BYTES) return { error: 'รูปใหญ่เกิน 5 MB' };
  return { buffer, fileType };
}

/* ข้อมูลออเดอร์ที่มาจากหน้าแชต (เบอร์ / วิธีรับ / ผู้รับผิดชอบ / รหัสกันซ้ำ)
 * เฉพาะช่องที่ส่งมาจริง — ค่าว่างไม่เขียนทับของเดิม
 */
export function orderFieldsOf(draft = {}) {
  const out = {};
  if (draft.customerPhone) out.customer_phone = draft.customerPhone;
  if (draft.fulfillment) out.fulfillment = draft.fulfillment;
  if (draft.handlerName) out.handler_name = draft.handlerName;
  if (draft.clientRef) out.client_ref = draft.clientRef;
  return out;
}

export function createApiRouter(deps = {}) {
  /* ด่านล็อกอินรับโทเคนสองพันธุ์ (30 พ.ย. 69 "เด้งเข้าไลน์ตลอด"):
   * sess_... = เซสชันคอมที่จับคู่ผ่านแชตม่วง (pairService — ไม่แตะหน้า
   * ล็อกอินของ LINE เลย) นอกนั้นคือโทเคน LIFF ตรวจกับ LINE ตามเดิม
   * รูปร่างคำตอบเหมือนกัน ({userId: line user id}) ด่านถัด ๆ ไปไม่ต้องรู้จักพันธุ์ */
  const resolveSession = deps.resolveSession || resolveBrowserSession;
  const verifyLiff = deps.verify || verifyLineAccessToken;
  const verify = (token, opts) =>
    typeof token === 'string' && token.startsWith('sess_') ? resolveSession(token) : verifyLiff(token, opts);
  const pairStart = deps.pairStart || startPair;
  const pairConsume = deps.pairConsume || consumePair;
  const resolveProfile = deps.resolveProfile || getOrCreateProfile;
  const create = deps.createJob || createJob;
  const attach = deps.saveAttachment || saveAttachment;
  const send = deps.push || push;
  const replaceItems = deps.replaceJobItems || replaceJobItems;
  // Injectable like the others above, so the routes can be exercised without a
  // database standing behind them.
  const findJob = deps.getJobById || getJobById;
  const teamFor = deps.findTeamFor || findTeamFor;
  const openBill = deps.createBill || createBill;
  const readBill = deps.getBillById || getBillById;
  const saveJob = deps.updateJob || updateJob;
  const queueJobs = deps.getQueueJobs || getQueueJobs;
  const bookJobs = deps.getBookJobs || getBookJobs;
  const warmCategories = deps.ensureTaxonomy || ensureTaxonomy;
  const readCategories = deps.loadCategoryConfig || loadCategoryConfig;
  const orgsOf = deps.listCustomerOrgs || listCustomerOrgs;
  const customersOf = deps.getCustomerDirectory || getCustomerDirectory;
  const expensesOf = deps.listExpenses || listExpenses;
  const saveOrg = deps.setCustomerOrg || setCustomerOrg;
  const takePayment = deps.recordPayment || recordPayment;
  const syncBill = deps.resyncBillFromJobs || resyncBillFromJobs;
  // เงินของงานขยับแล้ว บิลที่ครอบต้องขยับตาม (ใบเสร็จ /r อ่านยอดจากบิล) —
  // แต่บิลตามไม่ทันต้องไม่กินคำตอบว่าเงินลงแล้ว: เปิดใบเสร็จครั้งหน้าดึงให้เองอีกชั้น
  const syncBillQuiet = async (userId, billId, where) => {
    if (!billId) return;
    try {
      await syncBill(userId, billId);
    } catch (err) {
      logger.warn('api.bill_resync_failed', { where, billId, message: err.message });
    }
  };
  const readCheckin = deps.getCheckinSettings || getCheckinSettings;
  const branchesOf = deps.listBranches || listBranches;
  const moveToBranch = deps.setJobBranch || setJobBranch;
  const chatCustomersOf = deps.listChatCustomers || listChatCustomers;
  const chatMessagesOf = deps.listChatMessages || listChatMessages;
  const customerJobsOf = deps.listCustomerJobs || listCustomerJobs;
  const writeChatMessage = deps.addChatMessage || addChatMessage;
  const readChat = deps.markChatRead || markChatRead;
  const uploadChatImage = deps.saveChatImage || saveChatImage;
  const findRef = deps.findJobByClientRef || findJobByClientRef;
  const dropJob = deps.cancelJob || cancelJob;
  const writeCheckin = deps.saveCheckinSettings || saveCheckinSettings;
  const imagesOf = deps.listJobImages || listJobImages;
  const signImage = deps.signedImageUrl || signedImageUrl;
  // ใบขอราคาคู่ค้า — ฉีดได้ครบชุดเหมือนบริการอื่น เทสต์ยิงผ่าน HTTP ได้โดยไม่มีฐานข้อมูล
  const quoteCreate = deps.createQuote || createQuote;
  const quoteList = deps.listQuotes || listQuotes;
  const quoteDrop = deps.deleteQuote || deleteQuote;
  const quoteEdit = deps.updateQuote || updateQuote;
  const quoteSettle = deps.settleQuote || settleQuote;
  const quoteRestore = deps.restoreQuote || restoreQuote;
  const quoteByToken = deps.getQuoteByToken || getQuoteByToken;
  const quoteFill = deps.fillQuote || fillQuote;
  const quoteOwnerLine = deps.quoteOwnerLineId || quoteOwnerLineId;
  // ใบเสนอราคา "รอจัดทำ" ของหน้า จด+คิดราคา — ฉีดได้ครบชุดเหมือนบริการอื่น
  const pqList = deps.listPriceQuotes || listPriceQuotes;
  const pqGet = deps.getPriceQuote || getPriceQuote;
  const pqCreate = deps.createPriceQuote || createPriceQuote;
  const pqUpdate = deps.updatePriceQuote || updatePriceQuote;
  const pqDrop = deps.deletePriceQuote || deletePriceQuote;
  const shopOf = deps.getShopProfile || getShopProfile;

  // ลิงก์หน้า /q ของใบ — ไม่มีโดเมนสาธารณะ (เครื่อง dev) ให้ลิงก์แบบ relative
  const quoteUrl = (q) => `${publicBaseUrl() || ''}/q/${q.share_token}`;
  const quoteView = (q) => ({
    id: q.id,
    partnerName: q.partner_name,
    note: q.note,
    items: Array.isArray(q.items) ? q.items : [],
    total: q.total == null ? null : Number(q.total),
    manualTotal: Boolean(q.manual_total),
    partnerNote: q.partner_note,
    status: q.status,
    filledAt: q.filled_at,
    createdAt: q.created_at,
    // ใบ 2 ฝั่ง (17 ธ.ค. 69): theirs = ราคาจากร้านเขา (เราต้องจ่ายเขา) · ours = ราคาจากร้านนัฐภรณ์ (เขาต้องจ่ายเรา)
    direction: q.direction === 'ours' ? 'ours' : 'theirs',
    settledAt: q.settled_at || null,
    archivedAt: q.archived_at || null,
    url: quoteUrl(q),
  });
  // Tell the chat about a job saved from the form. Never throws: the job is
  // already saved, and a chat that missed the news must not turn into a failed
  // save the user then repeats.
  async function announce(profile, job, attachmentsFailed, billUrl = null) {
    const to = profile?.line_user_id;
    if (!to) return;
    try {
      await send(to, [
        receiptFlex(job, { billUrl }),
        ...(attachmentsFailed > 0
          ? [{ type: 'text', text: `บันทึกงานแล้วค่ะ แต่แนบรูปไม่สำเร็จ ${attachmentsFailed} รูป ลองส่งรูปเข้าแชตอีกครั้งได้นะคะ 💜` }]
          : []),
      ]);
    } catch (err) {
      logger.warn('api.announce_failed', { jobId: job?.id, message: err?.message });
    }
  }

  // ลงข้อมูลออเดอร์หลังสร้างงาน — เหมือนวันนัดรับ: ฐานข้อมูลที่ยังไม่รัน migration 022
  // ต้องยังจดงานได้ จึงไม่ทำให้งานที่บันทึกไปแล้วหายไป แค่บอกกลับว่าเบอร์/ผู้รับผิดชอบยังไม่ถูกเก็บ
  async function stampOrder(userId, job, fields) {
    if (!Object.keys(fields).length) return { saved: true };
    try {
      await saveJob(userId, job.id, fields);
      return { saved: true };
    } catch (err) {
      if (fields.client_ref && err?.code === '23505') return { duplicate: true };
      if (missingColumn(err, ...ORDER_COLUMNS)) {
        logger.warn('api.order_fields_no_column', { jobId: job.id });
        return { saved: false };
      }
      throw err;
    }
  }

  const router = express.Router();
  // Everything is small JSON except the routes that carry a photo.
  router.use((req, res, next) =>
    (req.method === 'POST'
      && (req.path === '/jobs' || req.path === '/chat/messages' || req.path === '/notebook/scan' || req.path === '/shop/logo' || /^\/jobs\/[^/]+\/attachments$/.test(req.path))
      ? express.json({ limit: '8mb' })
      : req.method === 'PUT' && req.path === '/categories'
        ? express.json({ limit: '256kb' })
        : express.json({ limit: '64kb' }))(req, res, next)
  );

  router.get('/config', (req, res) => {
    res.json({
      liffId: liffId(),
      enabled: Boolean(liffId()),
      // The edit form's two dropdowns; public, so it can render before login.
      // สีมาด้วย หน้ารายการใช้ระบายชิปชื่อลูกค้าให้แยกหมวดออกจากกันแต่ไกล
      categories: CATEGORY_GROUPS.map((g) => ({
        id: g.id,
        label: g.label,
        icon: g.icon,
        color: g.color,
        types: g.types.map((t) => ({ id: t.id, label: t.label, icon: t.icon })),
      })).concat([
        { id: OTHER_GROUP.id, label: OTHER_GROUP.label, icon: OTHER_GROUP.icon, color: OTHER_GROUP.color, types: [] },
      ]),
      // หน่วยราคาตามชนิดงาน (ชุดตั้งต้น) — ฟอร์มจดใช้เลือกช่องเงินให้ถูกก่อนล็อกอิน
      pricing: BASE_TAXONOMY.pricingEntries,
    });
  });

  /* ---------- ใบขอราคาคู่ค้า ฝั่งคู่ค้า (สาธารณะ: ลิงก์คือสิทธิ์ แบบใบเสร็จ /r) ----------
   * อยู่เหนือด่านล็อกอิน — คู่ค้าไม่มีบัญชีในระบบและไม่ต้องมี LINE
   * โทเคน 48 ตัวอักษรเดาไม่ได้ และเปิดได้เฉพาะใบของโทเคนนั้นใบเดียว */
  router.get('/quotes/shared/:token', async (req, res, next) => {
    try {
      const q = await quoteByToken(req.params.token);
      if (!q) return res.status(404).json({ error: 'not_found' });
      const shop = await shopOf(q.user_id);
      res.json({ quote: { ...quoteView(q), id: undefined, shopName: shop?.shop_name || null } });
    } catch (err) {
      next(err);
    }
  });

  router.post('/quotes/shared/:token', async (req, res, next) => {
    try {
      const saved = await quoteFill(req.params.token, req.body || {});
      if (!saved) return res.status(404).json({ error: 'not_found' });
      // เด้งการ์ดบอกร้านในไลน์ (ม็อกอัปอนุมัติ 2 ธ.ค. 69 "ขึ้นระบบเลยค่ะ")
      // — ส่งไม่ได้ก็แค่ไม่เด้ง ราคาที่กรอกบันทึกไปแล้ว ห้ามล้มทั้งคำขอ
      try {
        const to = await quoteOwnerLine(saved.user_id);
        if (to) await send(to, [quoteFilledFlex(saved, quoteUrl(saved))]);
      } catch (err) {
        logger.warn('quote.notify_failed', { quoteId: saved.id, message: err?.message });
      }
      res.json({ ok: true, quote: { ...quoteView(saved), id: undefined } });
    } catch (err) {
      next(err);
    }
  });

  /* ---------- จับคู่คอมกับม่วง (เหนือด่านล็อกอิน — คอมยังไม่มีตัวตนตอนขอรหัส)
   * คอมขอรหัส → ร้านพิมพ์ "จับคู่ <เลข>" ให้ม่วงในไลน์ → คอมโพลล์รับเซสชัน
   * ตัวเลขเดี่ยว ๆ ขโมยอะไรไม่ได้: คนเคลมต้องเป็นผู้ใช้ที่ม่วงรู้จัก และ
   * โทเคนโพลล์อยู่กับคอมเครื่องนั้นเท่านั้น ---------- */
  router.post('/pair/start', (req, res) => {
    const p = pairStart();
    res.set('Cache-Control', 'no-store');
    res.json({ code: p.code, token: p.token, expiresInSec: p.expiresInSec });
  });

  router.get('/pair/poll', async (req, res, next) => {
    try {
      const out = await pairConsume(String(req.query.t || ''));
      res.set('Cache-Control', 'no-store');
      if (out.status === 'expired') return res.status(404).json({ error: 'expired' });
      if (out.status === 'waiting') return res.json({ status: 'waiting' });
      res.json({ status: 'ok', session: out.session });
    } catch (err) {
      next(err);
    }
  });

  /* แอปแชตส่งงานเข้าม่วงจด (จดครั้งเดียว ลงสองที่) — เปิดเส้นเดียวคือ POST /jobs
   * ด้วยรหัสลับร่วม (JOT_BRIDGE_SECRET เดียวกับขาไปแอปแชต) งานลงสมุดของเจ้าของร้าน
   * (JOT_OWNER_LINE_USER_ID หรือคนแรกใน ALLOWED_LINE_USER_IDS) ไม่ตั้งรหัส = ปิดทาง
   * และห้ามยิงกลับไปเปิดใบในแอปแชตซ้ำ (มาจากแชตอยู่แล้ว) */
  router.use(async (req, res, next) => {
    try {
      const sent = req.get('x-bridge-secret');
      if (!sent) return next();
      const secret = String((deps.env || process.env).JOT_BRIDGE_SECRET || '').trim();
      const a = Buffer.from(String(sent));
      const b = Buffer.from(secret);
      if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) return res.status(401).json({ error: 'unauthorized' });
      if (req.method !== 'POST' || req.path !== '/jobs') return res.status(403).json({ error: 'forbidden' });
      const env = deps.env || process.env;
      const owner = String(env.JOT_OWNER_LINE_USER_ID || '').trim() || allowedUserIds(env)[0];
      if (!owner) return res.status(503).json({ error: 'owner_not_configured' });
      req.profile = await resolveProfile(owner);
      req.fromChat = true;
      await warmCategories(req.profile.id);
      next();
    } catch (err) {
      next(err);
    }
  });

  // Auth for everything below.
  router.use(async (req, res, next) => {
    try {
      if (req.fromChat) return next();
      if (!liffId()) return res.status(503).json({ error: 'liff_not_configured' });
      const user = await verify(bearer(req), { channelId: liffChannelId() });
      if (!user) return res.status(401).json({ error: 'unauthorized' });
      /* หลังร้านเปิดให้เฉพาะเจ้าของ — ด่านเดียวกับที่แชตใช้
       *
       * ถ้าด่านนี้มีแต่ในแชต ใครก็ตามที่รู้ URL ของ LIFF และล็อกอิน LINE ได้
       * ก็เปิดแดชบอร์ดได้ ซึ่งเป็นประตูหลังที่กว้างกว่าแชตด้วยซ้ำ
       */
      /* ทีมของร้าน (migration 026): สมาชิกที่เจ้าของเชิญไว้ทำงานบนสมุดของ
       * เจ้าของร้าน — ผ่านด่านได้แม้ไม่อยู่ใน ALLOWED_LINE_USER_IDS เพราะ
       * ทางเข้าทีมมีทางเดียวคือรหัสที่เจ้าของสั่งสร้างในแชต และสิทธิ์ถูกกั้น
       * อีกชั้นด้านล่าง (เปิดเท่าที่หน้าจดงานกับเกมใช้) */
      const team = await teamFor(user.userId);
      if (team) {
        req.teamMember = { name: team.member.name, lineUserId: user.userId };
        req.profile = { ...team.owner, teamMember: req.teamMember };
      } else {
        if (!isAllowed(user.userId)) {
          logger.info('api.denied', { user: maskUserId(user.userId) });
          return res.status(403).json({ error: 'forbidden' });
        }
        req.profile = await resolveProfile(user.userId);
      }
      // หมวดงานที่ร้านตั้งเองต้องพร้อมก่อนทุกเส้นทางที่โชว์ชื่อหมวด (ไม่เคย throw)
      await warmCategories(req.profile.id);
      next();
    } catch (err) {
      next(err);
    }
  });

  /* ด่านสิทธิ์สมาชิกทีม — เปิดเท่าที่ "จด+คิดราคา" (/app/price) กับเกม (/app/game) ใช้
   * นอกรายการ = ของเจ้าของร้าน (เงิน บัญชี รายงาน บิล สมุดลูกค้า ตั้งค่า) ปัดสุภาพ
   * และ PATCH ใบงานของสมาชิกถูกริบช่องเงิน/สถานะรับของออกก่อนเสมอ */
  router.use((req, res, next) => {
    if (!req.teamMember) return next();
    if (!memberApiAllowed(req.method, req.path)) {
      logger.info('api.member_blocked', { path: req.path, method: req.method });
      return res.status(403).json({
        error: 'owner_only',
        message: 'ส่วนนี้สำหรับเจ้าของร้านค่ะ 💜 สมาชิกทีมใช้หน้าจดงานและบอร์ดเกมคิวงานได้เลยนะคะ',
      });
    }
    if (req.method === 'PATCH' && /^\/jobs\/[^/]+$/.test(req.path)) {
      req.body = stripMemberPatch(req.body || {});
    }
    next();
  });

  /* ---------- ใบขอราคาคู่ค้า ฝั่งร้าน (หลังล็อกอิน; สมาชิกทีมไม่เห็น — เรื่องเงิน) ---------- */
  router.post('/quotes', async (req, res, next) => {
    try {
      const q = await quoteCreate(req.profile.id, req.body || {});
      res.json({ quote: quoteView(q) });
    } catch (err) {
      if (err?.code === 'no_items') {
        return res.status(400).json({ error: 'no_items', message: 'ใส่รายละเอียดงานอย่างน้อย 1 รายการก่อนนะคะ' });
      }
      next(err);
    }
  });

  // ?archived=1 = ใบที่เก็บเข้าประวัติ (ปุ่ม "ลบ" ไม่ลบถาวรแล้ว) · ไม่ใส่ = ใบที่ใช้อยู่
  router.get('/quotes', async (req, res, next) => {
    try {
      const rows = await quoteList(req.profile.id, 200, undefined, { archived: req.query.archived === '1' });
      res.json({ quotes: rows.map(quoteView) });
    } catch (err) {
      next(err);
    }
  });

  // เพิ่ม/แก้รายการในใบเดิม (ลิงก์เดิมใช้ต่อ) — เจ้าของเท่านั้น
  router.patch('/quotes/:id', async (req, res, next) => {
    try {
      const q = await quoteEdit(req.profile.id, req.params.id, req.body || {});
      if (!q) return res.status(404).json({ error: 'not_found' });
      res.json({ quote: quoteView(q) });
    } catch (err) {
      if (err?.code === 'no_items') {
        return res.status(400).json({ error: 'no_items', message: 'ใส่รายละเอียดงานอย่างน้อย 1 รายการก่อนนะคะ' });
      }
      next(err);
    }
  });

  // เคลียร์/จ่ายกันแล้ว ({settled:false} = ยกเลิก) — ใบที่เคลียร์แล้วไม่นับเป็นยอดคงเหลือ
  router.post('/quotes/:id/settle', async (req, res, next) => {
    try {
      const q = await quoteSettle(req.profile.id, req.params.id, req.body?.settled !== false);
      if (!q) return res.status(404).json({ error: 'not_found' });
      res.json({ quote: quoteView(q) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/quotes/:id/restore', async (req, res, next) => {
    try {
      const ok = await quoteRestore(req.profile.id, req.params.id);
      if (!ok) return res.status(404).json({ error: 'not_found' });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/quotes/:id', async (req, res, next) => {
    try {
      const gone = await quoteDrop(req.profile.id, req.params.id);
      if (!gone) return res.status(404).json({ error: 'not_found' });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  /* ── ใบเสนอราคา "รอจัดทำ" ของหน้า จด+คิดราคา (ร้านขอ 4 ธ.ค. 69) ──
   * เจ้าของเท่านั้น (ไม่อยู่ใน MEMBER_API — สมาชิกทีมโดนด่าน 403 เอง)
   * ใบยังไม่ใช่งาน เงินยังไม่เข้าระบบ — payload เป็นของหน้าเก็บเอง ที่นี่ไม่อ่านไส้ใน */
  const pquoteRow = (q) => ({
    id: q.id,
    customerName: q.customer_name,
    jobName: q.job_name,
    total: q.total == null ? null : Number(q.total),
    updatedAt: q.updated_at,
  });

  router.get('/pquotes', async (req, res, next) => {
    try {
      const rows = await pqList(req.profile.id);
      res.json({ quotes: rows.map(pquoteRow) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/pquotes/:id', async (req, res, next) => {
    try {
      const q = await pqGet(req.profile.id, req.params.id);
      if (!q) return res.status(404).json({ error: 'not_found' });
      res.json({ quote: { ...pquoteRow(q), payload: q.payload } });
    } catch (err) {
      next(err);
    }
  });

  router.post('/pquotes', async (req, res, next) => {
    try {
      const fields = sanitizePriceQuote(req.body);
      if (!fields) return res.status(400).json({ error: 'invalid', message: 'ใบเสนอราคาไม่ครบหรือใหญ่เกินไปค่ะ' });
      const q = await pqCreate(req.profile.id, fields);
      logger.info('api.pquote_created', { user: maskUserId(req.profile.line_user_id), id: q.id });
      res.json({ quote: pquoteRow(q) });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/pquotes/:id', async (req, res, next) => {
    try {
      const fields = sanitizePriceQuote(req.body);
      if (!fields) return res.status(400).json({ error: 'invalid', message: 'ใบเสนอราคาไม่ครบหรือใหญ่เกินไปค่ะ' });
      const q = await pqUpdate(req.profile.id, req.params.id, fields);
      if (!q) return res.status(404).json({ error: 'not_found' });
      res.json({ quote: pquoteRow(q) });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/pquotes/:id', async (req, res, next) => {
    try {
      const gone = await pqDrop(req.profile.id, req.params.id);
      if (!gone) return res.status(404).json({ error: 'not_found' });
      logger.info('api.pquote_deleted', { user: maskUserId(req.profile.line_user_id), id: req.params.id });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  /* ใบเสนอราคาที่ออกให้ลูกค้า (24 ธ.ค. 69) — เจ้าของร้านเท่านั้น (ไม่อยู่ใน MEMBER_API)
   * เซิร์ฟเวอร์คิดยอดเอง · ต้นทุน/กำไรเก็บแยก ไม่ไปหน้าลูกค้า (ดู offerService) */
  const offers = {
    list: deps.listOffers || listOffers,
    get: deps.getOffer || getOffer,
    create: deps.createOffer || createOffer,
    update: deps.updateOffer || updateOffer,
    drop: deps.deleteOffer || deleteOffer,
  };
  const offerFull = (o) => ({
    ...offerRow(o),
    shopContact: o.shop_contact || null,
    validDays: o.valid_days,
    discount: Number(o.discount) || 0,
    note: o.note || null,
    items: o.items || [],
    cost: o.cost || null,
  });

  router.get('/offers', async (req, res, next) => {
    try {
      res.json({ offers: (await offers.list(req.profile.id)).map(offerRow) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/offers/:id', async (req, res, next) => {
    try {
      const o = await offers.get(req.profile.id, req.params.id);
      if (!o) return res.status(404).json({ error: 'not_found' });
      res.json({ offer: offerFull(o) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/offers', async (req, res, next) => {
    try {
      const out = sanitizeOffer(req.body);
      if (out.error) return res.status(400).json({ error: 'invalid', message: out.error });
      const o = await offers.create(req.profile.id, out.fields);
      logger.info('api.offer_created', { user: maskUserId(req.profile.line_user_id), id: o.id });
      res.json({ offer: offerFull(o) });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/offers/:id', async (req, res, next) => {
    try {
      const out = sanitizeOffer(req.body);
      if (out.error) return res.status(400).json({ error: 'invalid', message: out.error });
      const o = await offers.update(req.profile.id, req.params.id, out.fields);
      if (!o) return res.status(404).json({ error: 'not_found' });
      res.json({ offer: offerFull(o) });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/offers/:id', async (req, res, next) => {
    try {
      if (!(await offers.drop(req.profile.id, req.params.id))) return res.status(404).json({ error: 'not_found' });
      logger.info('api.offer_deleted', { user: maskUserId(req.profile.line_user_id), id: req.params.id });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', async (req, res, next) => {
    try {
      const dash = await getDashboard(req.profile.id, { recentLimit: 5, includePending: true });
      res.json({
        profile: { id: req.profile.id, displayName: req.profile.display_name, pictureUrl: req.profile.picture_url },
        ...dash,
      });
    } catch (err) {
      next(err);
    }
  });

  // The shop's own details, for the receipt letterhead.
  router.get('/shop', async (req, res, next) => {
    try {
      const shop = await getShopProfile(req.profile.id);
      res.json({ shop, logoUrl: await shopLogoUrl(shop) });
    } catch (err) {
      next(err);
    }
  });

  // โลโก้ร้าน (ร้านใส่เอง) — รูป JPG/PNG ผ่าน data URL เหมือนรูปแนบ · เจ้าของร้านเท่านั้น
  router.post('/shop/logo', async (req, res, next) => {
    try {
      const file = decodeDataUrl(req.body?.image);
      if (file.error) return res.status(400).json({ error: 'invalid', message: file.error });
      await setShopLogo(req.profile.id, file);
      const shop = await getShopProfile(req.profile.id);
      res.status(201).json({ shop, logoUrl: await shopLogoUrl(shop) });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/shop/logo', async (req, res, next) => {
    try {
      await removeShopLogo(req.profile.id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/shop', async (req, res, next) => {
    try {
      const patch = {};
      for (const f of SHOP_FIELDS) {
        if (f in (req.body || {})) patch[f] = req.body[f];
      }
      res.json({ shop: await saveShopProfile(req.profile.id, patch) });
    } catch (err) {
      next(err);
    }
  });

  /* ตั้งค่าการทักถามงานตามเวลา
   *
   * ไม่มีแถว = ยังไม่เคยเปิด ฟีเจอร์นี้ต้องเปิดเองก่อนเสมอ การส่งข้อความหาคน
   * ที่ไม่ได้ขอ ผิดครั้งเดียวก็กลายเป็นแอปกวนใจไปแล้ว หน้าเว็บจึงได้ค่าเริ่มต้น
   * ไปแสดง แต่ enabled เป็น false จนกว่าจะกดเปิด
   */
  router.get('/checkin', async (req, res, next) => {
    try {
      const row = await readCheckin(req.profile.id);
      res.json({ checkin: { ...normalizeSettings(row || {}), enabled: Boolean(row?.enabled) }, configured: Boolean(row) });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/checkin', async (req, res, next) => {
    try {
      const body = req.body || {};
      const patch = {};

      if ('enabled' in body) patch.enabled = Boolean(body.enabled);
      if ('displayName' in body) patch.display_name = String(body.displayName || '').slice(0, 80) || null;
      if ('message' in body) patch.preferred_message = String(body.message || '').slice(0, 300) || null;
      if ('timezone' in body) patch.timezone = String(body.timezone || DEFAULT_TZ).slice(0, 64);
      if ('skipHolidays' in body) patch.skip_holidays = Boolean(body.skipHolidays);

      // เวลาที่อ่านไม่ออกทิ้งไปเงียบ ๆ ไม่ได้ — ร้านตั้งเวลาไว้แล้วมันหายคือ
      // ร้านคิดว่าตั้งแล้ว แต่ม่วงไม่เคยมา
      if ('times' in body) {
        const raw = Array.isArray(body.times) ? body.times : [];
        const bad = raw.filter((t) => toMinutes(t) === null);
        if (bad.length) return res.status(400).json({ error: 'bad_time', message: `เวลาไม่ถูกต้อง: ${bad.join(', ')}` });
        if (!raw.length) return res.status(400).json({ error: 'no_time', message: 'ต้องมีเวลาอย่างน้อยหนึ่งช่วงค่ะ' });
        patch.reminder_times = [...new Set(raw.map((t) => toHHMM(toMinutes(t))))].sort();
      }

      if ('days' in body) {
        const days = (Array.isArray(body.days) ? body.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
        if (!days.length) return res.status(400).json({ error: 'no_day', message: 'ต้องเลือกอย่างน้อยหนึ่งวันค่ะ' });
        patch.active_days = [...new Set(days)].sort();
      }

      const saved = await writeCheckin(req.profile.id, req.profile.line_user_id, patch);
      res.json({ checkin: { ...normalizeSettings(saved || {}), enabled: Boolean(saved?.enabled) }, configured: true });
    } catch (err) {
      next(err);
    }
  });

  // Report for a period, with the same category split the dashboard uses.
  router.get('/report', async (req, res, next) => {
    try {
      const period = ['daily', 'weekly', 'monthly'].includes(req.query.period) ? req.query.period : 'daily';
      const { rows, range } = await getJobsInPeriod(req.profile.id, period);
      const active = (rows || []).filter((j) => j.status !== 'cancelled');
      res.json({ ...buildReport(rows || [], range), categories: breakdownByCategory(active) });
    } catch (err) {
      next(err);
    }
  });

  // The draft sitting on the preview card in the chat, so ✏️ แก้ไข can open
  // the form with it already filled in.
  //
  // Before this, ✏️ threw the draft away and asked for the whole note again —
  // which on a seven-line order for a school is a punishing answer to "the
  // fourth line is wrong". It lives in user_states already; this just hands it
  // to the browser.
  router.get('/draft', async (req, res, next) => {
    try {
      const state = await readState(req.profile.id);
      const draft = state?.state === STATES.CONFIRMING_JOB ? state?.context?.draft : null;
      res.json({ draft: draft || null });
    } catch (err) {
      next(err);
    }
  });

  /* พิมพ์ทีเดียว แล้วให้ม่วงกรอกตารางให้
   *
   * ร้านบอกว่า "ขอแบบกระชับ ตารางไม่เยอะ ไม่พิมพ์หลายรอบ" — ฟอร์มจดงานมีสิบช่อง
   * ต่อหนึ่งรายการ (ชื่อ · รายละเอียด · กว้าง · ยาว · จำนวน · หน่วย · วิธีคิด ·
   * เรต · ราคาต่อชิ้น · ยอดรวม) ซึ่งร้านต้องไล่กรอกเองทุกช่อง ทั้งที่พิมพ์
   * ประโยคเดียวในแชตแล้วม่วงอ่านออกมาตั้งนานแล้ว
   *
   * ตรงนี้คือตัวอ่านเดียวกับในแชตเป๊ะ ๆ ไม่ใช่ของใหม่ที่ต้องมาไล่แก้อีกชุด —
   * พิมพ์แบบไหนในแชตได้ ก็พิมพ์แบบนั้นในฟอร์มได้
   *
   * ไม่แตะฐานข้อมูลเลย อ่านอย่างเดียวแล้วคืนร่างให้ฟอร์มเอาไปกรอกช่อง ร้านยัง
   * ตรวจและแก้ได้ก่อนกดบันทึกเหมือนเดิม
   */
  router.post('/parse', async (req, res, next) => {
    try {
      const text = String(req.body?.text || '').trim();
      if (!text) return res.status(400).json({ error: 'invalid', message: 'ยังไม่ได้พิมพ์อะไรมาค่ะ' });

      /* หลายงานหลายลูกค้าในข้อความเดียว ก็ยังเป็นฟอร์มใบเดียว
       *
       * ฟอร์มนี้กรอกได้ทีละงาน จึงเอางานแรกมาให้ แล้วบอกไปว่ายังมีอีกกี่งาน
       * เพื่อให้ฟอร์มเตือนได้ ดีกว่ากลืนงานที่เหลือหายไปเงียบ ๆ
       */
      const dump = looksLikeDump(text) ? splitDump(text) : null;
      const first = dump?.jobs?.[0];
      const parsed = first
        ? {
            jobName: first.jobName,
            customerName: first.customerName,
            items: first.items,
            subtotal: first.subtotal,
            discount: first.discount,
            total: first.total,
            paidAmount: first.paidAmount,
          }
        : parseNaturalJob(text);

      const draft = makeDraft({
        ...parsed,
        jobDate: todayISO(),
        dueDate: extractDueDate(text).date || null,
      });

      res.json({ draft, more: dump ? Math.max(0, (dump.jobs?.length || 0) - 1) : 0 });
    } catch (err) {
      next(err);
    }
  });

  // Saved from the form, so the card in the chat is answered — leaving the
  // state set would have the next message parsed as a correction to a job that
  // is already in the database.
  router.delete('/draft', async (req, res, next) => {
    try {
      await dropState(req.profile.id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // The receipt for one job, made on the spot if it has none.
  //
  // A receipt belongs to a bill, and until now a bill could only be raised
  // from the chat — so the edit screen, which is where the shop is when they
  // finish a job, had no way to print one. This is that button's endpoint: it
  // reuses the bill the job already has rather than raising a second one for
  // work that has been billed.
  router.post('/jobs/:id/receipt', async (req, res, next) => {
    try {
      const job = await findJob(req.profile.id, req.params.id);
      if (!job) return res.status(404).json({ error: 'not_found' });

      // [4 ธ.ค. 69] ใบเดิมที่ใช้ซ้ำ: ดึงยอดบิลให้ตรงกับงานก่อนเสมอ — เงินงานอาจ
      // ขยับไปแล้วหลังออกบิล (จ่ายผ่านตาราง/โมดัล) และนี่คือจังหวะที่ร้านกำลังจะเห็นเลข
      if (job.bill_id) await syncBillQuiet(req.profile.id, job.bill_id, 'receipt');
      const bill = job.bill_id
        ? await readBill(req.profile.id, job.bill_id)
        : await openBill(req.profile.id, [job.id], { customerName: job.customer_name ?? null });
      if (!bill) return res.status(409).json({ error: 'bill_failed', message: 'ออกใบเสร็จไม่สำเร็จค่ะ' });

      const url = receiptUrl(bill);
      if (!url) return res.status(503).json({ error: 'no_public_url', message: 'ยังไม่ได้ตั้งค่าที่อยู่เว็บของร้านค่ะ' });

      logger.info('api.receipt_opened', { user: maskUserId(req.profile.line_user_id), billId: bill.id });
      // url คือใบของลูกค้า ส่งต่อได้เลย ส่วน shopUrl คือใบเดียวกันที่เปิดโหมดร้าน
      // เห็นราคาที่คิดได้จริงก่อนปัดด้วย — ร้านผ่าน LINE login มาแล้วถึงได้ตัวนี้
      res.json({
        url,
        shopUrl: withShopKey(url, bill.share_token),
        billNumber: bill.bill_number || null,
        reused: Boolean(job.bill_id),
      });
    } catch (err) {
      next(err);
    }
  });

  /* รูปในงาน (หน้าแก้ไขงาน) — ไฟล์งานที่ลูกค้าส่ง สลิป และภาพจำลองป้ายที่บันทึกจากแอปจำลองป้าย
   * ลิงก์รูปเป็นลิงก์ลายเซ็น (bucket ส่วนตัว) · ตรวจก่อนว่างานเป็นของคนที่ล็อกอิน
   */
  router.get('/jobs/:id/images', async (req, res, next) => {
    try {
      const job = await findJob(req.profile.id, req.params.id);
      if (!job) return res.status(404).json({ error: 'not_found' });
      const rows = await imagesOf(job.id);
      const images = [];
      for (const a of rows) {
        const url = await signImage(a.file_url);
        if (url) images.push({ id: a.id, url, at: a.created_at || null, hidden: Boolean(a.hide_from_customer) });
      }
      res.json({ images });
    } catch (err) {
      next(err);
    }
  });

  /* แนบรูปเข้างานที่มีอยู่แล้ว จากหน้าเว็บ (ร้านถาม 8 ธ.ค. 69 "ฉันสามารถแนบไฟล์
   * ด้วยได้ไหมว่างานชิ้นนั้นหน้าตาเป็นยังไง") — รูปเดินท่อเดียวกับรูปที่ส่งตอนจด
   * (data URL → decodeDataUrl → saveAttachment ที่เก็บเดิม) ตอบลิงก์ลายเซ็นกลับ
   * ให้หน้าเว็บโชว์ได้ทันที · สมาชิกทีมแนบได้ (อยู่ในงานจดตาม teamGate) */
  router.post('/jobs/:id/attachments', async (req, res, next) => {
    try {
      const job = await findJob(req.profile.id, req.params.id);
      if (!job) return res.status(404).json({ error: 'not_found' });
      const file = decodeDataUrl(req.body?.image);
      if (file.error) return res.status(400).json({ error: 'invalid', message: file.error });
      const row = await attach(req.profile.id, job, { messageId: null, buffer: file.buffer, fileType: file.fileType });
      const url = await signImage(row.file_url);
      logger.info('api.attachment_added', { user: maskUserId(req.profile.line_user_id), jobId: job.id });
      res.status(201).json({ image: { id: row.id, url, at: row.created_at || null, hidden: false } });
    } catch (err) {
      next(err);
    }
  });

  /* สแกนหน้าสมุดจดงานที่เขียนมือ → ร่างรายการ (ร้านขอ 24 ธ.ค. 69) — เจ้าของร้านเท่านั้น
   * (ไม่อยู่ใน MEMBER_API) · อ่านแล้ว "ไม่บันทึกอะไรเลย" คืนแค่ร่างให้หน้าเว็บโชว์ให้ตรวจ
   * ค่า AI ลงบัญชีค่าใช้จ่ายเดิม (recordAiUsage kind vision) */
  router.post('/notebook/scan', async (req, res, next) => {
    try {
      const reader = deps.readNotebookPage || readNotebookPage;
      if (!deps.readNotebookPage && !visionEnabled()) {
        return res.status(503).json({ error: 'vision_off', message: 'ยังไม่ได้เปิดตัวอ่านรูป (ต้องใส่กุญแจ AI ใน Render ก่อนค่ะ)' });
      }
      const file = decodeDataUrl(req.body?.image);
      if (file.error) return res.status(400).json({ error: 'invalid', message: file.error });
      const out = await reader(file.buffer, file.fileType, {
        onUsage: (u) => (deps.recordAiUsage || recordAiUsage)(req.profile.id, { kind: 'vision', ...u }),
      });
      if (out.error) {
        const msg = {
          unsupported: 'อ่านได้เฉพาะรูป JPG หรือ PNG ค่ะ',
          too_big: 'รูปใหญ่เกินไป ลองถ่ายใหม่ให้เล็กลงนิดนึงนะคะ',
          unavailable: 'ตัวอ่านรูปยังไม่ตอบ ลองใหม่อีกครั้งนะคะ',
          unreadable: 'อ่านรูปนี้ไม่สำเร็จ ลองถ่ายใหม่ให้ตรงและสว่างขึ้นนะคะ',
        }[out.error] || 'อ่านรูปไม่สำเร็จค่ะ';
        return res.status(422).json({ error: out.error, message: msg });
      }
      logger.info('api.notebook_scanned', { user: maskUserId(req.profile.line_user_id), rows: out.page.rows.length });
      res.json({ page: out.page });
    } catch (err) {
      next(err);
    }
  });

  /* แสดง/ซ่อนรูปในใบของลูกค้า (24 ธ.ค. 69: "มีปุ่มแสดงและไม่แสดง บางคนเราไม่ได้อยากให้เห็น")
   * body {hidden: true|false} — เจ้าของร้านเท่านั้น (PATCH เส้นนี้ไม่อยู่ใน MEMBER_API โดยตั้งใจ) */
  router.patch('/jobs/:id/attachments/:attId', async (req, res, next) => {
    try {
      if (typeof req.body?.hidden !== 'boolean') return res.status(400).json({ error: 'invalid' });
      const job = await findJob(req.profile.id, req.params.id);
      if (!job) return res.status(404).json({ error: 'not_found' });
      const done = await (deps.setImageHidden || setImageHidden)(job.id, req.params.attId, req.body.hidden);
      if (!done) return res.status(404).json({ error: 'not_found' });
      logger.info('api.attachment_visibility', { user: maskUserId(req.profile.line_user_id), jobId: job.id, hidden: req.body.hidden });
      res.json({ ok: true, hidden: req.body.hidden });
    } catch (err) {
      next(err);
    }
  });

  // ลบรูปที่แนบพลาด — เจ้าของร้านเท่านั้น (เส้นนี้ไม่อยู่ใน MEMBER_API โดยตั้งใจ)
  router.delete('/jobs/:id/attachments/:attId', async (req, res, next) => {
    try {
      const job = await findJob(req.profile.id, req.params.id);
      if (!job) return res.status(404).json({ error: 'not_found' });
      const gone = await (deps.deleteAttachment || deleteAttachment)(job.id, req.params.attId);
      if (!gone) return res.status(404).json({ error: 'not_found' });
      logger.info('api.attachment_removed', { user: maskUserId(req.profile.line_user_id), jobId: job.id });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  /* ปุ่ม "ทำภาพ 3 มิติ" บนงาน → ตั๋วเปิดแอปจำลองป้ายของงานนี้งานเดียว (อายุ 3 วัน)
   *
   * แอปจำลองป้ายใช้ตั๋วเติมชื่อลูกค้า ขนาด รูปที่แนบให้เอง แล้วบันทึกภาพจำลอง (+ ลิงก์ 3 มิติ) กลับเข้างานนี้
   * ตอบเป็น path (/sign/?job=…) ให้หน้าเว็บต่อกับโดเมนที่เปิดอยู่เอง
   */
  router.post('/jobs/:id/mockup', async (req, res, next) => {
    try {
      const job = await findJob(req.profile.id, req.params.id);
      if (!job) return res.status(404).json({ error: 'not_found' });
      const ticket = mintTicket(req.profile.id, job.id);
      if (!ticket) return res.status(503).json({ error: 'no_secret', message: 'ยังไม่ได้ตั้งค่ากุญแจของเซิร์ฟเวอร์ค่ะ' });
      logger.info('api.mockup_opened', { user: maskUserId(req.profile.line_user_id), jobId: job.id });
      res.json({ url: '/sign/?job=' + ticket });
    } catch (err) {
      next(err);
    }
  });

  /* หมวดงานของร้าน — อ่านทั้งชุด (รวมที่ซ่อน) และบันทึกทั้งชุดจากหน้าแก้ไข
   *
   * ร้านขอ "แก้ไขหมวดงานเองได้ เพราะมันจะมีเพิ่มเติม" หน้าเว็บทุกหน้าที่โชว์หมวดอ่านจากที่นี่
   * หลังล็อกอิน (ส่วน /config เป็นชุดตั้งต้นสำหรับก่อนล็อกอิน)
   *
   * ready=false = ตารางยังไม่ได้สร้าง (ไมเกรชัน 019) หน้าแก้ไขบอกร้านให้รัน
   */
  /* รายชื่อลูกค้าที่เคยจด — ให้ฟอร์มเสนอชื่อเต็มตอนพิมพ์ จะได้ไม่ต้องพิมพ์ทั้งชื่อ
   * และสะกดเหมือนทุกใบ สมุดลูกค้าจึงรวมเจ้าถูก
   */
  router.get('/customers', async (req, res, next) => {
    try {
      res.json({ customers: await customersOf(req.profile.id) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/categories', async (req, res, next) => {
    try {
      const got = await readCategories(req.profile.id);
      // pricing = ตัวจับคำหน่วยราคา (รวมหมวด/คำที่ร้านตั้งเอง) ให้ฟอร์มจดใช้หลังล็อกอิน
      res.json({ ...editorModel(got?.config), pricing: buildTaxonomy(got?.config).pricingEntries, ready: Boolean(got) });
    } catch (err) {
      next(err);
    }
  });

  router.put('/categories', async (req, res, next) => {
    try {
      const out = await updateCategories(req.profile.id, req.body, deps);
      if (!out.ok) {
        return res.status(out.status).json({
          error: out.status === 503 ? 'not_ready' : out.status === 409 ? 'in_use' : 'invalid',
          message: out.message,
        });
      }
      // ส่ง pricing กลับด้วย — ฟอร์มจดที่เปิดอยู่จะได้ปรับช่องเงินตามที่เพิ่งบันทึกทันที
      res.json({ ...editorModel(out.config), pricing: buildTaxonomy(out.config).pricingEntries, ready: true });
    } catch (err) {
      next(err);
    }
  });

  /* สมุดลูกค้า — งานย้อนหลัง แยกเก็บทีละเจ้า
   *
   * หน่วยงานเป็นบัญชีรายเจ้า (รร.สบกอนสั่งอะไรไปบ้าง ค้างเท่าไหร่) ส่วนงาน
   * หน้าร้านรวมเป็นงานทั่วไปแล้วแยกตามหมวดงาน เพราะจ่ายจบไปตั้งแต่หน้าร้าน
   * ชื่อคนจึงไม่ใช่สิ่งที่ร้านใช้ค้น
   */
  router.get('/book', async (req, res, next) => {
    try {
      const [jobs, orgs] = await Promise.all([bookJobs(req.profile.id), orgsOf(req.profile.id)]);
      res.json(buildBook(jobs, orgs));
    } catch (err) {
      next(err);
    }
  });

  /* บัญชีของเจ้าเดียว — งานทุกใบ แยกตามหมวดงาน
   *
   * คีย์มาทาง query ไม่ใช่ส่วนของ path เพราะชื่อเจ้าเป็นภาษาไทยและมีจุด ซึ่ง
   * เป็นสิ่งที่ path segment ทำหล่นได้ง่ายกว่า
   */
  router.get('/book/account', async (req, res, next) => {
    try {
      const key = String(req.query.key || '').trim();
      if (!key) return res.status(400).json({ error: 'invalid', message: 'ต้องบอกว่าเป็นบัญชีของใคร' });

      const [jobs, orgs] = await Promise.all([bookJobs(req.profile.id), orgsOf(req.profile.id)]);
      const account = buildAccount(jobs, key, orgs);
      if (!account) return res.status(404).json({ error: 'not_found' });
      res.json({ account });
    } catch (err) {
      next(err);
    }
  });

  /* ผูกลูกค้ากับหน่วยงาน — "ครูแนน" เป็นของ "โรงเรียนพระธาตุพิทยาคม"
   *
   * orgName ว่าง = เลิกผูก งานเก่าทุกใบของลูกค้าคนนี้ย้ายเข้าบัญชีหน่วยงานทันที
   * เพราะผูกที่ชื่อ ไม่ได้แก้ทีละใบ
   */
  router.post('/book/org', async (req, res, next) => {
    try {
      const customerName = String(req.body?.customerName ?? '').trim();
      const orgName = String(req.body?.orgName ?? '').trim();
      if (!customerName || customerName.length > 200 || orgName.length > 200) {
        return res.status(400).json({ error: 'invalid', message: 'ต้องใส่ชื่อลูกค้า และชื่อหน่วยงานไม่เกิน 200 ตัวอักษรค่ะ' });
      }
      const out = await saveOrg(req.profile.id, { customerName, orgName });
      if (!out?.ok) return res.status(400).json({ error: 'invalid', message: out?.message || 'บันทึกไม่สำเร็จค่ะ' });
      res.json(out);
    } catch (err) {
      if (/customer_orgs/.test(String(err?.message))) {
        return res.status(503).json({ error: 'migration', message: 'ต้องรันไมเกรชัน 018_customer_orgs.sql ใน Supabase ก่อนค่ะ' });
      }
      next(err);
    }
  });

  /* ออกใบจากงานที่ติ๊กเลือกไว้
   *
   *   mode = merge  งานที่เลือกรวมเป็นใบเดียว — วางบิลโรงเรียนทีเดียวจบ
   *   mode = split  งานละใบ — ใครจ่ายใบไหนก็ตัดใบนั้น
   *
   * createBill อ่านงานใหม่ทุกใบภายใต้เจ้าของคนนี้ และรับเฉพาะใบที่ยังไม่มีบิล
   * งานของคนอื่นหรือใบที่เพิ่งถูกออกบิลไปจึงหลุดเข้ามาไม่ได้
   */
  router.post('/bills', async (req, res, next) => {
    try {
      const ids = [...new Set((Array.isArray(req.body?.jobIds) ? req.body.jobIds : []).map(String).filter(Boolean))];
      if (!ids.length) return res.status(400).json({ error: 'invalid', message: 'ยังไม่ได้เลือกงานค่ะ' });
      if (ids.length > MAX_BILL_JOBS) {
        return res.status(400).json({ error: 'invalid', message: `เลือกได้ครั้งละไม่เกิน ${MAX_BILL_JOBS} งานค่ะ` });
      }

      const split = req.body?.mode === 'split';
      const customerName = typeof req.body?.customerName === 'string' ? req.body.customerName : undefined;
      const opts = customerName === undefined ? {} : { customerName: customerName || null };

      const made = [];
      for (const group of split ? ids.map((id) => [id]) : [ids]) {
        const bill = await openBill(req.profile.id, group, opts);
        if (bill) made.push(bill);
      }

      /* ไม่ได้สักใบ = งานที่เลือกถูกออกบิลไปแล้ว หรือถูกยกเลิกไปแล้ว
       * ซึ่งไม่ใช่ความผิดพลาดของระบบ แต่เป็นเรื่องที่ร้านต้องรู้ว่าเกิดอะไรขึ้น
       */
      if (!made.length) {
        return res.status(409).json({ error: 'nothing_billed', message: 'งานที่เลือกออกใบไปแล้วค่ะ' });
      }

      logger.info('api.bills_created', {
        user: maskUserId(req.profile.line_user_id),
        mode: split ? 'split' : 'merge',
        bills: made.length,
        jobs: made.reduce((n, b) => n + (b.jobs?.length || 0), 0),
      });

      res.status(201).json({
        bills: made.map((bill) => ({
          id: bill.id,
          billNumber: bill.bill_number || null,
          customerName: bill.customer_name || null,
          total: bill.total,
          jobCount: bill.jobs?.length || 0,
          url: receiptUrl(bill) || null,
        })),
        // เลือกมา 4 ใบ ได้บิล 3 ใบ = มีใบนึงถูกออกไปก่อนหน้าแล้ว บอกไว้ให้เห็น
        requested: ids.length,
        billed: made.reduce((n, b) => n + (b.jobs?.length || 0), 0),
      });
    } catch (err) {
      next(err);
    }
  });

  /* ใบลงบัญชีประจำวัน — เงินที่รับมาจริงทั้งวัน แยกเงินสดกับเงินโอน
   *
   * คนละใบกับใบเสร็จ: ใบเสร็จเป็นของลูกค้าทีละเจ้า ใบนี้เป็นของคนทำบัญชี
   */
  /* หน้าขายหน้าร้าน (POS) — เมนูของที่ขายบ่อย อ่านจากบรรทัดงานที่เคยจดจริง
   * กับ QR รับเงินของร้านไว้โชว์ให้ลูกค้าสแกนตรงเคาน์เตอร์ */
  router.get('/pos/items', async (req, res, next) => {
    try {
      res.json({ items: await getFrequentItems(req.profile.id) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/shop/qr', async (req, res, next) => {
    try {
      res.json({ url: await defaultQrUrl(req.profile.id) });
    } catch (err) {
      next(err);
    }
  });

  /* สมุดเขียนมือ — หน้ากระดาษที่เขียนด้วยนิ้ว/ปากกา เก็บเป็นรูปทีละหน้า
   * รูปเข้าทางเดียวกับรูปแนบงาน (data URL → decodeDataUrl → ที่เก็บไฟล์เดิม)
   * ตารางยังไม่ได้รัน migration 024 = บอกตรง ๆ (503) ไม่ใช่เงียบหรือล่ม */
  router.get('/notes', async (req, res, next) => {
    try {
      const got = await listHandNotes(req.profile.id);
      if (!got.ok) return res.status(got.status).json({ error: 'not_ready', message: got.message });
      res.json({ notes: got.notes });
    } catch (err) {
      next(err);
    }
  });

  router.post('/notes', async (req, res, next) => {
    try {
      const decoded = decodeDataUrl(req.body?.image);
      if (decoded.error) return res.status(400).json({ error: 'invalid', message: decoded.error });
      const got = await saveHandNote(req.profile.id, decoded);
      if (!got.ok) return res.status(got.status).json({ error: 'not_ready', message: got.message });
      res.status(201).json({ note: got.note });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/notes/:id', async (req, res, next) => {
    try {
      const got = await deleteHandNote(req.profile.id, req.params.id);
      if (!got.ok) {
        return res
          .status(got.status)
          .json({ error: got.status === 404 ? 'not_found' : 'not_ready', message: got.message });
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/ledger', async (req, res, next) => {
    try {
      const wanted = String(req.query.date || '').trim();
      const date = /^\d{4}-\d{2}-\d{2}$/.test(wanted) ? wanted : todayISO();
      // รายจ่ายของวันเดียวกัน — อ่านพังได้ลิสต์ว่าง ใบลงบัญชียังออกได้
      const expenses = await expensesOf(req.profile.id, { date });
      res.json(buildLedger(await bookJobs(req.profile.id), date, '+07:00', { expenses }));
    } catch (err) {
      next(err);
    }
  });

  /* ยอดต่อสัปดาห์ แยกตามหมวดงาน — ร้านถาม "เราได้กี่บาทต่อสัปดาห์"
   * กติกาเงินชุดเดียวกับใบลงบัญชี (รับครบ นับตามวันเงินเข้ามือ) กวาด 7 วัน
   * start ไม่ส่งมา = วันจันทร์ของสัปดาห์นี้ตามเวลาไทย */
  router.get('/report/week', async (req, res, next) => {
    try {
      const wanted = String(req.query.start || '').trim();
      const start = /^\d{4}-\d{2}-\d{2}$/.test(wanted) ? mondayISO(wanted) : mondayISO(todayISO());
      res.json(buildWeekByGroup(await bookJobs(req.profile.id), start, '+07:00'));
    } catch (err) {
      next(err);
    }
  });

  /* ยอดต่อเดือน แยกตามหมวดงาน — ?month=YYYY-MM (ไม่ส่ง = เดือนนี้ตามเวลาไทย) */
  router.get('/report/month', async (req, res, next) => {
    try {
      const wanted = String(req.query.month || '').trim();
      const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(wanted) ? wanted : todayISO().slice(0, 7);
      res.json(buildMonthByGroup(await bookJobs(req.profile.id, 2000), month, '+07:00'));
    } catch (err) {
      next(err);
    }
  });

  router.get('/jobs', async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);

      // ?category=sign — every job of one kind, which is what the หมวดงาน
      // button opens. Only a category that exists: an unknown id would come
      // back as an empty list that looks like "you have never done this",
      // rather than "there is no such thing".
      const wanted = String(req.query.category || '').trim();
      if (wanted) {
        const group = findGroup(wanted, req.profile.id);
        if (!group) return res.status(400).json({ error: 'unknown_category' });
        const jobs = await getJobsByCategory(req.profile.id, group.id, 60);
        return res.json({ jobs, category: { id: group.id, label: group.label, icon: group.icon } });
      }

      // queue = งานที่ยังอยู่ในมือ เรียงตามวันนัดรับ · pending = ยังไม่ได้เงิน
      // · recent = ที่จดล่าสุด
      const scope = ['pending', 'queue'].includes(req.query.scope) ? req.query.scope : 'recent';
      const jobs =
        scope === 'pending'
          ? await getPendingJobs(req.profile.id)
          : scope === 'queue'
            ? await queueJobs(req.profile.id, limit)
            : await getRecentJobs(req.profile.id, limit);
      res.json({ jobs });
    } catch (err) {
      next(err);
    }
  });

  // Create a job from the LIFF form. The browser sends the rows; the money is
  // added up here, so a tampered or simply stale total can't be saved.
  router.post('/jobs', async (req, res, next) => {
    try {
      const { image, images, ...body } = req.body || {};
      const check = safe(jobCreateSchema, body);
      if (!check.ok) return res.status(400).json({ error: 'invalid', message: check.error });

      // Decode before saving: a job with an unusable attachment should fail
      // as a whole, not leave a saved job the photo never reached.
      const sent = [...(Array.isArray(images) ? images : []), image].filter(Boolean).slice(0, MAX_IMAGES);
      const files = [];
      for (const one of sent) {
        const file = decodeDataUrl(one);
        if (file.error) return res.status(400).json({ error: 'invalid', message: file.error });
        files.push(file);
      }

      const draft = check.data;

      // กันบันทึกซ้ำ: ส่งรหัสเดิมมาอีกครั้ง = ได้งานเดิมกลับไป ไม่สร้างใบที่สอง
      const orderFields = orderFieldsOf(draft);
      if (orderFields.client_ref) {
        const same = await findRef(req.profile.id, orderFields.client_ref);
        if (same) {
          const existing = await findJob(req.profile.id, same.id);
          return res.status(200).json({ job: existing, attached: 0, attachmentsFailed: 0, duplicate: true });
        }
      }
      const items = draft.items.map((it) => ({
        ...it,
        total: round2(it.total ?? Number(it.unit_price) * Number(it.quantity)),
      }));
      // subtotal คือราคาที่คิดได้จากรายการ — เซิร์ฟเวอร์บวกเอง ไม่เชื่อเบราว์เซอร์
      // total คือราคาที่ร้านเก็บลูกค้า ซึ่งเป็นสิทธิ์ของร้านที่จะตั้ง (ปัดขึ้นเป็น
      // เลขกลม ๆ หรือลดให้) ส่วนต่างไปอยู่ที่ discount ติดลบได้ = ปัดขึ้น
      const rowsSum = round2(items.reduce((sum, it) => sum + (Number(it.total) || 0), 0));
      // ปกติราคาที่คิดได้คือผลบวกของรายการ แต่ร้านพิมพ์ทับได้ — เป็นตัวเลขของ
      // ร้านล้วน ๆ ไม่เคยขึ้นใบที่ลูกค้าถือ จึงไม่มีอะไรให้ขัดกันบนใบเสร็จ
      const subtotal = draft.listedTotal === null || draft.listedTotal === undefined ? rowsSum : round2(draft.listedTotal);
      const asked = draft.customerTotal;
      const total =
        asked === null || asked === undefined
          ? round2(subtotal - round2(Math.min(draft.discount, subtotal)))
          : round2(asked);
      const discount = round2(subtotal - total);

      let job = await create(req.profile.id, {
        jobName: draft.jobName?.trim() || deriveJobName(items, req.profile.id),
        customerName: draft.customerName || null,
        jobDate: draft.jobDate || todayISO(),
        dueDate: draft.dueDate || null,
        items,
        subtotal,
        discount,
        total,
        paidAmount: round2(Math.min(draft.paidAmount, total)),
        // วิธีจ่ายที่พูดมาในแชต ("ถ่ายเอกสาร 120 สด" / ท้ายประโยค "ลงบัญชี")
        // เดินทางผ่านฟอร์มมาถึงที่นี่ด้วย — ของเดิมหายกลางทาง งานที่กดบันทึก
        // จากฟอร์มเลยแยกสด/ลงบัญชีไม่ได้ทั้งที่ร้านบอกไว้แล้ว
        payMethod: draft.payMethod || null,
        note: draft.note || null,
      });

      // ข้อมูลออเดอร์ (เบอร์ วิธีรับ ผู้รับผิดชอบ รหัสกันซ้ำ) ลงหลังสร้างงาน
      // ถ้าสองคำขอแข่งกันด้วยรหัสเดียวกัน ใบที่เพิ่งสร้างจะถูกยกเลิกแล้วคืนใบแรกแทน
      let orderSaved = true;
      if (Object.keys(orderFields).length) {
        const stamp = await stampOrder(req.profile.id, job, orderFields);
        if (stamp.duplicate) {
          await dropJob(req.profile.id, job.id);
          const same = await findRef(req.profile.id, orderFields.client_ref);
          const existing = same ? await findJob(req.profile.id, same.id) : null;
          return res.status(200).json({ job: existing, attached: 0, attachmentsFailed: 0, duplicate: true });
        }
        orderSaved = stamp.saved;
        if (orderSaved) job = (await findJob(req.profile.id, job.id)) || job;
      }

      // The job is saved by now. A failed upload must not throw that away, so
      // it is reported alongside the job rather than as an error.
      let attached = 0;
      for (const file of files) {
        try {
          await attach(req.profile.id, job, { messageId: null, buffer: file.buffer, fileType: file.fileType });
          attached += 1;
        } catch (err) {
          logger.warn('api.attachment_failed', { jobId: job.id, message: err?.message });
        }
      }

      /* จดแล้วบิลพร้อมเลย (ร้านขอ "จดแล้วออกเอกบิลให้เลยไม่ต้องหลายขั้นตอน")
       * — เปิดใบตั้งแต่ตอนจด หน้าฟอร์มกับการ์ดในแชตได้ลิงก์ไปทันที ไม่ต้องกด
       * ออกบิลอีกขั้น บิลพังไม่พาการจดล่ม: งานบันทึกแล้ว แค่ไม่มีลิงก์แนบ */
      let receipt = null;
      try {
        const bill = await openBill(req.profile.id, [job.id], { customerName: job.customer_name ?? null });
        const url = bill ? receiptUrl(bill) : null;
        if (url) receipt = { url, shopUrl: withShopKey(url, bill.share_token), billNumber: bill.bill_number || null };
      } catch (err) {
        logger.warn('api.autobill_failed', { jobId: job.id, message: err?.message });
      }

      // Saving from the form is a web request, not a chat message, so there is
      // no reply token and nothing lands in the chat by itself — the job just
      // silently exists. Push the same receipt the chat flow shows, so a job
      // looks the same wherever it was jotted, and the chat stays the record.
      const failed = files.length - attached;
      await announce(req.profile, job, failed, receipt?.shopUrl || null);

      // จดครั้งเดียว — ส่งใบเดียวกันไปเปิดเป็นออเดอร์ในแอปแชต (ไม่ตั้งค่า = ข้าม, พังก็ไม่กระทบการจด)
      if (!req.fromChat) await (deps.sendToChat || sendJobToChat)(job, { ...draft, items }).catch(() => {});

      logger.info('api.job_created', { user: maskUserId(req.profile.line_user_id), jobId: job.id });
      res.status(201).json({
        job,
        attached,
        attachmentsFailed: failed,
        ...(receipt ? { receipt } : {}),
        ...(Object.keys(orderFields).length ? { orderFieldsSaved: orderSaved } : {}),
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/jobs/:id', async (req, res, next) => {
    try {
      const job = await findJob(req.profile.id, req.params.id);
      if (!job) return res.status(404).json({ error: 'not_found' });
      res.json({ job });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/jobs/:id', async (req, res, next) => {
    try {
      const check = safe(jobPatchSchema, req.body || {});
      if (!check.ok) return res.status(400).json({ error: 'invalid', message: check.error });
      const current = await findJob(req.profile.id, req.params.id);
      if (!current) return res.status(404).json({ error: 'not_found' });

      const { items, ...patch } = check.data;

      // Rows sent means the lines themselves changed, and the price those rows
      // add up to is not the browser's to state: a stale or edited number must
      // never disagree with the lines printed under it on the receipt. That
      // computed price is `subtotal` — the one the shop keeps for itself.
      //
      // `total` is a different thing: what the shop decided to charge. Rounding
      // 4,931.43 up to 5,000 is the shop's call, so that one IS taken as sent.
      // ราคายังไม่ปัดที่ร้านพิมพ์ทับมาเอง (ถ้ามี) ชนะผลบวกของรายการ มันเป็น
      // ตัวเลขของร้าน ไม่ได้อยู่บนใบที่ลูกค้าถือ จึงไม่ทำให้อะไรบนใบเสร็จขัดกัน
      const statedListed = patch.subtotal;
      if (items) {
        const sum = round2(items.reduce((s, it) => s + round2((Number(it.unit_price) || 0) * (Number(it.quantity) || 1)), 0));
        patch.subtotal = statedListed === undefined ? sum : round2(statedListed);
        // ไม่ได้บอกราคาลูกค้ามาด้วย = ให้เท่ากับที่คิดได้ใหม่ การแก้รายการแล้ว
        // ปล่อยให้ยอดปัดของเดิมค้างอยู่ทำให้เงินกับบรรทัดไม่ตรงกัน
        if (patch.total === undefined) patch.total = patch.subtotal;
        await replaceItems(req.profile.id, req.params.id, items);
      }

      // Keep money fields consistent, the same way the chat edit flow does.
      const total = patch.total !== undefined ? round2(patch.total) : round2(current.total);
      if (patch.payment_status === 'paid') {
        Object.assign(patch, derivePaymentFields(total, total));
      } else if (patch.payment_status === 'pending') {
        Object.assign(patch, derivePaymentFields(total, 0));
      } else if (patch.paid_amount !== undefined || patch.total !== undefined) {
        const paid = patch.paid_amount !== undefined ? round2(patch.paid_amount) : round2(current.paid_amount);
        Object.assign(patch, derivePaymentFields(total, Math.min(paid, total)));
      }
      // ราคาที่คิดได้ (subtotal) กับราคาที่เก็บลูกค้า (total) เดินคู่กันเสมอ
      // ส่วนต่างคือยอดที่ร้านปัดขึ้น (ติดลบ) หรือลดให้ (เป็นบวก)
      if (patch.total !== undefined || patch.subtotal !== undefined) {
        const listed =
          patch.subtotal !== undefined
            ? round2(patch.subtotal)
            : round2(Number(current.subtotal) || Number(current.total) || 0);
        patch.subtotal = listed;
        patch.discount = round2(listed - total);
      }

      // วันเก็บเงินจริงเดินตามสถานะ — ติ๊ก "เก็บเงินแล้ว" บนหน้าเว็บคือเก็บได้วันนี้
      // แก้กลับเป็นค้างก็ล้างทิ้ง (กติกาเดียวกับปุ่มสถานะและทางแชต)
      Object.assign(patch, paidAtPatch(current, patch));

      try {
        await saveJob(req.profile.id, req.params.id, patch);
      } catch (err) {
        const orderKeys = ['customer_phone', 'fulfillment', 'handler_name'];
        if (missingColumn(err, ...orderKeys) && Object.keys(patch).some((k) => orderKeys.includes(k))) {
          return res.status(503).json({
            error: 'not_ready',
            message: 'ยังบันทึกเบอร์ / วิธีรับ / ผู้รับผิดชอบไม่ได้ค่ะ — ต้องรัน migration 022_chat_orders.sql ใน Supabase ก่อน',
          });
        }
        throw err;
      }
      const job = await findJob(req.profile.id, req.params.id);
      logger.info('api.job_updated', { user: maskUserId(req.profile.line_user_id), jobId: req.params.id });
      res.json({ job });
    } catch (err) {
      next(err);
    }
  });

  router.post('/jobs/:id/cancel', async (req, res, next) => {
    try {
      const job = await cancelJob(req.profile.id, req.params.id);
      if (!job) return res.status(404).json({ error: 'not_found' });
      logger.info('api.job_cancelled', { user: maskUserId(req.profile.line_user_id), jobId: req.params.id });
      res.json({ job });
    } catch (err) {
      next(err);
    }
  });

  /* แท็บเงินบนตาราง (ร้านขอ 4 ธ.ค. 69: "ด้านบน จะมี งานหน้าร้าน งานลงบัญชี
   * งานจ่ายสด") — บอกแค่ "กองเงิน" ของแต่ละงานในคิว (jobStatus().money เดิม)
   * ไม่มีจำนวนเงินสักบาท · เจ้าของเท่านั้น: เส้นนี้อยู่นอกรูปแบบ /jobs/:id
   * ที่สมาชิกเรียกได้ใน MEMBER_API โดยตั้งใจ เพราะสถานะจ่ายเป็นเรื่องของเจ้าของ */
  router.get('/pay-states', async (req, res, next) => {
    try {
      const rows = await queueJobs(req.profile.id, 300);
      const states = {};
      for (const j of rows) states[j.id] = jobStatus(j).money;
      res.json({ states });
    } catch (err) {
      next(err);
    }
  });

  /* ปุ่มสามปุ่มบนคิวงาน: ✅ รับแล้ว · 📛 ค้างจ่าย · ❎ ยังไม่มารับ
   *
   * แยกจาก PATCH /jobs/:id เพราะนี่ไม่ใช่การแก้ข้อมูลงาน แต่เป็นการบอกว่า
   * "เกิดอะไรขึ้นกับงานนี้แล้ว" — และการกดปุ่มเดียวไม่ควรต้องรู้ว่าเบื้องหลัง
   * มันแตะสี่ช่อง (เวลาที่มารับ ยอดที่จ่าย ยอดคงเหลือ สถานะการจ่าย)
   */
  router.post('/jobs/:id/state', async (req, res, next) => {
    try {
      const want = String(req.body?.state || '');
      const current = await findJob(req.profile.id, req.params.id);
      if (!current) return res.status(404).json({ error: 'not_found' });

      const patch = pickupPatch(current, want);
      if (!patch) return res.status(400).json({ error: 'invalid', message: 'unknown state' });

      /* ช่อง picked_up_at ยังไม่มีในฐานข้อมูล = ยังไม่ได้รัน migration 014
       *
       * ของเดิมเคสนี้ตกไปเป็น error 500 แล้วหน้าเว็บขึ้นว่า "บันทึกไม่สำเร็จ"
       * เฉย ๆ ปุ่มเด้งกลับที่เดิมทุกครั้ง ร้านเห็นเป็น "กดไม่ได้" โดยไม่มีอะไร
       * บอกว่าต้องทำอะไรถึงจะกดได้ — บอกไปตรง ๆ ดีกว่าให้เดา
       */
      try {
        await saveJob(req.profile.id, req.params.id, patch);
      } catch (err) {
        if (missingPickupColumn(err)) {
          logger.warn('api.job_state_no_column', { jobId: req.params.id });
          return res.status(503).json({
            error: 'not_ready',
            message: 'ยังเปิดใช้ปุ่มนี้ไม่ได้ค่ะ — ต้องรัน migration 014_job_pickup.sql ใน Supabase ก่อน',
          });
        }
        throw err;
      }
      const job = await findJob(req.profile.id, req.params.id);
      logger.info('api.job_state', {
        user: maskUserId(req.profile.line_user_id),
        jobId: req.params.id,
        state: jobState(job),
      });
      res.json({ job });
    } catch (err) {
      next(err);
    }
  });

  /* แตะช่องในตารางสี่ขั้น — งานเดินถึงขั้นนั้น
   *
   * ส่งขั้นที่ต้องการมาทั้งตัว ไม่ใช่ "เดินหน้าหนึ่งขั้น" เพราะหน้าจอกับ
   * ฐานข้อมูลอาจไม่ตรงกันถ้าเปิดสองเครื่อง — บอกปลายทางมา แล้วผลลัพธ์จะ
   * เหมือนกันไม่ว่ากดจากที่ไหน กี่ครั้ง
   */
  /* สถานะแบบเลือกอิสระ: ทำเสร็จ · ลูกค้ารับ · เงิน (จ่ายสด/โอน/ยังไม่ได้รับ/ลงบัญชี)
   *
   * body: { done?: boolean, picked?: boolean, money?: 'cash'|'transfer'|'unpaid'|'account' }
   * แต่ละข้อขยับเฉพาะเรื่องของมัน ไม่ลากข้ออื่นตาม (ต่างจาก /stage ที่เดินเป็นขั้น)
   */
  router.post('/jobs/:id/status', async (req, res, next) => {
    try {
      const current = await findJob(req.profile.id, req.params.id);
      if (!current) return res.status(404).json({ error: 'not_found' });

      const { done, picked, money } = req.body || {};
      const patch = statusPatch(current, { done, picked, money });
      if (!patch) {
        return res.status(400).json({ error: 'invalid', message: 'ค่าที่ส่งมาไม่ถูกต้องค่ะ' });
      }

      try {
        await saveJob(req.profile.id, req.params.id, patch);
      } catch (err) {
        if (missingColumn(err, ...STAGE_COLUMNS)) {
          logger.warn('api.job_status_no_column', { jobId: req.params.id });
          return res.status(503).json({
            error: 'not_ready',
            message: 'ยังเปิดใช้ปุ่มนี้ไม่ได้ค่ะ — ต้องรัน migration 015_job_stages.sql ใน Supabase ก่อน',
          });
        }
        throw err;
      }

      // แพตช์นี้แตะเงิน (ชิปจ่ายเงินในโมดัล ✏️) และงานอยู่ในบิลแล้ว → บิลขยับตาม
      if (current.bill_id && 'payment_status' in patch) {
        await syncBillQuiet(req.profile.id, current.bill_id, 'status');
      }

      const job = await findJob(req.profile.id, req.params.id);
      logger.info('api.job_status', {
        user: maskUserId(req.profile.line_user_id),
        jobId: req.params.id,
        money: jobStatus(job).money,
      });
      res.json({ job, status: jobStatus(job) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/jobs/:id/stage', async (req, res, next) => {
    try {
      const current = await findJob(req.profile.id, req.params.id);
      if (!current) return res.status(404).json({ error: 'not_found' });

      const patch = stagePatch(current, req.body?.stage);
      if (!patch) {
        return res.status(400).json({ error: 'invalid', message: 'ขั้นที่ส่งมาไม่มีอยู่จริงค่ะ' });
      }

      try {
        await saveJob(req.profile.id, req.params.id, patch);
      } catch (err) {
        if (missingColumn(err, ...STAGE_COLUMNS)) {
          logger.warn('api.job_stage_no_column', { jobId: req.params.id });
          return res.status(503).json({
            error: 'not_ready',
            message: 'ยังเปิดใช้ปุ่มนี้ไม่ได้ค่ะ — ต้องรัน migration 015_job_stages.sql ใน Supabase ก่อน',
          });
        }
        throw err;
      }

      const job = await findJob(req.profile.id, req.params.id);
      logger.info('api.job_stage', {
        user: maskUserId(req.profile.line_user_id),
        jobId: req.params.id,
        stage: jobStage(job),
      });
      res.json({ job, stage: jobStage(job), stages: JOB_STAGES.map((s) => s.label) });
    } catch (err) {
      next(err);
    }
  });

  /* ── เกมหน้าร้าน NATTAPRON 8-BIT ต่อกับงานจริง ──────────────────────────
   *
   * เกมที่ /app/game อ่านคิวงานจริง และเขียนได้แค่สองเรื่อง: ขั้นผลิตละเอียด
   * (work_status — ช่องของเกมเองจาก migration 025) กับ ทำเสร็จ/ลูกค้ารับ
   * (done_at / picked_up_at ช่องเดิม ผ่าน statusPatch) — ช่องเงินทุกช่อง
   * แตะไม่ได้จากเกมโดยออกแบบ และการยกเลิกงานก็ต้องไปทำในม่วงจด
   * กติกาการเดินสถานะใช้ TRANSITIONS จากสมองของเกมโดยตรง (gameBridge)
   */
  router.get('/game/jobs', async (req, res, next) => {
    try {
      const jobs = await queueJobs(req.profile.id, 120);
      res.json({ jobs: jobs.map(gameJob) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/game/jobs/:id/work', async (req, res, next) => {
    try {
      const current = await findJob(req.profile.id, req.params.id);
      if (!current) return res.status(404).json({ error: 'not_found' });

      const to = String(req.body?.to || '');
      const r = workPatch(current, to);
      if (!r) {
        return res.status(400).json({
          error: 'bad_transition',
          from: gameStatusOf(current),
          message: 'เดินสถานะแบบนั้นไม่ได้ค่ะ — รีเฟรชคิวแล้วลองใหม่นะคะ',
        });
      }

      try {
        await saveJob(req.profile.id, req.params.id, r.patch);
      } catch (err) {
        if (missingColumn(err, 'work_status', 'work_history')) {
          logger.warn('api.game_work_no_column', { jobId: req.params.id });
          return res.status(503).json({
            error: 'not_ready',
            message: 'ยังเชื่อมเกมไม่ได้ค่ะ — ต้องรัน migration 025_game_work_status.sql ใน Supabase ก่อน',
          });
        }
        throw err;
      }

      const job = await findJob(req.profile.id, req.params.id);
      logger.info('api.game_work', { user: maskUserId(req.profile.line_user_id), jobId: req.params.id, to });
      res.json({ job: gameJob(job) });
    } catch (err) {
      next(err);
    }
  });

  // รายชื่อร้านของเจ้าของ — หน้าแก้ไขงานใช้ทำตัวเลือก "ลงร้านไหน"
  router.get('/branches', async (req, res, next) => {
    try {
      res.json({ branches: await branchesOf(req.profile.id) });
    } catch (err) {
      next(err);
    }
  });

  /* งานนี้สังกัดร้านไหน — "ห้ามนำงานมาปนกัน"
   *
   * body.branch เป็น slug หรือ id ของร้าน หรือ null เพื่อถอดออกเป็น "ยังไม่ระบุ"
   * การตรวจว่าร้านปลายทางเป็นของบัญชีเดียวกันอยู่ใน setJobBranch แล้ว
   */
  router.post('/jobs/:id/branch', async (req, res, next) => {
    try {
      const current = await findJob(req.profile.id, req.params.id);
      if (!current) return res.status(404).json({ error: 'not_found' });

      const want = req.body?.branch ?? null;
      let job;
      try {
        job = await moveToBranch(req.profile.id, req.params.id, want);
      } catch (err) {
        if (missingColumn(err, 'branch_id')) {
          logger.warn('api.job_branch_no_column', { jobId: req.params.id });
          return res.status(503).json({
            error: 'not_ready',
            message: 'ยังย้ายร้านไม่ได้ค่ะ — ต้องรัน migration 016_branches.sql ใน Supabase ก่อน',
          });
        }
        throw err;
      }
      if (!job) return res.status(400).json({ error: 'invalid', message: 'ไม่พบร้านที่เลือกค่ะ' });

      logger.info('api.job_branch', { user: maskUserId(req.profile.line_user_id), jobId: req.params.id });
      res.json({ job });
    } catch (err) {
      next(err);
    }
  });

  router.post('/jobs/:id/payments', async (req, res, next) => {
    try {
      const check = safe(paymentAmountSchema, req.body?.amount);
      if (!check.ok) return res.status(400).json({ error: 'invalid', message: check.error });
      const job = await takePayment(req.profile.id, req.params.id, check.data);
      if (!job) return res.status(404).json({ error: 'not_found' });
      await syncBillQuiet(req.profile.id, job.bill_id, 'payments');

      /* เงินสดหรือโอน — ใบลงบัญชีต้องแยก เพราะเงินสดอยู่ในลิ้นชัก เงินโอน
       * อยู่ในบัญชีธนาคาร คนทำบัญชีกระทบยอดคนละทาง
       *
       * ไม่ได้บอกมาก็ไม่เดา: ว่างคือ "ยังไม่ได้บอก" ซึ่งไม่เหมือนเงินสด
       */
      const method = req.body?.method;
      if (method === 'cash' || method === 'transfer') {
        try {
          const marked = await saveJob(req.profile.id, req.params.id, { pay_method: method });
          if (marked) return res.json({ job: marked });
        } catch (err) {
          // เงินลงไปแล้ว การจดวิธีจ่ายไม่ผ่านต้องไม่ทำให้ยอดที่รับมาหายไปด้วย
          if (!missingColumn(err, 'pay_method')) throw err;
          logger.warn('api.pay_method_no_column', { jobId: req.params.id });
        }
      }

      res.json({ job });
    } catch (err) {
      next(err);
    }
  });

  /* ---- หน้าแชตและออเดอร์ ----
   * ข้อความที่บันทึกที่นี่เป็นบันทึกภายในเท่านั้น ยังไม่มีช่องทางส่งถึงลูกค้า
   * (ดู chatService.CHAT_CHANNELS) จึงไม่มีเส้นทางไหนที่ตอบ "ส่งสำเร็จ" ให้ลูกค้า
   */
  router.get('/chat/customers', async (req, res, next) => {
    try {
      res.json(await chatCustomersOf(req.profile.id));
    } catch (err) {
      next(err);
    }
  });

  router.get('/chat/messages', async (req, res, next) => {
    try {
      const key = String(req.query.key || '').trim().slice(0, 200);
      if (!key) return res.status(400).json({ error: 'invalid', message: 'ยังไม่ได้เลือกลูกค้าค่ะ' });
      res.json({ messages: await chatMessagesOf(req.profile.id, key) });
    } catch (err) {
      next(err);
    }
  });

  // งานทั้งหมดของลูกค้าคนนี้ — ไว้เลือกออเดอร์ในหน้า
  router.get('/chat/orders', async (req, res, next) => {
    try {
      const key = String(req.query.key || '').trim().slice(0, 200);
      if (!key) return res.status(400).json({ error: 'invalid', message: 'ยังไม่ได้เลือกลูกค้าค่ะ' });
      res.json({ jobs: await customerJobsOf(req.profile.id, key) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/chat/messages', async (req, res, next) => {
    try {
      const check = safe(chatMessageSchema, req.body || {});
      if (!check.ok) return res.status(400).json({ error: 'invalid', message: check.error });
      const { image, ...fields } = check.data;

      let file = { fileUrl: null, fileType: null };
      if (image) {
        const decoded = decodeDataUrl(image);
        if (decoded.error) return res.status(400).json({ error: 'invalid', message: decoded.error });
        try {
          file = await uploadChatImage(req.profile.id, decoded.buffer, decoded.fileType);
        } catch (err) {
          logger.warn('api.chat_image_failed', { message: err?.message });
          return res.status(502).json({
            error: 'upload_failed',
            message: 'แนบรูปไม่สำเร็จ ยังไม่ได้บันทึกข้อความค่ะ ลองส่งใหม่อีกครั้ง',
          });
        }
      }

      const message = await writeChatMessage(req.profile.id, {
        customerName: fields.customerName,
        direction: fields.direction,
        body: fields.body,
        fileUrl: file.fileUrl,
        fileType: file.fileType,
      });
      res.status(201).json({ message });
    } catch (err) {
      next(err);
    }
  });

  router.post('/chat/read', async (req, res, next) => {
    try {
      const key = String(req.body?.customerKey || '').trim().slice(0, 200);
      if (!key) return res.status(400).json({ error: 'invalid' });
      res.json(await readChat(req.profile.id, key));
    } catch (err) {
      next(err);
    }
  });

  // Errors: log server-side, never leak internals to the browser.
  // eslint-disable-next-line no-unused-vars
  router.use((err, req, res, next) => {
    logger.error('api.failed', { path: req.path, message: err?.message });
    res.status(500).json({ error: 'internal' });
  });

  return router;
}

export default createApiRouter();
