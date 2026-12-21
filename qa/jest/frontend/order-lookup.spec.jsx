import { beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { OrderLookupPanel } from '../../../src/app/staff/venues/[venue]/management/order-lookup/order-lookup-panel';
import { staffApi } from '../../../src/state/staff-api';

jest.mock('../../../src/state/staff-api', () => ({ staffApi: {
  useOrderLookupOptionsQuery: jest.fn(), useLookupOrdersQuery: jest.fn(),
} }));
const anchor = Date.parse('2026-12-16T01:00:00Z');
const timeZone = 'Australia/Sydney';
const table = { id: 't12', label: 'Table 12', floor: 'Upstairs' };
const paid = { id: 'paid', reference: 'ORD-1', roundNumber: 1, state: 'paid', at: new Date(anchor).toISOString(),
  paidAt: new Date(anchor).toISOString(), table, totalCents: 1800, currency: 'AUD', breakdown: { subtotal: 1636, tax: 164 },
  items: [{ slot: 0, name: 'Momo', quantity: 2, totalCents: 1800 }] };
const uncertain = { ...paid, id: 'uncertain', reference: 'ORD-2', roundNumber: 2, state: 'uncertain',
  paidAt: null, totalCents: 1200, breakdown: null, items: [] };
const refetch = jest.fn();

beforeEach(() => {
  refetch.mockReset();
  staffApi.useOrderLookupOptionsQuery.mockReturnValue({ currentData: { timeZone, tables: [table] } });
  staffApi.useLookupOrdersQuery.mockImplementation(({ filters }, { skip }) => skip ? {} : {
    currentData: { timeZone, rows: filters.reference === 'MISSING' ? [] : [paid, uncertain], truncated: false }, refetch,
  });
});
function find(reference) {
  fireEvent.change(screen.getByLabelText('Exact Reference'), { target: { value: reference } });
  fireEvent.click(screen.getByRole('button', { name: 'Search', exact: true }));
}
test('shows matching rounds, stored receipt amounts and a locked uncertain state', () => {
  render(<OrderLookupPanel venue="bistro" anchor={anchor} />);
  find('#ORD-1');
  expect(staffApi.useLookupOrdersQuery.mock.calls.at(-1)[0]).toEqual({ venue: 'bistro', filters: { reference: 'ORD-1' } });
  expect(screen.getByRole('heading', { name: 'Matching Rounds (2)' })).toBeVisible();
  const details = screen.getByRole('article', { name: 'Selected round' });
  expect(within(details).getByText('GST')).toBeVisible();
  expect(within(details).getByText('2× Momo')).toBeVisible();
  expect(within(details).getByRole('button', { name: 'Issue Partial Refund' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: /ORD-2/ }));
  expect(within(details).getByRole('heading', { name: /Do Not Double-Charge/ })).toBeVisible();
  expect(within(details).queryByText('GST')).not.toBeInTheDocument();
  fireEvent.click(within(details).getByRole('button', { name: 'Refresh saved status' }));
  expect(refetch).toHaveBeenCalledTimes(1);
});
test('table and time searches are bounded, and clearing an empty search removes its filters', () => {
  render(<OrderLookupPanel venue="bistro" anchor={anchor} />);
  fireEvent.click(screen.getByRole('button', { name: 'Search', exact: true }));
  expect(screen.getByRole('alert')).toHaveTextContent('choose a table and time window');
  fireEvent.change(screen.getByRole('combobox', { name: 'Table', exact: true }), { target: { value: table.id } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Approximate Time' }), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Search', exact: true }));
  const { filters } = staffApi.useLookupOrdersQuery.mock.calls.at(-1)[0];
  expect(filters.table).toBe(table.id);
  expect(Date.parse(filters.to) - Date.parse(filters.from)).toBe(90 * 60 * 1000);
  find('MISSING');
  expect(screen.getByRole('status')).toHaveTextContent('No matching orders or payments found');
  fireEvent.click(screen.getByRole('button', { name: 'Clear Search Filters' }));
  expect(screen.getByLabelText('Exact Reference')).toHaveValue('');
  expect(screen.queryByRole('article')).not.toBeInTheDocument();
});
test.each([[503, /Unable to reach order/], [403, /Manager Only/], [409, /could not be completed/]])(
  'keeps a failed lookup (%s) distinct from zero matches and hides old details', (status, heading) => {
    staffApi.useLookupOrdersQuery.mockImplementation((_, { skip }) => skip ? {} : {
      currentData: { timeZone, rows: [paid] }, isError: true, error: { status }, refetch,
    });
    render(<OrderLookupPanel venue="bistro" anchor={anchor} />);
    find('ORD-1');
    expect(screen.getByRole('heading', { name: heading })).toBeVisible();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    expect(screen.queryByText('No matching orders or payments found')).not.toBeInTheDocument();
    if (status === 503) {
      fireEvent.click(screen.getByRole('button', { name: 'Retry Lookup' }));
      expect(refetch).toHaveBeenCalled();
    }
  });

test('links a paid but unsent order to its own refund decision', () => {
  const decision = 'a'.repeat(64);
  staffApi.useLookupOrdersQuery.mockImplementation((_, { skip }) => skip ? {} : {
    currentData: { timeZone, rows: [{ ...paid, heldRefundDecisionId: decision }] }, refetch,
  });
  render(<OrderLookupPanel venue="bistro" anchor={anchor} />);
  find('ORD-1');
  const held = screen.getByRole('region', { name: 'Dispatch held' });
  expect(within(held).getByRole('heading', { name: 'Paid · Not sent to kitchen' })).toBeVisible();
  expect(within(held).getByRole('link', { name: 'Open refund decision' })).toHaveAttribute(
    'href', '/staff/venues/bistro/management/refund-decisions?decision=' + decision);
});
