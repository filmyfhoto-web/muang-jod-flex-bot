import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

/* เว็บแอป — ยุคระบบใหม่ (ร้านสั่ง 29 พ.ย. 69: ส่งภาพแดชบอร์ด+สมุดลูกค้ามาแล้ว
 * บอก "ย้ายไปใช้ระบบใหม่ ลบพวกนี้ทิ้งได้เลยค่ะ" ต่อจากที่ขอ "มีแค่ 2 หน้า
 * คล้าย ๆ ไฟล์ excel ไม่ต้องซับซ้อน ไม่ต้องมีหลายหน้า")
 *
 * หน้าใช้งานเหลือชุดเรียบ: คิดราคา (/app/price) · ใบงานตาราง (/app/sheet) ·
 * ใบขอราคาคู่ค้า (/app/quote) — หน้าเก่าทั้งชุด (แดชบอร์ด /app/, สมุดลูกค้า,
 * บัญชีรายวัน, ขายหน้าร้าน, สมุดเขียนมือ, คิวละเอียด) ปิดทางเข้าที่เซิร์ฟเวอร์:
 * ลิงก์เก่าในแชต/ไอคอนที่เคยติดหน้าจอ เด้งเข้าระบบใหม่ ไม่แตก 404 และไม่มี
 * เมนู/การ์ดไหนพาไปอีก (ไฟล์หน้าเก่ายังอยู่ในโค้ดเผื่อร้านขอคืน แต่เสิร์ฟไม่ได้)
 * สองหน้าที่ไม่ใช่ "หน้าในเมนู" ยังเสิร์ฟตามเดิม: จดด่วน /app/jot (แผ่นฟอร์ม
 * ที่เด้งจากปุ่มในแชต — quickFormUrl/LIFF_ID_QUICK) และ /app/categories
 * (เปิดจากคำสั่ง "จัดหมวด" เท่านั้น)
 * เทสต์หน้าเก่ารายไฟล์ (bookPage/ledgerPage/posPage/handNotes/chatOrders ฯลฯ)
 * คงไว้เป็นบันทึกพฤติกรรมของโค้ดที่เก็บสำรอง */

const read = (p) => readFileSync(new URL(`../public/liff/${p}`, import.meta.url), 'utf8');
const server = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');

test('เว็บแอป: manifest เปิดมาที่ตารางงาน (ระบบใหม่) และไอคอนมีไฟล์จริง', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  // 30 พ.ย. 69 "สร้างแอพเพื่อเข้าได้ทั้งหมด...ทุกหน้าในแอพเดียว" — ไอคอนแอป
  // เปิดมาที่หน้ารวม (เดิม /app/jot/ → /app/sheet/ ตอนย้ายระบบ → /app/home/)
  assert.equal(m.start_url, '/app/home/');
  assert.equal(m.scope, '/app/');
  assert.equal(m.display, 'standalone');
  assert.equal(m.name, 'ม่วงจดให้');
  assert.ok(m.icons.length >= 2, 'ต้องมีไอคอนอย่างน้อยสองขนาด');
  for (const icon of m.icons) {
    assert.ok(existsSync(new URL('../public' + icon.src, import.meta.url)), `ไอคอน ${icon.src} ไม่มีไฟล์จริง`);
  }
});

