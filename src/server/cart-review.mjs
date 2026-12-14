const validId = /^[a-zA-Z0-9_-]{1,64}$/;
const asCents = value => Number.isSafeInteger(value) && value >= 0;
const shape = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function parseCartReview(value) {
  if (!shape(value, ['revision', 'lines', 'totalCents']) || !asCents(value.revision) ||
    !asCents(value.totalCents) || !Array.isArray(value.lines) || value.lines.length < 1 || value.lines.length > 150) return null;
  const ids = new Set();
  let sum = 0;
  const lines = [];
  for (const line of value.lines) {
    if (!shape(line, ['id', 'quantity', 'unitPriceCents']) || typeof line.id !== 'string' ||
      !validId.test(line.id) || ids.has(line.id) || !Number.isInteger(line.quantity) || line.quantity < 1 ||
      line.quantity > 99 || !asCents(line.unitPriceCents) || line.unitPriceCents > 99_999_999) return null;
    ids.add(line.id);
    sum += line.quantity * line.unitPriceCents;
    lines.push({ id: line.id, quantity: line.quantity, unitPriceCents: line.unitPriceCents });
  }
  return sum === value.totalCents ? { revision: value.revision, lines, totalCents: sum } : null;
}

export function reviewGuestCart(cart, menu) {
  const current = new Map(menu.items.map(item => [item.id, item]));
  const changes = [];
  let totalCents = 0;
  for (const line of cart.lines) {
    const item = current.get(line.id);
    if (!item) {
      changes.push({ id: line.id, kind: 'unavailable' });
      continue;
    }
    if (item.priceCents !== line.unitPriceCents) {
      changes.push({ id: line.id, kind: 'price', name: item.name, beforeCents: line.unitPriceCents, afterCents: item.priceCents });
    }
    totalCents += item.priceCents * line.quantity;
  }
  if (changes.length || cart.revision !== menu.revision) {
    return { kind: 'changed', currency: 'AUD', menu, totalCents, changes };
  }
  return { kind: 'ready', currency: 'AUD', revision: menu.revision, totalCents };
}
