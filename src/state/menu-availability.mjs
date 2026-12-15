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


// A guest or an assisted order sees only choices that can currently be selected.
export function orderableItems(items) {
  return items.flatMap(item => {
    if (item.soldOut || item.dealComponents) return [];
    const choices = (item.choices ?? []).map(({ options, ...group }) => ({
      ...group, options: options.filter(option => !option.soldOut),
    }));
    if (choices.some(group => group.kind === 'required' && !group.options.length)) return [];
    const available = choices.filter(group => group.options.length);
    const { stationId: _station, dealComponents: _deal, soldOut: _soldOut, choices: _choices, ...detail } = item;
    return [{ ...detail, ...(available.length ? { choices: available } : {}) }];
  });
}
