import { render, screen } from '@testing-library/react';
import TableNotAvailable from '../../../src/app/t/[tableToken]/not-found';
import ReceiptNotAvailable from '../../../src/app/t/[tableToken]/receipt/not-found';
import { GuestReceipt } from '../../../src/app/t/[tableToken]/receipt/guest-receipt';

test('S15 shows paid snapshot data and a separate round without inventing GST or refund information', () => {
  render(<GuestReceipt receipt={{ reference: 'ORD-TEST', totalCents: 1600, paidAt: '2026-12-18T00:20:30Z',
    timeZone: 'Australia/Sydney', table: { venueName: 'Test Venue', floorName: 'Upstairs', tableLabel: 'Table 12' },
    lines: [{ id: 'samosa-sauce', name: 'Samosa', choices: ['Extra sauce'], quantity: 2, unitCents: 800 }] }}
    menuHref="/t/test" roundHref="/t/test?round=new" />);
  expect(screen.getByText('Paid • Receipt Granted')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'A$16.00' })).toBeVisible();
  expect(screen.getByText('#ORD-TEST')).toBeVisible();
  expect(screen.getByText('Extra sauce')).toBeVisible();
  expect(screen.getByText('Not available in Sandbox')).toBeVisible();
  expect(screen.queryByText(/GST|No refund requested/)).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Start Another Round (New Receipt)' })).toHaveAttribute('href', '/t/test?round=new#menu');
  expect(screen.getByRole('link', { name: 'Request Table Help' })).toHaveAttribute('href', '/t/test#table-help');
});

test('S15 preserves original paid total and displays confirmed and pending Stripe refunds separately', () => {
  const receipt = { reference: 'ORD-TEST', paidAt: '2026-12-18T00:20:30Z', timeZone: 'Australia/Sydney', totalCents: 2500,
    table: { venueName: 'Bistro', floorName: 'Upstairs', tableLabel: 'Table 12' },
    lines: [{ id: 'm', name: 'Momo', choices: [], quantity: 2, unitCents: 1250 }],
    refunds: { refundedCents: 500, pendingCents: 300, needsFollowUp: false } };
  render(<GuestReceipt receipt={receipt} menuHref="/menu" roundHref="/new" />);
  const panel = screen.getByRole('region', { name: 'Refund status' });
  expect(panel).toHaveTextContent('Refund confirmedA$5.00');
  expect(panel).toHaveTextContent('Net paid after refundsA$20.00');
  expect(panel).toHaveTextContent('Refund pendingA$3.00');
  expect(screen.getByRole('heading', { name: 'A$25.00' })).toBeVisible();
});

test('S15 explains how to reopen an unavailable receipt without showing private order details', () => {
  render(<ReceiptNotAvailable />);
  expect(screen.getByRole('heading', { name: 'Open this receipt in the browser you paid with' })).toBeVisible();
  expect(screen.getByText(/Don’t pay again to open a receipt/)).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Paid receipt' })).not.toBeInTheDocument();
  expect(screen.queryByText('Invalid or expired QR')).not.toBeInTheDocument();
});

test('invalid table QR codes still show the table-specific recovery guidance', () => {
  render(<TableNotAvailable />);
  expect(screen.getByRole('heading', { name: 'This table code is unavailable' })).toBeVisible();
  expect(screen.getByText(/scan the QR on your table again/)).toBeVisible();
});
