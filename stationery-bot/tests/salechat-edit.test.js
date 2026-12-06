// The "ขอแก้ไข" button on an order card sends "✏️ ขอแก้ไขออเดอร์ <เลขที่>" back into the chat (salechat/card.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEditText, parseConfirmText } from '../src/salechat/card.js';

test('the edit button text gives back the order number, with or without the emoji and extra spaces', () => {
  assert.equal(parseEditText('✏️ ขอแก้ไขออเดอร์ ORD-2569-00010'), 'ORD-2569-00010');
  assert.equal(parseEditText('ขอแก้ไขออเดอร์ ORD-2569-00010'), 'ORD-2569-00010');
  assert.equal(parseEditText('  ✏️   ขอแก้ไขออเดอร์   ORD-2569-00010 ค่ะ '), 'ORD-2569-00010');
});

test('other texts are not taken as an edit request, including the document edit button', () => {
  assert.equal(parseEditText('✏️ ขอแก้ไขเอกสาร'), null);
  assert.equal(parseEditText('✏️ ขอแก้ไขเอกสาร PJ-0012'), null);
  assert.equal(parseEditText('ขอแก้ไขออเดอร์'), null);
  assert.equal(parseEditText('ขอแก้ไขออเดอร์ NT-0004'), null);
  assert.equal(parseEditText('ยืนยันคำสั่งซื้อ ORD-2569-00010'), null);
  assert.equal(parseConfirmText('✏️ ขอแก้ไขออเดอร์ ORD-2569-00010'), null);
});
