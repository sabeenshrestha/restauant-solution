import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueueViewButton, ServiceFilters } from '../../../src/app/staff/venues/[venue]/service-filters';
import { ServiceBoard } from '../../../src/app/staff/venues/[venue]/service-board';
import { RunnerHandoverPanel } from '../../../src/app/staff/venues/[venue]/runner-assignment-panel';
import { staffApi } from '../../../src/state/staff-api';

jest.mock('../../../src/state/staff-api', () => ({
  staffApi: { useReplayOfflineServiceMutation: jest.fn(() => [jest.fn(), {}]), useServiceQueueQuery: jest.fn(), useSubmitServiceActionMutation: jest.fn(), useReportStationHeartbeatMutation: jest.fn(),
    useRunnerAssignmentsQuery: jest.fn(), useAssignRunnerMutation: jest.fn() },
}));
const refetch = jest.fn();
const save = jest.fn();
const heartbeat = jest.fn();
const assign = jest.fn();
const quantities = { awaitingDispatch: 0, sent: 0, preparing: 2, ready: 1, served: 0, cancelled: 0 };
const dish = { ticketId: 'ticket-1', version: 4, orderId: 'o12', reference: 'ORD-12',
  destination: { id: 't12', floor: 'Upstairs', label: 'Table 12', assignmentVersion: 5 },
  station: 'Kitchen', stationId: 'kitchen', stationAvailable: true, name: 'Momo', purchasedQty: 3,
  quantities, paidAt: '2026-12-15T00:00:00.000Z', acknowledged: true, overdue: false,
  note: 'Less chilli', modifiers: ['Extra dip'] };
const set = (rows, meta = {}) => staffApi.useServiceQueueQuery.mockReturnValue({
  refetch, currentData: { startedAt: performance.now(), asOf: new Date().toISOString(), rows, stations: [{ id: 'kitchen', name: 'Kitchen' }] }, ...meta,
});

beforeEach(() => {
  set([dish]);
  heartbeat.mockReset().mockReturnValue({ unwrap: async () => ({ lastSeenAt: new Date().toISOString() }), abort: jest.fn() });
  staffApi.useReportStationHeartbeatMutation.mockReturnValue([heartbeat]);
  save.mockReturnValue({ unwrap: async () => ({ version: 5 }) });
  assign.mockReturnValue({ unwrap: async () => ({ version: 6 }) });
  staffApi.useSubmitServiceActionMutation.mockReturnValue([save, {}]);
  staffApi.useAssignRunnerMutation.mockReturnValue([assign, {}]);
});
afterEach(() => jest.restoreAllMocks());

test('cook can mark one of three ready and won’t submit again against a stale row', async () => {
  render(<ServiceBoard venue="bistro" mode="kitchen" />);
  expect(screen.getByText('2 In preparation · 1 Ready at pass')).toBeVisible();
  expect(screen.getByText('Dish note: Less chilli')).toBeVisible();
  const button = screen.getByRole('button', { name: 'Mark 1 ready' });
  fireEvent.click(button);
  await screen.findByText('3 × Momo');
  expect(save).toHaveBeenCalledWith({ venue: 'bistro', body: expect.objectContaining({
    actionId: expect.any(String), ticketId: 'ticket-1', expectedVersion: 4, kind: 'ready', quantity: 1,
  }) });
  await waitFor(() => expect(button).toBeDisabled());
});

