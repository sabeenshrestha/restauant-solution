import { beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { cookies, headers } from 'next/headers';
import { useSelectedLayoutSegment } from 'next/navigation';
import { proxy, securityPolicy } from '../../../src/proxy';
import { readIdentity, beginLogin, finishLogin, rotateStaffRevision } from '../../../src/server/staff-session.mjs';
import { availableVenues, workspaceVenue } from '../../../src/server/staff-access.mjs';
import { readWorkspaceDestinations } from '../../../src/server/venue-settings.mjs';
import { feedbackEnabled, isFeedbackToken, resolveFeedbackQr, readFeedbackQr, FeedbackError } from '../../../src/server/feedback.mjs';
import { isTableQrToken, listTableQr, TableQrError } from '../../../src/server/table-qr.mjs';
import { readGuestMenu, readAssistedMenu, readMenuEditor, MenuError } from '../../../src/server/menu.mjs';
import { assertVenueAuditAccess, VenueAuditError } from '../../../src/server/venue-audit.mjs';
import { acceptInvitations } from '../../../src/server/staff-directory.mjs';
import { requireIdentity } from '../../../src/app/staff/access';
import { signIn, signOut } from '../../../src/app/staff/actions';
import { GET as finish } from '../../../src/app/staff/auth/callback/route';
import { VenueNavigation, ManagementFrame } from '../../../src/app/staff/venues/[venue]/management/venue-navigation';
import StaffSignIn from '../../../src/app/staff/page';
import StaffLayout from '../../../src/app/staff/layout';
import RootLayout from '../../../src/app/layout';
import Home from '../../../src/app/page';
import NotFound from '../../../src/app/not-found';
import GlobalError from '../../../src/app/global-error';
import StaffError from '../../../src/app/staff/error';
import Venues from '../../../src/app/staff/venues/page';
import VenuesLayout from '../../../src/app/staff/venues/layout';
import VenueLayout from '../../../src/app/staff/venues/[venue]/layout';
import Workspace from '../../../src/app/staff/venues/[venue]/[workspace]/page';
import ManagementFloorRequests from '../../../src/app/staff/venues/[venue]/management/floor-requests/page';
import TableAssignmentsPage from '../../../src/app/staff/venues/[venue]/management/table-assignments/page';
import { readRunnerAssignments, RunnerAssignmentError } from '../../../src/server/runner-assignments.mjs';
import AuditPage from '../../../src/app/staff/venues/[venue]/management/audit/page';
import MenuPage from '../../../src/app/staff/venues/[venue]/management/menu/page';
import SettingsPage from '../../../src/app/staff/venues/[venue]/management/settings/page';
import DirectoryPage from '../../../src/app/staff/venues/[venue]/management/staff/page';
import QrCardLibraryPage from '../../../src/app/staff/venues/[venue]/management/qr-library/page';
import TableQrPage from '../../../src/app/staff/venues/[venue]/management/table-qr/page';
import FeedbackQrPage from '../../../src/app/staff/venues/[venue]/management/feedback-qr/page';
import AssistedMenu from '../../../src/app/staff/venues/[venue]/menu/page';
import { previewCheckoutConfig } from '../../../src/server/guest-checkout.mjs';
import TableEntry from '../../../src/app/t/[tableToken]/page';
import TableUnavailable from '../../../src/app/t/[tableToken]/not-found';
import FeedbackPage from '../../../src/app/feedback/[feedbackToken]/page';
import FeedbackUnavailable from '../../../src/app/feedback/[feedbackToken]/not-found';

jest.mock('../../../src/server/guest-checkout.mjs', () => ({
  ...jest.requireActual('../../../src/server/guest-checkout.mjs'), previewCheckoutConfig: jest.fn(() => null),
}));
jest.mock('next/headers', () => ({ cookies: jest.fn(), headers: jest.fn() }));
jest.mock('next/server', () => ({ NextResponse: { next: ({ request }) => request } }));
jest.mock('next/navigation', () => ({
  redirect: url => { throw Error('redirect:'+url); },
  notFound: () => { throw Error('not-found'); },
  useSelectedLayoutSegment: jest.fn(),
}));
jest.mock('next/link', () => ({ __esModule: true, default: ({href,children,'aria-label':label,'aria-current':current}) => <a href={href} aria-label={label} aria-current={current}>{children}</a> }));
jest.mock('../../../src/server/staff-session.mjs', () => ({
  readIdentity: jest.fn(), beginLogin: jest.fn(), finishLogin: jest.fn(), rotateStaffRevision: jest.fn(), revokeStaffSession: jest.fn(),
  settings: () => ({ secure: true }), sessionCookie: 'test-session', flowCookie: 'test-flow',
}));
jest.mock('../../../src/server/staff-profile.mjs', () => ({ readStaffProfile: jest.fn() }));
jest.mock('../../../src/server/staff-db.mjs', () => ({ staffDatabase: async () => ({}) }));
jest.mock('../../../src/server/staff-scope.mjs', () => ({ staffScope: (_identity, venue) => 'scope-'+venue }));
jest.mock('../../../src/server/staff-access.mjs', () => ({ availableVenues: jest.fn(), workspaceVenue: jest.fn() }));
jest.mock('../../../src/server/staff-directory.mjs', () => ({ acceptInvitations: jest.fn(), assignableRoles: role => [role] }));
jest.mock('../../../src/server/venue-settings.mjs', () => ({ readWorkspaceDestinations: jest.fn() }));
jest.mock('../../../src/server/feedback.mjs', () => ({
  feedbackEnabled: jest.fn(), isFeedbackToken: jest.fn(), resolveFeedbackQr: jest.fn(), readFeedbackQr: jest.fn(),
  FeedbackError: class extends Error { constructor(status) { super(); this.status = status; } },
}));
jest.mock('../../../src/server/table-qr.mjs', () => ({
  isTableQrToken: jest.fn(), listTableQr: jest.fn(),
  TableQrError: class extends Error { constructor(status) { super(); this.status = status; } },
}));
// Guest page rendering uses checkout configuration, not database dispatch.
jest.mock('../../../src/server/sandbox-kitchen-dispatch.mjs', () => ({
  confirmSandboxPayment: jest.fn(), snapshotSandboxDispatch: jest.fn(),
}));
jest.mock('../../../src/server/menu.mjs', () => ({
  readGuestMenu: jest.fn(), readAssistedMenu: jest.fn(), readMenuEditor: jest.fn(),
  MenuError: class extends Error { constructor(status) { super(); this.status = status; } },
}));
jest.mock('../../../src/server/venue-audit.mjs', () => ({
  assertVenueAuditAccess: jest.fn(), VenueAuditError: class extends Error { constructor(status) { super(); this.status = status; } },
}));
jest.mock('../../../src/app/staff/venues/[venue]/management/audit/venue-audit-panel', () => ({ VenueAuditPanel: () => null }));
jest.mock('../../../src/app/staff/venues/[venue]/floor-requests-panel', () => ({ FloorRequestsPanel: () => <p>Floor queue</p> }));
jest.mock('../../../src/app/staff/venues/[venue]/service-board', () => ({ ServiceBoard: () => <p>Paid service board</p> }));
jest.mock('../../../src/app/staff/venues/[venue]/runner-assignment-panel', () => ({ RunnerAssignmentPanel: () => <p>Runner assignments</p>, RunnerHandoverPanel: () => <p>Runner assignments</p> }));
jest.mock('../../../src/server/runner-assignments.mjs', () => ({
  readRunnerAssignments: jest.fn(),
  RunnerAssignmentError: class extends Error { constructor(status) { super(); this.status = status; } },
}));
jest.mock('../../../src/app/staff/venues/[venue]/management/menu/menu-editor', () => ({ MenuEditor: ({ heading }) => heading }));
jest.mock('../../../src/app/staff/venues/[venue]/management/table-qr/table-qr-panel', () => () => null);
jest.mock('../../../src/app/staff/venues/[venue]/management/feedback-qr/feedback-qr-panel', () => ({ FeedbackQrPanel: () => null }));
jest.mock('../../../src/app/staff/venues/[venue]/management/settings/venue-settings-editor', () => ({ __esModule: true,
  default: ({ editable }) => <p>{editable ? 'Can edit settings' : 'Read only settings'}</p>,
}));
jest.mock('../../../src/app/staff/venues/[venue]/management/staff/directory', () => ({ venueName, roles }) => <p>{venueName} directory for {roles.join(', ')}</p>);

const ctx = (fields = {}) => ({ params: Promise.resolve({ venue:'bistro', ...fields }) });
const cookieJar = { get: jest.fn(), set: jest.fn(), delete: jest.fn() };
const identity = { subject: 'staff-fixture' };
const menu = { revision: 0, currency: 'AUD', categories: [], items: [] };

beforeEach(() => {
  jest.resetAllMocks();
  cookieJar.get.mockImplementation(name => name === 'test-session' ? { value: 'synthetic-session' } : undefined);
  cookies.mockResolvedValue(cookieJar);
  headers.mockResolvedValue(new Headers());
  readIdentity.mockResolvedValue(identity);
  feedbackEnabled.mockReturnValue(true);
  isFeedbackToken.mockReturnValue(true);
  isTableQrToken.mockReturnValue(true);
});

test('signed-in staff skip sign-in and retain only approved feedback destinations', async () => {
  const visit = params => StaffSignIn({ searchParams: Promise.resolve(params) });
  const target = '/staff/venues/bistro.v2/management/feedback?reference=FB-0123456789ABCDEF01234567';
  await expect(visit({})).rejects.toThrow(/^redirect:\/staff\/venues$/);
  await expect(visit({ state: 'expired', returnTo: target })).rejects.toThrow(
    new Error(`redirect:/staff/venues?${new URLSearchParams({ returnTo: target })}`),
  );
  await expect(visit({ returnTo: 'https://example.test' })).rejects.toThrow(/^redirect:\/staff\/venues$/);
});

test('sign-in pages and session actions recover from expired and failed sign-ins', async () => {
  readIdentity.mockResolvedValue(null);
  const view = render(await StaffLayout({children:await StaffSignIn({ searchParams: Promise.resolve({ state:'expired' }) })}));
  expect(screen.getByRole('alert')).toHaveTextContent('session has expired');
  expect(screen.getByRole('button', { name: /sign in/i })).toBeVisible();
  view.rerender(await StaffLayout({children:await StaffSignIn({ searchParams: Promise.resolve({ state:'unknown' }) })}));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  cookieJar.get.mockReturnValueOnce(undefined);
  await expect(requireIdentity()).rejects.toThrow('redirect:/staff');
  readIdentity.mockResolvedValueOnce(null);
  await expect(requireIdentity()).rejects.toThrow('state=expired');
  beginLogin.mockResolvedValueOnce({ transaction:'test-transaction', location:'https://identity.example.test/start' });
  await expect(signIn()).rejects.toThrow('redirect:https://identity.example.test/start');
  expect(rotateStaffRevision).toHaveBeenCalled();
  expect(cookieJar.set).toHaveBeenCalledWith('test-flow','test-transaction',expect.objectContaining({ httpOnly:true, maxAge:600 }));
  beginLogin.mockRejectedValueOnce(new Error('unavailable'));
  await expect(signIn()).rejects.toThrow('state=unavailable');
  await expect(signOut()).rejects.toThrow('redirect:/staff');
  expect(cookieJar.delete).toHaveBeenCalledWith('test-session');
  const callback = { url:'https://bistro.example.test/staff/auth/callback?code=fixture' };
  await expect(finish(callback)).rejects.toThrow('redirect:/staff/venues');
  finishLogin.mockRejectedValueOnce(new Error('unavailable'));
  await expect(finish(callback)).rejects.toThrow('state=failed');
});

test('a feedback email link resumes its case after staff sign-in only for venue management', async () => {
  const reference = 'FB-0123456789ABCDEF01234567';
  const target = `/staff/venues/bistro.v2/management/feedback?reference=${reference}`;
  const requestHeaders = proxy({ headers: new Headers(), nextUrl: new URL(target, 'https://app.example.test') }).headers;
  expect(requestHeaders.get('x-restaurant-feedback-return')).toBe(target);
  const ordinary = proxy({ headers: requestHeaders, nextUrl: new URL('https://app.example.test/staff/venues') });
  expect(ordinary.headers.has('x-restaurant-feedback-return')).toBe(false);
  const returnQuery = new URLSearchParams({ returnTo: target }).toString();
  headers.mockResolvedValue(requestHeaders);
  cookieJar.get.mockReturnValueOnce(undefined);
  await expect(VenueLayout({ ...ctx(), children: null })).rejects.toThrow(`redirect:/staff?${returnQuery}`);
  readIdentity.mockResolvedValueOnce(null);
  await expect(requireIdentity()).rejects.toThrow(`redirect:/staff?state=expired&${returnQuery}`);

  cookieJar.get.mockReturnValueOnce(undefined);
  const page = render(await StaffSignIn({ searchParams: Promise.resolve({ returnTo: target }) }));
  const form = screen.getByRole('button', { name: /sign in/i }).closest('form');
  beginLogin.mockResolvedValueOnce({ transaction:'transaction', location:'https://identity.example.test/start' });
  await expect(signIn(new FormData(form))).rejects.toThrow('redirect:https://identity.example.test/start');
  expect(beginLogin).toHaveBeenLastCalledWith({ secure: true }, target);
  beginLogin.mockRejectedValueOnce(new Error('unavailable'));
  await expect(signIn(new FormData(form))).rejects.toThrow(`redirect:/staff?state=unavailable&${returnQuery}`);

  finishLogin.mockResolvedValueOnce(target);
  await expect(finish({ url:'https://app.example.test/staff/auth/callback?code=fixture' }))
    .rejects.toThrow(`redirect:/staff/venues?${returnQuery}`);
  const afterLogin = { searchParams: Promise.resolve({ returnTo: target }) };
  availableVenues.mockResolvedValueOnce([{ id:'bistro.v2', name:'Bistro', workspace:'management' },
    { id:'another', name:'Another Venue', workspace:'management' }]);
  await expect(Venues(afterLogin)).rejects.toThrow(`redirect:${target}`);
  expect(acceptInvitations).toHaveBeenCalledWith({}, identity);

  availableVenues.mockResolvedValueOnce([{ id:'bistro', name:'Bistro', workspace:'runner' }]);
  page.rerender(await Venues(afterLogin));
  expect(screen.getByRole('alert')).toHaveTextContent('can’t open that feedback case');
  expect(new FormData(screen.getByRole('button', { name:'Switch account' }).closest('form')).get('returnTo')).toBe(target);
  availableVenues.mockResolvedValueOnce([{ id:'another', name:'Another Venue', workspace:'management' }]);
  page.rerender(await Venues(afterLogin));
  expect(screen.getByRole('alert')).toHaveTextContent('can’t open that feedback case');

  const external = `https://example.test${target}`;
  cookieJar.get.mockReturnValueOnce(undefined);
  page.rerender(await StaffSignIn({ searchParams: Promise.resolve({ returnTo: external }) }));
  expect(new FormData(screen.getByRole('button', { name: /sign in/i }).closest('form')).has('returnTo')).toBe(false);
});

test('venue routing handles no access, one venue, and a multi-venue chooser', async () => {
  availableVenues.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id:'bistro', name:'Bistro', workspace:'runner' }])
    .mockResolvedValueOnce([{ id:'bistro', name:'Bistro', workspace:'runner' }, { id:'kitchen', name:'Kitchen Bar', workspace:'kitchen' }]);
  const v = render(await Venues({ searchParams: Promise.resolve({}) }));
  expect(screen.getByRole('heading', { name:'No active venue access' })).toBeVisible();
  expect(screen.getByRole('button', { name:'Switch account' })).toBeVisible();
  await expect(Venues({ searchParams: Promise.resolve({}) })).rejects.toThrow('redirect:/staff/venues/bistro/runner');
  const layout = await VenueLayout({ ...ctx(), children:await Venues({ searchParams: Promise.resolve({}) }) });
  v.rerender(await VenuesLayout({ children:layout }));
  expect(screen.getByRole('link', { name:'Bistro · Deliveries' })).toHaveAttribute('href','/staff/venues/bistro/runner');
  expect(acceptInvitations).toHaveBeenCalledWith({},identity);
});

