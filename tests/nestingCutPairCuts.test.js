// เส้นตัดที่ร้านวาดเองบนเลเยอร์แยก (ไม่ได้ Group กับงาน) — host.jsx จับคู่กับงานข้างในเป็นชิ้นเดียว
// เทสต์กับ DOM ของ Illustrator แบบปลอม: เลเยอร์ / Path / Group / Text พอให้ np_scan, np_stockFor, np_placePiece ทำงาน
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'adobe', 'nesting-cut');
const HOST = readFileSync(path.join(ROOT, 'illustrator', 'host.jsx'), 'utf8');
const B = require('../adobe/nesting-cut/core/bridge.js');

const ORANGE = { typename: 'RGBColor', red: 232, green: 112, blue: 74 }; // ไม่ใช่สีแดงล้วน — ปลั๊กอินไม่นับเป็นเส้นตัดเอง
const PINK = { typename: 'RGBColor', red: 240, green: 150, blue: 190 };
const GREEN = { typename: 'RGBColor', red: 80, green: 160, blue: 60 };
const CUTCONTOUR = { typename: 'SpotColor', spot: { name: 'CutContour', color: { typename: 'CMYKColor', cyan: 0, magenta: 100, yellow: 0, black: 0 } }, tint: 100 };

let Z = 0;

// ---- เอกสารปลอม: พิกัด Illustrator (y ขึ้น) bounds = [ซ้าย, บน, ขวา, ล่าง] ----
function layer(doc, name) {
  const lay = { typename: 'Layer', name, parent: doc, layers: [], pageItems: [], visible: true, printable: true, locked: false };
  doc.layers.push(lay);
  return lay;
}

function boundsOf(pts) {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.max(...ys), Math.max(...xs), Math.min(...ys)];
}

class Item {
  constructor(typename, lay, props) {
    Object.assign(this, { typename, layer: lay, parent: lay, hidden: false, locked: false, note: '', name: '' }, props);
    this.absoluteZOrderPosition = ++Z;
    if (lay && lay.pageItems) lay.pageItems.unshift(this); // ชิ้นใหม่อยู่หน้าสุดของเลเยอร์
  }
  get position() {
    const b = this.geometricBounds;
    return [b[0], b[1]];
  }
}

class Path extends Item {
  constructor(lay, pts, props) {
    super('PathItem', lay, { stroked: false, filled: true, closed: true, guides: false, clipping: false, strokeWidth: 1, ...props });
    this.pts = pts.map((p) => p.slice());
  }
  get pathPoints() {
    return this.pts.map((p) => ({ anchor: p.slice(), leftDirection: p.slice(), rightDirection: p.slice() }));
  }
  get geometricBounds() {
    return boundsOf(this.pts);
  }
  get visibleBounds() {
    const b = this.geometricBounds;
    const h = this.stroked ? this.strokeWidth / 2 : 0;
    return [b[0] - h, b[1] + h, b[2] + h, b[3] - h];
  }
}

class Group extends Item {
  constructor(lay, kids, props) {
    super('GroupItem', lay, { clipped: false, ...props });
    this.pageItems = kids;
    kids.forEach((k) => {
      const top = k.layer.pageItems;
      if (top.includes(k)) top.splice(top.indexOf(k), 1); // อยู่ในกลุ่ม ไม่ใช่ชิ้นบนสุดของเลเยอร์
      k.parent = this;
    });
  }
  get geometricBounds() {
    return boundsOf(this.pageItems.flatMap((k) => [k.geometricBounds.slice(0, 2), k.geometricBounds.slice(2)]));
  }
  get visibleBounds() {
    return boundsOf(this.pageItems.flatMap((k) => [k.visibleBounds.slice(0, 2), k.visibleBounds.slice(2)]));
  }
}

class Text extends Item {
  constructor(lay, s, b, size) {
    super('TextFrame', lay, { contents: s, textRange: { characterAttributes: { size } }, matrix: { mValueA: 1, mValueB: 0, mValueC: 0, mValueD: 1 } });
    this.b = b;
  }
  get geometricBounds() {
    return this.b.slice();
  }
  get visibleBounds() {
    return this.b.slice();
  }
}

class Placed extends Item {
  constructor(lay, file, b) {
    super('PlacedItem', lay, { file: { name: encodeURI(file) } });
    this.b = b;
  }
  get geometricBounds() {
    return this.b.slice();
  }
  get visibleBounds() {
    return this.b.slice();
  }
}

