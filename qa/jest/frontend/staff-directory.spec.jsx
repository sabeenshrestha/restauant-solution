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
  expect(screen.queryByRole('button', { name: 'Edit Role for Venue Lead' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search staff' }), { target: { value: 'runner' } });
  expect(screen.queryByRole('button', { name: /Venue Lead/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Floor Runner runner/ }));
  expect(screen.getByRole('heading', { name: 'Floor Runner' })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Edit Role for Floor Runner' }));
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

const cook = { staffId: 'cook', displayLabel: 'Line Cook', role: 'cook', status: 'Active', version: 4 };
const directory = () => <Directory venue="bistro" roles={['cook', 'runner']} />;

test.each(['runner', 'no-one-matches'])('filtering an edited cook by "%s" closes their form and never restores it implicitly', query => {
  staffApi.useDirectoryQuery.mockReturnValue({ currentData: [cook, ...members], refetch: jest.fn() });
  render(directory());
  fireEvent.click(screen.getByRole('button', { name: /Line Cook cook/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit Role for Line Cook' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Enable venue access' }));
  const search = screen.getByRole('searchbox', { name: 'Search staff' });
  fireEvent.change(search, { target: { value: query } });
  expect(screen.queryByRole('heading', { name: 'Line Cook' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Staff details' })).toBeVisible();
  fireEvent.change(search, { target: { value: '' } });
  expect(screen.queryByRole('heading', { name: 'Line Cook' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Line Cook cook/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit Role for Line Cook' }));
  expect(screen.getByRole('checkbox', { name: 'Enable venue access' })).toBeChecked();
  expect(change).not.toHaveBeenCalled();
});

test('an edit remains open when the selected person still matches a narrower search', () => {
  staffApi.useDirectoryQuery.mockReturnValue({ currentData: [cook, ...members], refetch: jest.fn() });
  render(directory());
  fireEvent.click(screen.getByRole('button', { name: /Line Cook cook/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit Role for Line Cook' }));
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search staff' }), { target: { value: 'LINE' } });
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeVisible();
});

test.each([
  ['revision changes', { ...cook, version: 5 }],
  ['employee disappears', null],
  ['role can no longer be managed', { ...cook, role: 'manager', version: 4 }],
])('a directory refresh cancels stale deactivation when the %s', (_label, updated) => {
  staffApi.useDirectoryQuery.mockReturnValue({ currentData: [cook, ...members], refetch: jest.fn() });
  const view = render(directory());
  fireEvent.click(screen.getByRole('button', { name: /Line Cook cook/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit Role for Line Cook' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Enable venue access' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(screen.getByRole('dialog', { name: 'Confirm access change' })).toBeVisible();
  staffApi.useDirectoryQuery.mockReturnValue({ currentData: updated ? [updated, ...members] : members, refetch: jest.fn() });
  view.rerender(directory());
  expect(screen.queryByRole('dialog', { name: 'Confirm access change' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  expect(change).not.toHaveBeenCalled();
});

test('an open replacement review is dismissed if its source invitation revision changes', async () => {
  const pending = { ...cook, reviewEmail: 'fixture@example.test', pendingReplacement: true };
  const review = jest.fn().mockReturnValue({ unwrap: async () => ({
    email: pending.reviewEmail, role: 'cook', review: { id: 'review', version: 4 }, returningMembers: [],
  }) });
  staffApi.useLazyInvitationReviewQuery.mockReturnValue([review, {}]);
  staffApi.useDirectoryQuery.mockReturnValue({ currentData: [pending], refetch: jest.fn() });
  const view = render(directory());
  fireEvent.click(screen.getByRole('button', { name: /Line Cook cook/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Review returning employee or replacement' }));
  expect(await screen.findByRole('dialog', { name: 'Review invitation' })).toBeVisible();
  staffApi.useDirectoryQuery.mockReturnValue({ currentData: [{ ...pending, version: 5 }], refetch: jest.fn() });
  view.rerender(directory());
  expect(screen.queryByRole('dialog', { name: 'Review invitation' })).not.toBeInTheDocument();
  expect(screen.getByText(/Staff access changed/)).toBeVisible();
  expect(change).not.toHaveBeenCalled();
  expect(invite).not.toHaveBeenCalled();
});

test('status and role filters combine without restoring hidden staff edits', () => {
  render(<Directory venue="bistro" roles={['cook', 'runner']} />);
  fireEvent.click(screen.getByRole('button', { name: /Floor Runner runner/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit Role for Floor Runner' }));
  fireEvent.change(screen.getByLabelText('Filter by role'), { target: { value: 'manager' } });
  expect(screen.queryByRole('button', { name: /Floor Runner runner/ })).toBeNull();
  expect(screen.getByRole('button', { name: /Venue Lead manager/ })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Deactivated' }));
  expect(screen.getByText('0 people')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Active' }));
  fireEvent.change(screen.getByLabelText('Filter by role'), { target: { value: '' } });
  expect(screen.getByRole('button', { name: /Floor Runner runner/ })).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
});

test('S03 opens an editable profile, scopes history to selection and confirms direct deactivation', async () => {
  staffApi.useDirectoryQuery.mockReturnValue({ currentData: [members[0], { ...cook,
    recentActions: [{ title: 'Ticket Marked Ready', at: '2024-06-01T08:52:00Z', icon: 'check' }],
  }], refetch: jest.fn() });
  render(<Directory venue="bistro" venueName="Test Bistro" roles={['cook', 'runner']} timeZone="Australia/Sydney" />);
  expect(screen.getByRole('heading', { name: 'Staff Directory & Invitations' })).toBeVisible();
  expect(screen.getByText(/personnel for Test Bistro/)).toBeVisible();
  expect(screen.getByText('Assigned Role: Cook')).toBeVisible();
  expect(screen.getAllByText('LC')).toHaveLength(2);
  expect(screen.getByText('Ticket Marked Ready')).toBeVisible();
  expect(screen.getByText(/18:52/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Venue Lead manager/ }));
  expect(screen.queryByText('Ticket Marked Ready')).toBeNull();
  expect(screen.queryByText('Deactivate')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Line Cook cook/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Deactivate access' }));
  expect(await screen.findByText('Venue access updated.')).toBeVisible();
  expect(change).toHaveBeenCalledWith({ venue: 'bistro', staffId: 'cook', version: 4,
    payload: JSON.stringify({ active: false, role: 'cook' }) });
});

test('a missing venue name can be set independently from membership access', async () => {
  const unnamed = { ...cook, name: 'Venue staff ref xyz', displayLabel: 'Venue staff ref xyz' };
  staffApi.useDirectoryQuery.mockReturnValue({ currentData: [unnamed] });
  render(directory());
  fireEvent.click(screen.getByRole('button', { name: 'Add staff name' }));
  fireEvent.change(screen.getByLabelText('Staff name'), { target: { value: 'Maya Lin' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
  expect(await screen.findByText('Venue staff name updated.')).toBeVisible();
  expect(change).toHaveBeenCalledWith({ venue: 'bistro', staffId: 'cook', version: 4,
    payload: JSON.stringify({ directoryName: 'Maya Lin', nameVersion: 0 }) });
});

test('a name change in another tab invalidates a pending deactivation', () => {
  staffApi.useDirectoryQuery.mockReturnValue({ currentData: [cook] });
  const view = render(directory());
  fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
  expect(screen.getByRole('dialog')).toBeVisible();
  staffApi.useDirectoryQuery.mockReturnValue({ currentData: [{ ...cook, nameVersion: 1, displayLabel: 'New Name' }] });
  view.rerender(directory());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText(/Staff access changed/)).toBeVisible();
  expect(change).not.toHaveBeenCalled();
});