test('workspaces show only the destinations and management options appropriate to each role', async () => {
  const destinations = { name:'Bistro', floors:[{id:'f',name:'Ground'},{id:'u',name:'Upstairs'}],
    tables:[{floorId:'f',label:'Table 12'}], stations:[{id:'s',name:'Hot line',type:'kitchen'}] };
  readWorkspaceDestinations.mockResolvedValueOnce(null);
  await expect(Workspace(ctx({ workspace:'management' }))).rejects.toThrow('not-found');
  readWorkspaceDestinations.mockResolvedValueOnce({ ...destinations, role:'super_admin' });
  const v = render(await Workspace(ctx({ workspace:'management' })));
  expect(screen.getByRole('link',{name:'Add venue'})).toHaveAttribute('href','/staff/venues/bistro/management/add-venue');
  expect(screen.getByRole('link',{name:'Table ordering QR codes'})).toBeVisible();
  expect(screen.getByRole('link',{name:'Feedback QR code'})).toBeVisible();
  expect(screen.getByText('Hot line (kitchen)')).toBeVisible();
  expect(screen.getByText(/Table 12/)).toBeVisible();
  feedbackEnabled.mockReturnValue(false);
  readWorkspaceDestinations.mockResolvedValueOnce({ ...destinations, role:'super_admin' });
  v.rerender(await Workspace(ctx({ workspace:'management' })));
  expect(screen.queryByRole('link',{name:'Feedback QR code'})).not.toBeInTheDocument();
  readWorkspaceDestinations.mockResolvedValueOnce({ ...destinations, role:'manager' });
  v.rerender(await Workspace(ctx({ workspace:'management' })));
  expect(screen.queryByRole('link',{name:'Add venue'})).not.toBeInTheDocument();
  expect(screen.getByRole('link',{name:'Staff directory'})).toBeVisible();
  readWorkspaceDestinations.mockResolvedValueOnce({ ...destinations, stations:[], role:'cook' });
  v.rerender(await Workspace(ctx({ workspace:'kitchen' })));
  expect(screen.getByText('No stations configured.')).toBeVisible();
  expect(screen.queryByText(/Table 12/)).not.toBeInTheDocument();
  const stations = screen.getByRole('navigation', { name: 'Station navigation' });
  expect(within(stations).getByRole('button', {name:'Station board'})).toHaveAttribute('aria-controls', 'work-queue');
  expect(within(stations).getByRole('button', {name:'All stations'})).toHaveAttribute('aria-controls', 'work-queue');
  expect(screen.queryByRole('link', {name:'Staff directory'})).not.toBeInTheDocument();
  readWorkspaceDestinations.mockResolvedValueOnce({ ...destinations, floors:[], role:'runner' });
  v.rerender(await Workspace(ctx({ workspace:'runner' })));
  expect(screen.getByText('Runner assignments')).toBeVisible();
  expect(screen.getByRole('link',{name:'Browse menu'})).toBeVisible();
  const runner = screen.getByRole('navigation', {name:'Runner navigation'});
  expect(within(runner).getByRole('button', {name:'All queues'})).toHaveAttribute('aria-controls', 'work-queue');
  expect(within(runner).getByRole('link', {name:'Floor'})).toHaveAttribute('href', '#runner-floor-filter');
  expect(within(runner).getByRole('link', {name:'Tables'})).toHaveAttribute('href', '#runner-tables');
  expect(screen.queryByRole('navigation',{name:'Venue navigation'})).not.toBeInTheDocument();
});

