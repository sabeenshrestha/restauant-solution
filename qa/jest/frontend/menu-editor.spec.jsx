import { beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MenuEditor } from '../../../src/app/staff/venues/[venue]/management/menu/menu-editor';
import { staffApi } from '../../../src/state/staff-api';

jest.mock('../../../src/state/staff-api', () => ({
  staffApi: { usePublishMenuMutation: jest.fn(), useLazyMenuEditorQuery: jest.fn() },
}));

const first = 'https://images.example.test/momo.png';
const replacement = 'https://images.example.test/new-momo.png';
const publish = jest.fn();
const labels = { field: 'Public HTTPS photo URL (optional)', photo: 'Photo preview for Vegetable Momo' };

beforeEach(() => {
  publish.mockReset();
  staffApi.usePublishMenuMutation.mockReturnValue([publish, { isLoading: false }]);
  staffApi.useLazyMenuEditorQuery.mockReturnValue([jest.fn(), { isFetching: false }]);
});

function editor(photoUrl = '') {
  render(<MenuEditor venue="bistro" initial={{ revision: 4, timeZone: 'Australia/Sydney',
    categories: [{ id: 'mains', name: 'Mains', windows: [] }],
    items: [{ id: 'momo', categoryId: 'mains', name: 'Vegetable Momo', description: '',
      priceCents: 1400, dietary: [], allergens: [], photoUrl }],
  }} />);
  return screen.getByLabelText(labels.field);
}

test('previews the saved photo, then the draft photo without publishing', () => {
  const field = editor(first);
  const image = screen.getByRole('img', { name: labels.photo });
  expect(image).toHaveAttribute('src', first);
  expect(image).toHaveAttribute('referrerpolicy', 'no-referrer');
  expect(image).toHaveAttribute('loading', 'lazy');
  expect(screen.getByRole('button', { name: 'Publish menu' })).toBeDisabled();
  fireEvent.change(field, { target: { value: replacement } });
  expect(screen.getByRole('img', { name: labels.photo })).toHaveAttribute('src', replacement);
  expect(publish).not.toHaveBeenCalled();
});

test('shows a useful fallback for a broken image and recovers when its URL changes', () => {
  const field = editor(first);
  fireEvent.error(screen.getByRole('img', { name: labels.photo }));
  expect(screen.getByRole('status')).toHaveTextContent('Photo couldn’t load');
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  fireEvent.change(field, { target: { value: replacement } });
  expect(screen.getByRole('img', { name: labels.photo })).toHaveAttribute('src', replacement);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

test.each(['not a URL', 'http://images.example.test/momo.png', 'data:image/png,invalid',
  'https://user@images.example.test/momo.png', 'https://:secret@images.example.test/momo.png'])(
  'does not render an image for %s', (value) => {
    const field = editor();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value } });
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText(/Enter a public HTTPS image link/)).toBeVisible();
    fireEvent.change(field, { target: { value: '' } });
    expect(screen.queryByText(/Enter a public HTTPS image link/)).not.toBeInTheDocument();
  },
);

