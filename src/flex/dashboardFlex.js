import { formatBaht } from '../utils/currency.js';
import { formatThaiDate, formatThaiDateTime } from '../utils/dates.js';
import { jobCategory } from '../utils/category.js';
import { COLORS } from './theme.js';
import { dueLine } from './components/dueLine.js';
import { divider } from './components/divider.js';
import { statusBadge } from './components/statusBadge.js';
import { liffUrl } from '../utils/liff.js';
import { brandAssetUrl } from '../utils/brand.js';

// "สรุปงานวันนี้" as in the mockup: the day's total with its trend against
// yesterday, a tile per work category, the proportions of the day, and the
// latest jobs — with a button into the LIFF dashboard when one is configured.
//
// Sized to be read on a phone without scrolling the card: the napping dog sits
// on the title's line the way it does on the home card, and every heading is a
// step smaller than it reads on a desktop mock.

const TREND = { up: { arrow: '↗', color: COLORS.green }, down: { arrow: '↘', color: COLORS.red }, flat: { arrow: '→', color: COLORS.grey } };

function trendLine(trend) {
  const t = TREND[trend?.direction] || TREND.flat;
  const text =
    trend?.percent === null || trend?.percent === undefined
      ? 'ยังไม่มียอดเมื่อวานให้เทียบ'
      : `${t.arrow} ${trend.percent > 0 ? '+' : ''}${trend.percent}% จากเมื่อวาน`;
  return { type: 'text', text, size: 'xxs', color: t.color, weight: 'bold' };
}

// One category tile: icon + name, jobs, money.
function categoryTile(cat) {
  return {
    type: 'box',
    layout: 'vertical',
    backgroundColor: COLORS.tint,
    cornerRadius: 'md',
    paddingAll: 'sm',
    flex: 1,
    contents: [
      {
        type: 'box',
        layout: 'horizontal',
        spacing: 'xs',
        alignItems: 'center',
        contents: [
          { type: 'text', text: cat.icon, size: 'md', flex: 0 },
          { type: 'text', text: cat.label, size: 'xxs', color: COLORS.sub, wrap: true },
        ],
      },
      { type: 'text', text: `${cat.count} งาน`, size: 'md', weight: 'bold', color: cat.color },
      { type: 'text', text: formatBaht(cat.total), size: 'xxs', color: COLORS.grey },
    ],
  };
}

// Tiles laid out two per row.
function categoryTiles(categories) {
  const rows = [];
  for (let i = 0; i < categories.length; i += 2) {
    const pair = categories.slice(i, i + 2).map(categoryTile);
    if (pair.length === 1) pair.push({ type: 'box', layout: 'vertical', flex: 1, contents: [] });
    rows.push({ type: 'box', layout: 'horizontal', spacing: 'sm', contents: pair });
  }
  return rows;
}

function shareRow(cat) {
  const filled = Math.max(0, Math.min(100, cat.percent));
  return {
    type: 'box',
    layout: 'vertical',
    spacing: 'xs',
    contents: [
      {
        type: 'box',
        layout: 'horizontal',
        contents: [
          { type: 'text', text: `${cat.icon} ${cat.label}`, size: 'md', color: COLORS.sub, flex: 3 },
          { type: 'text', text: `${cat.percent}%`, size: 'md', color: cat.color, weight: 'bold', align: 'end', flex: 1 },
        ],
      },
      {
        type: 'box',
        layout: 'horizontal',
        height: '10px',
        cornerRadius: 'sm',
        backgroundColor: COLORS.line,
        contents: [
          { type: 'box', layout: 'vertical', flex: filled, backgroundColor: cat.color, cornerRadius: 'sm', contents: [] },
          { type: 'box', layout: 'vertical', flex: 100 - filled, contents: [] },
        ].filter((b) => b.flex > 0),
      },
    ],
  };
}

