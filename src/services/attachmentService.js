import { randomUUID } from 'node:crypto';
import { supabase, STORAGE_BUCKET } from '../config/supabase.js';

const EXT_BY_TYPE = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/pdf': 'pdf',
};

function extFor(fileType, fallback = 'bin') {
  return EXT_BY_TYPE[fileType] || fallback;
}

// Upload a downloaded LINE file to Supabase Storage and link it to a job.
// Storage path is namespaced by userId so files are isolated per user, and
// the filename is a random UUID — never the user's own filename.
export async function saveAttachment(userId, job, { messageId, buffer, fileType }) {
  const ext = extFor(fileType);
  const path = `${userId}/${job.id}/${randomUUID()}.${ext}`;

  const { error: uploadErr } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(path, buffer, {
      contentType: fileType || 'application/octet-stream',
      upsert: true,
    });

  if (uploadErr) {
    console.error('[attachmentService] upload failed:', uploadErr.message);
    throw uploadErr;
  }

  // Signed URL valid for ~1 year so it renders even from a private bucket.
  let fileUrl = path;
  const { data: signed } = await supabase.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(path, 60 * 60 * 24 * 365);
  if (signed?.signedUrl) fileUrl = signed.signedUrl;

  const { data, error } = await supabase
    .from('attachments')
    .insert({
      job_id: job.id,
      line_message_id: messageId,
      file_url: fileUrl,
      file_type: fileType || null,
    })
    .select('*')
    .single();

  if (error) {
    console.error('[attachmentService] insert failed:', error.message);
    throw error;
  }

  console.log(`[attachmentService] saved attachment for job ${job.job_number}`);
  return data;
}

// Count attachments for a job (used for friendly messaging).
export async function countAttachments(jobId) {
  const { count, error } = await supabase
    .from('attachments')
    .select('id', { count: 'exact', head: true })
    .eq('job_id', jobId);
  if (error) return 0;
  return count || 0;
}

// รูปที่แนบในงาน (ไว้ให้แอปจำลองป้ายเลือกเป็นไฟล์งาน) — เก่าสุดก่อน: ไฟล์งานที่ลูกค้าส่งมักมาก่อนสลิป
// เรียกหลังเช็กแล้วว่างานเป็นของคนที่ถือตั๋ว (attachments ไม่มีช่อง user_id ผูกผ่านงาน)
export async function listJobImages(jobId, client = supabase) {
  const { data, error } = await client
    .from('attachments')
    .select('id, file_url, file_type, created_at, hide_from_customer')
    .eq('job_id', jobId)
    .in('file_type', ['image/jpeg', 'image/png'])
    .order('created_at', { ascending: true })
    .limit(12);
  if (error) {
    console.error('[attachmentService] list images failed:', error.message);
    return [];
  }
  return data || [];
}

// รูปที่แนบของหลายงานในคราวเดียว (หน้าใบแจ้งยอด/ใบเสร็จของลูกค้า แสดงรูปงานข้างใบ) — เก่าสุดก่อน
// คืน [{ id, jobId, url }] ลิงก์เปิดรูปได้เลย (ลายเซ็น) · รูปที่เซ็นลิงก์ไม่ได้ข้ามไป ไม่ทำให้ใบพัง
export async function listImagesForJobs(jobIds, limit = 12, client = supabase) {
  const ids = (Array.isArray(jobIds) ? jobIds : []).filter(Boolean);
  if (!ids.length) return [];
  const { data, error } = await client
    .from('attachments')
    .select('id, job_id, file_url, file_type, created_at')
    .in('job_id', ids)
    .in('file_type', ['image/jpeg', 'image/png'])
    // ร้านกดซ่อนรูปไหนไว้ รูปนั้นไม่ขึ้นในใบที่ลูกค้าเปิด (24 ธ.ค. 69) · ค่าตั้งต้นแสดงทุกรูป
    .eq('hide_from_customer', false)
    .order('created_at', { ascending: true })
    .limit(limit);
  if (error) {
    console.error('[attachmentService] list bill images failed:', error.message);
    return [];
  }
  const out = [];
  for (const row of data || []) {
    const url = await signedImageUrl(row.file_url, client);
    if (url) out.push({ id: row.id, jobId: row.job_id, url });
  }
  return out;
}

