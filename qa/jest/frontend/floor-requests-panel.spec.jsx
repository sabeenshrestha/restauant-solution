import { fireEvent, render, screen } from '@testing-library/react';
import { FloorRequestsPanel } from '../../../src/app/staff/venues/[venue]/floor-requests-panel';

const mockQuery = jest.fn();
const mockAdvance = jest.fn();
jest.mock('../../../src/state/staff-api', () => ({
  staffApi: { useFloorRequestsQuery: (...args) => mockQuery(...args), useAdvanceFloorRequestMutation: () => [mockAdvance] },
}));

const row = { id: 'a', kind: 'water', tableLabel: 'Table 12', floorName: 'Upstairs', createdAt: '2026-12-15T01:00:00Z', state: 'open', mine: false };
const refetch = jest.fn().mockResolvedValue({});
function queue(canManage = false, rows = [row]) {
  mockQuery.mockReturnValue({ currentData: { open: 1, claimed: 0, canManage, rows }, refetch });
}
beforeEach(() => { jest.clearAllMocks(); queue(); });
test('claims a row, refreshes after a conflict and hides rows not in the chosen filter', async () => {
  mockAdvance.mockReturnValueOnce({ unwrap: () => Promise.reject({ status: 409 }) });
  render(<FloorRequestsPanel venue="bistro" />);
  fireEvent.click(screen.getByRole('button', { name: /claim water for upstairs/i }));
  expect(await screen.findByText(/another staff member updated/i)).toBeInTheDocument();
  expect(mockAdvance).toHaveBeenCalledWith({ venue: 'bistro', id: 'a', action: 'claim' });
  expect(refetch).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Claimed by me' }));
  expect(screen.getByText('No requests in this view.')).toBeInTheDocument();
});

test('only a manager can complete a row already claimed by another staff member', async () => {
  const claimed = { ...row, state: 'claimed' };
  queue(false, [claimed]);
  const { rerender } = render(<FloorRequestsPanel venue="bistro" pageHeading />);
  expect(screen.getByRole('heading', { level: 1, name: 'Floor requests' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /complete water for/i })).not.toBeInTheDocument();
  queue(true, [claimed]);
  rerender(<FloorRequestsPanel venue="bistro" pageHeading />);
  mockAdvance.mockReturnValueOnce({ unwrap: () => Promise.resolve({ state: 'completed' }) });
  fireEvent.click(screen.getByRole('button', { name: /complete water for upstairs/i }));
  expect(await screen.findByText('Water request completed.')).toBeInTheDocument();
  expect(mockAdvance).toHaveBeenCalledWith({ venue: 'bistro', id: 'a', action: 'complete' });
});

test('routes the clearing action to its row when the same table also has a water request', async () => {
  queue(false, [row, { ...row, id: 'b', kind: 'clearing' }]);
  mockAdvance.mockReturnValueOnce({ unwrap: () => Promise.resolve({ state: 'claimed' }) });
  render(<FloorRequestsPanel venue="bistro" />);
  expect(screen.getByRole('button', { name: /claim water for upstairs/i })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /claim clearing for upstairs/i }));
  expect(await screen.findByText('Clearing request claimed.')).toBeInTheDocument();
  expect(mockAdvance).toHaveBeenCalledTimes(1);
  expect(mockAdvance).toHaveBeenCalledWith({ venue: 'bistro', id: 'b', action: 'claim' });
});

test('labels and completes Other help without changing a water row', async () => {
  queue(true, [row, { ...row, id: 'other', kind: 'other_help', state: 'claimed' }]);
  mockAdvance.mockReturnValueOnce({ unwrap: () => Promise.resolve({ state: 'completed' }) });
  render(<FloorRequestsPanel venue="bistro" />);
  fireEvent.click(screen.getByRole('button', { name: /complete other help for upstairs/i }));
  expect(await screen.findByText('Other help request completed.')).toBeInTheDocument();
  expect(mockAdvance).toHaveBeenCalledWith({ venue: 'bistro', id: 'other', action: 'complete' });
  expect(screen.getByRole('button', { name: /claim water for upstairs/i })).toBeInTheDocument();
});
