import { expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import { ConflictReview } from '../../../src/app/staff/venues/[venue]/management/conflict-review/conflict-review';
import { staffApi } from '../../../src/state/staff-api';

jest.mock('../../../src/state/staff-api', () => ({ staffApi: {
  useResolveSyncConflictMutation: jest.fn(), useSyncConflictsQuery: jest.fn(),
} }));
const row = { id: 'x', review: 'v2', role: 'Runner', kind: 'serve', quantity: 1, state: 'open', canCorrect: false,
  orderReference: 'QA-ORDER', outcome: 'conflict', quantities: { awaitingDispatch: 0, sent: 0, preparing: 0, ready: 0, served: 1, cancelled: 1 } };

test('renders the comparison and requires a reason before retaining the server state', async () => {
  const save = jest.fn(() => ({ unwrap: async () => ({ id: 'x' }) }));
  staffApi.useResolveSyncConflictMutation.mockReturnValue([save, { isLoading: false }]);
  staffApi.useSyncConflictsQuery.mockImplementation(({ id }) => ({ refetch: jest.fn(), currentData: {
    rows: [], selected: id ? { ...row, state: 'resolved', resolution: { mode: 'retain', reason: 'duplicate', quantities: row.quantities } } : row,
  } }));
  render(<ConflictReview venue="pilot" />);
  expect(screen.getByRole('heading', { name: 'Disputed Offline Report' })).toBeVisible();
  expect(screen.getByText('0 remaining (0 ready), 1 served, 1 cancelled')).toBeVisible();
  expect(screen.getByRole('radio', { name: /Apply Valid Correction/ })).toBeDisabled();
  const confirm = screen.getByRole('button', { name: 'Confirm Resolution' });
  expect(confirm).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Duplicate offline tap' }));
  fireEvent.click(confirm);
  expect(await screen.findByRole('heading', { name: 'Resolution Summary' })).toBeVisible();
  expect(save).toHaveBeenCalledWith({ venue: 'pilot', id: 'x', review: 'v2', mode: 'retain', reason: 'duplicate' });
  fireEvent.click(screen.getByRole('button', { name: /Back to Conflict Queue/ }));
  expect(screen.getByText('No open offline conflicts.')).toBeVisible();
});
