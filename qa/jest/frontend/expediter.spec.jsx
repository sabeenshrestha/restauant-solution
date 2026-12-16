import { beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import { Expediter } from '../../../src/app/staff/venues/[venue]/management/expediter/expediter';
import { staffApi } from '../../../src/state/staff-api';

jest.mock('../../../src/state/staff-api', () => ({ staffApi: { useExpediterOrderQuery: jest.fn() } }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children }) => <a href={href}>{children}</a> }));
const stages = { awaitingDispatch: 0, sent: 0, preparing: 0, ready: 0, served: 0, cancelled: 0 };
const order = { reference: 'ORD-12', paidAt: '2026-12-16T00:00:00Z', asOf: '2026-12-16T00:01:00Z',
  destination: { floor: 'Upstairs', label: 'Table 12' },
  rows: [
    { id: 'a', stationId: 'kitchen', station: 'Kitchen', name: 'Momo', quantities: { ...stages, preparing: 2 } },
    { id: 'b', stationId: 'bar', station: 'Bar', name: 'Lassi', quantities: { ...stages, ready: 1, served: 1 } },
  ],
};

beforeEach(() => {
  staffApi.useExpediterOrderQuery.mockImplementation(({ reference }) => reference === order.reference
    ? { currentData: order, data: order, fulfilledTimeStamp: Date.now(), refetch: jest.fn() }
    : reference ? { isError: true, error: { status: 404 }, data: order } : {});
});

test('looks up an exact reference, shows each station and clears a previous order on a miss', () => {
  render(<Expediter venue="bistro" initial="" />);
  expect(screen.getByText(/No order selected/)).toBeVisible();
  const input = screen.getByRole('textbox', { name: 'Order reference' });
  fireEvent.change(input, { target: { value: '#ORD-12' } });
  fireEvent.click(screen.getByRole('button', { name: 'Find order' }));
  expect(screen.getByRole('heading', { name: 'Kitchen' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Bar' })).toBeVisible();
  expect(screen.getByText('2 Preparing')).toBeVisible();
  expect(screen.getByText('1 Ready at pass · 1 Served')).toBeVisible();
  expect(screen.queryByRole('button', { name: /send ready|mark served/i })).not.toBeInTheDocument();
  fireEvent.change(input, { target: { value: 'ORD-999' } });
  fireEvent.click(screen.getByRole('button', { name: 'Find order' }));
  expect(screen.getByText('No paid order with that reference in this venue.')).toBeVisible();
  expect(screen.queryByText('Momo')).not.toBeInTheDocument();
  fireEvent.change(input, { target: { value: 'not a reference' } });
  fireEvent.click(screen.getByRole('button', { name: 'Find order' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Enter the exact order reference');
});

test('marks cached data as last known without implying that an empty dispatch is complete', () => {
  const noTickets = { ...order, rows: [] };
  staffApi.useExpediterOrderQuery.mockReturnValue({ data: noTickets, currentData: noTickets, isError: true,
    error: { status: 'FETCH_ERROR' }, refetch: jest.fn() });
  render(<Expediter venue="bistro" initial="ORD-12" />);
  expect(screen.getByText(/Last known view/)).toBeVisible();
  expect(screen.getByText('No station tickets have been recorded for this paid order.')).toBeVisible();
});
