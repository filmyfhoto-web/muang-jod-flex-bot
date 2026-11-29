import { reply } from '../services/lineService.js';
import { addJob, addMoreForCustomer, confirmAddJob, pickBranchAndSave, editNewJob, cancelNewJob } from '../actions/addJob.js';
import { confirmSaveDump, cancelSaveDump } from '../actions/saveDump.js';
import { shopQr, addShopQrPrompt, sendShopQr, useShopQr, removeShopQr, qrLabelPick } from '../actions/shopQr.js';
import { attachEvidence } from '../actions/attachEvidence.js';
import { recentJobs } from '../actions/recentJobs.js';
import { todaySummary } from '../actions/todaySummary.js';
import { branchView } from '../actions/branchView.js';
import { editLatest } from '../actions/editLatest.js';
import { cancelLatest, confirmCancel, cancelCancel } from '../actions/cancelLatest.js';
import { editJob, deleteJob } from '../actions/jobActions.js';
import { pickCategory } from '../actions/pickCategory.js';
import { moveCategoryStart, categoryJobs } from '../actions/moveCategory.js';
import { manageCategories } from '../actions/manageCategories.js';
import { setDraftCustomer } from '../actions/draftCustomer.js';
import { saveExpense, cancelExpenseDraft, expenseList, deleteExpenseAsk, deleteExpense, moneyNote } from '../actions/expense.js';
import { statusByNamePick } from '../actions/statusSpeak.js';
import { quickEditApply, quickEditCancel } from '../actions/quickEdit.js';
import {
  createBillAction,
  billAllForCustomer,
  billOneJob,
  billPaymentPrompt,
  viewReceipt,
  splitBillAction,
  splitBillsList,
} from '../actions/bill.js';
import { remindPrompt, setReminder, cancelReminderAction, listReminders } from '../actions/reminder.js';
import { openDashboard } from '../actions/dashboard.js';
import { home } from '../actions/home.js';
import { pendingPayment } from '../actions/pendingPayment.js';
import { recordPaymentPrompt } from '../actions/recordPayment.js';
import { searchJobsPrompt } from '../actions/searchJobs.js';
import { reportMenu, report, exportCsv } from '../actions/report.js';
import { help } from '../actions/help.js';
import { nudgeOff, nudgeOn, nudgeTest } from '../actions/nudge.js';
import { quickJob } from '../actions/quickJob.js';
import { aiCost } from '../actions/aiCost.js';
import { moneyList } from '../actions/moneyList.js';
import { webLinks, openGame, openSign, openQuote, openPrice, openSheet } from '../actions/webLinks.js';
import { reviewJobs, reviewAnswer } from '../actions/reviewJobs.js';
import {
  checkinHasWork,
  checkinToday,
  checkinNoWork,
  checkinSnooze,
  checkinMuteToday,
  checkinOff,
} from '../actions/checkin.js';

// Parse LINE postback data (querystring form) into { action, ...params }.
function parsePostbackData(data) {
  const params = {};
  const sp = new URLSearchParams(data || '');
  for (const [k, v] of sp.entries()) params[k] = v;
  return params;
}

