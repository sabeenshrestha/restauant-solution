import { afterEach, expect, jest, test } from '@jest/globals';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { ServiceBoard, serviceQueuePollInterval } from '../../../src/app/staff/venues/[venue]/service-board';
import { makeStaffStore } from '../../../src/state/store';

const mockQueuePage = jest.fn();
jest.mock('@reduxjs/toolkit/query/react', () => ({
  ...jest.requireActual('@reduxjs/toolkit/query/react'),
  fetchBaseQuery: () => (args, api) => mockQueuePage(args, api),
}));

afterEach(() => {
  cleanup();
  jest.useRealTimers();
});

function ticket({ id, assignment, ready, floor = 'Upstairs', destination = true }) {
  return { ticketId: id, version: 1, orderId: id, reference: `ORD-${id}`,
    destination: destination ? { id, floor, label: `Table ${id}`, assignmentVersion: 1 } : null,
    station: 'Kitchen', stationId: 'kitchen', stationAvailable: true, name: 'Momo', purchasedQty: 3,
    quantities: { awaitingDispatch: 0, sent: 0, preparing: 3 - ready, ready, served: 0, cancelled: 0 },
    paidAt: '2026-12-15T00:00:00.000Z', acknowledged: true, overdue: false, note: '', modifiers: [], assignment };
}

test('separate Runner and Manager stores pick up ready work in one poll without refreshing either view', async () => {
  jest.useFakeTimers();
  let nowReady = false;
  mockQueuePage.mockImplementation(async (_args, api) => ({ data: {
    asOf: new Date().toISOString(), role: api.extra, acknowledgementWarningMinutes: 2, truncated: false,
    stations: [{ id: 'kitchen', name: 'Kitchen' }],
    rows: [ticket({ id: 'MINE', assignment: 'mine', ready: nowReady ? 1 : 0 })],
  } }));
  const runner = makeStaffStore('runner'), manager = makeStaffStore('manager');
  const app = render(<><Provider store={runner}><ServiceBoard venue="bistro" mode="runner" /></Provider>
    <Provider store={manager}><ServiceBoard venue="bistro" mode="management" /></Provider></>);
  await act(async () => { await jest.advanceTimersByTimeAsync(50); });
  const delivery = within(app.getByRole('region', { name: 'Runner deliveries' }));
  const management = within(app.getByRole('region', { name: 'Live kitchen queue' }));
  fireEvent.click(delivery.getByRole('button', { name: 'Ready for me (0)' }));
  expect(delivery.getByText('No orders ready for you.')).toBeVisible();
  expect(management.getByRole('button', { name: 'Ready at pass · 0 orders / 0 dishes' })).toBeVisible();
  nowReady = true;
  expect(serviceQueuePollInterval).toBeLessThan(30_000);
  await act(async () => { await jest.advanceTimersByTimeAsync(serviceQueuePollInterval + 100); });
  expect(delivery.getByRole('button', { name: 'Ready for me (1)' })).toHaveAttribute('aria-pressed', 'true');
  expect(delivery.getByRole('button', { name: 'Confirm served (1)' })).toBeEnabled();
  expect(delivery.getByText('2 still cooking')).toBeVisible();
  expect(management.getByRole('button', { name: 'Ready at pass · 1 order / 1 dish' })).toBeVisible();
  expect(mockQueuePage.mock.calls.map(([, api]) => api.extra)).toEqual(['runner', 'manager', 'runner', 'manager']);
  nowReady = false;
  await act(async () => { await jest.advanceTimersByTimeAsync(serviceQueuePollInterval); });
  expect(delivery.getByRole('button', { name: 'Ready for me (0)' })).toHaveAttribute('aria-pressed', 'true');
  expect(management.getByRole('button', { name: 'Ready at pass · 0 orders / 0 dishes' })).toBeVisible();
});

test('Ready for me respects floor, table assignment and missing destinations', async () => {
  mockQueuePage.mockResolvedValue({ data: { asOf: new Date().toISOString(), role: 'runner',
    acknowledgementWarningMinutes: 2, truncated: false, stations: [],
    rows: [
      ticket({ id: 'MINE', assignment: 'mine', ready: 1 }),
      ticket({ id: 'OTHER', assignment: 'assigned', ready: 2 }),
      ticket({ id: 'FREE', assignment: 'unassigned', ready: 1, floor: 'Ground floor' }),
      ticket({ id: 'NO-TABLE', assignment: 'unassigned', ready: 1, destination: false }),
      ticket({ id: 'COOKING', assignment: 'mine', ready: 0 }),
    ],
  } });
  const app = render(<Provider store={makeStaffStore('runner')}><ServiceBoard venue="bistro" mode="runner" /></Provider>);
  fireEvent.click(await app.findByRole('button', { name: 'Ready for me (2)' }));
  expect(app.getByRole('heading', { name: /ORD-MINE/ })).toBeVisible();
  expect(app.getByRole('heading', { name: /ORD-FREE/ })).toBeVisible();
  for (const id of ['OTHER', 'NO-TABLE', 'COOKING']) expect(app.queryByRole('heading', { name: new RegExp(`ORD-${id}`) })).not.toBeInTheDocument();
  fireEvent.change(app.getByRole('combobox', { name: 'Filter by floor' }), { target: { value: 'Upstairs' } });
  expect(app.getByRole('button', { name: 'Ready for me (1)' })).toBeVisible();
  expect(app.queryByRole('heading', { name: /ORD-FREE/ })).not.toBeInTheDocument();
  fireEvent.click(app.getByRole('button', { name: 'All outstanding' }));
  expect(app.getByRole('heading', { name: /ORD-OTHER/ })).toBeVisible();
  expect(app.getByRole('heading', { name: /ORD-COOKING/ })).toBeVisible();
});
