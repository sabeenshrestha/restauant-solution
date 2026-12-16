import { beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import { CancelQuantityPanel } from '../../../src/app/staff/venues/[venue]/management/cancel-quantity/cancel-quantity-panel';
import { staffApi } from '../../../src/state/staff-api';

jest.mock('../../../src/state/staff-api', () => ({ staffApi: {
  useOrderCancellationQuery: jest.fn(), useCancelUnservedMutation: jest.fn(),
} }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children }) => <a href={href}>{children}</a> }));

const empty = { awaitingDispatch: 0, sent: 0, preparing: 0, ready: 0, served: 0, cancelled: 0 };
const lager = { id: 'bar', name: 'Lager', station: 'Bar', lineId: 'deal', deal: 'Burger & Drink Deal',
  purchased: 2, version: 0, unitCents: 500, quantities: { ...empty, ready: 2 } };
const burger = { ...lager, id: 'grill', station: 'Grill', name: 'Burger', unitCents: 2000,
  quantities: { ...empty, preparing: 2 } };
const initial = { reference: 'QA-DEAL', orderId: 'order', table: 'Table 12', floor: 'Upstairs', items: [lager, burger] };
const result = { cancellationId: 'record', version: 1, quantity: 1, suggestedCents: 500,
  ticketId: 'bar', refundState: 'awaiting_decision', replayed: false };
const write = jest.fn(), refetch = jest.fn();
let order;
beforeEach(() => {
  order = initial;
  write.mockReset();
  refetch.mockReset();
  staffApi.useOrderCancellationQuery.mockImplementation(() => ({ currentData: order, refetch }));
  staffApi.useCancelUnservedMutation.mockReturnValue([write, {}]);
});
const confirm = () => screen.getByRole('button', { name: /Confirm Cancellation/ });
function reason() { fireEvent.click(screen.getByRole('button', { name: 'Guest changed mind' })); }

test('required reason, quantity stepper, service impact, and deal completion follow S30', async () => {
  write.mockReturnValue({ unwrap: async () => result });
  render(<CancelQuantityPanel venue="qa" reference="QA-DEAL" />);
  expect(confirm()).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Increase quantity' }));
  expect(screen.getByRole('button', { name: 'Confirm Cancellation (2 units)' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Decrease quantity' }));
  reason();
  expect(screen.getByText(/suggested A\$5\.00 refund decision/)).toBeVisible();
  fireEvent.click(confirm());
  expect(await screen.findByRole('heading', { name: 'Deal Breakdown' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Issue A$5.00 Refund Now' })).toBeDisabled();
  expect(screen.getByText(/No refund or credit has been issued/)).toBeVisible();
  expect(write.mock.calls[0][0].body).toMatchObject({ ticketId: 'bar', expectedVersion: 0,
    sourceStage: 'ready', quantity: 1, reason: 'guest' });
});

test('a conflict preserves the reason and requires explicit review of new stage quantities', async () => {
  write.mockReturnValueOnce({ unwrap: async () => {
    order = { ...initial, items: [{ ...lager, version: 1, quantities: { ...empty, ready: 1, served: 1 } }, burger] };
    throw { status: 409 };
  } }).mockReturnValueOnce({ unwrap: async () => result });
  render(<CancelQuantityPanel venue="qa" reference="QA-DEAL" />);
  reason();
  fireEvent.click(confirm());
  expect(await screen.findByRole('heading', { name: /Stale Ticket Detected/ })).toBeVisible();
  expect(screen.getByText('Reason preserved: Guest changed mind')).toBeVisible();
  const retry = screen.getByRole('button', { name: 'Retry Cancellation (1 unit)' });
  expect(retry).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /I have reviewed/ }));
  expect(retry).toBeEnabled();
  fireEvent.click(retry);
  expect(await screen.findByRole('heading', { name: 'Deal Breakdown' })).toBeVisible();
  expect(write.mock.calls[1][0].body.expectedVersion).toBe(1);
  expect(write.mock.calls[1][0].key).not.toBe(write.mock.calls[0][0].key);
});

test('a lost response retries the exact same request rather than issuing another cancellation', async () => {
  write.mockReturnValueOnce({ unwrap: async () => { throw { status: 'FETCH_ERROR' }; } })
    .mockReturnValueOnce({ unwrap: async () => result });
  render(<CancelQuantityPanel venue="qa" reference="QA-DEAL" />);
  reason();
  fireEvent.click(confirm());
  fireEvent.click(await screen.findByRole('button', { name: 'Retry same cancellation' }));
  expect(await screen.findByRole('heading', { name: 'Deal Breakdown' })).toBeVisible();
  expect(write.mock.calls[1][0]).toEqual(write.mock.calls[0][0]);
});