// สี่เหลี่ยม (ใช้แทนสี่เหลี่ยมมุมมนก็ได้ — สิ่งที่นับคือ stroke/fill และกรอบ)
function rect(l, t, r, b) {
  return [
    [l, t],
    [r, t],
    [r, b],
    [l, b],
  ];
}

// ผลจาก vm อยู่คนละ realm — แปลงเป็นค่าธรรมดาก่อนเทียบ (deepStrictEqual เช็ก prototype ด้วย)
const plain = (x) => JSON.parse(JSON.stringify(x));
const list = (arr) => [...arr];

function hostWith(doc) {
  const ctx = vm.createContext({ $: { global: {} }, app: { documents: [doc], activeDocument: doc } });
  vm.runInContext(HOST + '\nthis.api = { np_scan: np_scan, NP: NP };', ctx);
  return ctx.api;
}

function newDoc(name = 'มะตำว.ai') {
  return { name, layers: [], selection: [] };
}

// ไฟล์แบบในรูปของร้าน: Layer 3 = เส้นตัดวาดเอง (สีส้ม) · Layer 2 = งาน (หลายชิ้น ไม่ได้ Group) · ครอบ = สี่เหลี่ยมพื้นขาว
function shopFile() {
  const doc = newDoc();
  const L3 = layer(doc, 'Layer 3');
  const L2 = layer(doc, 'Layer 2');
  const crop = layer(doc, 'ครอบ');
  const frame = new Path(crop, rect(64, 417, 276, 66), { filled: true, fillColor: { typename: 'RGBColor', red: 255, green: 255, blue: 255 } });
  const title = new Text(L2, 'มะต๋าว', [90, 400, 250, 345], 36);
  const sub = new Text(L2, 'กลิ่นใบเตย', [95, 340, 245, 300], 20);
  const pic = new Placed(L2, 'ลูกชิด.png', [88, 290, 252, 210]);
  const logo = new Group(L2, [new Path(L2, rect(130, 120, 200, 90), { fillColor: GREEN })]);
  const cut = new Path(L3, rect(65, 415, 275, 67), { stroked: true, filled: false, strokeColor: ORANGE });
  doc.selection = [cut, title, sub, pic, logo, frame];
  return { doc, cut, art: [title, sub, pic, logo, frame] };
}

test('เส้นตัดวาดเองบนเลเยอร์แยก + งานหลายชิ้น (ไม่ได้ Group) = 1 ชิ้น ใช้เส้นที่วาดไว้', () => {
  const { doc, cut } = shopFile();
  const api = hostWith(doc);
  const res = plain(api.np_scan({ cutNames: ['CutContour'] }));
  assert.equal(res.parts.length, 1, 'ได้แบบเดียว ไม่แตกเป็น 6 ชิ้น');
  assert.equal(res.paired, 1);
  const p = res.parts[0];
  assert.equal(p.paired.layer, 'Layer 3');
  assert.equal(p.paired.lines, 1);
  assert.equal(p.paired.art, 5, 'ตัวหนังสือ รูป โลโก้ และสี่เหลี่ยมครอบ อยู่ในชิ้นเดียวกัน');
  assert.equal(p.cut.length, 1, 'เส้นตัด = เส้นที่วาดไว้ (สีอะไรก็ได้)');
  assert.deepEqual(
    p.cut[0].points.map((q) => q.a),
    cut.pts,
  );
  // กรอบของชิ้น = งาน + เส้นตัด (ความหนาเส้นตัดไม่นับเป็น bleed)
  assert.deepEqual(p.vb, [64, 417, 276, 66]);
  assert.ok(p.texts.some((t) => t.s === 'มะต๋าว' && t.h === 36), 'อ่านตัวหนังสือในงานไปเดาชื่อลูกค้าได้เหมือนเดิม');
  assert.deepEqual(p.files, ['ลูกชิด.png']);
  // ชิ้นที่เก็บไว้: เส้นตัดอยู่หน้าสุด งานเรียงตามลำดับซ้อนเดิม (หน้าไปหลัง)
  const part = api.NP.parts[0];
  assert.equal(part.typename, 'NPMulti');
  assert.equal(part.items[0], cut);
  assert.equal(part.cuts.length, 1);
});

