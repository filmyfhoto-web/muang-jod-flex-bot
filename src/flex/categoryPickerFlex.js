import { BASE_TAXONOMY } from '../utils/category.js';
import { COLORS } from './theme.js';

// Two-step category picker, as in the "เลือกหมวดงานให้ตรงประเภท" mockup:
// first the kind of work, then the specific type inside it.

function row({ icon, label, hint, data, uri }) {
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'md',
    alignItems: 'center',
    paddingAll: 'md',
    backgroundColor: COLORS.surface,
    cornerRadius: 'lg',
    borderWidth: '1px',
    borderColor: COLORS.line,
    action: uri ? { type: 'uri', label, uri } : { type: 'postback', label, data },
    contents: [
      {
        type: 'box',
        layout: 'vertical',
        width: '38px',
        height: '38px',
        cornerRadius: 'md',
        backgroundColor: COLORS.tint,
        justifyContent: 'center',
        alignItems: 'center',
        flex: 0,
        contents: [{ type: 'text', text: icon, size: 'md', align: 'center' }],
      },
      {
        type: 'box',
        layout: 'vertical',
        flex: 5,
        contents: [
          { type: 'text', text: label, size: 'sm', weight: 'bold', color: COLORS.ink, wrap: true },
          ...(hint ? [{ type: 'text', text: hint, size: 'xxs', color: COLORS.grey, wrap: true }] : []),
        ],
      },
      { type: 'text', text: '›', size: 'md', color: COLORS.accentText, align: 'end', flex: 0 },
    ],
  };
}

function bubble({ title, subtitle, rows, footer }) {
  return {
    type: 'bubble',
    size: 'mega',
    body: {
      type: 'box',
      layout: 'vertical',
      spacing: 'md',
      paddingAll: 'lg',
      backgroundColor: COLORS.surface,
      contents: [
        {
          type: 'box',
          layout: 'vertical',
          backgroundColor: COLORS.tint,
          cornerRadius: 'lg',
          paddingAll: 'md',
          spacing: 'xs',
          contents: [
            { type: 'text', text: title, size: 'md', weight: 'bold', color: COLORS.title, wrap: true },
            { type: 'text', text: subtitle, size: 'xs', color: COLORS.sub, wrap: true },
          ],
        },
        ...rows,
      ],
    },
    ...(footer ? { footer } : {}),
  };
}

// คำอธิบายใต้ชื่อหมวด: รายชื่อประเภทย่อย — หมวดที่ไม่มีประเภทย่อยบอกตามชนิดของมัน
function hintOf(group, tax) {
  const types = group.types.map((t) => t.label).join(' / ');
  if (types) return types;
  return group.id === tax.other.id ? 'งานอื่น ๆ ที่ไม่เข้าหมวด' : 'ไม่ต้องระบุหมวดย่อย';
}

// Step 1 — pick the kind of work. `tax` คือชุดหมวดของร้าน (ที่ร้านเพิ่ม/ซ่อน/เปลี่ยนชื่อไว้)
//
// [5 ธ.ค. 69] ร้านสั่ง "ปรับหมวดงานให้สอดคล้องกับระบบ มันดูเยอะไปเวลาใช้งาน"
// — แตะหมวดเดียวจัดเข้าหมวดทันที (type= ว่าง = หมวดใหญ่พอ ซึ่งไม่เสียอะไรเลย:
// เลขงาน MJ-SGN/STK/… รันตามหมวดใหญ่อยู่แล้ว) ประเภทย่อยกลายเป็นทางเลือก
// ต่อท้ายบนการ์ดยืนยัน ไม่ใช่ด่านบังคับชั้นที่สอง
export function categoryGroupsFlex(jobId, tax = BASE_TAXONOMY) {
  const q = jobId ? `&jobId=${encodeURIComponent(jobId)}` : '';
  const rows = [...tax.groups, tax.other].map((g) =>
    row({
      icon: g.icon,
      label: g.label,
      hint: hintOf(g, tax),
      data: `action=pick_category&group=${g.id}&type=${q}`,
    })
  );

  return {
    type: 'flex',
    altText: 'เลือกหมวดงาน',
    contents: bubble({
      title: 'เลือกหมวดงานให้ตรงประเภท',
      subtitle: 'แตะหมวดเดียว ม่วงจัดให้ทันทีค่ะ — อยากระบุประเภทย่อย กดต่อจากการ์ดยืนยันได้',
      rows,
    }),
  };
}