test('runner selection submits only the ready quantity with the displayed destination revision', async () => {
  set([{ ...dish, assignment: 'mine', quantities: { ...quantities, preparing: 1, ready: 2 } }]);
  render(<ServiceBoard venue="bistro" mode="runner" />);
  expect(screen.getByText('2 ready')).toBeVisible();
  expect(screen.getByText('1 still cooking')).toBeVisible();
  fireEvent.change(screen.getByRole('spinbutton', { name: /Deliver quantity/ }), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm served (2)' }));
  expect(save).toHaveBeenCalledWith({ venue: 'bistro', body: expect.objectContaining({
    kind: 'serve', quantity: 2, tableId: 't12', assignmentVersion: 5, expectedVersion: 4,
  }) });
  await screen.findByText('3 × Momo');
});

test('rows assigned to someone else and review snapshots offline do not allow service writes', () => {
  set([{ ...dish, assignment: 'assigned' }]);
  const { rerender } = render(<ServiceBoard venue="bistro" mode="runner" />);
  expect(screen.getByText('Assigned to another runner')).toBeVisible();
  expect(screen.queryByRole('button', { name: /Confirm served/ })).not.toBeInTheDocument();
  set([dish], { isError: true, error: { status: 'FETCH_ERROR' } });
  rerender(<ServiceBoard venue="bistro" mode="kitchen" />);
  expect(screen.getByText(/Last known view/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Mark 1 ready' })).toBeDisabled();
  set([dish], { isError: true, error: { status: 403 } });
  rerender(<ServiceBoard venue="bistro" mode="kitchen" />);
  expect(screen.queryByText('3 × Momo')).not.toBeInTheDocument();
  expect(save).not.toHaveBeenCalled();
});

test('manager stage counts deduplicate an order and surface an overdue acknowledgement', () => {
  set([dish, { ...dish, ticketId: 'ticket-2', name: 'Samosa', purchasedQty: 2, overdue: true, acknowledged: false,
    quantities: { ...quantities, sent: 2, preparing: 0, ready: 0 } }]);
  render(<ServiceBoard venue="bistro" mode="management" />);
  expect(screen.getByRole('button', { name: 'All active · 1 order / 5 dishes' })).toBeVisible();
  expect(screen.getByText(/2\+ minutes without kitchen acknowledgement/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Sent to kitchen · 1 order / 2 dishes' }));
  expect(screen.getByText('2 × Samosa')).toBeVisible();
  expect(screen.queryByText('3 × Momo')).not.toBeInTheDocument();
});

test('handover shows outstanding work and changes ownership only after explicit confirmation', async () => {
  const first = { id: 'one', name: 'Asha', version: 1 };
  const second = { id: 'two', name: 'Dev', version: 2 };
  staffApi.useRunnerAssignmentsQuery.mockReturnValue({ refetch, currentData: { canManage: true, runners: [first, second], tables: [
    { id: 't12', label: 'Table 12', floor: 'Upstairs', version: 5, runnerId: first.id },
  ] } });
  render(<RunnerHandoverPanel venue="bistro" />);
  fireEvent.change(screen.getByLabelText(/Runner for Table 12/), { target: { value: second.id } });
  fireEvent.click(screen.getByRole('button', { name: 'Review handover' }));
  const handover = within(screen.getByRole('region', { name: 'Confirm runner handover' }));
  expect(handover.getByText('3 outstanding dishes')).toBeVisible();
  expect(assign).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm handover' }));
  expect(await screen.findByText('Assignment saved.')).toBeVisible();
  expect(assign).toHaveBeenCalledWith({ venue: 'bistro', table: 't12', version: 5, body: { runnerId: 'two', runnerVersion: 2 } });
});

test('when the last upstairs ticket leaves, All floors shows remaining work and stays selected', () => {
  const ground = { ...dish, ticketId: 'ticket-2', orderId: 'o13', reference: 'ORD-13',
    destination: { ...dish.destination, id: 't13', floor: 'Ground' } };
  set([dish, ground]);
  const board = <ServiceBoard venue="bistro" mode="runner" />;
  const { rerender } = render(board);
  const select = screen.getByRole('combobox');
  fireEvent.change(select, { target: { value: 'Upstairs' } });
  expect(screen.queryByText(/ORD-13/)).not.toBeInTheDocument();
  set([ground]);
  rerender(<ServiceBoard venue="bistro" mode="runner" />);
  expect(select).toHaveDisplayValue('All floors');
  expect(screen.getByText(/ORD-13/)).toBeVisible();
  set([dish, ground]);
  rerender(<ServiceBoard venue="bistro" mode="runner" />);
  expect(select).toHaveValue('');
  expect(screen.getAllByRole('article')).toHaveLength(2);
});

test('navigation sets kitchen views explicitly and resets the station even on repeated clicks', () => {
  set([{ ...dish, quantities: { ...quantities, ready: 0, preparing: 3 } }]);
  render(<ServiceFilters>
    <QueueViewButton view="active">Station board</QueueViewButton>
    <QueueViewButton view="completed">Completed view</QueueViewButton>
    <QueueViewButton view="stations">All stations</QueueViewButton>
    <ServiceBoard venue="bistro" mode="kitchen" />
  </ServiceFilters>);
  const select = screen.getByRole('combobox');
  for (let i = 0; i < 2; i++) {
    fireEvent.change(select, { target: { value: 'kitchen' } });
    fireEvent.click(screen.getByRole('button', { name: 'All stations' }));
    expect(select).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Completed view' }));
    expect(screen.getByText(/No ready or cancelled/)).toBeVisible();
  }
  fireEvent.click(screen.getByRole('button', { name: 'Station board' }));
  expect(screen.getByText('3 × Momo')).toBeVisible();
});

test('All queues clears the runner floor filter', () => {
  render(<ServiceFilters><QueueViewButton view="deliveries">All queues</QueueViewButton>
    <ServiceBoard venue="bistro" mode="runner" /></ServiceFilters>);
  const select = screen.getByRole('combobox');
  fireEvent.change(select, { target: { value: 'Upstairs' } });
  fireEvent.click(screen.getByRole('button', { name: 'All queues' }));
  expect(select).toHaveValue('');
});

test.each([-45000, 45000])('tablet clock skew of %i ms does not change freshness or elapsed waits', skew => {
  const serverTime = Date.now() - skew;
  const clock = jest.spyOn(performance, 'now').mockReturnValue(100);
  const snapshot = { asOf: new Date(serverTime).toISOString(), startedAt: 100, stations: [],
    rows: [{ ...dish, paidAt: new Date(serverTime - 120000).toISOString() }] };
  set([], { currentData: snapshot });
  const { rerender } = render(<ServiceBoard venue="bistro" mode="kitchen" />);
  const button = screen.getByRole('button', { name: 'Mark 1 ready' });
  expect(button).toBeEnabled();
  expect(screen.getByText(/waiting 2 min/)).toBeVisible();
  clock.mockReturnValue(30100);
  rerender(<ServiceBoard venue="bistro" mode="kitchen" />);
  expect(button).toBeDisabled();
  set([], { currentData: { ...snapshot, startedAt: 30100 } });
  rerender(<ServiceBoard venue="bistro" mode="kitchen" />);
  expect(button).toBeEnabled();
});

test('manager can inspect a stalled ticket and see it resolve without writing', () => {
  const stalled = { ...dish, acknowledged: false, overdue: true, quantities: { ...quantities, sent: 2, preparing: 0 } };
  const unrelated = { ...dish, ticketId: 'ticket-2', stationId: 'bar', name: 'Lassi' };
  const state = rows => set(rows, { currentData: { startedAt: performance.now(), asOf: new Date().toISOString(),
    rows, stations: [], acknowledgementWarningMinutes: 5 } });
  state([stalled, unrelated]);
  const { rerender } = render(<ServiceBoard venue="bistro" mode="management" />);
  expect(screen.getByText('5+ minutes without kitchen acknowledgement')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /View stalled ticket: ORD-12/ }));
  expect(screen.getByRole('heading', { name: 'Stalled ticket detail' })).toHaveFocus();
  expect(screen.getByText('Unacknowledged after 5 minutes. Check with the station.')).toBeVisible();
  expect(screen.getByText('2 Sent to kitchen · 1 Ready at pass')).toBeVisible();
  expect(screen.queryByText(/Lassi/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Acknowledge' })).not.toBeInTheDocument();
  state([{ ...stalled, acknowledged: true, acknowledgedAt: '2026-12-15T00:04:00.000Z', overdue: false }, unrelated]);
  rerender(<ServiceBoard venue="bistro" mode="management" />);
  expect(screen.getByText('Stall resolved: acknowledged by kitchen.')).toBeVisible();
  expect(screen.getByText('4 min 0 sec')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Back to queue' }));
  expect(screen.queryByText('5+ minutes without kitchen acknowledgement')).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Live kitchen queue' })).toHaveFocus();
  expect(save).not.toHaveBeenCalled();
});

test('Cook check-ins are opt-in, repeat only while running and stop when changing station', async () => {
  jest.useFakeTimers();
  const shown = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  try {
    render(<ServiceBoard venue="bistro" mode="kitchen" />);
    const selector = screen.getByRole('combobox', { name: 'Preparation station' });
    fireEvent.change(selector, { target: { value: 'kitchen' } });
    expect(heartbeat).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Start station check-ins' }));
    await act(async () => {});
    expect(heartbeat).toHaveBeenCalledWith({ venue: 'bistro', stationId: 'kitchen' });
    await act(async () => { jest.advanceTimersByTime(15_000); });
    expect(heartbeat).toHaveBeenCalledTimes(2);
    shown.mockReturnValue('hidden');
    await act(async () => { jest.advanceTimersByTime(15_000); });
    expect(heartbeat).toHaveBeenCalledTimes(2);
    fireEvent.change(selector, { target: { value: '' } });
    shown.mockReturnValue('visible');
    await act(async () => { jest.advanceTimersByTime(15_000); });
    expect(heartbeat).toHaveBeenCalledTimes(2);
  } finally { jest.useRealTimers(); }
});

test('Manager station status distinguishes recent, late, unreported and stale queue data', () => {
  const now = Date.now();
  const stations = [{ id: 'recent', name: 'Grill', lastSeenAt: new Date(now - 1000).toISOString() },
    { id: 'late', name: 'Bar', lastSeenAt: new Date(now - 50_000).toISOString() },
    { id: 'never', name: 'Pass', lastSeenAt: null }];
  const currentData = { startedAt: performance.now(), asOf: new Date(now).toISOString(), rows: [], stations };
  set([], { currentData });
  const { rerender } = render(<ServiceBoard venue="bistro" mode="management" />);
  expect(screen.getByText(/Checked in recently/)).toBeVisible();
  expect(screen.getByText(/No recent check-in/)).toBeVisible();
  expect(screen.getByText('No check-in recorded')).toBeVisible();
  set([], { currentData, isError: true });
  rerender(<ServiceBoard venue="bistro" mode="management" />);
  expect(screen.getAllByText(/Last known check-in/)).toHaveLength(2);
  expect(screen.queryByText(/Checked in recently/)).not.toBeInTheDocument();
});

test('a role switch removes the previous workspace and its actions', () => {
  const { rerender } = render(<ServiceBoard mode="kitchen" venue="bistro" />);
  expect(screen.getByRole('button', { name: 'Mark 1 ready' })).toBeVisible();
  staffApi.useServiceQueueQuery.mockReturnValue({
    currentData: { role: 'runner', rows: [dish], stations: [], asOf: new Date().toISOString(), startedAt: performance.now() },
  });
  rerender(<ServiceBoard mode="kitchen" venue="bistro" />);
  expect(screen.getByRole('link', { name: 'Return to venue access' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Mark 1 ready' })).toBeNull();
});
