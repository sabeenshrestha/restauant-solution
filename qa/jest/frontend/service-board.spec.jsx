import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ServiceBoard } from '../../../src/app/staff/venues/[venue]/service-board';
import { RunnerHandoverPanel } from '../../../src/app/staff/venues/[venue]/runner-assignment-panel';
import { staffApi } from '../../../src/state/staff-api';

jest.mock('../../../src/state/staff-api', () => ({
  staffApi: { useServiceQueueQuery: jest.fn(), useSubmitServiceActionMutation: jest.fn(),
    useRunnerAssignmentsQuery: jest.fn(), useAssignRunnerMutation: jest.fn() },
}));
const refetch = jest.fn();
const save = jest.fn();
const assign = jest.fn();
const quantities = { awaitingDispatch: 0, sent: 0, preparing: 2, ready: 1, served: 0, cancelled: 0 };
const dish = { ticketId: 'ticket-1', version: 4, orderId: 'o12', reference: 'ORD-12',
  destination: { id: 't12', floor: 'Upstairs', label: 'Table 12', assignmentVersion: 5 },
  station: 'Kitchen', stationId: 'kitchen', stationAvailable: true, name: 'Momo', purchasedQty: 3,
  quantities, paidAt: '2026-12-15T00:00:00.000Z', acknowledged: true, overdue: false,
  note: 'Less chilli', modifiers: ['Extra dip'] };
const set = (rows, meta = {}) => staffApi.useServiceQueueQuery.mockReturnValue({
  refetch, currentData: { asOf: new Date().toISOString(), rows, stations: [{ id: 'kitchen', name: 'Kitchen' }] }, ...meta,
});

beforeEach(() => {
  set([dish]);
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
