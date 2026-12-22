import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AssistedOrder } from '../../../src/app/staff/venues/[venue]/assisted-order/assisted-order';

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock('next/image', () => () => null);
const workspace = { venue: 'Test bistro', role: 'runner', ordering: 'open',
  tables: [{ tableId: 'table-a', floorName: 'Upstairs', tableLabel: 'Table 12' }],
  menu: { revision: 1, categories: [{ id: 'mains', name: 'Mains' }],
    items: [{ id: 'samosa', categoryId: 'mains', name: 'Samosa', priceCents: 800 }] } };
const venueId = 'shrestha-family-test';
const button = name => screen.getByRole('button', { name });
const response = (kind, fields = {}, status = 200) => ({ status, ok: status === 200, json: async () => ({ kind, ...fields }) });
const seed = () => {
  fireEvent.change(screen.getByRole('combobox', { name: 'Table' }), { target: { value: 'table-a' } });
  fireEvent.click(button('Add'));
};
const prepared = { reference: 'ORD-TEST', url: 'https://preview.example/pay', qr: 'data:image/png;base64,QA' };
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('the final review submits only after selecting table and item; unknown result retries the same key', async () => {
  globalThis.fetch = jest.fn().mockRejectedValueOnce(new Error('connection lost')).mockResolvedValueOnce(response('prepared', prepared));
  render(<AssistedOrder scope="test-workspace-scope" venueId={venueId} workspace={workspace} />);
  expect(button('Submit Order & Generate Guest Link')).toBeDisabled();
  seed();
  fireEvent.click(button('Submit Order & Generate Guest Link'));
  expect(await screen.findByText(/Couldn’t confirm the link/)).toBeVisible();
  expect(button('Add')).toBeDisabled();
  fireEvent.click(button('Retry same order'));
  expect(await screen.findByText('#ORD-TEST')).toBeVisible();
  expect(globalThis.fetch.mock.calls.every(([, init]) => init.headers['X-Staff-Scope'] === 'test-workspace-scope')).toBe(true);
  const requests = globalThis.fetch.mock.calls.map(([, init]) => JSON.parse(init.body));
  expect(requests[0]).toEqual(requests[1]);
  expect(requests[0]).toMatchObject({ action: 'submit', table: 'table-a', cart: { totalCents: 800 } });
});

test('price changes require explicit staff reconfirmation before a new link is created', async () => {
  const menu = { ...workspace.menu, revision: 2, items: [{ ...workspace.menu.items[0], priceCents: 900 }] };
  globalThis.fetch = jest.fn().mockResolvedValueOnce(response('changed', { menu }, 409)).mockResolvedValueOnce(response('prepared', prepared));
  render(<AssistedOrder scope="test-workspace-scope" venueId={venueId} workspace={workspace} />);
  seed();
  fireEvent.click(button('Submit Order & Generate Guest Link'));
  expect(await screen.findByRole('heading', { name: 'Cart Updated Before Submission' })).toBeVisible();
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Accept Updated Total & Submit'));
  await waitFor(() => expect(screen.getByText('#ORD-TEST')).toBeVisible());
  expect(JSON.parse(globalThis.fetch.mock.calls[1][1].body).cart).toMatchObject({ revision: 2, totalCents: 900 });
});

test('paused ordering does not offer submission', () => {
  render(<AssistedOrder scope="test-workspace-scope" venueId={venueId} workspace={{ ...workspace, ordering: 'paused' }} />);
  expect(screen.getByRole('heading', { name: 'Assisted ordering is currently paused' })).toBeVisible();
  expect(button('Submit Order & Generate Guest Link')).toBeDisabled();
});