test('ไม่เลือกเส้นตัด / ไม่มีเส้นวาดเอง → เหมือนเดิม: ทีละชิ้นที่เลือก', () => {
  const { doc, art } = shopFile();
  doc.selection = art.slice(0, 3);
  const res = plain(hostWith(doc).np_scan({ cutNames: ['CutContour'] }));
  assert.equal(res.parts.length, 3);
  assert.equal(res.paired, 0);
  assert.ok(res.parts.every((p) => !p.paired));
});

test('ดวงที่ Group พร้อมเส้น CutContour ไว้แล้ว ไม่ถูกจับคู่ใหม่', () => {
  const doc = newDoc();
  const L1 = layer(doc, 'งาน');
  const done = new Group(L1, [
    new Path(L1, rect(0, 100, 100, 0), { stroked: true, filled: false, strokeColor: CUTCONTOUR }),
    new Path(L1, rect(10, 90, 90, 10), { fillColor: GREEN }),
  ]);
  // กรอบเส้นเดียวล้อมดวงนั้นไว้ (เช่น กรอบแผ่น) — ไม่ใช่เส้นตัดของดวงที่มีเส้นตัดอยู่แล้ว
  const border = new Path(L1, rect(-20, 120, 120, -20), { stroked: true, filled: false, strokeColor: PINK });
  doc.selection = [border, done];
  const res = plain(hostWith(doc).np_scan({ cutNames: ['CutContour'] }));
  assert.equal(res.parts.length, 2);
  assert.equal(res.paired, 0);
});

test('หลายดวงบนเลเยอร์เส้นตัดเดียวกัน → แยกเป็นดวงละชิ้น งานเข้าเส้นตัดของตัวเอง', () => {
  const doc = newDoc();
  const cutL = layer(doc, 'เส้นไดคัท');
  const artL = layer(doc, 'งาน');
  const c1 = new Path(cutL, rect(0, 100, 80, 0), { stroked: true, filled: false, strokeColor: ORANGE });
  const c2 = new Path(cutL, rect(100, 100, 180, 0), { stroked: true, filled: false, strokeColor: ORANGE });
  const a1 = new Text(artL, 'ร้านเอ', [10, 80, 70, 20], 20);
  const a2 = new Placed(artL, 'บี.png', [110, 90, 170, 10]);
  const a3 = new Text(artL, 'เล็ก', [120, 30, 160, 15], 8);
  doc.selection = [c1, c2, a1, a2, a3];
  const api = hostWith(doc);
  const res = plain(api.np_scan({ cutNames: ['CutContour'] }));
  assert.equal(res.parts.length, 2);
  assert.equal(res.paired, 2);
  assert.equal(api.NP.parts[0].items[0], c1);
  assert.deepEqual(list(api.NP.parts[0].art), [a1]);
  assert.equal(api.NP.parts[1].items[0], c2);
  assert.equal(api.NP.parts[1].art.length, 2);
});

test('รูด้านใน (เลเยอร์ + สีเดียวกับเส้นตัด) = เส้นตัดเพิ่ม · วงกลมตกแต่งในงาน = งานพิมพ์', () => {
  const doc = newDoc();
  const cutL = layer(doc, 'Layer 3');
  const artL = layer(doc, 'Layer 2');
  const outer = new Path(cutL, rect(0, 200, 200, 0), { stroked: true, filled: false, strokeColor: ORANGE });
  const hole = new Path(cutL, rect(90, 110, 110, 90), { stroked: true, filled: false, strokeColor: ORANGE });
  const ring = new Path(artL, rect(20, 180, 180, 20), { stroked: true, filled: false, strokeColor: GREEN });
  const pic = new Placed(artL, 'donut.png', [10, 190, 190, 10]);
  doc.selection = [outer, hole, ring, pic];
  const api = hostWith(doc);
  const res = plain(api.np_scan({ cutNames: ['CutContour'] }));
  assert.equal(res.parts.length, 1);
  assert.equal(res.parts[0].cut.length, 2, 'เส้นนอก + รูด้านใน');
  const part = api.NP.parts[0];
  assert.deepEqual(list(part.cuts), [outer, hole]);
  assert.ok(part.art.includes(ring) && part.art.includes(pic), 'วงตกแต่งสีเขียวบนเลเยอร์งาน = งานพิมพ์');
});