test.each([
  [AuditPage, assertVenueAuditAccess, VenueAuditError, 'Bistro', 'Audit history'],
  [MenuPage, readMenuEditor, MenuError, { ...menu, timeZone:'UTC' }, 'Publish menu'],
  [TableQrPage, listTableQr, TableQrError, [], 'Table ordering QR codes'],
  [FeedbackQrPage, readFeedbackQr, FeedbackError, { name:'Bistro',version:0 }, 'Feedback QR code'],
  [AssistedMenu, readAssistedMenu, MenuError, { venueName:'Bistro',role:'manager',menu }, 'Bistro'],
])('management and browse pages guard access before rendering %s', async (page, query, ErrorType, data, title) => {
  query.mockRejectedValueOnce(new ErrorType(403));
  await expect(page(ctx())).rejects.toThrow('not-found');
  query.mockRejectedValueOnce(new Error('temporarily unavailable'));
  await expect(page(ctx())).rejects.toThrow('temporarily unavailable');
  query.mockResolvedValueOnce(data);
  if (page === MenuPage) workspaceVenue.mockResolvedValueOnce({ name: 'Bistro', role: 'manager' });
  render(await page(ctx()));
  const heading = screen.getByRole('heading',{name:title});
  expect(heading).toBeVisible();
  if (page !== AssistedMenu) expect(heading.querySelector('svg[data-venue-icon]')).toHaveAttribute('aria-hidden', 'true');
  expect(query).toHaveBeenLastCalledWith({}, identity, 'bistro');
});

