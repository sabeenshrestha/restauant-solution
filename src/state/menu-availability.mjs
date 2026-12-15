const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function visibleMenu(menu, timeZone, now) {
  if (!menu) return { revision: 0, currency: 'AUD', categories: [], items: [] };
  const fields = new Intl.DateTimeFormat('en-AU', {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const field = type => fields.find(part => part.type === type)?.value;
  const today = field('weekday'), previous = days[(days.indexOf(today) + 6) % 7];
  const local = `${field('hour')}:${field('minute')}`;
  const categories = menu.categories.filter(category => !category.windows.length || category.windows.some(window =>
    window.end > window.start
      ? window.days.includes(today) && local >= window.start && local < window.end
      : (window.days.includes(today) && local >= window.start) ||
        (window.days.includes(previous) && local < window.end)));
  const visible = new Set(categories.map(category => category.id));
  return { revision: menu.revision, currency: 'AUD',
    categories: categories.map(({ id, name }) => ({ id, name })),
    items: menu.items.filter(item => visible.has(item.categoryId)) };
}


export const hasMenuChoices = item => Boolean(item.choices?.length);

// Receives the items in currently visible categories, never another venue's menu.
export function displayMenuItems(items) {
  const byId = new Map(items.map(item => [item.id, item]));
  return items.flatMap(item => {
    const choices = (item.choices ?? []).map(({ id, name, kind, options }) => ({
      id, name, kind, options: options.map(({ id, name, priceCents, soldOut }) =>
        ({ id, name, priceCents, ...(soldOut ? { soldOut: true } : {}) })),
    }));
    let unavailable = item.soldOut === true || choices.some(group => group.kind === 'required' &&
      !group.options.some(option => !option.soldOut));
    const { stationId: _station, dealComponents, soldOut: _soldOut, choices: _choices, ...detail } = item;
    if (dealComponents) {
      const components = [];
      const allergens = new Set(item.allergens);
      for (const component of dealComponents) {
        const dish = byId.get(component.itemId);
        // A fixed deal cannot configure a component’s choices or extras.
        if (!dish || dish.dealComponents || hasMenuChoices(dish)) return [];
        unavailable ||= dish.soldOut === true;
        for (const allergen of dish.allergens) allergens.add(allergen);
        components.push({ name: dish.name, quantity: component.quantity });
      }
      return [{ ...detail, ...(unavailable ? { unavailable: 'sold_out' } : {}), allergens: [...allergens], deal: { components } }];
    }
    return [{ ...detail, ...(unavailable ? { unavailable: 'sold_out' } : {}), ...(choices.length ? { choices } : {}) }];
  });
}

export function orderableItems(items) {
  return displayMenuItems(items).filter(item => !item.unavailable);
}
