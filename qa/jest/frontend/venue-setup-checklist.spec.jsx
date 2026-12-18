import { expect, test } from '@jest/globals';
import { render, screen, within } from '@testing-library/react';
import { SetupChecklist } from '../../../src/app/staff/venues/[venue]/management/setup-checklist/setup-checklist';

const checks = { venueName: 'Test venue', role: 'manager', scheduleValid: false,
  serviceHours: 0, floorTables: 2, unlinkedTables: 1, validStations: 1, invalidStations: 0 };
test('Manager sees actionable links and no edit controls', () => {
  render(<SetupChecklist venue="qa bistro" data={checks} />);
  expect(screen.getByText('1 of 3 checks configured.')).toBeVisible();
  expect(screen.getAllByText('Needs attention')).toHaveLength(2);
  expect(screen.getByText(/A Super Admin can make changes/)).toBeVisible();
  for (const [label, anchor] of [['service hours', 'service-hours'], ['floors & tables', 'floors-tables'], ['stations', 'stations']])
    expect(screen.getByRole('link', { name: `View ${label} settings` })).toHaveAttribute('href',
      `/staff/venues/qa%20bistro/management/settings#${anchor}`);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
test('complete configuration does not imply ordering readiness', () => {
  render(<SetupChecklist venue="bistro" data={{ ...checks, role: 'super_admin', scheduleValid: true, serviceHours: 1, unlinkedTables: 0 }} />);
  const checklist = within(screen.getByRole('region', { name: 'Venue setup checklist' }));
  expect(checklist.getByText('3 of 3 checks configured.')).toBeVisible();
  expect(checklist.getByText(/doesn’t indicate whether ordering is open/)).toBeVisible();
  expect(checklist.getByRole('link', { name: 'Open stations settings' })).toBeVisible();
});
