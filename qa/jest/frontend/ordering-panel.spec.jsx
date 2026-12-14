import { expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import { OrderingPanel } from '../../../src/app/staff/venues/[venue]/management/ordering/ordering-panel';
import { staffApi } from '../../../src/state/staff-api';

jest.mock('../../../src/state/staff-api', () => ({
  staffApi: { useOrderingControlQuery: jest.fn(), useUpdateOrderingControlMutation: jest.fn() },
}));

test('clicking pause does not write before confirmation, and cancellation is read-only', async () => {
  const current = { version: 3, paused: false, service: 'open', timeZone: 'Australia/Sydney', acceptingNewOrders: true };
  const update = jest.fn(() => ({ unwrap: async () => ({ ...current, version: 4, paused: true }) }));
  staffApi.useOrderingControlQuery.mockReturnValue({ currentData: current, refetch: jest.fn() });
  staffApi.useUpdateOrderingControlMutation.mockReturnValue([update, { isLoading: false }]);
  render(<OrderingPanel venue="bistro" initial={current} />);
  const pause = screen.getByRole('button', { name: 'Pause new orders' });
  fireEvent.click(pause);
  expect(update).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Keep current setting' }));
  expect(screen.queryByRole('region', { name: 'Confirm ordering pause' })).not.toBeInTheDocument();
  expect(update).not.toHaveBeenCalled();
  fireEvent.click(pause);
  fireEvent.click(screen.getByRole('button', { name: 'Confirm pause' }));
  expect(update).toHaveBeenCalledWith({ venue: 'bistro', paused: true, version: 3 });
  expect(await screen.findByRole('heading', { name: 'Paused' })).toBeVisible();
});