test('เส้นตัดสี CutContour / เลเยอร์ชื่อไดคัท มาก่อนกรอบเส้นอื่นที่ใหญ่กว่า', () => {
  const doc = newDoc();
  const L1 = layer(doc, 'Layer 1');
  const cut = new Path(L1, rect(10, 90, 90, 10), { stroked: true, filled: false, strokeColor: CUTCONTOUR });
  const deco = new Path(L1, rect(0, 100, 100, 0), { stroked: true, filled: false, strokeColor: PINK });
  const art = new Text(L1, 'ป้าแดง', [20, 80, 80, 20], 24);
  doc.selection = [deco, cut, art];
  const api = hostWith(doc);
  const res = plain(api.np_scan({ cutNames: ['CutContour'] }));
  assert.equal(res.parts.length, 1);
  assert.deepEqual(list(api.NP.parts[0].cuts), [cut]);
  assert.ok(api.NP.parts[0].art.includes(deco), 'กรอบชมพูเป็นงานพิมพ์ของดวงนั้น');
});

test('เส้นล่องหน (ไม่มีเส้น ไม่มีพื้น) ในดวงไม่ถูกนับเป็นชิ้นงาน', () => {
  const doc = newDoc();
  const cutL = layer(doc, 'Layer 3');
  const artL = layer(doc, 'Layer 2');
  const cut = new Path(cutL, rect(0, 100, 100, 0), { stroked: true, filled: false, strokeColor: ORANGE });
  const ghost = new Path(artL, rect(-5, 105, 105, -5), { stroked: false, filled: false });
  const art = new Text(artL, 'ร้าน', [10, 90, 90, 10], 24);
  doc.selection = [cut, ghost, art];
  const api = hostWith(doc);
  const res = plain(api.np_scan({ cutNames: ['CutContour'] }));
  assert.equal(res.parts.length, 1);
  assert.deepEqual(list(api.NP.parts[0].art), [art]);
  assert.deepEqual(res.parts[0].vb, [0, 100, 100, 0]);
});

test('เลือกแค่เส้นตัด (เลเยอร์งานล็อกไว้ / ไม่ได้เลือกงาน) → งานใต้เส้นมาด้วย ไม่ได้มาแต่เส้น', () => {
  const { doc, cut, art } = shopFile();
  doc.layers[1].locked = true; // Layer 2 ล็อก — Ctrl+A เลือกไม่ติด
  doc.selection = [cut];
  const api = hostWith(doc);
  const res = plain(api.np_scan({ cutNames: ['CutContour'] }));
  assert.equal(res.parts.length, 1);
  const p = res.parts[0];
  assert.equal(p.paired.layer, 'Layer 3');
  assert.equal(p.paired.art, 5, 'ตัวหนังสือ รูป โลโก้ (Layer 2 ที่ล็อกไว้) + สี่เหลี่ยมครอบ');
  assert.equal(p.paired.unselected, 5);
  assert.deepEqual(p.files, ['ลูกชิด.png'], 'ไฟล์รูปมาด้วย');
  const part = api.NP.parts[0];
  assert.equal(part.items[0], cut);
  for (const a of art) assert.ok(part.art.includes(a));
  assert.equal(part.art.filter((a) => a.typename === 'GroupItem').length, 1, 'ชิ้นในกลุ่มโลโก้ไม่ถูกนับซ้ำ');
});

test('เลือกแค่เส้นตัด: งานบนเลเยอร์ที่ซ่อน / ไม่พิมพ์ ไม่ติดมา · งานนอกเส้นไม่ติดมา', () => {
  const doc = newDoc();
  const cutL = layer(doc, 'Layer 3');
  const artL = layer(doc, 'Layer 2');
  const refL = layer(doc, 'ภาพอ้างอิง');
  const hidL = layer(doc, 'ซ่อน');
  refL.printable = false;
  hidL.visible = false;
  const cut = new Path(cutL, rect(0, 100, 100, 0), { stroked: true, filled: false, strokeColor: ORANGE });
  const art = new Text(artL, 'ร้าน', [10, 90, 90, 10], 24);
  new Placed(artL, 'นอกเส้น.png', [200, 90, 280, 10]);
  new Placed(refL, 'ref.png', [0, 100, 100, 0]);
  new Placed(hidL, 'old.png', [5, 95, 95, 5]);
  doc.selection = [cut];
  const api = hostWith(doc);
  const res = plain(api.np_scan({ cutNames: ['CutContour'] }));
  assert.equal(res.parts.length, 1);
  assert.deepEqual(list(api.NP.parts[0].art), [art]);
});

