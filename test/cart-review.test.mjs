import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCartReview, reviewGuestCart } from '../src/server/cart-review.mjs';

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
