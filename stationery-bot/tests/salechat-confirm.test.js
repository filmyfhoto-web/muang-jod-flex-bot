// The "ยืนยันคำสั่งซื้อ" button on the customer's order card (salechat/card.js): it sends the order number back, and the bot reads it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCustomerCard, confirmText, parseConfirmText } from '../src/salechat/card.js';

const ORDER = {
  order_no: 'ORD-2569-00001',
  order_date: '2026-12-04',
  customer_name: 'FILM',
  subtotal: 110,
  total: 110,
  vat_rate: 0,
  vat_amount: 0,
  fulfil: 'pickup',
};

test('the customer card has a button that sends the order number back as the confirmation', () => {
  const card = buildCustomerCard({ order: ORDER, items: [{ name: 'ตรายาง', qty: 1, unit_price: 110, line_total: 110 }] }, { shopName: 'ร้านทดสอบ' });
  const buttons = card.contents.footer.contents.filter((c) => c.type === 'button');
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].action.type, 'message');
  assert.equal(buttons[0].action.label, 'ยืนยันคำสั่งซื้อ');
  assert.equal(buttons[0].action.text, 'ยืนยันคำสั่งซื้อ ORD-2569-00001');
  assert.equal(parseConfirmText(buttons[0].action.text), 'ORD-2569-00001');
});

test('a card without an order number gets no button', () => {
  const card = buildCustomerCard({ order: { customer_name: 'x', subtotal: 0, total: 0, vat_rate: 0, vat_amount: 0 }, items: [] });
  assert.equal(card.contents.footer.contents.some((c) => c.type === 'button'), false);
});

test('only the confirm text with a real order number counts as a confirmation', () => {
  assert.equal(parseConfirmText('ยืนยันคำสั่งซื้อ ORD-2569-00004'), 'ORD-2569-00004');
  assert.equal(parseConfirmText('  ยืนยันคำสั่งซื้อ   ORD-2569-00004  '), 'ORD-2569-00004');
  assert.equal(parseConfirmText('ยืนยันคำสั่งซื้อ ORD-2569-00004 ค่ะ'), 'ORD-2569-00004');
  assert.equal(parseConfirmText(confirmText('ORD-2569-00009')), 'ORD-2569-00009');
  assert.equal(parseConfirmText('ยืนยัน ORD-2569-00004'), null);
  assert.equal(parseConfirmText('ยืนยันคำสั่งซื้อ NT-0004'), null);
  assert.equal(parseConfirmText('ยืนยันคำสั่งซื้อ'), null);
  assert.equal(parseConfirmText('ขอการ์ดยืนยัน NT-0004'), null);
});