function recentRow(job) {
  const { group, type } = jobCategory(job);
  const time = job.created_at ? formatThaiDateTime(job.created_at).split(' ').pop() : '';
  const sub = [type?.label || group.label, job.customer_name ? `· ${job.customer_name}` : '', time ? `· ${time}` : '']
    .filter(Boolean)
    .join(' ');
  return {
    type: 'box',
    layout: 'horizontal',
    spacing: 'md',
    alignItems: 'center',
    contents: [
      {
        type: 'box',
        layout: 'vertical',
        width: '34px',
        height: '34px',
        cornerRadius: 'md',
        backgroundColor: COLORS.tint,
        justifyContent: 'center',
        alignItems: 'center',
        flex: 0,
        contents: [{ type: 'text', text: type?.icon || group.icon, size: 'sm', align: 'center' }],
      },
      {
        type: 'box',
        layout: 'vertical',
        flex: 5,
        contents: [
          { type: 'text', text: job.job_name || 'งาน', size: 'sm', weight: 'bold', color: COLORS.ink, wrap: true },
          { type: 'text', text: sub, size: 'xxs', color: COLORS.grey, wrap: true },
          ...(dueLine(job.due_date, { size: 'xxs' }) ? [dueLine(job.due_date, { size: 'xxs' })] : []),
        ],
      },
      {
        type: 'box',
        layout: 'vertical',
        flex: 3,
        alignItems: 'flex-end',
        spacing: 'xs',
        contents: [
          { type: 'text', text: formatBaht(Number(job.total) || 0), size: 'sm', weight: 'bold', color: COLORS.ink, align: 'end' },
          statusBadge(job.payment_status),
        ],
      },
    ],
  };
}

function moneySplitRows(m) {
  if (!m) return [];
  const rows = [];
  if (m.received > 0) {
    const parts = [`💵 สด ${formatBaht(m.cash)}`, `🏦 โอน ${formatBaht(m.transfer)}`];
    if (m.unknown > 0) parts.push(`❓ ${formatBaht(m.unknown)}`);
    rows.push({
      type: 'box',
      layout: 'horizontal',
      paddingTop: 'sm',
      contents: [
        { type: 'text', text: 'เงินเข้าวันนี้', size: 'xxs', color: COLORS.sub, flex: 2 },
        { type: 'text', text: parts.join(' · '), size: 'xxs', weight: 'bold', color: COLORS.green, align: 'end', flex: 5, wrap: true },
      ],
    });
  }
  if (m.collected?.jobCount > 0) {
    rows.push({
      type: 'text',
      text: `📥 ตามเก็บเงินบัญชีเก่าได้ ${formatBaht(m.collected.total)} (${m.collected.jobCount} งาน)`,
      size: 'xxs',
      color: COLORS.green,
      margin: 'sm',
      wrap: true,
    });
  }
  const booked = m.bookedToday?.total > 0 ? `📒 ลงบัญชีวันนี้ +${formatBaht(m.bookedToday.total)}` : '';
  const carry = m.accountCarry?.owed > 0 ? `รอเก็บรวม ${formatBaht(m.accountCarry.owed)} (${m.accountCarry.jobCount} งาน)` : '';
  if (booked || carry) {
    rows.push({
      type: 'text',
      text: booked ? [booked, carry].filter(Boolean).join(' · ') : `📒 ${carry}`,
      size: 'xxs',
      color: COLORS.orange,
      margin: 'sm',
      wrap: true,
    });
  }
  return rows;
}

