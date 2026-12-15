import { afterEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import { StaffHeader, StaffSignOutFallback } from '../../../src/app/staff/staff-header';
import { useMenuNavigationGuard } from '../../../src/app/staff/staff-navigation-guard';
import { useStaffHeaderSave } from '../../../src/app/staff/staff-header-save';
import { ProfileForm } from '../../../src/app/staff/profile/profile-form';

const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ usePathname: () => '/staff/profile', useRouter: () => ({ refresh:mockRefresh }) }));
jest.mock('../../../src/app/staff/actions', () => ({ signOut: jest.fn() }));
const previous = globalThis.fetch;
afterEach(() => { globalThis.fetch = previous; });
const profile = { name:'QA Staff', hasPhoto:false, version:0 };

test('header links to real venue feedback attention and has no save action on a read-only screen', () => {
  render(<StaffHeader profile={profile} venues={[{id:'qa',name:'QA Venue',workspace:'management'}]}><p>Read only</p></StaffHeader>);
  expect(screen.getByLabelText('Notifications')).toBeInTheDocument();
  expect(screen.getByLabelText('Help')).toBeInTheDocument();
  expect(screen.getByLabelText('Profile menu')).toBeInTheDocument();
  expect(screen.getByText('Feedback needing attention · QA Venue')).toHaveAttribute('href','/staff/venues/qa/management/feedback?view=attention');
  expect(screen.queryByRole('button',{name:'Save changes'})).not.toBeInTheDocument();
});

test('only one header panel opens; Escape and outside interaction dismiss it', () => {
  render(<StaffHeader profile={profile} venues={[]}><p>Workspace content</p></StaffHeader>);
  const bell = screen.getByRole('button', {name:'Notifications'});
  const help = screen.getByRole('button', {name:'Help'});
  const avatar = screen.getByRole('button', {name:'Profile menu'});
  fireEvent.click(bell);
  expect(bell).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(help);
  expect(bell).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('Need help?')).toBeVisible();
  fireEvent.click(avatar);
  expect(help).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('Need help?')).not.toBeVisible();
  expect(screen.getByRole('button', {name:'Sign out'})).toHaveClass('rs-staff-sign-out');
  const edit = screen.getByRole('link', {name:'Edit profile'});
  edit.focus();
  fireEvent.keyDown(edit, {key:'Escape'});
  expect(avatar).toHaveFocus();
  expect(screen.queryByRole('button', {name:'Sign out'})).not.toBeInTheDocument();
  fireEvent.click(bell);
  fireEvent.pointerDown(screen.getByText('Workspace content'));
  expect(bell).toHaveAttribute('aria-expanded', 'false');
});

test('shared Save submits only the owning form', () => {
  const save=jest.fn(event=>event.preventDefault());
  function Page() {
    useStaffHeaderSave('only-this-form','Save changes',false);
    return <form id="only-this-form" onSubmit={save}><input aria-label="name" /></form>;
  }
  render(<StaffHeader profile={profile} venues={[]}><Page /></StaffHeader>);
  fireEvent.click(screen.getByRole('button',{name:'Save changes'}));
  expect(save).toHaveBeenCalledTimes(1);
});

test('profile name update carries the current profile scope and version without replacing the photo', async () => {
  globalThis.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({name:'New Name',hasPhoto:false,version:1})});
  render(<StaffHeader profile={profile} venues={[]}><ProfileForm initial={profile} scope="qa-scope" /></StaffHeader>);
  expect(screen.getByRole('button',{name:'Save changes'})).toBeDisabled();
  expect(screen.queryByRole('button',{name:'Save profile'})).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox',{name:'Display name'}),{target:{value:'New Name'}});
  fireEvent.click(screen.getByRole('button',{name:'Save changes'}));
  expect(await screen.findByRole('status')).toHaveTextContent('Profile saved.');
  const [path, request]=globalThis.fetch.mock.calls[0];
  expect(path).toBe('/api/v1/staff/profile');
  expect(request.headers['X-Staff-Scope']).toBe('qa-scope');
  expect(JSON.parse(request.body)).toEqual({name:'New Name',version:0});
  expect(mockRefresh).toHaveBeenCalled();
});

test('sign out uses the same draft guard and keeps the profile menu open if cancelled', () => {
  function Draft() {
    useMenuNavigationGuard(true, false);
    return <p>Unpublished changes</p>;
  }
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  const signOutAction = jest.fn();
  try {
    render(<StaffHeader profile={profile} venues={[]} signOutAction={signOutAction}><Draft /></StaffHeader>);
    fireEvent.click(screen.getByRole('button', { name: 'Profile menu' }));
    const signOut = screen.getByRole('button', { name: 'Sign out' });
    expect(fireEvent.submit(signOut.closest('form'))).toBe(false);
    expect(confirm).toHaveBeenCalledWith('Leave without publishing your menu edits?');
    expect(signOutAction).not.toHaveBeenCalled();
    expect(signOut).toBeVisible();
  } finally {
    confirm.mockRestore();
  }
});

test('workspace sign out remains available as a fallback but is not duplicated under the shared header', () => {
  const action = jest.fn();
  const { rerender } = render(<StaffSignOutFallback action={action} />);
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeVisible();
  rerender(<StaffHeader profile={profile} venues={[]} signOutAction={action}>
    <StaffSignOutFallback action={action} />
  </StaffHeader>);
  expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Profile menu' }));
  expect(screen.getAllByRole('button', { name: 'Sign out' })).toHaveLength(1);
});