test('เว็บแอป: หน้าเก่าปิดทางเข้าที่เซิร์ฟเวอร์ — ลิงก์เก่าเด้งเข้าระบบใหม่ ไม่ใช่ 404', () => {
  const block = server.slice(server.indexOf('const RETIRED'), server.indexOf('express.static(\'public/liff\''));
  assert.ok(block.length > 50, 'ด่านหน้าเก่าต้องมาก่อน static ของ /app');
  for (const key of ["'': 'sheet/'", "book: 'sheet/?tab=cust'", "ledger: 'sheet/'", "pos: 'sheet/'", "note: 'sheet/'", "orders: 'sheet/'"]) {
    assert.ok(block.includes(key), key);
  }
  assert.ok(block.includes('res.redirect(302'), 'เด้งแบบ 302 — เผื่อร้านขอหน้าไหนคืนภายหลัง');
  // ลิงก์ liff.line.me/<id>/<หน้า> เปิด /app พร้อม liff.state — ต้องพาไปหน้าที่ขอ
  // ไม่ใช่กลืนแล้วเด้งเข้าตาราง (บั้กที่ร้านเจอ 30 พ.ย. 69 "เข้าแล้วเด้ง")
  assert.ok(block.includes("req.query['liff.state']"), 'ประตู LIFF ต้องอ่าน liff.state');
  // ในแอปไลน์ SDK ต้องพาไปเอง — เสิร์ฟหน้าสะพาน liff.init ไม่ใช่ 302
  // (302 ทำ liff.init หน้าปลายทางค้างหมุน — ร้านเจอ 30 พ.ย. 69)
  assert.ok(block.includes("/\\bLine\\//i.test(String(req.get('user-agent')"), 'แยกทางในไลน์/นอกไลน์');
  assert.ok(block.includes('static.line-scdn.net/liff'), 'หน้าสะพานโหลด SDK จริง');
  assert.ok(block.includes("replace(/</g, '\\\\u003c')"), 'ปลายทางฝังแบบกัน </script>');
  // เบราว์เซอร์ใน LINE เคยจำ 302 ยุคกลืน state แล้วเสิร์ฟซ้ำ — คำตอบเด้งห้ามถูกจำ
  assert.ok(block.includes("res.set('Cache-Control', 'no-store')"), 'คำตอบเด้งต้อง no-store');
  assert.ok(block.includes("!state.startsWith('//') && !state.includes('..')"), 'รับเฉพาะเส้นทางภายใน');
  // จดด่วนกับจัดหมวดไม่อยู่ในรายการปิด (ปุ่มในแชตยังใช้)
  assert.ok(!/RETIRED = \{[^}]*jot/s.test(server));
  assert.ok(!/RETIRED = \{[^}]*categories/s.test(server));
  // /app/index.html ตรง ๆ ก็ต้องโดนด่านเดียวกัน
  assert.ok(block.includes("replace(/\\.html$/, '')"));
});

test('เว็บแอป: สี่หน้าผูกกันเป็นแถบเดียว จด·ใบงาน·คิดราคา·ขอราคา และไม่ชี้กลับหน้าเกษียณ', () => {
  /* 30 พ.ย. 69 ร้านขอหน้าจดระบบเดิมกลับเข้าชุด ("ขอหน้าจดงานระบบเดิมได้ไหมคะ
   * แต่ใบงานตารางให้เป็นอีกหน้าเป็นรวมใบจดงาน") — แถบล่างจึงเป็นสี่แท็บ
   * และกฎ "ห้ามมีแท็บจด" ของวันก่อนหน้าถูกยกเลิก */
  const pages = {
    'jot/index.html': '/app/jot/', 'sheet/index.html': '/app/sheet/',
    'price/index.html': '/app/price/', 'quote/index.html': '/app/quote/',
  };
  for (const [file, self] of Object.entries(pages)) {
    const html = read(file);
    const nav = html.slice(html.indexOf('<nav class="appbar"'), html.indexOf('</nav>'));
    for (const href of Object.values(pages)) {
      assert.ok(nav.includes(`href="${href}"`), `${file} ขาดแท็บ ${href}`);
    }
    assert.ok(new RegExp(`class="on"[^>]*href="${self}"|href="${self}" class="on"`).test(nav),
      `${file} แท็บตัวเองต้องติดสว่าง`);
    for (const old of ['href="/app/"', '/app/book/', '/app/ledger/', '/app/pos/', '/app/note/', '/app/orders/']) {
      assert.ok(!html.includes(old), `${file} ยังชี้หน้าเกษียณ ${old}`);
    }
    // แตะรูปม่วงที่หัวหน้า = กลับหน้ารวมทุกแอป (30 พ.ย. 69)
    assert.ok(html.includes('class="homelink" href="/app/home/"'), `${file} ไม่มีปุ่มกลับหน้ารวม`);
  }
  // สมุดลูกค้าเดิมเด้งมาที่แท็บลูกค้า — หน้าตารางต้องรับ deep link นั้นจริง
  const sheet = read('sheet/index.html');
  assert.ok(sheet.includes("qp.get('cust')"), 'กรองเจ้าจากลิงก์ ?cust=');
  assert.ok(sheet.includes("qp.get('tab') === 'cust'"), 'เปิดแท็บลูกค้าจาก ?tab=cust');
});

