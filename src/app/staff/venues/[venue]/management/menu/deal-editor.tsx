import type { DealComponent, MenuEditorData } from '../../../../../../state/menu-types';

export const dealChoiceMessage = 'Dishes with choices or extras can’t be added to a fixed deal.';
type DealDish = { id: string; name: string; hasChoices: boolean; soldOut?: boolean };
export type DealComponentDraft = Omit<DealComponent, 'quantity' | 'shareCents'> & { quantity: string; share: string };
export const parseDealMoney = (value: string) => {
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(value)) return NaN;
  const [whole, fraction = ''] = value.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return cents <= 10_000_000 ? cents : NaN;
};
export const parseDealQuantity = (value: string) => /^([1-9]|1\d|20)$/.test(value) ? Number(value) : NaN;
export const newDealComponent = (): DealComponentDraft => ({
  id: crypto.randomUUID(), itemId: '', stationId: '', quantity: '1', share: '',
});
const aud = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const money = (cents: number) => aud.format(cents / 100);

export function dealReview(rows: DealComponentDraft[], price: string, dishes: DealDish[], stations?: MenuEditorData['stations']) {
  const priceCents = parseDealMoney(price);
  const total = rows.reduce((sum, row) => sum + parseDealQuantity(row.quantity) * parseDealMoney(row.share), 0);
  const remainder = priceCents - total;
  const choicesBlocked = new Map(dishes.filter(dish => dish.hasChoices).map(dish => [dish.id, dish.name]));
  const incompatible = rows.map(row => choicesBlocked.get(row.itemId)).filter((name): name is string => name !== undefined);
  const dishIds = new Set(dishes.filter(dish => !dish.hasChoices).map(dish => dish.id));
  const stationIds = new Set(stations?.map(station => station.id));
  const configured = rows.length >= 2 &&
    new Set(rows.map(row => row.itemId)).size === rows.length &&
    rows.every(row => dishIds.has(row.itemId) && stationIds.has(row.stationId));
  return { total, remainder, configured, incompatible, valid: configured && remainder === 0 };
}

export function DealEditor({ rows, price, dishes, stations, onChange, onRefresh }: {
  rows: DealComponentDraft[]; price: string; dishes: DealDish[];
  stations?: MenuEditorData['stations']; onChange: (rows: DealComponentDraft[]) => void; onRefresh: () => void;
}) {
  const { total, remainder, configured, incompatible, valid } = dealReview(rows, price, dishes, stations);
  return <section className="s08-deal-editor" aria-label="Deal component allocations">
    <h4>Deal component allocations</h4>
    <p>Choose a dish and prep station for each component. Quantity × unit share must add up to the deal price.</p>
    <p>{dealChoiceMessage} Pick a dish that doesn’t need customisation.</p>
    <p>The deal is hidden from the guest menu while any component is sold out or outside its category hours.</p>
    {incompatible.length > 0 && <p className="s08-deal-warning" role="status">
      { `Replace ${incompatible.join(', ')} before publishing this deal. Dishes with choices or extras aren’t supported.` }
    </p>}
    <p className={valid ? 's08-deal-ok' : 's08-deal-warning'} aria-live="polite">
      {valid ? `Reconciled: ${money(total)} allocated.` : !Number.isFinite(remainder)
        ? 'Enter a valid deal price, quantity and unit share.'
        : remainder === 0 ? 'Select a different dish and a station for each component.'
        : `Unreconciled: ${money(total)} allocated; ${money(Math.abs(remainder))} ${remainder > 0 ? 'remaining' : 'over'}.`}
    </p>
    {rows.map((row, index) => {
      const update = (value: Partial<DealComponentDraft>) => onChange(rows.map(entry => entry.id === row.id ? { ...entry, ...value } : entry));
      const selected = dishes.find(dish => dish.id === row.itemId);
      const quantity = parseDealQuantity(row.quantity);
      const balance = parseDealMoney(row.share) + remainder / quantity;
      return <fieldset key={row.id}>
        <legend>{`Component ${index + 1}`}</legend>
        <div className="venue-settings-row">
          <label>Dish <select value={row.itemId} aria-invalid={selected?.hasChoices || undefined}
            onChange={event => {
              const dish = dishes.find(entry => entry.id === event.target.value);
              if (!dish?.hasChoices) update({ itemId: event.target.value });
            }}>
            <option value="">Choose a dish</option>
            {row.itemId && !selected && <option value={row.itemId}>Dish unavailable</option>}
            {dishes.map(dish => <option key={dish.id} value={dish.id}
              disabled={dish.hasChoices || rows.some(entry => entry.id !== row.id && entry.itemId === dish.id)}>
              {dish.name}{dish.hasChoices ? ' (has choices or extras)' : dish.soldOut ? ' (sold out)' : ''}
            </option>)}
          </select></label>
          <label>Prep station <select value={row.stationId} onChange={event => update({ stationId: event.target.value })}>
            <option value="">Choose a station</option>
            {row.stationId && !stations?.some(station => station.id === row.stationId) && <option value={row.stationId}>Station unavailable</option>}
            {stations?.map(station => <option key={station.id} value={station.id}>{station.name}</option>)}
          </select></label>
          <label>Quantity <input inputMode="numeric" value={row.quantity} onChange={event => update({ quantity: event.target.value })} /></label>
          <label>Unit share (AUD) <input inputMode="decimal" value={row.share} onChange={event => update({ share: event.target.value })} /></label>
        </div>
        {configured && remainder !== 0 && Number.isSafeInteger(balance) && balance >= 0 && balance <= 10_000_000 &&
          <button type="button" className="s08-secondary" onClick={() => update({ share: (balance / 100).toFixed(2) })}>
            { `Balance on component ${index + 1}` }
          </button>}
        <button type="button" className="s08-secondary" disabled={rows.length <= 2}
          onClick={() => onChange(rows.filter(entry => entry.id !== row.id))}>{`Remove component ${index + 1}`}</button>
      </fieldset>;
    })}
    <button type="button" disabled={rows.length >= 8} onClick={() => onChange([...rows, newDealComponent()])}>Add component</button>{' '}
    <button type="button" className="s08-secondary" onClick={onRefresh}>Refresh routing stations</button>
  </section>;
}