test('publishes configured required options as AUD cents, not shopper-entered totals', async () => {
  editor();
  publish.mockImplementation(({ body }) => ({ unwrap: async () => ({ ...body, revision: 5, timeZone: 'Australia/Sydney' }) }));
  const details = screen.getByText('Dish choices & extras').closest('details');
  details.open = true;
  fireEvent.click(screen.getByRole('button', { name: 'Add required choice' }));
  fireEvent.click(screen.getByRole('button', { name: 'Publish menu' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Check dish choices');
  expect(publish).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Option 1 name'), { target: { value: 'Large' } });
  fireEvent.change(screen.getByLabelText('Extra cost (AUD)'), { target: { value: '2.25' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish menu' }));
  expect(await screen.findByText('Menu published. Guests and staff can now browse revision 5.')).toBeVisible();
  expect(publish.mock.calls[0][0].body.items[0].choices).toMatchObject([
    { name: 'Size', kind: 'required', options: [{ name: 'Large', priceCents: 225 }] },
  ]);
});

test('searches and filters the catalogue, focuses a single item, and preserves edits across selections', () => {
  const item = (id, categoryId, name) => ({
    id, categoryId, name, description: '', priceCents: 1200, dietary: [], allergens: [], photoUrl: '',
  });
  render(<MenuEditor venue="bistro" venueName="Bistro" roleLabel="Manager" initial={{
    revision: 4, timeZone: 'Australia/Sydney',
    categories: [{ id: 'mains', name: 'Mains', windows: [] }, { id: 'drinks', name: 'Drinks', windows: [] }],
    items: [item('momo', 'mains', 'Momo'), item('lassi', 'drinks', 'Lassi')],
  }} />);
  expect(screen.getByRole('navigation', { name: 'Venue navigation' })).toBeVisible();
  expect(screen.getByRole('link', { name: 'Stations' })).toHaveAttribute('href', '/staff/venues/bistro/management/settings#stations');
  expect(screen.getByLabelText('Item name')).toHaveValue('Momo');
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Keep this draft' } });
  fireEvent.change(screen.getByLabelText('Search items'), { target: { value: 'lassi' } });
  expect(screen.queryByRole('button', { name: /Momo/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Lassi/ }));
  expect(screen.getByRole('heading', { name: 'Lassi' })).toHaveFocus();
  fireEvent.change(screen.getByLabelText('Search items'), { target: { value: '' } });
  fireEvent.change(screen.getByLabelText('Filter by category'), { target: { value: 'mains' } });
  expect(screen.queryByRole('button', { name: /Lassi/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Momo/ }));
  expect(screen.getByLabelText('Description')).toHaveValue('Keep this draft');
  expect(screen.getByRole('button', { name: 'Publish menu' })).toBeEnabled();
  expect(publish).not.toHaveBeenCalled();
});

test('warns when filters hide the edited item and reveals it without losing or publishing the draft', () => {
  const row = (id, categoryId, name) => ({ id, categoryId, name, description: '', priceCents: 1200,
    dietary: [], allergens: [], photoUrl: '' });
  render(<MenuEditor venue="bistro" initial={{
    revision: 4, timeZone: 'Australia/Sydney',
    categories: [{ id: 'mains', name: 'Mains', windows: [] }, { id: 'drinks', name: 'Drinks', windows: [] }],
    items: [row('momo', 'mains', 'Momo'), row('lassi', 'drinks', 'Lassi')],
  }} />);
  const search = screen.getByRole('searchbox', { name: 'Search items' });
  const filter = screen.getByLabelText('Filter by category');
  const reveal = () => screen.getByRole('button', { name: 'Show edited item' });
  expect(screen.queryByRole('button', { name: 'Show edited item' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Price (AUD)'), { target: { value: '13.25' } });
  fireEvent.change(filter, { target: { value: 'drinks' } });
  expect(screen.getByText(/still editing.*Momo/)).toBeVisible();
  fireEvent.change(search, { target: { value: 'no matches at all' } });
  expect(screen.getByText(/No items match/)).toBeVisible();
  expect(screen.getByLabelText('Price (AUD)')).toHaveValue('13.25');
  fireEvent.click(reveal());
  expect(search).toHaveValue('');
  expect(filter).toHaveValue('');
  expect(screen.getByRole('button', { name: /Momo/ })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('heading', { name: 'Menu items' })).toHaveFocus();
  expect(screen.getByLabelText('Price (AUD)')).toHaveValue('13.25');
  expect(screen.getByRole('button', { name: 'Publish menu' })).toBeEnabled();
  expect(publish).not.toHaveBeenCalled();
});

test('switching to a visible result removes the hidden-item warning', () => {
  const row = (id, name) => ({ id, categoryId: 'mains', name, description: '', priceCents: 1200,
    dietary: [], allergens: [], photoUrl: '' });
  render(<MenuEditor venue="bistro" initial={{ revision: 4, timeZone: 'Australia/Sydney',
    categories: [{ id: 'mains', name: 'Mains', windows: [] }],
    items: [row('momo', 'Momo'), row('lassi', 'Lassi')],
  }} />);
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search items' }), { target: { value: 'lassi' } });
  expect(screen.getByRole('button', { name: 'Show edited item' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Lassi/ }));
  expect(screen.queryByRole('button', { name: 'Show edited item' })).not.toBeInTheDocument();
});

test('shows an unpublished draft in the diner layout without publishing or starting an order', () => {
  editor();
  fireEvent.change(screen.getByLabelText('Price (AUD)'), { target: { value: '15.50' } });
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'A draft description' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guest preview' }));
  const preview = within(screen.getByRole('region', { name: 'Guest preview' }));
  expect(preview.getByText('Unpublished draft. Guests still see revision 4.')).toBeVisible();
  expect(preview.getByRole('heading', { name: /Vegetable Momo.*15.50/ })).toBeVisible();
  expect(preview.getByText('A draft description')).toBeVisible();
  expect(preview.queryByRole('button', { name: /Add to cart/ })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Price (AUD)'), { target: { value: 'bad' } });
  expect(preview.getByText(/Incomplete items/)).toBeVisible();
  expect(preview.queryByRole('heading', { name: /Vegetable Momo/ })).not.toBeInTheDocument();
  fireEvent.click(preview.getByRole('button', { name: 'Close preview' }));
  expect(screen.getByLabelText('Price (AUD)')).toHaveValue('bad');
  expect(publish).not.toHaveBeenCalled();
});

test('compares competing revisions without overwriting either menu', async () => {
  const reload = jest.fn(() => ({ unwrap: async () => ({
    revision: 5, timeZone: 'Australia/Sydney', categories: [{ id: 'mains', name: 'Mains', windows: [] }],
    items: [{ id: 'momo', categoryId: 'mains', name: 'Vegetable Momo', description: '',
      priceCents: 1600, dietary: [], allergens: [], photoUrl: '' }],
  }) }));
  staffApi.useLazyMenuEditorQuery.mockReturnValue([reload, { isFetching: false }]);
  publish.mockImplementation(() => ({ unwrap: async () => { throw { status: 409, data: { message: 'Another staff member published.' } }; } }));
  editor();
  fireEvent.change(screen.getByLabelText('Price (AUD)'), { target: { value: '15.50' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish menu' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Another staff member published.');
  fireEvent.click(screen.getByRole('button', { name: 'Review changes' }));
  const compare = within(await screen.findByRole('region', { name: 'Review competing revisions' }));
  expect(compare.getByText('Changed in both versions.')).toBeVisible();
  expect(within(compare.getByRole('region', { name: 'Your draft' })).getByText(/15.50/)).toBeVisible();
  expect(within(compare.getByRole('region', { name: 'Live revision 5' })).getByText(/16.00/)).toBeVisible();
  expect(reload).toHaveBeenCalledWith('bistro');
  expect(screen.getByLabelText('Price (AUD)')).toHaveValue('15.50');
  expect(screen.getByRole('button', { name: 'Publish menu' })).toBeDisabled();
  expect(publish).toHaveBeenCalledTimes(1);
});

test('publishes an optional routing station through the existing menu mutation', async () => {
  render(<MenuEditor venue="bistro" initial={{
    revision: 4, timeZone: 'Australia/Sydney', stations: [{ id: 'grill', name: 'Grill', type: 'kitchen' }],
    categories: [{ id: 'mains', name: 'Mains', windows: [] }],
    items: [{ id: 'momo', categoryId: 'mains', name: 'Momo', description: '',
      priceCents: 1400, dietary: [], allergens: [], photoUrl: '' }],
  }} />);
  publish.mockImplementation(({ body }) => ({ unwrap: async () => ({ ...body, revision: 5, timeZone: 'Australia/Sydney' }) }));
  fireEvent.change(screen.getByLabelText('Routing station (optional)'), { target: { value: 'grill' } });
  expect(screen.getByRole('button', { name: /Momo.*Grill/ })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Publish menu' }));
  expect(await screen.findByText(/Guests and staff can now browse revision 5/)).toBeVisible();
  expect(publish.mock.calls[0][0].body.items[0].stationId).toBe('grill');
});
