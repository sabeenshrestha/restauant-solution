import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { GuestCart } from '../../../src/app/t/[tableToken]/guest-cart';

const table = { venueName: 'QA Bistro', floorName: 'Upstairs', tableLabel: 'Ama Dablam' };
const items = [{ id: 'momo', categoryId: 'mains', name: 'Vegetable Momo', priceCents: 1450,
  description: '', photoUrl: '', dietary: [], allergens: [] }];
const menu = { revision: 4, currency: 'AUD', categories: [{ id: 'mains', name: 'Mains' }], items };
const key = 'restaurant:guest-cart:v1:test-table';
const cart = () => within(screen.getByRole('region', { name: 'Your cart' }));
const add = () => fireEvent.click(screen.getByRole('button', { name: 'Add Vegetable Momo to cart' }));

beforeEach(() => localStorage.clear());
afterEach(() => jest.restoreAllMocks());

test('adds dishes, edits quantities, calculates AUD totals and returns to an empty cart', () => {
  render(<GuestCart scope="test-table" menu={menu} table={table} />);
  expect(cart().getByText(/QA Bistro.*Upstairs.*Ama Dablam/)).toBeVisible();
  expect(cart().getByText(/Your cart is empty/)).toBeVisible();
  add();
  fireEvent.click(cart().getByRole('button', { name: 'Increase Vegetable Momo quantity' }));
  expect(cart().getByText('Qty 2')).toBeVisible();
  expect(screen.getByRole('link', { name: 'View cart (2)' })).toHaveAttribute('href', '#your-cart');
  expect(cart().getByText(/Cart total/).parentElement).toHaveTextContent('$29.00');
  for (let i = 0; i < 2; i++) fireEvent.click(cart().getByRole('button', { name: 'Decrease Vegetable Momo quantity' }));
  expect(cart().getByText(/Your cart is empty/)).toBeVisible();
  expect(localStorage.getItem(key)).toBeNull();
  expect(screen.queryByRole('button', { name: /pay|submit/i })).toBeNull();
});

test('restores only the matching table draft and totals the current published price', () => {
  const view = render(<GuestCart scope="test-table" menu={menu} table={table} />);
  add();
  view.unmount();
  const different = render(<GuestCart scope="other-table" menu={menu} table={table} />);
  expect(cart().getByText(/Your cart is empty/)).toBeVisible();
  different.unmount();
  render(<GuestCart scope="test-table" menu={{ ...menu, items: [{ ...items[0], priceCents: 1500 }] }} table={table} />);
  expect(cart().getByText(/Cart total/).parentElement).toHaveTextContent('$15.00');
});

test('retains the draft when the connection drops', () => {
  const link = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
  render(<GuestCart scope="test-table" menu={menu} table={table} />);
  add();
  link.mockReturnValue(false);
  fireEvent(window, new Event('offline'));
  expect(cart().getByRole('status')).toHaveTextContent('You’re offline.');
  expect(cart().getByText('Qty 1')).toBeVisible();
  expect(JSON.parse(localStorage.getItem(key))).toEqual([{ id: 'momo', quantity: 1 }]);
  link.mockReturnValue(true);
  fireEvent(window, new Event('online'));
  expect(cart().queryByRole('status')).toBeNull();
});

test('does not price dishes absent from the visible menu and lets the guest remove them', () => {
  localStorage.setItem(key, JSON.stringify([{ id: 'out-of-window', quantity: 2 }, { id: 'momo', quantity: 1 }]));
  render(<GuestCart scope="test-table" menu={menu} table={table} />);
  expect(cart().getByText(/Available items subtotal/).parentElement).toHaveTextContent('$14.50');
  fireEvent.click(cart().getByRole('button', { name: 'Remove unavailable item' }));
  expect(cart().getByText(/Cart total/).parentElement).toHaveTextContent('$14.50');
});

test('ignores malformed saved carts and works if storage is denied', () => {
  localStorage.setItem(key, 'not a valid draft');
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('blocked'); });
  render(<GuestCart scope="test-table" menu={menu} table={table} />);
  expect(cart().getByText(/Your cart is empty/)).toBeVisible();
  add();
  expect(cart().getByText('Qty 1')).toBeVisible();
  expect(cart().getByRole('status')).toHaveTextContent('can’t save your cart');
});
