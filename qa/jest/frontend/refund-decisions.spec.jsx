import { beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { RefundDecisionsPanel } from '../../../src/app/staff/venues/[venue]/management/refund-decisions/refund-decisions-panel';
import { staffApi } from '../../../src/state/staff-api';

jest.mock('../../../src/state/staff-api', () => ({ staffApi: {
  useRefundDecisionsQuery: jest.fn(), useActOnRefundDecisionMutation: jest.fn(),
} }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children }) => <a href={href}>{children}</a> }));
const createdAt = '2026-12-16T02:05:00Z';
const row = { id: 'fixture', version: 0, reference: 'ORD-31', table: 'Upstairs • Table 12', state: 'awaiting_decision',
  createdAt, suggestedCents: 2000, paidCents: 3000, remainingCents: 3000, approvedCents: null, maximumCents: 2000 };
const detail = { ...row, item: 'Momo', served: 1, cancelled: 0, actedAt: null, actor: null,
  closeReason: null, simulated: true, canCheck: false, history: [] };
const pay = jest.fn(), refetch = jest.fn();
let current, simulated;

beforeEach(() => {
  current = detail;
  simulated = true;
  pay.mockReset();
  refetch.mockReset();
  staffApi.useRefundDecisionsQuery.mockImplementation(() => ({
    currentData: { simulated, detail: current, rows: [current], counts: { [current.state]: 1 } }, refetch,
  }));
  staffApi.useActOnRefundDecisionMutation.mockReturnValue([pay, {}]);
});

test('partial amount is bounded, valid adjustments become pending and duplicate controls lock', async () => {
  pay.mockReturnValue({ unwrap: async () => {
    current = { ...detail, state: 'pending', approvedCents: 1250, version: 1, canCheck: true };
    return current;
  } });
  render(<RefundDecisionsPanel venue="qa" />);
  const input = screen.getByRole('textbox', { name: 'Refund Amount (AUD)' });
  fireEvent.change(input, { target: { value: '20.01' } });
  expect(screen.getByRole('button', { name: /Confirm Test Refund/ })).toBeDisabled();
  fireEvent.change(input, { target: { value: '12.50' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm Test Refund (A$12.50)' }));
  const selected = screen.getByRole('article', { name: 'Selected decision' });
  expect(await within(selected).findByText(/Refund Pending/)).toBeVisible();
  expect(within(selected).getByRole('button', { name: /Refund Processing/ })).toBeDisabled();
  expect(within(selected).getByRole('button', { name: 'Check Status' })).toBeEnabled();
  expect(pay.mock.calls[0][0].body).toEqual({ action: 'confirm', version: 0, amountCents: 1250 });
});

test('live refund controls stay off and closing requires a reason', async () => {
  simulated = false;
  current = { ...detail, simulated: false, maximumCents: 0 };
  pay.mockReturnValue({ unwrap: async () => {
    current = { ...current, state: 'closed', closeReason: 'Duplicate request', actor: 'Manager', version: 1 };
    return current;
  } });
  render(<RefundDecisionsPanel venue="qa" />);
  expect(screen.getByRole('button', { name: /Confirm Online Refund/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Close Without Refund' })).toBeDisabled();
  fireEvent.change(screen.getByRole('combobox', { name: 'Required closure reason' }), { target: { value: 'duplicate' } });
  fireEvent.click(screen.getByRole('button', { name: 'Close Without Refund' }));
  expect(await screen.findByText(/Decision Already Recorded/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Close Without Refund' })).not.toBeInTheDocument();
});

test.each([['completed', /Simulation completed/], ['follow_up', /simulated attempt failed/], ['closed', /Duplicate action is blocked/]])(
  'renders the Stitch %s detail without sending an operation', (state, message) => {
    current = { ...detail, state, approvedCents: 1250, version: 2, actor: 'Manager', actedAt: createdAt,
      history: [{ id: 'attempt', state, at: createdAt, cents: 1250, simulated: true }] };
    render(<RefundDecisionsPanel venue="qa" />);
    expect(screen.getByText(message)).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Preserved Service History' })).toBeVisible();
    expect(screen.getByText(/1 served/)).toBeVisible();
    expect(pay).not.toHaveBeenCalled();
  });

test('eligible Stripe Sandbox decisions show a Sandbox confirmation and verified result only', async () => {
  current = { ...detail, simulated: false, sandbox: true };
  staffApi.useRefundDecisionsQuery.mockImplementation(() => ({
    currentData: { sandbox: true, simulated: false, detail: current, rows: [current], counts: { [current.state]: 1 } }, refetch,
  }));
  pay.mockReturnValue({ unwrap: async () => {
    current = { ...current, state: 'completed', version: 2, approvedCents: 2000 };
    return current;
  } });
  render(<RefundDecisionsPanel venue="test-venue" />);
  expect(screen.getByText(/Stripe Sandbox only/)).toBeVisible();
  expect(screen.queryByRole('button', { name: /Confirm Online Refund/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm Sandbox Refund (A$20.00)' }));
  expect(await screen.findByText(/Verified by Stripe Sandbox/)).toBeVisible();
  expect(pay.mock.calls[0][0].body).toEqual({ action: 'confirm', version: 0, amountCents: 2000 });
  expect(screen.queryByRole('button', { name: /Confirm Sandbox Refund/ })).not.toBeInTheDocument();
});