test('venue settings distinguishes Manager read-only access from Super Admin editing', async () => {
  workspaceVenue.mockResolvedValueOnce(null).mockResolvedValueOnce(null)
    .mockResolvedValueOnce({name:'Bistro',role:'manager'})
    .mockResolvedValueOnce({name:'Bistro',role:'super_admin'})
    .mockResolvedValueOnce({name:'Bistro',role:'manager'});
  await expect(SettingsPage(ctx())).rejects.toThrow('not-found');
  await expect(DirectoryPage(ctx())).rejects.toThrow('not-found');
  const v = render(await SettingsPage(ctx()));
  expect(screen.getByText('Read only settings')).toBeVisible();
  v.rerender(await SettingsPage(ctx()));
  expect(screen.getByText('Can edit settings')).toBeVisible();
  v.rerender(await DirectoryPage(ctx()));
  expect(screen.getByText(/Bistro directory for/)).toBeVisible();
});

test('public table and feedback pages render valid entries, not-found and retry states', async () => {
  const table = ctx({ tableToken:'test-table' }), feedback = ctx({ feedbackToken:'test-feedback' });
  isTableQrToken.mockReturnValueOnce(false);
  await expect(TableEntry(table)).rejects.toThrow('not-found');
  readGuestMenu.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('service error'))
    .mockResolvedValueOnce({ table:{venueName:'Bistro',tableLabel:'Table 12',floorName:'Upstairs'},menu });
  await expect(TableEntry(table)).rejects.toThrow('not-found');
  const v = render(await TableEntry(table));
  expect(screen.getByRole('heading',{name:/lookup temporarily unavailable/})).toBeVisible();
  v.rerender(await TableEntry(table));
  expect(screen.getByRole('heading',{name:/Bistro.*Table 12/})).toBeVisible();
  expect(screen.getByText('Upstairs')).toBeVisible();
  feedbackEnabled.mockReturnValueOnce(false);
  await expect(FeedbackPage(feedback)).rejects.toThrow('not-found');
  resolveFeedbackQr.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('service error')).mockResolvedValueOnce({venueName:'Bistro'});
  await expect(FeedbackPage(feedback)).rejects.toThrow('not-found');
  v.rerender(await FeedbackPage(feedback));
  expect(screen.getByRole('heading',{name:/feedback is temporarily unavailable/i})).toBeVisible();
  v.rerender(await FeedbackPage(feedback));
  expect(screen.getByRole('heading',{name:'Share your feedback'})).toBeVisible();
  v.rerender(<><TableUnavailable/><FeedbackUnavailable/></>);
  expect(screen.getAllByRole('heading')).toHaveLength(2);
});

