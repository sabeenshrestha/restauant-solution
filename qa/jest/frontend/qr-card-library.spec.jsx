import { expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QrCardLibrary } from '../../../src/app/staff/venues/[venue]/management/qr-library/qr-card-library';

jest.mock('../../../src/app/staff/venues/[venue]/management/table-qr/table-qr-panel', () => function Ordering() {
  return <label>Ordering table <input defaultValue="Table 12" /></label>;
});
jest.mock('../../../src/app/staff/venues/[venue]/management/feedback-qr/feedback-qr-panel', () => ({
  FeedbackQrPanel: () => <label>Feedback draft <input /></label>,
}));

const tables = [{ id: 'table12', label: 'Table 12', floor: 'Upstairs', venueName: 'Bistro', revision: 1 }];
const switcher = () => within(screen.getByRole('group', { name: 'Choose QR card type' }));
const showOrdering = () => fireEvent.click(switcher().getByRole('button', { name: 'Table ordering cards' }));
const showFeedback = () => fireEvent.click(switcher().getByRole('button', { name: 'Venue feedback card' }));

test('the QR library shows one printable card tool and preserves its in-memory state across views', () => {
  render(<QrCardLibrary venue="bistro" tables={tables} feedback={{ name: 'Bistro', version: 1 }} />);
  expect(screen.getByRole('region', { name: 'Table ordering cards' })).toBeVisible();
  expect(screen.queryByLabelText('Feedback draft')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Ordering table'), { target: { value: 'Table 14' } });
  showFeedback();
  expect(screen.queryByRole('region', { name: 'Table ordering cards' })).not.toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Venue feedback card' })).toBeVisible();
  fireEvent.change(screen.getByLabelText('Feedback draft'), { target: { value: 'keep current print copy' } });
  showOrdering();
  expect(screen.getByLabelText('Ordering table')).toHaveValue('Table 14');
  expect(screen.queryByRole('region', { name: 'Venue feedback card' })).not.toBeInTheDocument();
  showFeedback();
  expect(screen.getByLabelText('Feedback draft')).toHaveValue('keep current print copy');
});

test('no tables and feedback disabled are separate, actionable empty states', () => {
  render(<QrCardLibrary venue="bistro" tables={[]} />);
  expect(screen.getByText(/No tables configured/)).toBeVisible();
  expect(screen.getByRole('link', { name: 'Open Floors & tables' })).toHaveAttribute('href', '/staff/venues/bistro/management/settings#floors-tables');
  showFeedback();
  expect(screen.getByText(/Feedback QR is disabled/)).toBeVisible();
  expect(screen.queryByLabelText('Feedback draft')).not.toBeInTheDocument();
});