test('เลือกแค่เส้น ไม่มีงานใต้เส้น → เหมือนเดิม (ชิ้นเวกเตอร์ชิ้นเดียว)', () => {
  const doc = newDoc();
  const L1 = layer(doc, 'Layer 1');
  const line = new Path(L1, rect(0, 100, 100, 0), { stroked: true, filled: false, strokeColor: ORANGE });
  new Text(L1, 'ไกล', [300, 90, 380, 10], 24);
  doc.selection = [line];
  const res = plain(hostWith(doc).np_scan({ cutNames: ['CutContour'] }));
  assert.equal(res.parts.length, 1);
  assert.equal(res.paired, 0);
  assert.equal(res.parts[0].vectorOnly, true);
});

test('ปิดการจับคู่ได้ (pairCuts: false) → แบบเดิม', () => {
  const { doc } = shopFile();
  const res = hostWith(doc).np_scan({ cutNames: ['CutContour'], pairCuts: false });
  assert.equal(res.parts.length, 6);
});

// ---- วางชิ้นที่จับคู่ลงชีต: ทุกชิ้นย่อยไปตรงตำแหน่งที่เอนจินคิด · สำเนาเส้นตัดเป็นสี Spot ----
class P {
  constructor(typename, pts, doc) {
    this.typename = typename;
    this.pts = pts.map((p) => p.slice());
    this.children = [];
    this.doc = doc;
    this.parent = null;
  }
  all() {
    return this.pts.concat(...this.children.map((c) => c.all()));
  }
  get position() {
    const ps = this.all();
    return [Math.min(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))];
  }
  clone(doc) {
    const c = new P(this.typename, this.pts, doc);
    Object.assign(c, { stroked: this.stroked, filled: this.filled, strokeColor: this.strokeColor });
    this.children.forEach((k) => c.add(k.clone(doc)));
    return c;
  }
  add(c) {
    c.parent = this;
    this.children.push(c);
    return c;
  }
  shift(dx, dy) {
    this.pts = this.pts.map(([x, y]) => [x + dx, y + dy]);
    this.children.forEach((c) => c.shift(dx, dy));
  }
  duplicate(container) {
    const c = this.clone(container.doc);
    if (container.doc !== this.doc) c.shift(container.doc.offset[0], container.doc.offset[1]);
    return container.add(c);
  }
  translate(dx, dy) {
    this.shift(dx, dy);
  }
  rotate(angle) {
    const ps = this.all();
    const cx = (Math.min(...ps.map((p) => p[0])) + Math.max(...ps.map((p) => p[0]))) / 2 - 4.2;
    const cy = (Math.min(...ps.map((p) => p[1])) + Math.max(...ps.map((p) => p[1]))) / 2 + 9.7;
    const c = Math.cos((angle * Math.PI) / 180);
    const s = Math.sin((angle * Math.PI) / 180);
    const rot = (item) => {
      item.pts = item.pts.map(([x, y]) => [cx + c * (x - cx) - s * (y - cy), cy + s * (x - cx) + c * (y - cy)]);
      item.children.forEach(rot);
    };
    rot(this);
  }
  remove() {
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
  }
  get pathItems() {
    return {
      add: () => {
        const p = this.add(new P('PathItem', [], this.doc));
        p.setEntirePath = (arr) => (p.pts = arr.map((q) => q.slice()));
        Object.defineProperty(p, 'pathPoints', { get: () => p.pts.map((q) => ({ anchor: q.slice() })) });
        return p;
      },
    };
  }
  get groupItems() {
    return { add: () => this.add(new P('GroupItem', [], this.doc)) };
  }
}