test('หน้ารวมทุกแอป (/app/home): แผ่นครบหกหน้า ไม่แตะ API และสอนติดตั้งเป็นแอป', () => {
  /* ร้านขอ (30 พ.ย. 69): "สร้างแอพเพื่อเข้าได้ทั้งหมดได้ไหม จะได้เข้าได้
   * ทุกหน้าในแอพเดียว" — หน้ารวมเป็นหน้าแรกของแอปติดหน้าจอ แตะแผ่นเข้าหน้า */
  const home = read('home/index.html');
  for (const href of ['/app/jot/', '/app/sheet/', '/app/price/', '/app/quote/', '/app/game/', '/sign/']) {
    assert.ok(home.includes(`href="${href}"`), `หน้ารวมขาดแผ่น ${href}`);
  }
  // หน้ารวมเป็นหน้าสถิตล้วน: ไม่มี API ไม่มี LIFF — เปิดได้ทันทีไม่ต้องล็อกอิน
  assert.ok(!home.includes("fetch('/api"), 'หน้ารวมต้องไม่แตะ API');
  assert.ok(!home.includes('static.line-scdn.net'), 'หน้ารวมไม่ต้องโหลด LIFF');
  assert.ok(home.includes('href="/app/manifest.webmanifest"'));
  // สอนติดตั้ง: iPhone บอกทางแชร์ · Android มีปุ่มเมื่อเบราว์เซอร์อนุญาต
  // และเปิดจากไอคอนแอปแล้วกล่องสอนต้องหาย (display-mode: standalone)
  assert.ok(home.includes('เพิ่มลงหน้าจอโฮม'));
  assert.ok(home.includes("addEventListener('beforeinstallprompt'"));
  assert.ok(home.includes('@media (display-mode: standalone) { .install { display: none; } }'));
});

/* ร้านย้ำ: "อยากสร้างเป็นแอพออกมาค่ะ แต่ก็สามารถทำงานใน ม่วงจดในไลน์ได้" —
 * ฟอร์มจดด่วน (แผ่นทับแชต) ยังเป็นเว็บเดียวกันสองประตู ปุ่มติดตั้งคงเดิม */
test('ปุ่มติดตั้งแอป กดเดียวขึ้นกล่องติดตั้ง — ใน LINE ไม่มีวันโผล่มากวน', () => {
  const html = read('jot/index.html');
  const js = read('jot/script.js');
  assert.ok(html.includes('<div class="install" id="install" hidden>'), 'แถบติดตั้งต้องซ่อนมาแต่แรก');
  assert.match(js, /addEventListener\('beforeinstallprompt'/);
  assert.match(js, /installEvent\.prompt\(\)/);
  assert.match(js, /if \(!off && !quick\) \$\('#install'\)\.hidden = false/);
  assert.match(js, /muangjod\.install\.dismissed/);
});

/* กติกาดีไซน์เดิม ("ไม่เอาขอบมน" / จอกว้าง 740px) คงไว้เฉพาะหน้าที่ยังเสิร์ฟ
 * จากยุคนั้น (จดด่วน/จัดหมวด) — หน้าชุดเกษียณถูกปิดทางเข้าแล้ว 29 พ.ย. 69 */
test('ไม่เอาขอบมน: หน้าที่ยังเสิร์ฟจากยุคเดิมเป็นเหลี่ยม เหลือได้เฉพาะวงกลมแท้ ๆ', () => {
  for (const page of ['jot/index.html', 'jot/style.css', 'categories/index.html']) {
    const src = read(page);
    const bad = [...src.matchAll(/border-radius:\s*([^;"}]+)/g)]
      .map((m) => m[1].trim())
      .filter((v) => !(v === '0' || v === '50%' || v === 'var(--r)' || v === 'var(--radius)'));
    assert.deepEqual(bad, [], `${page} ยังมีขอบมน: ${bad.join(', ')}`);
    const tok = /--r(?:adius)?:\s*([^;]+);/.exec(src);
    if (tok) assert.equal(tok[1].trim(), '0', `${page} โทเคนมุมยังมน`);
  }
});

test('จอกว้างขยายคอลัมน์เป็น 740px — มือถือยังเป็น 430 เหมือนเดิม (หน้ายุคเดิมที่ยังเสิร์ฟ)', () => {
  for (const page of ['jot/style.css', 'categories/index.html']) {
    const src = read(page);
    assert.ok(src.includes('@media (min-width: 820px)'), `${page} ไม่มีกติกาจอกว้าง`);
    assert.ok(src.includes('max-width: 740px'), `${page} ไม่ได้ขยายคอลัมน์`);
    assert.ok(src.includes('430px'), `${page} ค่าตั้งต้นมือถือหาย`);
  }
  assert.ok(read('jot/style.css').includes('calc((100% - 740px) / 2)'), 'แถบบันทึกไม่ตามคอลัมน์กว้าง');
});