test('a confirmed expired payment link cannot be shared again', async () => {
  globalThis.fetch = jest.fn().mockResolvedValueOnce(response('prepared', prepared))
    .mockResolvedValueOnce(response('expired'));
  render(<AssistedOrder scope="test-workspace-scope" venueId={venueId} workspace={workspace} />);
  seed();
  fireEvent.click(button('Submit Order & Generate Guest Link'));
  await screen.findByText('#ORD-TEST');
  expect(button('Copy Payment Link')).toBeVisible();
  fireEvent.click(button('Check Payment Status'));
  expect(await screen.findByText('Payment link expired')).toBeVisible();
  expect(globalThis.fetch.mock.calls[1][0]).toBe(`/api/v1/venues/${venueId}/assisted-order`);
  expect(JSON.parse(globalThis.fetch.mock.calls[1][1].body)).toEqual({
    action: 'status', key: JSON.parse(globalThis.fetch.mock.calls[0][1].body).key,
  });
  expect(screen.queryByRole('button', { name: 'Copy Payment Link' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Show Fullscreen QR' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Open payment link' })).not.toBeInTheDocument();
  expect(button('Start New Assisted Order')).toBeEnabled();
});

test('staff see paid availability exceptions as refund review, not awaiting payment', async () => {
  globalThis.fetch = jest.fn().mockResolvedValueOnce(response('prepared', prepared))
    .mockResolvedValueOnce(response('paid', { dispatch: 'review' }));
  render(<AssistedOrder scope="test-workspace-scope" venueId={venueId} workspace={workspace} />);
  seed();
  fireEvent.click(button('Submit Order & Generate Guest Link'));
  await screen.findByText('#ORD-TEST');
  fireEvent.click(button('Check Payment Status'));
  expect(await screen.findByText(/unavailable items sent for refund review/)).toBeVisible();
  expect(screen.queryByText('Awaiting Guest Payment')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Copy Payment Link' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Cancel Unpaid Order' })).not.toBeInTheDocument();
});

