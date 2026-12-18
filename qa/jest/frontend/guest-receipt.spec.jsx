import React from 'react';
import { render, screen } from '@testing-library/react';
import { GuestReceipt } from '../../../src/app/t/[tableToken]/receipt/guest-receipt';

test('S15 shows paid snapshot data and a separate round without inventing GST or refund information', () => {
  render(<GuestReceipt receipt={{ reference: 'ORD-TEST', totalCents: 1600, paidAt: '2026-12-18T00:20:30Z',
    timeZone: 'Australia/Sydney', table: { venueName: 'Test Venue', floorName: 'Upstairs', tableLabel: 'Table 12' },
    lines: [{ name: 'Samosa', choices: ['Extra sauce'], quantity: 2, unitCents: 800 }] }}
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
