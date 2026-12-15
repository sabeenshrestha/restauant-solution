export const choiceId = /^[a-zA-Z0-9_-]{1,64}$/;
export const dealKeyPattern = /^[a-f0-9]{64}$/;
export const maxSelectedOptions = 7;
export const cartLineKey = (id, selected = []) => selected.length ? [id, ...[...selected].sort()].join(':') : id;

export function validChoiceIds(value) {
  return Array.isArray(value) && value.length <= maxSelectedOptions
    && value.every(id => typeof id === 'string' && choiceId.test(id))
    && new Set(value).size === value.length;
}

/** @returns {{ labels: string[], unitPriceCents: number } | null} */
export function priceChoices(item, selected = []) {
  if (!validChoiceIds(selected)) return null;
  const remaining = new Set(selected);
  const labels = [];
  let unitPriceCents = item.priceCents;
  for (const group of item.choices ?? []) {
    const options = group.options.filter(option => remaining.has(option.id));
    if (options.some(option => option.soldOut)) return null;
    if (group.kind === 'required' && options.length !== 1) return null;
    for (const option of options) {
      remaining.delete(option.id);
      labels.push(`${group.name}: ${option.name}`);
      unitPriceCents += option.priceCents;
    }
  }
  return remaining.size ? null : { labels, unitPriceCents };
}