test('home and staff error remain navigable', () => {
  expect(RootLayout({children:'app'}).props.lang).toBe('en-AU');
  const reset = jest.fn();
  const v = render(<Home />);
  expect(screen.getByRole('heading',{name:'Restaurant Solution'})).toBeVisible();
  v.rerender(<StaffError reset={reset}/>);
  screen.getByRole('button',{name:'Try again'}).click();
  expect(reset).toHaveBeenCalledTimes(1);
});


test('the assignment editor only renders for venue managers with management access', async () => {
  readRunnerAssignments
    .mockRejectedValueOnce(new RunnerAssignmentError(403))
    .mockRejectedValueOnce(new Error('Service unavailable'))
    .mockResolvedValueOnce({ canManage:false })
    .mockResolvedValueOnce({ canManage:true, venueName:'Bistro' });
  await expect(TableAssignmentsPage(ctx())).rejects.toThrow('not-found');
  await expect(TableAssignmentsPage(ctx())).rejects.toThrow('Service unavailable');
  await expect(TableAssignmentsPage(ctx())).rejects.toThrow('not-found');
  render(await TableAssignmentsPage(ctx()));
  expect(screen.getByRole('heading',{name:'Table assignments'})).toBeVisible();
  expect(screen.getByText('Bistro')).toBeVisible();
  expect(screen.getByRole('link',{name:'Back to management'})).toHaveAttribute('href','/staff/venues/bistro/management');
});


