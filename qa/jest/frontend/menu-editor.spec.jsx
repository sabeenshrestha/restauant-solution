import { beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react';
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
