import { reply } from '../services/lineService.js';
import { getJobById, getLatestJob, updateJob } from '../services/jobService.js';
import { categoryGroupsFlex, categoryTypesFlex, categoryBrowseFlex } from '../flex/categoryPickerFlex.js';
import { liffUrl } from '../utils/liff.js';
import { jobCardMessage } from '../flex/jobCard.js';
import { taxonomyOf, categoryLabel } from '../utils/category.js';

// action=pick_category — one action, three steps:
//   no group          -> show the kinds of work
//   group, no type    -> show that kind's types
//   group + type      -> save it on the job and confirm
//
// `jobId` is optional: without one the latest job is re-categorised, which is
// what "เลือกหมวด" from the menu means.
export async function pickCategory({ replyToken, profile, params }) {
  const { group: groupId, type: typeId, jobId } = params || {};
  // ชุดหมวดของร้านนี้ (เปลี่ยนชื่อ ซ่อน เพิ่มเองได้) — webhook อุ่นไว้ให้แล้ว
  const tax = taxonomyOf(profile.id);

  // Tapped from the menu rather than from a job: the shop is asking what they
  // have done in a line of work, not asking to re-file the job they happened
  // to enter last — which is what this used to do, quietly, to whichever job
  // was most recent. So the menu route browses, and each row opens that
  // category's page. Without a LIFF app there is no page, so it falls back to
  // the filing flow that has always been here.
  if (!jobId && !groupId) {
    const browse = categoryBrowseFlex((id) => liffUrl({ tab: 'category', category: id }), tax);
    if (browse) return reply(replyToken, browse);
  }

  if (!groupId) {
    return reply(replyToken, categoryGroupsFlex(jobId, tax));
  }

  const group = tax.findGroup(groupId);
  if (!group) {
    return reply(replyToken, categoryGroupsFlex(jobId, tax));
  }

  // A group with types still needs a type chosen; `type=` (empty) means
  // "the group is enough", which is how the catch-all is picked.
  if (typeId === undefined) {
    return reply(replyToken, categoryTypesFlex(group.id, jobId, tax));
  }

  const job = jobId ? await getJobById(profile.id, jobId) : await getLatestJob(profile.id);
  if (!job) {
    return reply(replyToken, {
      type: 'text',
      text: 'ยังไม่มีงานให้เปลี่ยนหมวดเลยค่ะ ลองบันทึกงานก่อนนะคะ 💜',
    });
  }

  const type = typeId ? tax.findType(typeId) : null;
  const updated = await updateJob(profile.id, job.id, {
    category: group.id,
    category_type: type?.id || null,
  });
  if (!updated) {
    return reply(replyToken, { type: 'text', text: 'ไม่พบงานนี้ค่ะ' });
  }

  const full = { ...job, ...updated, items: job.items || [] };
  // [5 ธ.ค. 69] จัดหมวดจบในแตะเดียวแล้ว — ประเภทย่อยเป็นทางเลือกต่อท้ายตรงนี้
  // (quickReply หายเองเมื่อคุยเรื่องอื่น ไม่ค้างเป็นการ์ดรกแชต) · โผล่เฉพาะ
  // ตอนจัดที่หมวดใหญ่และหมวดนั้นมีประเภทย่อยให้เลือกจริง
  const followUp = !type && group.types.length
    ? {
        quickReply: {
          items: [
            { type: 'action', action: { type: 'postback', label: 'ระบุประเภทย่อย ›', data: `action=pick_category&group=${group.id}&jobId=${job.id}` } },
            { type: 'action', action: { type: 'postback', label: 'เปลี่ยนหมวด', data: `action=pick_category&jobId=${job.id}` } },
          ],
        },
      }
    : {};
  return reply(replyToken, [
    { type: 'text', text: `จัดเข้าหมวด "${categoryLabel(full)}" ให้แล้วค่ะ 💜` },
    { ...jobCardMessage(full, 'เปลี่ยนหมวดเรียบร้อย'), ...followUp },
  ]);
}
