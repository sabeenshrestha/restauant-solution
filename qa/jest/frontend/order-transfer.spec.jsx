import { beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import { TransferOrderPanel } from '../../../src/app/staff/venues/[venue]/management/transfer-order/transfer-order-panel';
import { staffApi } from '../../../src/state/staff-api';

jest.mock('../../../src/state/staff-api', () => ({ staffApi: {
  useOrderTransferQuery: jest.fn(), useTransferOrderMutation: jest.fn(),
} }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children }) => <a href={href}>{children}</a> }));
const move = jest.fn(), refetch = jest.fn();
const from = { id: 'source', floor: 'Upstairs', label: 'Table 12' };
const to = { id: 'target', floor: 'Ground', label: 'Table 14' };
const fixture = { orderId: 'selected', reference: 'QA-MOVE', version: 2, settingsVersion: 3,
  original: from, current: from, destinations: [to], otherReferences: ['QA-STAYS'], moreOrders: false,
  items: [{ id: 'dish', name: 'Momo', station: 'Kitchen', remaining: 2 }] };

beforeEach(() => {
  move.mockReset();
  refetch.mockReset();
  staffApi.useTransferOrderMutation.mockReturnValue([move, {}]);
  staffApi.useOrderTransferQuery.mockImplementation(({ reference }) => ({
    currentData: reference === fixture.reference ? fixture : undefined, refetch,
  }));
});

function chooseDestination() {
  fireEvent.change(screen.getByLabelText('Destination table'), { target: { value: to.id } });
  fireEvent.click(screen.getByRole('button', { name: 'Review move to Table 14' }));
}

test('review and cancel do not write; confirmation moves exactly the selected order', async () => {
  move.mockReturnValue({ unwrap: async () => ({ reference: fixture.reference, from, to }) });
  render(<TransferOrderPanel venue="qa" initial="#QA-MOVE" />);
  expect(screen.getByText('Order QA-STAYS')).toBeVisible();
  expect(screen.getByText('2 × Momo · Kitchen')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Review move' })).toBeDisabled();
  chooseDestination();
  expect(screen.getByRole('heading', { name: 'Confirm order transfer' })).toHaveFocus();
  expect(move).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(move).not.toHaveBeenCalled();
  chooseDestination();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm move to Table 14' }));
  expect(await screen.findByRole('heading', { name: 'Order QA-MOVE moved to Ground · Table 14' })).toHaveFocus();
  expect(move).toHaveBeenCalledTimes(1);
  expect(move).toHaveBeenCalledWith({ venue: 'qa', orderId: 'selected',
    body: { from: 'source', to: 'target', version: 2, settingsVersion: 3 } });
  expect(screen.getByText('Order QA-STAYS')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Transfer another order' }));
  expect(screen.getByLabelText('Order reference')).toHaveValue('');
});

test('a stale confirmation clears destination selection and checks current data', async () => {
  move.mockReturnValue({ unwrap: async () => { throw { data: { message: 'The order changed.' } }; } });
  render(<TransferOrderPanel venue="qa" initial="QA-MOVE" />);
  chooseDestination();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm move to Table 14' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The order changed.');
  expect(refetch).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Review move' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Order reference'), { target: { value: 'NEW-REF' } });
  expect(screen.queryByRole('button', { name: 'Review move' })).not.toBeInTheDocument();
});