export function dashboardFlex(dash, opts = {}) {
  const { summary, counts, categories = [], trend, recent = [] } = dash;
  const total = summary.jobCount || 0;
  const dashUrl = opts.liffUrl !== undefined ? opts.liffUrl : liffUrl({ tab: 'today' });
  const mascot = opts.mascotImageUrl !== undefined ? opts.mascotImageUrl : brandAssetUrl('ui/nap.png');

  const body = [
    {
      type: 'box',
      layout: 'horizontal',
      spacing: 'sm',
      alignItems: 'center',
      contents: [
        {
          type: 'box',
          layout: 'vertical',
          flex: 1,
          contents: [
            { type: 'text', text: '📊 สรุปงานวันนี้', weight: 'bold', size: 'md', color: COLORS.title, wrap: true },
            { type: 'text', text: formatThaiDate(summary.date), size: 'xxs', color: COLORS.grey },
          ],
        },
        ...(mascot ? [{ type: 'image', url: mascot, size: 'md', flex: 0, aspectMode: 'fit', align: 'end' }] : []),
      ],
    },
    // Headline: the day's money and how it compares with yesterday.
    {
      type: 'box',
      layout: 'vertical',
      backgroundColor: COLORS.tint,
      cornerRadius: 'md',
      paddingAll: 'md',
      contents: [
        { type: 'text', text: 'ยอดวันนี้', size: 'xxs', color: COLORS.sub },
        { type: 'text', text: formatBaht(summary.total), size: 'lg', weight: 'bold', color: COLORS.accentText },
        trendLine(trend),
        {
          type: 'box',
          layout: 'horizontal',
          paddingTop: 'sm',
          contents: [
            { type: 'text', text: `${total} งาน`, size: 'xxs', color: COLORS.sub, flex: 1 },
            { type: 'text', text: `รับแล้ว ${formatBaht(summary.paid)}`, size: 'xxs', color: COLORS.green, align: 'center', flex: 2 },
            { type: 'text', text: `ค้าง ${formatBaht(summary.pending)}`, size: 'xxs', color: COLORS.red, align: 'end', flex: 2 },
          ],
        },
        // สามก้อนเงินที่ร้านขอให้แยก (แยกงานลงบัญชี กับ เก็บเงินแล้ว):
        //   เงินเข้าวันนี้ = สด/โอนที่เก็บได้จริงวันนี้ รวมเงินบัญชีเก่าที่ตามเก็บมา
        //   📒 = ลงบัญชีไว้ยังไม่ได้เงิน ทั้งที่เพิ่งลงวันนี้และค้างสะสมทั้งหมด
        // ตัวเลขมาจาก buildLedger ชุดเดียวกับหน้าใบลงบัญชี — ไม่มีสูตรที่สอง
        ...moneySplitRows(opts.money),
        // รายจ่ายวันนี้ (V2 "จดรายรับ–รายจ่าย") — มีเมื่อร้านจดรายจ่ายไว้เท่านั้น
        ...(opts.expense && opts.expense.total > 0
          ? [
              {
                type: 'box',
                layout: 'horizontal',
                paddingTop: 'sm',
                contents: [
                  { type: 'text', text: `💸 จ่ายวันนี้ ${opts.expense.count} รายการ`, size: 'xxs', color: COLORS.sub, flex: 3 },
                  { type: 'text', text: `-${formatBaht(opts.expense.total)}`, size: 'xxs', weight: 'bold', color: COLORS.red, align: 'end', flex: 2 },
                ],
              },
            ]
          : []),
      ],
    },
  ];

  /* "ให้สรุปแยกเป็น 2 ร้านให้ชัดเจน" — แถวละร้าน: ชื่อ จำนวนงานวันนี้ ยอด
   * งานที่ยังไม่ระบุร้านโชว์ด้วยเสมอ ไม่งั้นสองแถวบวกกันไม่เท่ายอดรวมข้างบน
   */
  if (dash.shops?.shops?.length) {
    body.push(divider());
    body.push({ type: 'text', text: '🏪 แยกตามร้าน', weight: 'bold', size: 'sm', color: COLORS.title });
    for (const shop of dash.shops.shops) {
      body.push({
        type: 'box',
        layout: 'horizontal',
        contents: [
          { type: 'text', text: shop.branch.name, size: 'sm', color: COLORS.ink, wrap: true, flex: 5 },
          {
            type: 'text',
            text: shop.todayCount ? `${shop.todayCount} งาน · ${formatBaht(shop.todayTotal)}` : 'ยังไม่มีงาน',
            size: 'xs',
            color: shop.todayCount ? COLORS.accentText : COLORS.grey,
            align: 'end',
            gravity: 'center',
            flex: 4,
          },
        ],
      });
    }
    if (dash.shops.unassigned.todayCount > 0) {
      body.push({
        type: 'box',
        layout: 'horizontal',
        contents: [
          { type: 'text', text: 'ยังไม่ระบุร้าน', size: 'sm', color: COLORS.orange, flex: 5 },
          {
            type: 'text',
            text: `${dash.shops.unassigned.todayCount} งาน · ${formatBaht(dash.shops.unassigned.todayTotal)}`,
            size: 'xs',
            color: COLORS.orange,
            align: 'end',
            gravity: 'center',
            flex: 4,
          },
        ],
      });
    }
  }

  if (categories.length) {
    body.push(...categoryTiles(categories.slice(0, 4)));
    body.push(divider());
    body.push({ type: 'text', text: 'สัดส่วนงานวันนี้', weight: 'bold', size: 'sm', color: COLORS.title });
    body.push(...categories.slice(0, 4).map(shareRow));
  }

  body.push(divider());
  if (recent.length) {
    body.push(
      {
        type: 'box',
        layout: 'horizontal',
        contents: [
          { type: 'text', text: 'รายการล่าสุด', weight: 'bold', size: 'sm', color: COLORS.title, flex: 3 },
          {
            type: 'text',
            text: 'ดูทั้งหมด ›',
            size: 'xs',
            color: COLORS.accentText,
            align: 'end',
            flex: 2,
            action: { type: 'postback', label: 'ดูทั้งหมด', data: 'action=recent_jobs', displayText: 'รายการล่าสุด' },
          },
        ],
      },
      ...recent.slice(0, 3).map(recentRow)
    );
  } else {
    body.push({
      type: 'text',
      text: 'วันนี้ยังไม่มีงานค่ะ พิมพ์รายการงานมาได้เลยนะคะ 💜',
      size: 'xs',
      color: COLORS.grey,
      align: 'center',
      wrap: true,
    });
  }

  const footerContents = [];
  if (dashUrl) {
    footerContents.push({
      type: 'button',
      style: 'primary',
      color: COLORS.accent,
      height: 'sm',
      // ป้ายชี้เข้าตารางงาน (หน้าแดชบอร์ดเดิมเกษียณ 29 พ.ย. 69 — ลิงก์เด้งเข้าตาราง)
      action: { type: 'uri', label: '📋 เปิดตารางงาน', uri: dashUrl },
    });
  }
  footerContents.push({
    type: 'box',
    layout: 'horizontal',
    spacing: 'sm',
    contents: [
      {
        type: 'button',
        style: 'secondary',
        height: 'sm',
        action: { type: 'postback', label: '📈 รายงาน', data: 'action=report_menu', displayText: 'รายงาน' },
      },
      {
        type: 'button',
        style: 'secondary',
        height: 'sm',
        action: { type: 'postback', label: '💰 ค้างรับ', data: 'action=pending_payment', displayText: 'ค้างรับ' },
      },
      // กองลงบัญชี (รอเก็บ) — เปิดรายชื่อพร้อมปุ่มเก็บเงินรายใบ
      {
        type: 'button',
        style: 'secondary',
        height: 'sm',
        action: { type: 'postback', label: '📒 รอเก็บ', data: 'action=money_list&k=account', displayText: 'งานลงบัญชี' },
      },
    ],
  });

  return {
    type: 'flex',
    altText: `สรุปวันนี้ ${total} งาน รวม ${formatBaht(summary.total)}`,
    contents: {
      type: 'bubble',
      size: 'mega',
      body: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: 'md', contents: body },
      footer: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: 'md', paddingTop: 'none', contents: footerContents },
      styles: { body: { backgroundColor: COLORS.surface }, footer: { backgroundColor: COLORS.surface } },
    },
  };
}
