import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { GuestCart } from '../../../src/app/t/[tableToken]/guest-cart';

const table = { venueName: 'QA Bistro', floorName: 'Upstairs', tableLabel: 'Ama Dablam' };
const items = [{ id: 'momo', categoryId: 'mains', name: 'Vegetable Momo', priceCents: 1450,
  description: '', photoUrl: '', dietary: [], allergens: [] }];
const menu = { revision: 4, currency: 'AUD', categories: [{ id: 'mains', name: 'Mains' }], items };
const key = 'restaurant:guest-cart:v1:test-table';
const cart = () => within(screen.getByRole('region', { name: /Your order|Preserved cart/ }));
const add = () => fireEvent.click(screen.getByRole('button', { name: 'Add Vegetable Momo to cart' }));
const show = (id) => {
  window.history.replaceState(null, '', id);
  fireEvent(window, new Event('hashchange'));
};
const viewCart = (extra = {}) => render(<GuestCart scope="test-table" menu={menu} table={table} ordering="open" {...extra} />);

beforeEach(() => {
  jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});
afterEach(() => jest.restoreAllMocks());

test('switches between menu and order, edits quantities and calculates AUD totals', () => {
  viewCart();
  expect(screen.getByRole('heading', { level: 1, name: /QA Bistro.*Ama Dablam/ })).toBeVisible();
  expect(screen.queryByText('Restaurant Solution')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Order 0' })).toHaveAttribute('href', '#order');
  show('#order');
  expect(document.getElementById('order')).toContainElement(screen.getByRole('heading', { name: /QA Bistro.*Ama Dablam/ }));
  expect(cart().getByText('Your cart is empty')).toBeVisible();
  expect(cart().getByRole('link', { name: 'Return to menu' })).toHaveAttribute('href', '#menu');
  show('#menu');
  add();
  show('#order');
  expect(screen.getByRole('heading', { name: /QA Bistro.*Ama Dablam/ })).toBeVisible();
  expect(within(screen.getByRole('banner')).getByText('Upstairs')).toBeVisible();
  fireEvent.click(cart().getByRole('button', { name: 'Increase Vegetable Momo quantity' }));
  expect(cart().getByText('Qty 2')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Order 2' })).toHaveAttribute('aria-current', 'page');
  expect(cart().getByText(/Cart total/).parentElement).toHaveTextContent('$29.00');
  expect(cart().getByRole('button', { name: /Continue to payment/ })).toBeDisabled();
  for (let i = 0; i < 2; i++) fireEvent.click(cart().getByRole('button', { name: 'Decrease Vegetable Momo quantity' }));
  expect(cart().getByText('Your cart is empty')).toBeVisible();
  expect(localStorage.getItem(key)).toBeNull();
});

test('restores only the matching table draft and keeps its saved estimate after a new price', () => {
  const page = viewCart();
  add();
  show('#order');
  fireEvent.click(cart().getByText('Add note'));
  fireEvent.change(cart().getByRole('textbox', { name: 'Note for Vegetable Momo' }), { target: { value: 'No chilli' } });
  page.unmount();
  const different = viewCart({ scope: 'other-table' });
  expect(cart().getByText('Your cart is empty')).toBeVisible();
  different.unmount();
  viewCart({ menu: { ...menu, items: [{ ...items[0], priceCents: 1500 }] } });
  expect(cart().getByText(/Cart total/).parentElement).toHaveTextContent('$14.50');
  expect(cart().getByText(/Menu price changed/)).toBeVisible();
  fireEvent.click(cart().getByText('Edit note'));
  expect(cart().getByRole('textbox', { name: 'Note for Vegetable Momo' })).toHaveValue('No chilli');
});

test('shows the offline treatment and preserves the draft while reconnecting', () => {
  const link = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
  viewCart();
  add();
  show('#order');
  link.mockReturnValue(false);
  fireEvent(window, new Event('offline'));
  expect(screen.getByRole('status')).toHaveTextContent('Connection lost');
  expect(screen.getByText('Offline')).toBeVisible();
  expect(cart().getByText('Qty 1')).toBeVisible();
  expect(JSON.parse(localStorage.getItem(key))).toEqual([{ id: 'momo', quantity: 1, displayName: 'Vegetable Momo', quotedUnitCents: 1450, quotedRevision: 4 }]);
  link.mockReturnValue(true);
  fireEvent(window, new Event('online'));
  expect(screen.queryByRole('status')).toBeNull();
});

test.each(['paused', 'outside_hours', 'hours_unavailable'])('keeps the cart read-only while service is %s', ordering => {
  localStorage.setItem(key, JSON.stringify([{ id: 'momo', quantity: 1, note: 'No chilli' }]));
  viewCart({ ordering });
  expect(screen.queryByRole('button', { name: /Add Vegetable Momo/ })).toBeNull();
  show('#order');
  expect(cart().getByText('Note: No chilli')).toBeVisible();
  expect(cart().getByText('Qty 1')).toBeVisible();
  expect(cart().queryByRole('button', { name: /Increase|Decrease/ })).toBeNull();
  expect(cart().getByRole('link', { name: 'Browse menu (read-only)' })).toBeVisible();
  expect(cart().getByRole('button', { name: /Continue to payment/ })).toBeDisabled();
});

test('does not price dishes absent from the visible menu and lets the guest remove them', () => {
  localStorage.setItem(key, JSON.stringify([{ id: 'out-of-window', quantity: 2 }, { id: 'momo', quantity: 1 }]));
  viewCart();
  show('#order');
  expect(cart().getByText(/Available items subtotal/).parentElement).toHaveTextContent('$14.50');
  fireEvent.click(cart().getByRole('button', { name: 'Remove unavailable item' }));
  expect(cart().getByText(/Cart total/).parentElement).toHaveTextContent('$14.50');
});

test('ignores malformed saved carts and works if storage is denied', () => {
  localStorage.setItem(key, 'not a valid draft');
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('blocked'); });
  viewCart();
  add();
  show('#order');
  expect(cart().getByText('Qty 1')).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('can’t save your cart');
});

const restoreFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = restoreFetch; });

test('shows a server price change without changing the draft until the guest accepts', async () => {
  const updatedMenu = { ...menu, revision: 5, items: [{ ...items[0], priceCents: 1500 }] };
  globalThis.fetch = jest.fn()
    .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ kind: 'changed', menu: updatedMenu,
      totalCents: 1500, changes: [{ id: 'momo', kind: 'price', name: 'Vegetable Momo', beforeCents: 1450, afterCents: 1500 }] }) })
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ kind: 'ready', totalCents: 1500 }) });
  viewCart({ reviewUrl: '/cart-review' });
  add();
  show('#order');
  fireEvent.click(cart().getByText('Add note'));
  fireEvent.change(cart().getByRole('textbox', { name: 'Note for Vegetable Momo' }), { target: { value: 'No chilli' } });
  fireEvent.click(cart().getByRole('button', { name: 'Check cart' }));
  const panel = within(await screen.findByRole('region', { name: 'Review changed cart' }));
  expect(panel.getByText('1 × Vegetable Momo')).toBeVisible();
  expect(panel.getByText('Previous total (AUD)').parentElement).toHaveTextContent('$14.50');
  expect(panel.getByText('Updated total (AUD)').parentElement).toHaveTextContent('$15.00');
  expect(panel.getByRole('button', { name: 'Accept updated cart' })).toBeDisabled();
  expect(document.activeElement).toBe(panel.getByRole('heading'));
  expect(JSON.parse(localStorage.getItem(key))[0]).toMatchObject({ quotedUnitCents: 1450, note: 'No chilli' });
  expect(globalThis.fetch.mock.calls[0][1].body).not.toContain('No chilli');
  fireEvent.click(panel.getByRole('checkbox', { name: /I accept/ }));
  fireEvent.click(panel.getByRole('button', { name: 'Accept updated cart' }));
  expect(cart().getByText('Cart total (AUD):').parentElement).toHaveTextContent('$15.00');
  fireEvent.click(cart().getByRole('button', { name: 'Check cart' }));
  expect(await screen.findByRole('status')).toHaveTextContent('No order was placed');
  expect(cart().getByRole('button', { name: /Continue to payment/ })).toBeDisabled();
});

test('stops review when the server reports a new pause and preserves the draft', async () => {
  globalThis.fetch = jest.fn().mockResolvedValueOnce({ ok: false, status: 409,
    json: async () => ({ kind: 'blocked', reason: 'paused' }) });
  viewCart({ reviewUrl: '/cart-review' });
  add();
  show('#order');
  fireEvent.click(cart().getByRole('button', { name: 'Check cart' }));
  expect(await screen.findByRole('heading', { name: 'Preserved cart' })).toBeVisible();
  expect(cart().getByRole('button', { name: 'Check cart' })).toBeDisabled();
  expect(JSON.parse(localStorage.getItem(key))).toEqual([{ id: 'momo', quantity: 1, displayName: 'Vegetable Momo', quotedUnitCents: 1450, quotedRevision: 4 }]);
});