test.each([
  ['Manager', true, 21],
  ['Super Admin', false, 24],
  ['Super Admin', true, 25],
])('venue navigation renders one SVG per label for %s with feedback QR %s', (roleLabel, feedbackQr, count) => {
  render(<VenueNavigation venue="bistro" venueName="Bistro" roleLabel={roleLabel} feedbackQr={feedbackQr} current="settings" />);
  const nav = screen.getByRole('navigation', { name: 'Venue navigation' });
  const icons = [...nav.querySelectorAll('svg[data-venue-icon]')];
  expect(nav.children).toHaveLength(count);
  expect([...nav.children].slice(0, 5).map(node => node.textContent)).toEqual([
    'Venue configuration', 'Service hours', 'Floors & tables', 'Stations', 'Feedback & alerts',
  ]);
  expect(icons).toHaveLength(count);
  expect(new Set(icons.map(icon => icon.getAttribute('data-venue-icon'))).size).toBe(count);
  for (const child of nav.children) {
    expect(child.querySelectorAll('svg')).toHaveLength(1);
    expect(child.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(child.querySelector('svg')).toHaveAttribute('focusable', 'false');
  }
  expect(nav.querySelector('[aria-current=location] svg')).toHaveAttribute('data-venue-icon', 'venue');
  expect(within(nav).getByRole('link', { name: 'Floors & tables' })).toHaveAttribute('href', '/staff/venues/bistro/management/settings#floors-tables');
  expect(within(nav).getByRole('link', { name: 'Feedback & alerts' })).toHaveAttribute('href', '/staff/venues/bistro/management/settings#feedback-settings');
  expect(within(nav).getByRole('link', { name: 'Setup checklist' })).toHaveAttribute('href', '/staff/venues/bistro/management/setup-checklist');
  const transfer = within(nav).getByRole('link', { name: 'Transfer one order' });
  expect(transfer).toHaveAttribute('href', '/staff/venues/bistro/management/transfer-order');
  expect(transfer.querySelector('svg')).toHaveAttribute('data-venue-icon', 'transfer');
  const conflicts = within(nav).getByRole('link', { name: 'Offline conflict review' });
  expect(conflicts).toHaveAttribute('href', '/staff/venues/bistro/management/conflict-review');
  expect(conflicts.querySelector('svg')).toHaveAttribute('data-venue-icon', 'conflict');
  expect(within(nav).getByRole('link', { name: 'Audit history' }).querySelector('svg')).toHaveAttribute('data-venue-icon', 'audit');
  expect(within(nav).queryByRole('link', { name: 'Add venue' }) !== null).toBe(roleLabel === 'Super Admin');
  expect(within(nav).queryByRole('link', { name: 'Feedback QR code' }) !== null).toBe(roleLabel === 'Super Admin' && feedbackQr);
});


test('QR card library guards the venue before reading either QR and retains the feedback flag', async () => {
  listTableQr.mockRejectedValueOnce(new TableQrError(403));
  await expect(QrCardLibraryPage(ctx())).rejects.toThrow('not-found');
  expect(readFeedbackQr).not.toHaveBeenCalled();
  feedbackEnabled.mockReturnValue(false);
  listTableQr.mockResolvedValueOnce([]);
  const page = render(await QrCardLibraryPage(ctx()));
  expect(screen.getByRole('heading', { name: 'QR card library' })).toBeVisible();
  expect(readFeedbackQr).not.toHaveBeenCalled();
  feedbackEnabled.mockReturnValue(true);
  listTableQr.mockResolvedValueOnce([]);
  readFeedbackQr.mockResolvedValueOnce({ name: 'Bistro', version: 1 });
  page.rerender(await QrCardLibraryPage(ctx()));
  expect(readFeedbackQr).toHaveBeenCalledWith({}, identity, 'bistro');
});


test('management pages use the same flat frame and Stitch configuration links', () => {
  useSelectedLayoutSegment.mockReturnValueOnce('settings').mockReturnValueOnce('staff');
  const props = { venue: 'bistro', venueName: 'Bistro', roleLabel: 'Manager', feedbackQr: false };
  const { container, rerender } = render(<ManagementFrame {...props}><h1>Venue settings</h1></ManagementFrame>);
  expect(container.querySelector('.rs-workspace-sidebar')).toBeVisible();
  expect(screen.getAllByRole('navigation')).toHaveLength(1);
  expect(screen.getByRole('link', { name: 'Feedback & alerts' })).toBeVisible();
  rerender(<ManagementFrame {...props}><h1>Staff directory</h1></ManagementFrame>);
  expect(container.querySelector('.rs-workspace-sidebar')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Feedback & alerts' })).toBeVisible();
  expect(screen.getAllByRole('navigation')).toHaveLength(1);
});

test('settings navigation follows deep links and history across each section', () => {
  window.history.replaceState(null, '', '/staff/venues/bistro/management/settings#stations');
  try {
    render(<VenueNavigation venue="bistro" venueName="Bistro" roleLabel="Manager" feedbackQr={false} current="settings" />);
    const nav = screen.getByRole('navigation', { name: 'Venue navigation' });
    const selected = () => nav.querySelector('[aria-current="location"]');
    expect(selected()).toHaveTextContent('Stations');
    for (const [hash, label] of [['#floors-tables', 'Floors & tables'], ['#service-hours', 'Service hours'],
      ['#feedback-settings', 'Feedback & alerts'], ['#venue-identity', 'Venue configuration']]) {
      window.history.replaceState(null, '', hash);
      fireEvent(window, new HashChangeEvent('hashchange'));
      expect(selected()).toHaveTextContent(label);
      expect(nav.querySelectorAll('[aria-current]')).toHaveLength(1);
    }
    window.history.replaceState(null, '', '#stations');
    fireEvent(window, new PopStateEvent('popstate'));
    expect(selected()).toHaveTextContent('Stations');
  } finally {
    window.history.replaceState(null, '', '/');
  }
});

test.each(['manager', 'super_admin', 'runner'])('published-menu browse retains the correct %s workspace navigation', async role => {
  readAssistedMenu.mockResolvedValueOnce({ venueName: 'Bistro', role, menu });
  render(await AssistedMenu(ctx()));
  if (role === 'runner') {
    const nav = within(screen.getByRole('navigation', { name: 'Runner navigation' }));
    expect(nav.getByRole('link', { name: 'Browse menu' })).toHaveAttribute('aria-current', 'page');
    expect(nav.getByRole('link', { name: 'All queues' })).toHaveAttribute('href', '/staff/venues/bistro/runner#work-queue');
    expect(screen.queryByRole('link', { name: 'Publish menu' })).not.toBeInTheDocument();
  } else {
    const nav = screen.getByRole('navigation', { name: 'Venue navigation' });
    expect(nav.querySelector('[aria-current="page"]')).toHaveTextContent('Browse published menu');
    expect(within(nav).queryByRole('link', { name: 'Add venue' }) !== null).toBe(role === 'super_admin');
  }
  expect(screen.queryByRole('button', { name: /Add.*to cart/ })).not.toBeInTheDocument();
});

test('management navigation opens the dedicated floor queue', async () => {
  render(<><VenueNavigation venue="bistro" venueName="Bistro" roleLabel="Manager" feedbackQr={false} current="" />{await ManagementFloorRequests(ctx())}</>);
  expect(screen.getByRole('link', { name: 'Floor requests' })).toHaveAttribute('href', '/staff/venues/bistro/management/floor-requests');
  expect(screen.getByText('Floor queue')).toBeInTheDocument();
});

test('production browser policy denies script/style injection and confines auth form redirects', () => {
  const policy = securityPolicy('fixture-nonce', false, 'https://identity.example.test/tenant');
  expect(policy).toContain("script-src 'self' 'nonce-fixture-nonce' 'strict-dynamic'");
  expect(policy).toContain("style-src 'self' 'nonce-fixture-nonce'");
  expect(policy).toContain("style-src-attr 'none'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).toContain("form-action 'self' https://identity.example.test");
  expect(policy).not.toContain('unsafe-inline');
  expect(policy).not.toContain('unsafe-eval');
  for (const issuer of [undefined, 'https://example.test;script-src', 'http://example.test', 'https://user:password@example.test', 'bogus']) {
    const directive = securityPolicy('fixture', false, issuer).split('; ').find(x => x.startsWith('form-action'));
    expect(directive).toBe("form-action 'self'");
  }
  const development = securityPolicy('fixture', true);
  expect(development).toContain("'unsafe-eval'");
  expect(development).toContain("style-src 'self' 'unsafe-inline'");
});

test('proxy replaces forged nonce and CSP and generates unique nonces', () => {
  const request = { headers: new Headers({'x-nonce': 'attacker', 'content-security-policy': "script-src *"}), nextUrl: new URL('https://app.example.test/staff') };
  const first = proxy(request).headers;
  const second = proxy(request).headers;
  expect(first.get('x-nonce')).not.toBe('attacker');
  expect(first.get('x-nonce')).not.toBe(second.get('x-nonce'));
  expect(first.get('content-security-policy')).toContain(`'nonce-${first.get('x-nonce')}'`);
  expect(first.get('content-security-policy')).not.toContain('script-src *');
});

test('root missing-page and error fallback render without inline styles', () => {
  const view = render(<NotFound />);
  expect(screen.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  expect(view.container.querySelector('[style]')).toBeNull();
  const reset = jest.fn();
  const fallback = GlobalError({ error: new Error('test'), reset });
  expect(fallback.props.lang).toBe('en-AU');
  view.rerender(fallback.props.children.props.children);
  expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  expect(view.container.querySelector('[style]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(reset).toHaveBeenCalledTimes(1);
});

test('pilot cart cannot submit a payment-only draft while dispatch is disabled', async () => {
  const venueId = 'shrestha-family-test';
  const table = ctx({ tableToken: 'test-table' });
  const entry = { table: { venueId, venueName: 'Bistro', tableLabel: 'Table 12', floorName: 'Upstairs' }, menu };
  readGuestMenu.mockResolvedValueOnce(entry).mockResolvedValueOnce(entry)
    .mockResolvedValueOnce({ ...entry, table: { ...entry.table, venueId: 'demo' } });
  previewCheckoutConfig.mockReturnValueOnce({}).mockReturnValueOnce({ dispatchVenue: venueId }).mockReturnValueOnce({});
  const cart = async () => (await TableEntry(table)).props.children.props;
  expect((await cart()).checkoutUrl).toBeUndefined();
  expect(await cart()).toMatchObject({ dispatchPreview: true, checkoutUrl: '/api/v1/tables/test-table/checkout' });
  expect(await cart()).toMatchObject({ dispatchPreview: false, checkoutUrl: '/api/v1/tables/test-table/checkout' });
});
