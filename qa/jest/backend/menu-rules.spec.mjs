import { describe, expect, test } from '@jest/globals';
import { validateMenu, visibleMenu } from '../../../src/server/menu.mjs';
import { auditChanges } from '../../../src/server/venue-audit.mjs';

const body = {
  categories: [{ id: 'lunch', name: 'Lunch', windows: [{ days: ['Mon'], start: '11:00', end: '15:00' }] }],
  items: [{ id: 'momo', categoryId: 'lunch', name: 'Vegetable momo', priceCents: 1850 }],
};

describe('server menu rules', () => {
  test.each([-1, 18.5, '1850'])('rejects an invalid cents value: %s', priceCents => {
    expect(() => validateMenu({ ...body, items: [{ ...body.items[0], priceCents }] }))
      .toThrow('Prices must be whole AUD cents');
  });

  test('uses the venue time zone and excludes the end of the lunch window', () => {
    const published = { ...validateMenu(body), revision: 1 };
    const namesAt = time => visibleMenu(published, 'Australia/Sydney', new Date(time)).items.map(item => item.name);
    expect(namesAt('2026-12-14T00:00:00Z')).toEqual(['Vegetable momo']);
    expect(namesAt('2026-12-14T04:00:00Z')).toEqual([]);
  });

  test('shows audited AUD changes without exposing other event fields', () => {
    expect(auditChanges('menu-published', {
      previousRevision: 1, revision: 2,
      priceChanges: [{ itemName: 'Vegetable momo', beforeCents: 1850, afterCents: 2000, photoUrl: 'hidden' }],
    })).toEqual([
      { label: 'Menu revision', before: '1', after: '2' },
      { label: 'Vegetable momo', before: '$18.50', after: '$20.00' },
    ]);
  });
});

test('publication bounds choice groups and snapshots only valid guest-facing options', () => {
  const size = { id: 'size', name: 'Size', kind: 'required', options: [{ id: 'large', name: 'Large', priceCents: 200, hidden: 'ignored' }] };
  const choices = (groups) => ({ ...body, items: [{ ...body.items[0], choices: groups }] });
  expect(validateMenu(choices([size])).items[0].choices[0].options).toEqual([{ id: 'large', name: 'Large', priceCents: 200 }]);
  for (const groups of [[size, { ...size, id: 'another' }], [null], [{ ...size, options: [] }],
    [{ ...size, options: [{ ...size.options[0], priceCents: -1 }] }],
    [{ ...size, options: [size.options[0], { ...size.options[0], id: 'large2', name: ' large ' }] }],
    [size, { ...size, id: 'extra', kind: 'extras' }]]) {
    expect(() => validateMenu(choices(groups))).toThrow();
  }
});
