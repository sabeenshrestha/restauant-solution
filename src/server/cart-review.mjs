import { cartLineKey, choiceId, dealKeyPattern, priceChoices, validChoiceIds } from '../state/menu-choices.mjs';
const asCents = value => Number.isSafeInteger(value) && value >= 0;
const shape = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function parseCartReview(value) {
  return parseCart(value, false);
}

export function parseGuestCheckoutCart(value) {
  return parseCart(value, true);
}

function parseCart(value, allowNotes) {
  if (!shape(value, ['revision', 'lines', 'totalCents']) || !asCents(value.revision) ||
    !asCents(value.totalCents) || !Array.isArray(value.lines) || value.lines.length < 1 || value.lines.length > 150) return null;
  const ids = new Set();
  let sum = 0;
  const lines = [];
  for (const line of value.lines) {
    const hasOptions = line && Object.hasOwn(line, 'optionIds');
    const hasDeal = line && Object.hasOwn(line, 'dealKey');
    const hasNote = allowNotes && line && Object.hasOwn(line, 'note');
    const fields = ['id', 'quantity', 'unitPriceCents', ...(hasOptions ? ['optionIds'] : []), ...(hasDeal ? ['dealKey'] : []), ...(hasNote ? ['note'] : [])];
    if (!shape(line, fields) ||
      typeof line.id !== 'string' || !choiceId.test(line.id) || !Number.isInteger(line.quantity) || line.quantity < 1 ||
      line.quantity > 99 || !asCents(line.unitPriceCents) || line.unitPriceCents > 99_999_999) return null;
    if (hasNote && (typeof line.note !== 'string' || line.note.length > 160)) return null;
    const note = hasNote ? line.note.trim() : '';
    if (hasOptions && !validChoiceIds(line.optionIds)) return null;
    if (hasDeal && (hasOptions || typeof line.dealKey !== 'string' || !dealKeyPattern.test(line.dealKey))) return null;
    const key = cartLineKey(line.id, line.optionIds);
    if (ids.has(key)) return null;
    ids.add(key);
    sum += line.quantity * line.unitPriceCents;
    lines.push({ id: line.id, quantity: line.quantity, unitPriceCents: line.unitPriceCents, ...(hasOptions ? { optionIds: line.optionIds } : {}), ...(hasDeal ? { dealKey: line.dealKey } : {}), ...(note && { note }) });
  }
  return sum === value.totalCents ? { revision: value.revision, lines, totalCents: sum } : null;
}

export function reviewGuestCart(cart, menu) {
  const current = new Map(menu.items.map(item => [item.id, item]));
  const changes = [];
  let totalCents = 0;
  for (const line of cart.lines) {
    const id = cartLineKey(line.id, line.optionIds);
    const item = current.get(line.id);
    if (!item) {
      changes.push({ id, kind: 'unavailable' });
      continue;
    }
    if (line.dealKey !== item.dealKey) {
      changes.push({ id, kind: 'deal', name: item.name });
      continue;
    }
    const price = priceChoices(item, line.optionIds);
    if (!price) {
      changes.push({ id, kind: 'choices', name: item.name });
      continue;
    }
    if (price.unitPriceCents !== line.unitPriceCents) {
      const name = price.labels.length ? `${item.name} (${price.labels.join(', ')})` : item.name;
      changes.push({ id, kind: 'price', name, beforeCents: line.unitPriceCents, afterCents: price.unitPriceCents });
    }
    totalCents += price.unitPriceCents * line.quantity;
  }
  if (changes.length || cart.revision !== menu.revision) {
    return { kind: 'changed', currency: 'AUD', menu, totalCents, changes };
  }
  return { kind: 'ready', currency: 'AUD', revision: menu.revision, totalCents };
}

// Stripe prices are derived only from the revalidated published menu.
export function checkoutLines(cart, menu) {
  const items = new Map(menu.items.map(item => [item.id, item]));
  return cart.lines.map(line => {
    const item = items.get(line.id);
    const price = priceChoices(item, line.optionIds);
    return { id: cartLineKey(line.id, line.optionIds), name: item.name, choices: price.labels, quantity: line.quantity, unitCents: price.unitPriceCents };
  });
}
