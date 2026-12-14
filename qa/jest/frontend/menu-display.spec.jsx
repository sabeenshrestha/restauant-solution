import { describe, expect, test } from '@jest/globals';
import { render, screen } from '@testing-library/react';
import { MenuDisplay } from '../../../src/app/menu-display';

describe('guest menu display', () => {
  test('shows prices, dietary information and a privacy-friendly photo', () => {
    render(<MenuDisplay menu={{
      revision: 1,
      currency: 'AUD',
      categories: [{ id: 'mains', name: 'Mains' }],
      items: [{ id: 'momo', categoryId: 'mains', name: 'Vegetable momo',
        priceCents: 1850, description: 'Steamed dumplings',
        dietary: ['Vegan'], allergens: ['Wheat'], photoUrl: 'https://images.example.test/momo.png' }],
    }} />);
    const menu = screen.getByRole('region', { name: 'Venue menu' });
    expect(screen.getByRole('heading', { name: 'Vegetable momo $18.50' })).toBeVisible();
    expect(screen.getByText('Dietary: Vegan')).toBeVisible();
    expect(screen.getByText('Allergens: Wheat')).toBeVisible();
    expect(menu.querySelector('img')).toHaveAttribute('referrerpolicy', 'no-referrer');
  });

  test.each([
    [0, /hasn’t been published yet/],
    [1, /No menu categories are available at this time/],
  ])('explains why an empty menu is shown at revision %d', (revision, message) => {
    render(<MenuDisplay menu={{ revision, currency: 'AUD', categories: [], items: [] }} />);
    expect(screen.getByText(message)).toBeVisible();
  });
});

test('adds category jump links without hiding items or enabling checkout', () => {
  render(<MenuDisplay menu={{
    revision: 1, currency: 'AUD',
    categories: [{ id: 'mains', name: 'Mains' }, { id: 'drinks', name: 'Drinks' }],
    items: [],
  }} />);
  const categories = screen.getByRole('navigation', { name: 'Menu categories' });
  const drinkLink = screen.getByRole('link', { name: 'Drinks' });
  expect(categories).toContainElement(drinkLink);
  expect(drinkLink).toHaveAttribute('href', '#menu-drinks');
  expect(document.getElementById('menu-drinks')).toContainElement(screen.getByRole('heading', { name: 'Drinks' }));
  expect(screen.queryByRole('button', { name: /order|pay/i })).not.toBeInTheDocument();
});