test('requires a size, prices extras, edits choices, and restores variants on reload', () => {
  const choices = [
    { id: 'size', name: 'Size', kind: 'required', options: [
      { id: 'small', name: 'Regular', priceCents: 0 }, { id: 'large', name: 'Large', priceCents: 200 },
    ] },
    { id: 'extra', name: 'Extras', kind: 'extras', options: [{ id: 'sauce', name: 'Sauce', priceCents: 100 }] },
  ];
  const configured = { ...menu, items: [{ ...items[0], choices }] };
  const page = viewCart({ menu: configured });
  fireEvent.click(screen.getByRole('button', { name: 'Customise Vegetable Momo' }));
  expect(screen.getByText('Choose an option to continue.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Add to cart', exact: true })).toBeDisabled();
  fireEvent.click(screen.getByRole('radio', { name: /Large/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Sauce/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Increase custom dish quantity' }));
  expect(screen.getByText('Total (AUD): $35.00')).toBeVisible();
  fireEvent.change(screen.getByRole('textbox', { name: 'Optional dish note' }), { target: { value: 'Sauce separately' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add to cart', exact: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Customise Vegetable Momo' }));
  fireEvent.click(screen.getByRole('radio', { name: /Regular/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Add to cart', exact: true }));
  show('#order');
  expect(cart().getByText(/Cart total/).parentElement).toHaveTextContent('$49.50');
  expect(cart().getAllByRole('button', { name: 'Edit choices' })).toHaveLength(2);
  fireEvent.click(cart().getAllByRole('button', { name: 'Edit choices' })[0]);
  fireEvent.click(screen.getByRole('checkbox', { name: /Sauce/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save choices' }));
  expect(cart().getByText(/Cart total/).parentElement).toHaveTextContent('$47.50');
  expect(cart().getByText('Note: Sauce separately')).toBeVisible();
  page.unmount();
  viewCart({ menu: configured });
  expect(cart().getByText(/Cart total/).parentElement).toHaveTextContent('$47.50');
  expect(cart().getByText('Size: Large')).toBeVisible();
});

test('shows a fixed deal in its own category, adds it by quantity, and checks the exact contents', async () => {
  const dealKey = 'a'.repeat(64);
  const deal = { id: 'bundle', categoryId: 'nepali', name: 'Momo and Samosa', description: '', photoUrl: '',
    dietary: [], allergens: ['Wheat'], priceCents: 2500, dealKey,
    deal: { components: [{ name: 'Vegetable Momo', quantity: 2 }, { name: 'Samosa', quantity: 1 }] } };
  globalThis.fetch = jest.fn().mockResolvedValueOnce({ ok: true, status: 200,
    json: async () => ({ kind: 'ready', totalCents: 5000 }) });
  viewCart({ menu: { ...menu, items: [...items, deal], categories: [...menu.categories, { id: 'nepali', name: 'Nepali Mains' }] },
    reviewUrl: '/cart-review' });
  const category = screen.getByRole('heading', { name: 'Nepali Mains' }).closest('section');
  fireEvent.click(within(category).getByRole('button', { name: 'View deal Momo and Samosa' }));
  expect(screen.getByRole('heading', { name: 'Deal components' })).toBeVisible();
  expect(screen.getByText('2 × Vegetable Momo · Included')).toBeVisible();
  expect(screen.getByText('1 × Samosa · Included')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Increase custom dish quantity' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add to cart', exact: true }));
  show('#order');
  expect(cart().getByText(/Cart total/).parentElement).toHaveTextContent('$50.00');
  expect(JSON.parse(localStorage.getItem(key))).toEqual([{ id: 'bundle', quantity: 2, dealKey, quotedUnitCents: 2500, quotedRevision: 4, displayName: deal.name, displayDetails: '2 × Vegetable Momo · 1 × Samosa' }]);
  fireEvent.click(cart().getByRole('button', { name: 'Check cart' }));
  expect(await screen.findByRole('status')).toHaveTextContent('No order was placed');
  expect(JSON.parse(globalThis.fetch.mock.calls[0][1].body).lines[0]).toMatchObject({ id: 'bundle', dealKey });
});

test('a changed saved deal is unpriced until a guest reviews its new contents and saves', () => {
  const dealKey = 'b'.repeat(64);
  const deal = { ...items[0], id: 'bundle', dealKey, name: 'Combo', priceCents: 2500,
    deal: { components: [{ name: 'Samosa', quantity: 2 }] } };
  localStorage.setItem(key, JSON.stringify([{ id: 'bundle', quantity: 1, dealKey: 'a'.repeat(64) }]));
  show('#order');
  viewCart({ menu: { ...menu, items: [...items, deal] } });
  expect(cart().getByText(/This deal has changed/)).toBeVisible();
  fireEvent.click(cart().getByRole('button', { name: 'Review deal' }));
  expect(screen.getByText('2 × Samosa · Included')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Save choices' }));
  expect(cart().getByText(/Cart total/).parentElement).toHaveTextContent('$25.00');
  expect(JSON.parse(localStorage.getItem(key))[0].dealKey).toBe(dealKey);
});

test('sold-out extras remain visible but cannot be selected', () => {
  const choices = [{ id: 'extra', name: 'Extras', kind: 'extras', options: [
    { id: 'sauce', name: 'Sauce', priceCents: 150, soldOut: true },
    { id: 'dip', name: 'Dip', priceCents: 100 },
  ] }];
  viewCart({ menu: { ...menu, items: [{ ...items[0], choices }] } });
  fireEvent.click(screen.getByRole('button', { name: 'Customise Vegetable Momo' }));
  expect(screen.getByRole('checkbox', { name: /Sauce.*Sold out/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /Dip/ }));
  expect(screen.getByText('Total (AUD): $15.50')).toBeVisible();
});

test('shows sold-out cards and a deals filter without letting guests add a sold-out bundle', () => {
  const sold = { ...items[0], id: 'combo', name: 'Momo and Samosa', priceCents: 2500,
    deal: { components: [{ name: 'Samosa', quantity: 1 }] } };
  viewCart({ menu: { ...menu, unavailableItems: [sold] } });
  const display = within(screen.getByRole('region', { name: 'Venue menu' }));
  expect(display.getByText('Sold out')).toBeVisible();
  expect(display.queryByRole('button', { name: /View deal/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Deals' }));
  expect(display.getByRole('heading', { name: /Momo and Samosa/ })).toBeVisible();
  expect(display.queryByRole('heading', { name: /Vegetable Momo/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'All' }));
  expect(display.getByRole('heading', { name: /Vegetable Momo/ })).toBeVisible();
  expect(screen.getByText(/Ask a staff member in person and mention Upstairs · Ama Dablam/)).toBeInTheDocument();
});

test('refreshes service state on focus, freezes the draft while paused, and restores it on reopen', async () => {
  jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  globalThis.fetch = jest.fn()
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ordering: 'paused' }) })
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ordering: 'outside_hours',
      nextService: { day: 'Mon', opensAt: '20:00', closesAt: '01:00', timeZone: 'Australia/Sydney' } }) })
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ordering: 'open' }) });
  viewCart({ reviewUrl: '/cart-review', statusUrl: '/menu?view=status' });
  add();
  show('#order');
  fireEvent(window, new Event('focus'));
  expect(await screen.findByRole('heading', { name: 'Preserved cart' })).toBeVisible();
  expect(cart().getByRole('button', { name: 'Check cart' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh service status' }));
  expect(await screen.findByText(/Next scheduled service: Mon 20:00–01:00/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh service status' }));
  expect(await screen.findByRole('heading', { name: 'Your order' })).toBeVisible();
  expect(cart().getByText('Qty 1')).toBeVisible();
  expect(cart().getByRole('button', { name: 'Check cart' })).toBeEnabled();
});

test('a QR retired while the menu is open hides browsing and preserves the local cart', async () => {
  jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  globalThis.fetch = jest.fn().mockResolvedValueOnce({
    ok: false, status: 404, json: async () => ({ code: 'table_unavailable' }),
  });
  viewCart({ statusUrl: '/menu?view=status' });
  add();
  fireEvent(window, new Event('focus'));
  expect(await screen.findByText(/Scan the current QR code/)).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Venue menu' })).not.toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem(key))).toEqual([{ id: 'momo', quantity: 1, displayName: 'Vegetable Momo', quotedUnitCents: 1450, quotedRevision: 4 }]);
});

test('keeps the old cart price after reload and only stores the new price after acceptance', async () => {
  const before = viewCart();
  add();
  before.unmount();
  const updated = { ...menu, revision: 5, items: [{ ...items[0], priceCents: 1600 }] };
  globalThis.fetch = jest.fn().mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({
    kind: 'changed', menu: updated, totalCents: 1600,
    changes: [{ id: 'momo', kind: 'price', name: 'Vegetable Momo', beforeCents: 1450, afterCents: 1600 }],
  }) });
  show('#order');
  viewCart({ menu: updated, reviewUrl: '/cart-review' });
  expect(cart().getByText(/Cart total/).parentElement).toHaveTextContent('$14.50');
  fireEvent.click(cart().getByRole('button', { name: 'Check cart' }));
  const review = within(await screen.findByRole('region', { name: 'Review changed cart' }));
  expect(JSON.parse(globalThis.fetch.mock.calls[0][1].body)).toMatchObject({ revision: 4, totalCents: 1450 });
  expect(JSON.parse(localStorage.getItem(key))[0].quotedUnitCents).toBe(1450);
  fireEvent.click(review.getByRole('checkbox', { name: /I accept/ }));
  fireEvent.click(review.getByRole('button', { name: 'Accept updated cart' }));
  expect(cart().getByText(/Cart total/).parentElement).toHaveTextContent('$16.00');
  expect(JSON.parse(localStorage.getItem(key))[0]).toMatchObject({ quotedUnitCents: 1600, quotedRevision: 5 });
});

test('keeps status honest and removes a full cart line explicitly', () => {
  viewCart();
  add();
  show('#status');
  const status = within(screen.getByRole('region', { name: 'No order sent' }));
  expect(status.getByText('Your cart is a draft saved on this device.')).toBeVisible();
  expect(status.getByText('Checking the cart does not place an order or charge you.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Status' })).toHaveAttribute('aria-current', 'page');
  show('#order');
  fireEvent.click(cart().getByRole('button', { name: 'Remove Vegetable Momo' }));
  expect(cart().getByText('Your cart is empty')).toBeVisible();
  expect(localStorage.getItem(key)).toBeNull();
});