test('ชิ้นที่จับคู่: วางตรงตำแหน่งเอนจินทุกมุมหมุน · เส้นตัดในแผ่นเป็นสี Spot ส่วนต้นฉบับไม่เปลี่ยน', () => {
  const ctx = vm.createContext({
    $: { global: {} },
    ElementPlacement: { PLACEATEND: 'end', PLACEATBEGINNING: 'begin', PLACEBEFORE: 'before' },
    Transformation: { CENTER: 'center' },
    SpotColor: function SpotColor() {},
  });
  vm.runInContext(HOST + '\nthis.api = { np_stockFor: np_stockFor, np_placePiece: np_placePiece, NP: NP };', ctx);
  const { api } = ctx;

  const srcDoc = { offset: [0, 0] };
  const layoutDoc = { offset: [-21.5, 44.75] };
  const cutPts = rect(300, 560, 400, 480);
  const artPts = [
    [310, 550],
    [390, 550],
    [350, 490],
  ];
  const cut = Object.assign(new P('PathItem', cutPts, srcDoc), { stroked: true, filled: false, strokeColor: ORANGE });
  const art = Object.assign(new P('PathItem', artPts, srcDoc), { stroked: false, filled: true });
  api.NP.parts = [{ typename: 'NPMulti', items: [cut, art], cuts: [cut], art: [art], layer: 'Layer 3' }];
  api.NP.stock = [];
  api.NP.cutSpot = { name: 'CutContour' };
  const layer = new P('Layer', [], layoutDoc);
  const [ox, oy] = [500, 1500];

  for (const angle of [0, 90, 180, 270, 45, 15]) {
    const cmd = B.placementForIllustrator({ angle, tx: 40.5, ty: 77.25 });
    const g = api.np_placePiece(api.np_stockFor(0, layer), layer, { ...cmd, name: 'x' }, ox, oy);
    assert.equal(g.children.length, 1, 'จุดช่วยต้องถูกลบทิ้ง');
    const [gc, ga] = g.children[0].children;
    for (const [got, src] of [
      [gc.pts, cutPts],
      [ga.pts, artPts],
    ]) {
      src.forEach((p, i) => {
        const want = B.applyIllustratorPlacement(p, cmd, ox, oy);
        assert.ok(Math.abs(got[i][0] - want[0]) < 1e-6 && Math.abs(got[i][1] - want[1]) < 1e-6, `angle ${angle} จุด ${i}`);
      });
    }
    assert.equal(gc.strokeColor.spot.name, 'CutContour', 'สำเนาเส้นตัด = สี Spot CutContour');
    assert.equal(gc.filled, false);
  }
  assert.equal(cut.strokeColor, ORANGE, 'เส้นต้นฉบับในไฟล์ของร้านไม่ถูกเปลี่ยนสี');
});

// ---- แผง: พรีวิวไม่หนี · ซูมได้ · ไม่สลับหน้าระหว่างลากแผง ----
test('แผงแคบ: พรีวิวอยู่นอกส่วนที่เลื่อน + ปุ่มซูม · ลากแผงแล้วสลับหน้าตอนหยุดเท่านั้น', () => {
  const html = readFileSync(path.join(ROOT, 'illustrator.html'), 'utf8');
  const main = readFileSync(path.join(ROOT, 'illustrator', 'main.js'), 'utf8');
  const css = readFileSync(path.join(ROOT, 'illustrator', 'panel.css'), 'utf8');
  const at = (s) => html.indexOf(s);
  assert.ok(at('id="steps"') < at('id="previewTop"') && at('id="previewTop"') < at('id="scroller"'), 'พรีวิวอยู่ระหว่างหัวแผงกับส่วนที่เลื่อน');
  for (const id of ['pzIn', 'pzOut', 'pzFit', 'btnPvMini']) assert.ok(at(`id="${id}"`) > 0, id);
  assert.match(main, /id === 'previewCard' \? \$\('previewTop'\)/, 'แผงแคบย้ายการ์ดพรีวิวไปบนสุด');
  const onResize = main.slice(main.indexOf('function onPanelResize'), main.indexOf('function renderSheets'));
  const raf = onResize.slice(onResize.indexOf('requestAnimationFrame'), onResize.indexOf('clearTimeout'));
  assert.ok(!/placeLayout/.test(raf), 'ระหว่างลาก (ทุกเฟรม) ไม่สลับหน้า');
  assert.match(onResize, /setTimeout\(function \(\) \{\s*if \(placeLayout\(false\)\)/, 'สลับกว้าง/แคบตอนหยุดลาก');
  assert.match(main, /addEventListener\(\s*'wheel'[\s\S]{0,200}preventDefault/, 'ล้อเมาส์ซูม ไม่เลื่อนแผง');
  // ไม่ใช้ clamp()/min()/max() ของ CSS — Illustrator รุ่นเก่า (CEP 9–10, Chromium 61–74) ไม่รู้จัก
  assert.ok(!/:\s*(clamp|min|max)\(/.test(css), 'CSS clamp/min/max');
});