// ไฟล์รูปหนึ่งรูปของงาน → { buffer, fileType } หรือ null
// file_url เป็นลิงก์ลายเซ็นอายุ 1 ปี (หรือ path ถ้าเซ็นไม่ได้ตอนบันทึก) → ดาวน์โหลดผ่าน storage ด้วย path เสมอ
export async function readJobImage(jobId, attachmentId, client = supabase) {
  const { data: row, error } = await client
    .from('attachments')
    .select('id, file_url, file_type')
    .eq('job_id', jobId)
    .eq('id', attachmentId)
    .maybeSingle();
  if (error || !row || !/^image\/(jpeg|png)$/.test(row.file_type || '')) return null;
  const path = storagePathOf(row.file_url);
  if (!path) return null;
  const { data: blob, error: dlErr } = await client.storage.from(STORAGE_BUCKET).download(path);
  if (dlErr || !blob) return null;
  return { buffer: Buffer.from(await blob.arrayBuffer()), fileType: row.file_type };
}

/* ปุ่ม แสดง/ซ่อน รูปในใบของลูกค้า — เฉพาะแถวของงานนั้น (เรียกหลังเช็กแล้วว่างานเป็นของคนที่ล็อกอิน)
 * ซ่อน = รูปไม่ขึ้นในใบแจ้งยอด/ใบเสร็จ/รูปที่บันทึกให้ลูกค้า ร้านยังเห็นและเก็บไว้ในงานตามเดิม */
export async function setImageHidden(jobId, attachmentId, hidden, client = supabase) {
  const { data, error } = await client
    .from('attachments')
    .update({ hide_from_customer: Boolean(hidden) })
    .eq('job_id', jobId)
    .eq('id', attachmentId)
    .select('id')
    .maybeSingle();
  if (error) {
    console.error('[attachmentService] set hidden failed:', error.message);
    return false;
  }
  return Boolean(data);
}

/* ลบรูปที่แนบผิด (ร้านขอแนบไฟล์จากหน้าเว็บ 8 ธ.ค. 69 — แนบได้ก็ต้องลบที่แนบพลาดได้)
 * ลบเฉพาะแถวของงานนั้น · ลบไฟล์ใน storage ก่อนแล้วค่อยลบแถว — ไฟล์ลบพลาดยอมมี
 * ไฟล์กำพร้าดีกว่าแถวหายแต่ไฟล์ยังโผล่ในงาน */
export async function deleteAttachment(jobId, attachmentId, client = supabase) {
  const { data: row, error } = await client
    .from('attachments')
    .select('id, file_url')
    .eq('job_id', jobId)
    .eq('id', attachmentId)
    .maybeSingle();
  if (error || !row) return false;
  const path = storagePathOf(row.file_url);
  if (path) {
    const { error: rmErr } = await client.storage.from(STORAGE_BUCKET).remove([path]);
    if (rmErr) console.error('[attachmentService] storage remove failed:', rmErr.message);
  }
  const { error: delErr } = await client.from('attachments').delete().eq('id', row.id);
  if (delErr) {
    console.error('[attachmentService] delete failed:', delErr.message);
    return false;
  }
  return true;
}

// ".../object/sign/job-evidence/<path>?token=..." หรือ "<path>" → "<path>"
export function storagePathOf(fileUrl) {
  const s = String(fileUrl || '');
  const m = /\/object\/(?:sign|public|authenticated)\/([^/?]+)\/([^?]+)/.exec(s);
  if (m) return m[1] === STORAGE_BUCKET ? decodeURIComponent(m[2]) : null;
  return /^[\w-]+\/[\w-]+\/[\w-]+\.(jpg|png)$/.test(s) ? s : null;
}

// ลิงก์เปิดรูปในงานสำหรับหน้าเว็บของร้าน: ลิงก์ลายเซ็นที่เก็บไว้ (อายุ 1 ปี) ใช้ได้เลย
// แถวเก่าที่เก็บเป็น path (เซ็นไม่ได้ตอนบันทึก) → เซ็นใหม่ 1 ชั่วโมง · ไม่ใช่รูปของ bucket งาน → null
export async function signedImageUrl(fileUrl, client = supabase) {
  const s = String(fileUrl || '');
  if (/^https:\/\/[^/]+\/storage\/v1\/object\/sign\//.test(s)) return storagePathOf(s) ? s : null;
  const path = storagePathOf(s);
  if (!path) return null;
  const { data } = await client.storage.from(STORAGE_BUCKET).createSignedUrl(path, 3600);
  return data?.signedUrl || null;
}
