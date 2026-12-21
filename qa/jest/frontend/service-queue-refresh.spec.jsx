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

function managerTicket(id, quantities, details = {}) {
  const row = ticket({ id, ready: 0 });
  const stages = { awaitingDispatch: 0, sent: 0, preparing: 0, ready: 0, served: 0, cancelled: 0, ...quantities };
  return {
    ...row, orderId: 'one-order', reference: 'ORD-S26', name: 'Main',
    destination: { id: 't12', floor: 'Upstairs', label: 'Table 12', assignmentVersion: 0 },
    paidAt: new Date(Date.now() - 180_000).toISOString(), quantities: stages,
    purchasedQty: Object.values(stages).reduce((sum, n) => sum + n, 0), ...details,
  };
}

function managerPage(rows, cursor) {
  return { data: {
    asOf: new Date().toISOString(), role: 'manager', acknowledgementWarningMinutes: 2,
    truncated: Boolean(cursor), ...(cursor && { nextCursor: cursor }),
    stations: [], rows,
  } };
}

function renderManager() {
  const app = render(<Provider store={makeStaffStore('manager')}><ServiceBoard venue="bistro" mode="management" /></Provider>);
  return within(app.getByRole('region', { name: 'Live kitchen queue' }));
}

test('QUE-01 counts a paid order once across pages and puts it in both relevant stage filters', async () => {
  const cooking = managerTicket('grill', { preparing: 1 }, { name: 'Grilled main', station: 'Grill' });
  const ready = managerTicket('bar', { ready: 2 }, { name: 'Drinks', station: 'Bar' });
  mockQueuePage.mockImplementation(async args =>
    args.params?.cursor ? managerPage([ready]) : managerPage([cooking], 'page-two'));
  const board = renderManager();
  const all = await board.findByRole('button', { name: 'All active · 1 order / 3 dishes' });
  const heading = 'ORD-S26 · Upstairs · Table 12';
  expect(all).toHaveAttribute('aria-pressed', 'true');
  expect(board.getAllByRole('heading', { name: heading })).toHaveLength(1);
  expect(board.getByText(/Paid · waiting \d+ min/)).toBeVisible();
  expect(board.getByText('3 outstanding')).toBeVisible();
  expect(board.getByText('1 × Grilled main')).toBeVisible();
  expect(board.getByText('2 × Drinks')).toBeVisible();

  fireEvent.click(board.getByRole('button', { name: 'In preparation · 1 order / 1 dish' }));
  expect(board.getByRole('heading', { name: heading })).toBeVisible();
  expect(board.getByText('1 × Grilled main')).toBeVisible();
  expect(board.queryByText('2 × Drinks')).not.toBeInTheDocument();
  fireEvent.click(board.getByRole('button', { name: 'Ready at pass · 1 order / 2 dishes' }));
  expect(board.getByRole('heading', { name: heading })).toBeVisible();
  expect(board.getByText('2 × Drinks')).toBeVisible();
  expect(board.getByText('3 outstanding')).toBeVisible();
  expect(board.queryByText('1 × Grilled main')).not.toBeInTheDocument();
  for (const name of ['Yet to be sent', 'Sent to kitchen']) {
    fireEvent.click(board.getByRole('button', { name: `${name} · 0 orders / 0 dishes` }));
    expect(board.queryByRole('heading', { name: heading })).not.toBeInTheDocument();
  }
});

test('QUE-02 serving two ready mains changes outstanding from three to one', async () => {
  mockQueuePage.mockResolvedValue(managerPage([managerTicket('mains', { ready: 2, preparing: 1 })]));
  const board = renderManager();
  expect(await board.findByRole('button', { name: 'All active · 1 order / 3 dishes' })).toBeVisible();

  mockQueuePage.mockResolvedValue(managerPage([managerTicket('mains', { served: 2, preparing: 1 })]));
  fireEvent.click(board.getByRole('button', { name: 'Refresh queue' }));
  expect(await board.findByRole('button', { name: 'All active · 1 order / 1 dish' })).toBeVisible();
  expect(board.getByRole('button', { name: 'Ready at pass · 0 orders / 0 dishes' })).toBeVisible();
  expect(board.getByText('1 outstanding')).toBeVisible();
  expect(board.getByRole('button', { name: 'In preparation · 1 order / 1 dish' })).toBeVisible();
});

test('QUE-02 cancelled and served portions do not contribute to any active count', async () => {
  mockQueuePage.mockResolvedValue(managerPage([managerTicket('mains', { served: 1, preparing: 1, cancelled: 1 })]));
  const board = renderManager();
  expect(await board.findByRole('button', { name: 'All active · 1 order / 1 dish' })).toBeVisible();
  expect(board.getByText('1 outstanding')).toBeVisible();
  expect(board.getByRole('button', { name: 'In preparation · 1 order / 1 dish' })).toBeVisible();
  for (const name of ['Yet to be sent', 'Sent to kitchen', 'Ready at pass']) {
    expect(board.getByRole('button', { name: `${name} · 0 orders / 0 dishes` })).toBeVisible();
  }
});
