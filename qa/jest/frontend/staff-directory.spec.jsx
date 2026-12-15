import { beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import Directory from '../../../src/app/staff/venues/[venue]/management/staff/directory';
import { staffApi } from '../../../src/state/staff-api';

jest.mock('../../../src/state/staff-api', () => ({ staffApi: {
  useDirectoryQuery: jest.fn(), useLazyInvitationReviewQuery: jest.fn(),
  useInviteMemberMutation: jest.fn(), useChangeMemberMutation: jest.fn(),
} }));
const change = jest.fn();
const invite = jest.fn();
const members = [
  { staffId: 'lead', displayLabel: 'Venue Lead', role: 'manager', status: 'Active', version: 2 },
  { staffId: 'runner', displayLabel: 'Floor Runner', role: 'runner', status: 'Active', version: 7 },
];
beforeEach(() => {
  staffApi.useDirectoryQuery.mockReturnValue({ currentData: members, refetch: jest.fn() });
  staffApi.useLazyInvitationReviewQuery.mockReturnValue([jest.fn(), {}]);
  staffApi.useInviteMemberMutation.mockReturnValue([invite, {}]);
  staffApi.useChangeMemberMutation.mockReturnValue([change, {}]);
  change.mockReturnValue({ unwrap: async () => ({}) });
});

test('selects a staff detail, keeps role restrictions, and confirms the exact selected deactivation', async () => {
  render(<Directory venue="bistro" roles={['cook', 'runner']} />);
  expect(screen.queryByRole('button', { name: 'Edit access for Venue Lead' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search staff' }), { target: { value: 'runner' } });
  expect(screen.queryByRole('button', { name: /Venue Lead/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Floor Runner runner/ }));
  expect(screen.getByRole('heading', { name: 'Floor Runner' })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Edit access for Floor Runner' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Enable venue access' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  let drawer = screen.getByRole('dialog', { name: 'Confirm access change' });
  expect(change).not.toHaveBeenCalled();
  expect(within(drawer).getByRole('button', { name: 'Cancel' })).toHaveFocus();
  fireEvent.click(within(drawer).getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  drawer = screen.getByRole('dialog', { name: 'Confirm access change' });
  fireEvent.click(within(drawer).getByRole('button', { name: 'Deactivate access' }));
  expect(await screen.findByText('Venue access updated.')).toBeVisible();
  expect(change).toHaveBeenCalledWith({ venue: 'bistro', staffId: 'runner', version: 7,
    payload: JSON.stringify({ active: false, role: 'runner' }) });
});

test('invite drawer focuses email, offers only assignable roles, and returns focus on close', () => {
  render(<Directory venue="bistro" roles={['cook', 'runner']} />);
  const trigger = screen.getByRole('button', { name: 'Invite staff' });
  trigger.focus();
  fireEvent.click(trigger);
  const drawer = screen.getByRole('dialog', { name: 'Invite staff' });
  expect(within(drawer).getByRole('textbox', { name: 'Email' })).toHaveFocus();
  expect(within(drawer).getAllByRole('option').map(node => node.textContent)).toEqual(['cook', 'runner']);
  fireEvent.click(within(drawer).getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  expect(invite).not.toHaveBeenCalled();
});
