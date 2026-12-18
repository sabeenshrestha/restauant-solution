import { afterEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import { MenuAvailability } from '../../../src/app/staff/venues/[venue]/management/menu/availability/menu-availability';

const initial = { revision: 4, items: [{ id: 'one', name: 'Momo', choices: [
  { id: 'size', name: 'Size', options: [{ id: 'large', name: 'Large' }] },
] }, { id: 'two', name: 'Chaat' }] };
const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });
const button = name => screen.getByRole('button', { name });

test('editing live availability sends only the chosen option after confirmation', async () => {
  globalThis.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ revision: 5, itemId: 'one', soldOut: true }) });
  render(<MenuAvailability initial={initial} scope="scope" venue="venue" />);
  fireEvent.change(screen.getByLabelText('Find a published dish'), { target: { value: 'momo' } });
  expect(screen.queryByRole('heading', { name: 'Chaat' })).not.toBeInTheDocument();
  fireEvent.click(button('Mark Large sold out'));
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect(screen.getByText(/Momo: Size · Large/)).toBeVisible();
  fireEvent.click(button('Confirm live change'));
  expect(await screen.findByText('Large · Sold out')).toBeVisible();
  expect(screen.getByText('Dish not marked sold out')).toBeVisible();
  const [path, request] = globalThis.fetch.mock.calls[0];
  expect(path).toBe('/api/v1/venues/venue/menu/items/one/availability');
  expect(request.headers).toMatchObject({ 'If-Match': '"4"', 'X-Staff-Scope': 'scope' });
  expect(JSON.parse(request.body)).toEqual({ soldOut: true, optionId: 'large' });
});

test('a stale response locks edits until fresh data is loaded and never retries automatically', async () => {
  globalThis.fetch = jest.fn().mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ message: 'The live menu changed.' }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...initial, revision: 5 }) });
  render(<MenuAvailability initial={initial} scope="scope" venue="venue" />);
  fireEvent.click(screen.getAllByRole('button', { name: 'Mark dish sold out' })[0]);
  fireEvent.click(button('Keep current availability'));
  expect(globalThis.fetch).not.toHaveBeenCalled();
  fireEvent.click(button('Mark Large sold out'));
  fireEvent.click(button('Confirm live change'));
  expect(await screen.findByText('The live menu changed.')).toBeVisible();
  expect(button('Mark Large sold out')).toBeDisabled();
  fireEvent.click(button('Refresh published menu'));
  expect(await screen.findByText('Published revision 5')).toBeVisible();
  expect(button('Mark Large sold out')).toBeEnabled();
  expect(globalThis.fetch).toHaveBeenCalledTimes(2);
});