// Browsing, not filing: tap a kind of work and the page for it opens, showing
// every job in it — who ordered what, and what is still owed.
//
// The other picker's job is to put ONE job in a category; this one answers
// "what have I done in this line of work". They look the same on purpose —
// the same list of kinds of work — but a row here is a link, not a postback,
// so it goes straight to the page instead of asking the bot to fetch it.
export function categoryBrowseFlex(urlFor, tax = BASE_TAXONOMY) {
  const rows = [...tax.groups, tax.other]
    .map((g) => ({ g, uri: urlFor(g.id) }))
    .filter(({ uri }) => uri)
    .map(({ g, uri }) =>
      row({
        icon: g.icon,
        label: g.label,
        hint: hintOf(g, tax),
        uri,
      })
    );

  if (!rows.length) return null;

  return {
    type: 'flex',
    altText: 'ดูงานตามหมวด',
    contents: bubble({
      title: 'ดูงานตามหมวด',
      subtitle: 'แตะหมวดที่ต้องการ เพื่อดูว่ามีใครสั่งอะไรไปบ้างค่ะ',
      rows,
    }),
  };
}

// Step 2 — pick the specific type inside that group.
export function categoryTypesFlex(groupId, jobId, tax = BASE_TAXONOMY) {
  const group = tax.findGroup(groupId) || tax.other;
  const q = jobId ? `&jobId=${encodeURIComponent(jobId)}` : '';

  const rows = group.types.map((t) =>
    row({
      icon: t.icon,
      label: t.label,
      // A human description, as in the mockup — never the matching keywords.
      hint: t.hint || '',
      data: `action=pick_category&group=${group.id}&type=${t.id}${q}`,
    })
  );

  // A group with no types (or the catch-all) is chosen as-is.
  if (!rows.length) {
    rows.push(
      row({
        icon: group.icon,
        label: `ใช้ "${group.label}"`,
        hint: 'ไม่ต้องระบุหมวดย่อย',
        data: `action=pick_category&group=${group.id}&type=${q}`,
      })
    );
  }

  return {
    type: 'flex',
    altText: `เลือกหมวด ${group.label}`,
    contents: bubble({
      title: `${group.icon} ${group.label}`,
      subtitle: `เลือกประเภท${group.label}ที่ต้องการ`,
      rows,
      footer: {
        type: 'box',
        layout: 'vertical',
        paddingAll: 'lg',
        paddingTop: 'none',
        contents: [
          {
            type: 'button',
            style: 'secondary',
            height: 'sm',
            action: {
              type: 'postback',
              label: '← เลือกประเภทงานใหม่',
              data: `action=pick_category${q}`,
              displayText: 'เลือกประเภทงาน',
            },
          },
        ],
      },
    }),
  };
}

/* ย้ายงานข้ามหมวด — "เลือกหางานในหมวดแล้วย้ายได้" (คำขอร้านตรง ๆ)
 *
 * สองการ์ดนี้คือสองก้าวแรกของการย้าย: เลือกหมวดที่งานอยู่ → เลือกงาน แล้วก้าว
 * สุดท้ายคือตัวเลือกหมวดเดิม (pick_category&jobId=…) ซึ่งจบด้วย updateJob ตัวเดิม
 * — เลขงานไม่เปลี่ยนตอนย้าย (กติกาเลขงานตั้งครั้งเดียว)
 */
export function moveCategoryGroupsFlex(tax = BASE_TAXONOMY) {
  const rows = [...tax.groups, tax.other].map((g) =>
    row({
      icon: g.icon,
      label: g.label,
      hint: hintOf(g, tax),
      data: `action=cat_jobs&group=${g.id}`,
    })
  );
  return {
    type: 'flex',
    altText: 'ย้ายงานข้ามหมวด',
    contents: bubble({
      title: 'ย้ายงานข้ามหมวด',
      subtitle: 'แตะหมวดที่งานอยู่ตอนนี้ → เลือกงาน → เลือกหมวดใหม่ค่ะ',
      rows,
    }),
  };
}

const MOVE_ROWS = 10;

export function categoryJobsFlex(group, jobs = [], { formatDate, formatMoney } = {}) {
  const shown = jobs.slice(0, MOVE_ROWS);
  const rows = shown.map((j) =>
    row({
      icon: group.icon || '📦',
      label: j.job_name || 'งาน',
      // เลขงาน+วันที่ทำให้งาน "ชื่อเดียวกัน" สองใบแยกกันออก — กดถูกใบแน่
      hint: [j.job_number, formatDate ? formatDate(j.job_date) : j.job_date, formatMoney ? formatMoney(j.total) : null]
        .filter(Boolean)
        .join(' · '),
      data: `action=pick_category&jobId=${encodeURIComponent(j.id)}`,
    })
  );
  if (jobs.length > shown.length) {
    rows.push({
      type: 'text',
      text: `… และอีก ${jobs.length - shown.length} งาน (งานใหม่สุดขึ้นก่อน)`,
      size: 'xs',
      color: COLORS.grey,
      align: 'center',
      wrap: true,
    });
  }
  return {
    type: 'flex',
    altText: `ย้ายงานในหมวด ${group.label}`,
    contents: bubble({
      title: `งานในหมวด ${group.label}`,
      subtitle: jobs.length
        ? 'แตะงานที่จะย้าย แล้วเลือกหมวดใหม่ให้มันได้เลยค่ะ'
        : 'หมวดนี้ยังไม่มีงานค่ะ',
      rows,
    }),
  };
}
