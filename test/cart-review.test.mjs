import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkoutLines, parseCartReview, parseGuestCheckoutCart, reviewGuestCart } from '../src/server/cart-review.mjs';

const body = { revision: 1, totalCents: 4900, lines: [
  { id: 'momo', quantity: 2, unitPriceCents: 1450 },
  { id: 'lunch', quantity: 1, unitPriceCents: 2000 },
] };
const menu = { revision: 2, currency: 'AUD', categories: [{ id: 'mains', name: 'Mains' }],
  items: [{ id: 'momo', name: 'Vegetable Momo', priceCents: 1500 }] };

test('cart review permits only bounded, unique line items with a consistent total', () => {
  assert.deepEqual(parseCartReview(body), body);
  for (const bad of [
    null, {}, { ...body, totalCents: 1 }, { ...body, revision: -1 }, { ...body, note: 'local only' },
    { ...body, lines: [] }, { ...body, lines: [body.lines[0], body.lines[0]] },
    ...[0, 100, 1.5].map(quantity => ({ ...body, lines: [{ ...body.lines[0], quantity }] })),
    { ...body, lines: [{ ...body.lines[0], id: 'bad id' }] },
    { ...body, lines: [{ ...body.lines[0], unitPriceCents: 100_000_000 }] },
  ]) assert.equal(parseCartReview(bad), null);
});

test('guest checkout accepts a bounded line note without exposing it through pricing or cart review', () => {
  const line = { id: 'momo', quantity: 1, unitPriceCents: 1500 };
  const original = { revision: 2, totalCents: 1500, lines: [line] };
  const withNote = note => ({ ...original, lines: [{ ...line, note }] });
  const parsed = parseGuestCheckoutCart(withNote('  Sauce on the side  '));
  assert.equal(parsed.lines[0].note, 'Sauce on the side');
  assert.deepEqual(parseGuestCheckoutCart(withNote(' ')), original);
  assert.equal(parseGuestCheckoutCart(withNote('x'.repeat(160))).lines[0].note.length, 160);
  assert.equal(parseGuestCheckoutCart(withNote('x'.repeat(161))), null);
  assert.equal(parseGuestCheckoutCart(withNote({ text: 'not plain text' })), null);
  assert.equal(parseCartReview(withNote('not accepted by cart review')), null);
  assert.equal(checkoutLines(parsed, menu)[0].note, undefined);
});

test('cart review uses the server menu and proposes updated prices or removals', () => {
  assert.deepEqual(reviewGuestCart(body, menu), {
    kind: 'changed', currency: 'AUD', menu, totalCents: 3000, changes: [
      { id: 'momo', kind: 'price', name: 'Vegetable Momo', beforeCents: 1450, afterCents: 1500 },
      { id: 'lunch', kind: 'unavailable' },
    ],
  });
  const matching = { ...body, revision: 2, totalCents: 3000, lines: [{ id: 'momo', quantity: 2, unitPriceCents: 1500 }] };
  assert.deepEqual(reviewGuestCart(matching, menu), { kind: 'ready', revision: 2, currency: 'AUD', totalCents: 3000 });
  assert.deepEqual(reviewGuestCart({ ...matching, revision: 1 }, menu).changes, []);
});

test('reviews configured variants separately, recomputes extras, and never substitutes a missing choice', () => {
  const configured = { ...menu, items: [{ ...menu.items[0], choices: [
    { id: 'size', kind: 'required', name: 'Size', options: [
      { id: 'regular', name: 'Regular', priceCents: 0 }, { id: 'large', name: 'Large', priceCents: 200 },
    ] },
    { id: 'extras', kind: 'extras', name: 'Extras', options: [{ id: 'sauce', name: 'Sauce', priceCents: 100 }] },
  ] }] };
  const large = { id: 'momo', quantity: 1, unitPriceCents: 1800, optionIds: ['large', 'sauce'] };
  const regular = { id: 'momo', quantity: 1, unitPriceCents: 1500, optionIds: ['regular'] };
  assert.equal(reviewGuestCart(parseCartReview({ revision: 2, totalCents: 3300, lines: [large, regular] }), configured).kind, 'ready');
  assert.equal(parseCartReview({ revision: 2, totalCents: 3600, lines: [large, { ...large, optionIds: ['sauce', 'large'] }] }), null);
  assert.equal(parseCartReview({ revision: 2, totalCents: 1800, lines: [{ ...large, optionIds: ['large', 'large'] }] }), null);
  const underquoted = parseCartReview({ revision: 2, totalCents: 1, lines: [{ ...large, unitPriceCents: 1 }] });
  assert.equal(reviewGuestCart(underquoted, configured).totalCents, 1800);
  for (const optionIds of [[], ['large', 'regular'], ['regular', 'retired']]) {
    const review = reviewGuestCart({ revision: 2, lines: [{ ...large, optionIds }, regular] }, configured);
    assert.equal(review.totalCents, 1500);
    assert.equal(review.changes[0].kind, 'choices');
  }
});

test('cart review accepts an exact deal fingerprint and rejects malformed or stale contents', () => {
  const dealKey = 'a'.repeat(64);
  const draft = { revision: 2, totalCents: 2500, lines: [{ id: 'deal', quantity: 1, unitPriceCents: 2500, dealKey }] };
  assert.deepEqual(parseCartReview(draft), draft);
  assert.equal(parseCartReview({ ...draft, lines: [{ ...draft.lines[0], dealKey: 'x'.repeat(64) }] }), null);
  assert.equal(parseCartReview({ ...draft, lines: [{ ...draft.lines[0], optionIds: ['custom'] }] }), null);
  const current = { revision: 2, items: [{ id: 'deal', name: 'Combo', priceCents: 2500, dealKey: 'b'.repeat(64) }] };
  assert.deepEqual(reviewGuestCart(draft, current).changes, [{ id: 'deal', kind: 'deal', name: 'Combo' }]);
});