test('offline retry checks connection only and reconnect requires fresh review', async () => {
  const connection = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
  jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  globalThis.fetch = jest.fn()
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ kind: 'ready', totalCents: 1450 }) })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ ordering: 'open' }) });
  viewCart({ statusUrl: '/menu?view=status', reviewUrl: '/cart-review' });
  add();
  show('#order');
  fireEvent.click(cart().getByRole('button', { name: 'Check cart' }));
  expect(await cart().findByText(/Cart verified/)).toBeVisible();
  connection.mockReturnValue(false);
  fireEvent(window, new Event('offline'));
  expect(cart().queryByText(/Cart verified/)).not.toBeInTheDocument();
  expect(cart().getByRole('button', { name: /Continue to payment.*Offline/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Retry connection' }));
  expect(await screen.findByText(/Still offline/)).toBeVisible();
  connection.mockReturnValue(true);
  fireEvent(window, new Event('online'));
  expect(await cart().findByRole('button', { name: 'Check cart' })).toBeEnabled();
  expect(cart().queryByText(/Cart verified/)).not.toBeInTheDocument();
  expect(cart().getByText('Qty 1')).toBeVisible();
  expect(globalThis.fetch.mock.calls.filter(([, request]) => request.method === 'POST')).toHaveLength(1);
});

test('compares priced, unavailable and unchanged lines and does not persist a cancelled proposal', async () => {
  const water = { ...items[0], id: 'water', name: 'Sparkling Water', priceCents: 450 };
  const samosa = { ...items[0], id: 'samosa', name: 'Samosa', priceCents: 600 };
  const nextMenu = { ...menu, revision: 5, items: [{ ...items[0], priceCents: 1600 }, water],
    unavailableItems: [samosa] };
  const saved = [
    { id: 'momo', quantity: 2, quotedUnitCents: 1450, quotedRevision: 4, note: 'No chilli' },
    { id: 'samosa', quantity: 1, quotedUnitCents: 600, quotedRevision: 4 },
    { id: 'water', quantity: 2, quotedUnitCents: 450, quotedRevision: 4 },
  ];
  localStorage.setItem(key, JSON.stringify(saved));
  globalThis.fetch = jest.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({
    kind: 'changed', menu: nextMenu, totalCents: 4100,
    changes: [{ id: 'momo', kind: 'price', name: items[0].name, beforeCents: 1450, afterCents: 1600 },
      { id: 'samosa', kind: 'unavailable' }],
  }) });
  viewCart({ menu: nextMenu, reviewUrl: '/cart-review' });
  show('#order');
  fireEvent.click(cart().getByRole('button', { name: 'Check cart' }));
  const panel = within(await screen.findByRole('region', { name: 'Review changed cart' }));
  const price = panel.getByText('2 × Vegetable Momo').closest('li');
  expect(price).toHaveTextContent('Before $29.00');
  expect(price).toHaveTextContent('Now $32.00');
  expect(panel.getByText('2 × Sparkling Water').closest('li')).toHaveTextContent('Unchanged');
  expect(panel.getByText('1 × Samosa').closest('li')).toHaveTextContent('Unavailable');
  expect(panel.getByText('Previous total (AUD)').parentElement).toHaveTextContent('$44.00');
  expect(panel.getByText('Updated total (AUD)').parentElement).toHaveTextContent('$41.00');
  expect(JSON.parse(globalThis.fetch.mock.calls[0][1].body).totalCents).toBe(4400);
  fireEvent.click(panel.getByRole('checkbox'));
  fireEvent.click(panel.getByRole('button', { name: 'Back to cart' }));
  expect(document.activeElement).toBe(cart().getByRole('heading', { name: 'Your order' }));
  expect(JSON.parse(localStorage.getItem(key))).toEqual(saved);

  fireEvent.click(cart().getByRole('button', { name: 'Check cart' }));
  const second = within(await screen.findByRole('region', { name: 'Review changed cart' }));
  expect(second.getByRole('checkbox')).not.toBeChecked();
  fireEvent.click(second.getByRole('button', { name: 'Remove Samosa and return to cart' }));
  expect(JSON.parse(localStorage.getItem(key))).toEqual([saved[0], saved[2]]);
  expect(cart().getByRole('status')).toHaveTextContent('Item removed');
});

