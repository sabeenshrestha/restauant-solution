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