test('staff keep sharing the same link after confirmed Stripe expiry, rather than making a new bill', async () => {
  globalThis.fetch = jest.fn().mockResolvedValueOnce(response('prepared', prepared))
    .mockResolvedValueOnce(response('retryable', { checkoutGeneration: 0 }));
  render(<AssistedOrder scope="test-workspace-scope" venueId={venueId} workspace={workspace} />);
  seed();
  fireEvent.click(button('Submit Order & Generate Guest Link'));
  await screen.findByText('#ORD-TEST');
  fireEvent.click(button('Check Payment Status'));
  expect(await screen.findByText(/retry from the same guest link/)).toBeVisible();
  expect(screen.getByRole('link', { name: 'Open payment link' })).toHaveAttribute('href', prepared.url);
  expect(button('Start New Assisted Order')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Cancel Unpaid Order' })).not.toBeInTheDocument();
});

test('the changed-cart screen requires explicit removal of an unavailable line', async () => {
  const menu = { ...workspace.menu, items: [...workspace.menu.items,
    { id: 'naan', categoryId: 'mains', name: 'Naan', priceCents: 400 }] };
  globalThis.fetch = jest.fn()
    .mockResolvedValueOnce(response('changed', { menu: { ...workspace.menu, revision: 2 } }, 409))
    .mockResolvedValueOnce(response('prepared', prepared));
  render(<AssistedOrder scope="test-workspace-scope" venueId={venueId} workspace={{ ...workspace, menu }} />);
  fireEvent.change(screen.getByRole('combobox', { name: 'Table' }), { target: { value: 'table-a' } });
  for (const add of screen.getAllByRole('button', { name: 'Add', exact: true })) fireEvent.click(add);
  fireEvent.click(button('Submit Order & Generate Guest Link'));
  await screen.findByRole('heading', { name: 'Cart Updated Before Submission' });
  expect(button('Accept Updated Total & Submit')).toBeDisabled();
  fireEvent.click(button('Remove Naan'));
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Accept Updated Total & Submit'));
  await screen.findByText('#ORD-TEST');
  expect(JSON.parse(globalThis.fetch.mock.calls[1][1].body).cart).toMatchObject({
    revision: 2, totalCents: 800, lines: [{ id: 'samosa', quantity: 1 }]
  });
});

test('the selected-table card offers Change without clearing the order', () => {
  const otherTable = { tableId: 'table-b', floorName: 'Downstairs', tableLabel: 'Table 7' };
  render(<AssistedOrder scope="test-workspace-scope" venueId={venueId} workspace={{ ...workspace, tables: [...workspace.tables, otherTable] }} />);
  seed();
  expect(screen.getByRole('heading', { name: 'Upstairs Table 12' })).toBeVisible();
  expect(screen.queryByRole('combobox', { name: 'Table' })).not.toBeInTheDocument();
  fireEvent.click(button('Change'));
  expect(screen.getByRole('combobox', { name: 'Table' })).toHaveFocus();
  fireEvent.click(button('Cancel Change'));
  expect(screen.getByRole('heading', { name: 'Upstairs Table 12' })).toBeVisible();
  fireEvent.click(button('Change'));
  fireEvent.change(screen.getByRole('combobox', { name: 'Table' }), { target: { value: 'table-b' } });
  expect(screen.getByRole('heading', { name: 'Downstairs Table 7' })).toBeVisible();
  expect(screen.getByText('1× Samosa')).toBeVisible();
  expect(button('Submit Order & Generate Guest Link')).toBeEnabled();
});

test('menu tiles show the current draft count and clear the highlight when the item is removed', () => {
  render(<AssistedOrder scope="test-workspace-scope" venueId={venueId} workspace={workspace} />);
  const tile = screen.getByText('Samosa').closest('li');
  expect(tile).not.toHaveAttribute('data-in-draft');
  seed();
  expect(tile).toHaveAttribute('data-in-draft', 'true');
  expect(screen.getByText('×1')).toBeVisible();
  fireEvent.click(button('Add'));
  expect(screen.getByText('×2')).toBeVisible();
  fireEvent.click(button('Remove one Samosa'));
  expect(screen.getByText('×1')).toBeVisible();
  fireEvent.click(button('Remove one Samosa'));
  expect(screen.queryByText('×1')).not.toBeInTheDocument();
  expect(tile).not.toHaveAttribute('data-in-draft');
});

test('a stale staff workspace preserves the draft and tells staff to reload', async () => {
  globalThis.fetch = jest.fn().mockResolvedValueOnce(response('scope_changed', {}, 409));
  render(<AssistedOrder scope="original-workspace" venueId={venueId} workspace={workspace} />);
  seed();
  fireEvent.click(button('Submit Order & Generate Guest Link'));
  expect(await screen.findByText('Your staff session changed. Reload before continuing this order.')).toBeVisible();
  expect(globalThis.fetch.mock.calls[0][1].headers['X-Staff-Scope']).toBe('original-workspace');
  expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Retry same order' })).not.toBeInTheDocument();
  expect(globalThis.fetch).toHaveBeenCalledTimes(1);
});

test.each(['status', 'cancel'])('a changed workspace hides the original handoff on %s', async action => {
  globalThis.fetch = jest.fn().mockResolvedValueOnce(response('prepared', prepared))
    .mockResolvedValueOnce(response('scope_changed', {}, 409));
  render(<AssistedOrder scope="original-workspace" venueId={venueId} workspace={workspace} />);
  seed();
  fireEvent.click(button('Submit Order & Generate Guest Link'));
  await screen.findByText('#ORD-TEST');
  if (action === 'status') fireEvent.click(button('Check Payment Status'));
  else {
    const dialog = document.querySelector('dialog[aria-label="Cancel unpaid order"]');
    // jsdom does not implement modal dialog methods. Mirror the DOM open state.
    dialog.showModal = () => dialog.setAttribute('open', '');
    dialog.close = () => dialog.removeAttribute('open');
    fireEvent.click(button('Cancel Unpaid Order'));
    fireEvent.click(button('Yes, Cancel'));
  }
  await screen.findByRole('heading', { name: 'Staff session changed' });
  expect(screen.queryByText('#ORD-TEST')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Copy Payment Link' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Show Fullscreen QR' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Open payment link' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Start New Assisted Order' })).not.toBeInTheDocument();
  expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  expect(JSON.parse(globalThis.fetch.mock.calls[1][1].body).action).toBe(action);
});