test('confirms an all-unavailable proposal without ever offering payment', async () => {
  localStorage.setItem(key, JSON.stringify([{ id: 'momo', quantity: 1, quotedUnitCents: 1450, quotedRevision: 4, displayName: 'Vegetable Momo' }]));
  globalThis.fetch = jest.fn().mockResolvedValue({ ok: false, status: 409, json: async () => ({
    kind: 'changed', menu: { ...menu, revision: 5, items: [] }, totalCents: 0, changes: [{ id: 'momo', kind: 'unavailable' }],
  }) });
  viewCart({ menu: { ...menu, revision: 5, items: [] }, reviewUrl: '/cart-review' });
  show('#order');
  fireEvent.click(cart().getByRole('button', { name: 'Check cart' }));
  const panel = within(await screen.findByRole('region', { name: 'Review changed cart' }));
  expect(panel.getByText('1 × Vegetable Momo')).toBeVisible();
  expect(globalThis.fetch.mock.calls[0][1].body).not.toContain('displayName');
  expect(panel.getByRole('checkbox', { name: /\$0\.00/ })).toBeVisible();
  fireEvent.click(panel.getByRole('checkbox'));
  fireEvent.click(panel.getByRole('button', { name: 'Accept updated cart' }));
  expect(cart().getByText('Your cart is empty')).toBeVisible();
  expect(cart().queryByRole('button', { name: /payment/ })).not.toBeInTheDocument();
  expect(localStorage.getItem(key)).toBeNull();
});

test('invalidates a review in flight when service pauses and does not resurrect it on reopen', async () => {
  let resolveCheck;
  globalThis.fetch = jest.fn()
    .mockImplementationOnce(() => new Promise(resolve => { resolveCheck = resolve; }))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ordering: 'paused' }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ordering: 'open' }) });
  viewCart({ reviewUrl: '/cart-review', statusUrl: '/menu?view=status' });
  add();
  show('#order');
  fireEvent.click(cart().getByRole('button', { name: 'Check cart' }));
  fireEvent(window, new Event('focus'));
  await screen.findByRole('heading', { name: 'Preserved cart' });
  expect(globalThis.fetch.mock.calls[0][1].signal.aborted).toBe(true);
  resolveCheck({ ok: false, status: 409, json: async () => ({ kind: 'changed', menu, totalCents: 0, changes: [] }) });
  fireEvent(window, new Event('focus'));
  await screen.findByRole('heading', { name: 'Your order' });
  expect(screen.queryByRole('region', { name: 'Review changed cart' })).not.toBeInTheDocument();
  expect(cart().getByRole('button', { name: 'Check cart' })).toBeEnabled();
});