export async function handlePostback(event, profile) {
  const { replyToken } = event;
  const params = parsePostbackData(event.postback?.data);
  const action = params.action;
  const ctx = { replyToken, profile, params, event };

  console.log(`[postback] user=${profile.id} action=${action}`);

  switch (action) {
    case 'add_job':
      return addJob(ctx);
    // ปุ่มลัดเหนือช่องพิมพ์ กดแล้วม่วงถามรายละเอียดต่อในแชต
    case 'quick_job':
      return quickJob(ctx);
    case 'add_more':
      return addMoreForCustomer(ctx);
    case 'confirm_add_job':
      return confirmAddJob(ctx);
    // คำตอบของ "งานนี้ลงร้านไหนดีคะ? 💜"
    case 'pick_branch':
      return pickBranchAndSave(ctx);
    // การ์ดสรุปร้าน — ไม่ใส่ branch มา = การ์ดรวมทั้งสองร้าน
    case 'branch_view':
      return branchView(ctx);
    case 'edit_new_job':
      return editNewJob(ctx);
    case 'cancel_new_job':
      return cancelNewJob(ctx);
    // จดรวดเดียวทั้งวัน แล้วบันทึกทีเดียวทั้งกอง
    case 'confirm_dump':
      return confirmSaveDump(ctx);
    case 'cancel_dump':
      return cancelSaveDump(ctx);
    // QR รับเงินของร้าน
    case 'shop_qr':
      return shopQr(ctx);
    case 'add_shop_qr':
      return addShopQrPrompt(ctx);
    case 'qr_send':
      return sendShopQr(ctx);
    case 'qr_default':
      return useShopQr(ctx);
    case 'qr_delete':
      return removeShopQr(ctx);
    case 'qr_label':
      return qrLabelPick(ctx);
    case 'attach_evidence':
      return attachEvidence(ctx);
    case 'recent_jobs':
      return recentJobs(ctx);
    case 'today_summary':
      return todaySummary(ctx);
    case 'edit_latest':
      return editLatest(ctx);
    case 'cancel_latest':
      return cancelLatest(ctx);
    case 'edit_job':
      return editJob(ctx);
    case 'delete_job':
      return deleteJob(ctx);
    case 'pick_category':
      return pickCategory(ctx);
    // ย้ายงานข้ามหมวด: เลือกหมวดที่งานอยู่ → เลือกงาน → เข้าตัวเลือกหมวดเดิม
    case 'move_category':
      return moveCategoryStart(ctx);
    case 'cat_jobs':
      return categoryJobs(ctx);
    case 'bill_job':
      return billOneJob(ctx);
    case 'create_bill':
      return createBillAction(ctx);
    case 'bill_all':
      return billAllForCustomer(ctx);
    case 'split_bill':
      return splitBillAction(ctx);
    case 'split_bills':
      return splitBillsList(ctx);
    case 'bill_payment':
      return billPaymentPrompt(ctx);
    case 'view_receipt':
      return viewReceipt(ctx);
    case 'home':
      return home(ctx);
    case 'open_dashboard':
      return openDashboard(ctx);
    case 'open_game':
      return openGame(ctx);
    case 'open_sign':
      return openSign(ctx);
    case 'open_quote':
      return openQuote(ctx);
    case 'open_price':
      return openPrice(ctx);
    case 'open_sheet':
      return openSheet(ctx);
    case 'remind_job':
      return remindPrompt(ctx);
    case 'set_reminder':
      return setReminder(ctx);
    case 'cancel_reminder':
      return cancelReminderAction(ctx);
    // ห้าปุ่มบนข้อความที่ม่วงแวะมาถามว่ามีงานให้จดไหม
    case 'checkin_has_work':
      return checkinHasWork(ctx);
    case 'checkin_today':
      return checkinToday(ctx);
    case 'checkin_no_work':
      return checkinNoWork(ctx);
    case 'checkin_snooze':
      return checkinSnooze(ctx);
    case 'checkin_mute_today':
      return checkinMuteToday(ctx);
    case 'checkin_off':
      return checkinOff(ctx);
    case 'nudge_off':
      return nudgeOff(ctx);
    case 'nudge_on':
      return nudgeOn(ctx);
    case 'nudge_test':
      return nudgeTest(ctx);
    case 'my_reminders':
      return listReminders(ctx);
    case 'confirm_cancel':
      return confirmCancel(ctx);
    case 'cancel_cancel':
      return cancelCancel(ctx);
    case 'pending_payment':
      return pendingPayment(ctx);
    case 'record_payment':
      return recordPaymentPrompt(ctx);
    case 'search_jobs':
      return searchJobsPrompt(ctx);
    case 'report_menu':
      return reportMenu(ctx);
    case 'report_daily':
      return report(ctx, 'daily');
    case 'report_weekly':
      return report(ctx, 'weekly');
    case 'report_monthly':
      return report(ctx, 'monthly');
    case 'export_csv':
      return exportCsv(ctx);
    case 'help':
      return help(ctx);
    case 'review_jobs':
      return reviewJobs(ctx);
    case 'rv':
      return reviewAnswer(ctx);
    case 'money_list':
      return moneyList(ctx);
    case 'ai_cost':
      return aiCost(ctx);
    case 'web_links':
      return webLinks(ctx);
    case 'manage_categories':
      return manageCategories(ctx);
    case 'draft_customer':
      return setDraftCustomer(ctx);
    case 'exp_save':
      return saveExpense(ctx);
    case 'exp_cancel':
      return cancelExpenseDraft(ctx);
    case 'expense_list':
      return expenseList(ctx);
    case 'exp_del':
      return deleteExpenseAsk(ctx);
    case 'exp_del_yes':
      return deleteExpense(ctx);
    case 'money_note':
      return moneyNote(ctx);
    case 'sbn':
      return statusByNamePick(ctx);
    case 'qe':
      return quickEditApply(ctx);
    case 'qe_cancel':
      return quickEditCancel(ctx);
    default:
      console.warn(`[postback] unknown action: ${action}`);
      return reply(replyToken, {
        type: 'text',
        text: 'ขออภัยค่ะ ไม่เข้าใจคำสั่งนี้ ลองกดเมนูด้านล่างดูนะคะ 💜',
      });
  }
}
