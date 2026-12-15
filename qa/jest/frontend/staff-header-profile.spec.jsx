import { afterEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
import { StaffHeader } from '../../../src/app/staff/staff-header';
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
  fireEvent.change(screen.getByRole('textbox',{name:'Display name'}),{target:{value:'New Name'}});
  fireEvent.click(screen.getByRole('button',{name:'Save changes'}));
  expect(await screen.findByRole('status')).toHaveTextContent('Profile saved.');
  const [path, request]=globalThis.fetch.mock.calls[0];
  expect(path).toBe('/api/v1/staff/profile');
  expect(request.headers['X-Staff-Scope']).toBe('qa-scope');
  expect(JSON.parse(request.body)).toEqual({name:'New Name',version:0});
  expect(mockRefresh).toHaveBeenCalled();
});
