import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { FeedbackForm } from '../../../src/app/feedback/[feedbackToken]/feedback-form';
import { MenuEditor } from '../../../src/app/staff/venues/[venue]/management/menu/menu-editor';
import { VenueAuditPanel } from '../../../src/app/staff/venues/[venue]/management/audit/venue-audit-panel';
import { staffApi } from '../../../src/state/staff-api';

jest.mock('../../../src/state/staff-api', () => ({
  staffApi: {
    usePublishMenuMutation: jest.fn(), useLazyMenuEditorQuery: jest.fn(), useVenueAuditQuery: jest.fn(), useLazyVenueAuditQuery: jest.fn(),
  },
}));

beforeEach(() => staffApi.useLazyVenueAuditQuery.mockReturnValue([jest.fn()]));

const unwrap = value => ({ unwrap: async () => value });
const reject = error => ({ unwrap: async () => { throw error; } });
const draft = {
  revision: 2, timeZone: 'Australia/Sydney',
  categories: [{ id: 'mains', name: 'Mains', windows: [] }],
  items: [{ id: 'momo', categoryId: 'mains', name: 'Momo', priceCents: 1850, description: '',
    photoUrl: '', dietary: [], allergens: [] }],
};

describe('Manager publishes a menu', () => {
  let publish, reload;
  beforeEach(() => {
    publish = jest.fn().mockReturnValue(unwrap({ ...draft, revision: 3 }));
    reload = jest.fn().mockReturnValue(unwrap({ ...draft, revision: 4 }));
    staffApi.usePublishMenuMutation.mockReturnValue([publish, { isLoading: false }]);
    staffApi.useLazyMenuEditorQuery.mockReturnValue([reload, { isFetching: false }]);
  });
  afterEach(() => jest.restoreAllMocks());

  test('validates prices and turns an edited menu into a versioned publish', async () => {
    render(<MenuEditor venue="bistro" initial={draft} />);
    const submit = screen.getByRole('button', { name: 'Publish menu' });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Price (AUD)'), { target: { value: '18.999' } });
    fireEvent.click(submit);
    expect(screen.getByRole('alert')).toHaveTextContent('zero to two decimal places');
    expect(publish).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Price (AUD)'), { target: { value: '22.5' } });
    fireEvent.change(screen.getByLabelText('Dietary labels (comma separated)'), { target: { value: 'Vegan, Gluten free' } });
    fireEvent.change(screen.getByLabelText('Allergen labels (comma separated)'), { target: { value: 'Soy' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Steamed' } });
    fireEvent.change(screen.getByLabelText(/Public HTTPS photo/), { target: { value: 'https://images.example.test/x.png' } });
    fireEvent.change(screen.getByLabelText('Category name'), { target: { value: 'Lunch' } });
    fireEvent.change(screen.getByLabelText('Item name'), { target: { value: 'Veggie momo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add time window' }));
    fireEvent.click(screen.getByLabelText('Mon'));
    fireEvent.change(screen.getByLabelText('Start'), { target: { value: '12:00' } });
    fireEvent.change(screen.getByLabelText('End'), { target: { value: '16:30' } });
    fireEvent.click(submit);
    expect(await screen.findByRole('status')).toHaveTextContent('revision 3');
    expect(publish).toHaveBeenCalledWith({
      venue: 'bistro', revision: 2,
      body: {
        categories: [{ id: 'mains', name: 'Lunch', windows: [{ start: '12:00', end: '16:30', days: ['Tue','Wed','Thu','Fri','Sat','Sun'] }] }],
        items: [expect.objectContaining({ name: 'Veggie momo', priceCents: 2250, description: 'Steamed',
          dietary: ['Vegan','Gluten free'], allergens: ['Soy'], photoUrl: 'https://images.example.test/x.png' })],
      },
    });
  });

  test('keeps the draft on a conflict and only discards it after confirmation', async () => {
    publish.mockReturnValue(reject({ status: 409, data: { message: 'Menu is newer; reload first.' } }));
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<MenuEditor venue="bistro" initial={draft} />);
    const price = screen.getByLabelText('Price (AUD)');
    fireEvent.change(price, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish menu' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('reload first');
    expect(price).toHaveValue('5');
    expect(screen.getByRole('button', { name: 'Publish menu' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Reload published menu' }));
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Reload published menu' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Loaded the current published menu');
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Price (AUD)')).toHaveValue('18.50');
  });

  test('adds and removes draft categories, items and windows without modifying publication', () => {
    jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<MenuEditor venue="bistro" initial={draft} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add category' }));
    const section = screen.getByRole('group', { name: 'Category 2' });
    fireEvent.click(screen.getByRole('button', { name: 'New item' }));
    expect(screen.getAllByRole('button', { name: /Untitled item/ })).toHaveLength(2);
    expect(screen.getAllByLabelText('Item name')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Remove item' }));
    fireEvent.click(within(section).getByRole('button', { name: 'Add time window' }));
    fireEvent.click(within(section).getByRole('button', { name: 'Remove time window' }));
    fireEvent.click(within(section).getByRole('button', { name: 'Remove category' }));
    expect(section).toBeInTheDocument();
    fireEvent.click(within(section).getByRole('button', { name: 'Remove category' }));
    expect(section).not.toBeInTheDocument();
    expect(publish).not.toHaveBeenCalled();
  });
});

test('feedback retry uses the same key until the guest changes the submission', async () => {
  const previous = globalThis.fetch;
  const fetch = jest.fn().mockRejectedValueOnce(Error('network interruption'))
    .mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({ message: 'Please try again' }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ received: true, reference: 'FB-000000000000000000000001' }) });
  globalThis.fetch = fetch;
  try {
    render(<FeedbackForm token="sample-table-code" />);
    expect(screen.queryByLabelText(/Email for follow-up/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Suggestion' }));
    const message = screen.getByRole('textbox', { name: /Your feedback/ });
    const send = screen.getByRole('button', { name: 'Send feedback' });
    fireEvent.change(message, { target: { value: 'More vegan options' } });
    fireEvent.click(send);
    expect(await screen.findByRole('alert')).toHaveTextContent('Retry without changing it');
    fireEvent.click(send);
    expect(await screen.findByRole('alert')).toHaveTextContent('Please try again');
    fireEvent.change(message, { target: { value: 'More vegan options please' } });
    fireEvent.click(send);
    const receipt = await screen.findByRole('region', { name: 'Thank you for your feedback' });
    expect(receipt).toHaveTextContent('Your feedback was received');
    expect(receipt).toHaveTextContent('FB-000000000000000000000001');
    const keys = fetch.mock.calls.map(([, request]) => request.headers['Idempotency-Key']);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[1]);
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'POST', referrerPolicy: 'no-referrer' });
  } finally { globalThis.fetch = previous; }
});

test('audit pagination resets on filter changes and errors clear previously rendered events', () => {
  const refetch = jest.fn();
  const event = { id: 'one', at: '2026-12-12T12:00:00Z', actor: 'Shift lead', action: 'Menu published',
    role: 'Manager', changes: [{ label: 'Momo', before: '$18.50', after: '$20.00' }] };
  staffApi.useVenueAuditQuery.mockImplementation(({ category, cursor }) => ({
    refetch, isFetching: false, isError: false,
    currentData: { timeZone: 'Australia/Sydney', nextCursor: cursor || category ? null : 'older',
      events: category === 'qr' ? [] : [event] },
  }));
  const view = render(<VenueAuditPanel venue="bistro" />);
  const pagination = within(screen.getByRole('navigation', { name: 'Audit pages' }));
  expect(pagination.getByText('1')).toBeVisible();
  expect(pagination.getByRole('button', { name: 'Newer events' })).toBeDisabled();
  expect(screen.getByText('$18.50 → $20.00')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Older events' }));
  expect(staffApi.useVenueAuditQuery.mock.calls.at(-1)[0]).toMatchObject({ venue: 'bistro', category: '', cursor: 'older' });
  expect(pagination.getByText('2')).toBeVisible();
  expect(pagination.getByRole('button', { name: 'Older events' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Newer events' }));
  expect(pagination.getByText('1')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh latest events' }));
  expect(refetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Older events' }));
  fireEvent.click(screen.getByRole('button', { name: 'QR codes' }));
  expect(screen.getByRole('button', { name: 'QR codes' })).toHaveAttribute('aria-pressed', 'true');
  expect(staffApi.useVenueAuditQuery.mock.calls.at(-1)[0]).toMatchObject({ venue: 'bistro', category: 'qr', cursor: '' });
  expect(screen.getByText('No audit events match on this page.')).toBeVisible();
  expect(pagination.getByText('1')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(staffApi.useVenueAuditQuery.mock.calls.at(-1)[0]).toMatchObject({ venue: 'bistro', category: '', cursor: '' });
  fireEvent.click(screen.getByRole('button', { name: 'Ordering controls' }));
  expect(staffApi.useVenueAuditQuery.mock.calls.at(-1)[0]).toMatchObject({ venue: 'bistro', category: 'ordering', cursor: '' });
  staffApi.useVenueAuditQuery.mockReturnValue({ isError: true, error: { data: { message: 'Access changed.' } },
    currentData: { events: [event] } });
  view.rerender(<VenueAuditPanel venue="bistro" />);
  expect(screen.getByRole('alert')).toHaveTextContent('Access changed.');
  expect(screen.queryByText('$18.50 → $20.00')).not.toBeInTheDocument();
});

test('changing the selected audit entry updates focus and later pages show only their own details', () => {
  const refetch = jest.fn();
  const price = { id: 'one', at: '2026-12-12T12:00:00Z', actor: 'Shift Lead', action: 'Menu published', role: 'Manager',
    changes: [{ label: 'Momo', before: '$18.50', after: '$20.00' }] };
  const pause = { ...price, id: 'two', action: 'Ordering paused', changes: [{ label: 'Ordering', after: 'Paused' }] };
  const handover = { ...price, id: 'three', action: 'Runner assignment changed', changes: [] };
  staffApi.useVenueAuditQuery.mockImplementation(({ cursor }) => ({
    refetch, isFetching: false, isError: false,
    currentData: { timeZone: 'Australia/Sydney', nextCursor: cursor ? null : 'older',
      events: cursor ? [handover] : [price, pause] },
  }));
  render(<VenueAuditPanel venue="bistro" />);
  expect(screen.getByRole('region', { name: 'Menu published' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Ordering paused/ }));
  const details = within(screen.getByRole('region', { name: 'Ordering paused' }));
  expect(details.getByRole('heading', { name: 'Ordering paused' })).toHaveFocus();
  expect(details.getByText('Paused', { exact: true })).toBeVisible();
  expect(screen.queryByText('$18.50 → $20.00')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Older events' }));
  expect(screen.getByRole('region', { name: 'Runner assignment changed' })).toBeVisible();
  expect(screen.queryByText('Paused', { exact: true })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh latest events' }));
  expect(within(screen.getByRole('navigation', { name: 'Audit pages' })).getByText('1')).toBeVisible();
  expect(screen.getByRole('region', { name: 'Menu published' })).toBeVisible();
});

test('audit exports all filtered pages, including an empty continuation, and never downloads a failed export', async () => {
  const event = { id: 'old', at: '2026-12-11T12:00:00Z', action: 'QR issued', actor: 'Shift Lead',
    role: 'Manager', changes: [{ label: 'Table', after: 'Everest #12' }] };
  const fetchPage = jest.fn()
    .mockReturnValueOnce({ ...unwrap({ timeZone: 'Australia/Sydney', events: [], nextCursor: 'older' }),
      unsubscribe: jest.fn(), abort: jest.fn() })
    .mockReturnValueOnce({ ...unwrap({ timeZone: 'Australia/Sydney', events: [event], nextCursor: null }),
      unsubscribe: jest.fn(), abort: jest.fn() })
    .mockReturnValueOnce({ ...reject({ data: { message: 'Access changed.' } }),
      unsubscribe: jest.fn(), abort: jest.fn() });
  staffApi.useLazyVenueAuditQuery.mockReturnValue([fetchPage]);
  staffApi.useVenueAuditQuery.mockReturnValue({ isFetching: false, isError: false, refetch: jest.fn(),
    currentData: { timeZone: 'Australia/Sydney', events: [event], nextCursor: null } });
  const previousCreate = URL.createObjectURL, previousRevoke = URL.revokeObjectURL;
  URL.createObjectURL = jest.fn(() => 'blob:csv');
  URL.revokeObjectURL = jest.fn();
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    render(<VenueAuditPanel venue="bistro" />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Everest' } });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply filters' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(await screen.findByText('CSV downloaded.')).toBeVisible();
    expect(fetchPage.mock.calls.map(([args]) => args)).toEqual([
      { venue: 'bistro', category: '', search: 'Everest', from: '2026-12-11', to: '', cursor: '' },
      { venue: 'bistro', category: '', search: 'Everest', from: '2026-12-11', to: '', cursor: 'older' },
    ]);
    expect(click).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(await screen.findByText('Access changed.')).toBeVisible();
    expect(click).toHaveBeenCalledTimes(1);
  } finally {
    click.mockRestore();
    URL.createObjectURL = previousCreate;
    URL.revokeObjectURL = previousRevoke;
  }
});
