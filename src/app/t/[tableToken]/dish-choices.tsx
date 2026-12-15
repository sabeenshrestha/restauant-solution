import { useEffect, useRef, useState } from 'react';
import type { PublicMenuItem } from '../../../state/menu-types';
import { type CartLine, maxCartNote, maxCartQuantity } from '../../../state/guest-cart';
import { priceChoices } from '../../../state/menu-choices.mjs';
import { formatReviewTotal as money } from './cart-review-panel';

export function DishChoices({ item, existing, disabled, save, cancel }:
  { item: PublicMenuItem; existing?: CartLine; disabled: boolean;
    save: (line: CartLine) => string | undefined; cancel: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [selected, setSelected] = useState(() => (existing?.optionIds ?? []).filter(id =>
    item.choices?.some(group => group.options.some(option => option.id === id && !option.soldOut))));
  const [quantity, setQuantity] = useState(existing?.quantity ?? 1);
  const [note, setNote] = useState(existing?.note ?? '');
  const [error, setError] = useState<string>();
  const missing = (group: NonNullable<PublicMenuItem['choices']>[number]) => group.kind === 'required' &&
    group.options.filter(option => selected.includes(option.id)).length !== 1;
  const price = priceChoices(item, selected);
  useEffect(() => { heading.current?.focus(); }, []);

  return <form className="rs-guest-card dish-choices" aria-labelledby="dish-choices-heading" noValidate
    onSubmit={event => {
      event.preventDefault();
      if (disabled || !price) return;
      setError(save({ id: item.id, quantity, ...(item.dealKey ? { dealKey: item.dealKey } : {}), ...(selected.length ? { optionIds: selected } : {}),
        ...(note ? { note } : {}) }));
    }}>
    <p className="rs-eyebrow">{item.deal ? 'Bundle deal' : 'Customise your dish'}</p>
    <h2 id="dish-choices-heading" ref={heading} tabIndex={-1}>{item.name}</h2>
    {item.photoUrl && (
      // biome-ignore lint/performance/noImgElement: The guest browser loads the public image without the table URL.
      <img className="dish-choice-photo" src={item.photoUrl} alt="" referrerPolicy="no-referrer" />
    )}
    {item.description && <p>{item.description}</p>}
    {item.deal && <section aria-labelledby="deal-components-heading">
      <h3 id="deal-components-heading">Deal components</h3>
      <ul>{item.deal.components.map((component, i) =>
        // biome-ignore lint/suspicious/noArrayIndexKey: Display-only list is ordered and component IDs stay private.
        <li key={`${component.name}-${i}`}>{component.quantity} × {component.name} · Included</li>)}</ul>
    </section>}
    {item.allergens.length > 0 && <p>Contains: {item.allergens.join(', ')}</p>}
    <p className="cart-secondary">Confirm allergies and extra ingredients with staff.</p>
    {(item.choices ?? []).map(group => <fieldset key={group.id} disabled={disabled}
      aria-describedby={missing(group) ? `choice-required-${group.id}` : undefined}>
      <legend>{group.name} <small>{group.kind === 'required' ? 'Required · choose one' : 'Optional'}</small></legend>
      {group.options.map(option => <label className="dish-choice-row" key={option.id}>
        <input type={group.kind === 'required' ? 'radio' : 'checkbox'} name={group.id}
          disabled={option.soldOut} checked={selected.includes(option.id)} onChange={event => {
            setError(undefined);
            const checked = event.target.checked;
            setSelected(before => group.kind === 'required'
              ? [...before.filter(id => !group.options.some(entry => entry.id === id)), option.id]
              : checked ? [...before, option.id] : before.filter(id => id !== option.id));
          }} />
        <span>{option.name}{option.soldOut && <small> · Sold out</small>}</span><strong>{option.priceCents ? `+${money(option.priceCents)}` : 'Included'}</strong>
      </label>)}
      {missing(group) && <p className="cart-notice" id={`choice-required-${group.id}`}>Choose an option to continue.</p>}
    </fieldset>)}
    <label className="dish-choice-note">Optional dish note
      <textarea maxLength={maxCartNote} rows={2} value={note} disabled={disabled} onChange={event => {
        setNote(event.target.value); setError(undefined);
      }} />
    </label>
    <p className="cart-secondary">Notes stay on this device. Don’t include personal details.</p>
    <div className="cart-quantity">
      <span>Quantity</span>
      <button type="button" aria-label="Decrease custom dish quantity" disabled={disabled || quantity <= 1}
        onClick={() => { setQuantity(quantity - 1); setError(undefined); }}>−</button>
      <span>{quantity}</span>
      <button type="button" aria-label="Increase custom dish quantity" disabled={disabled || quantity >= maxCartQuantity}
        onClick={() => { setQuantity(quantity + 1); setError(undefined); }}>+</button>
    </div>
    <p aria-live="polite"><strong>{price ? `Total (AUD): ${money(price.unitPriceCents * quantity)}` : 'Select the required choice to see your total.'}</strong></p>
    {error && <p role="alert" className="cart-notice">{error}</p>}
    <button className="cart-primary" type="submit" disabled={disabled || !price}>{existing ? 'Save choices' : 'Add to cart'}</button>{' '}
    <button type="button" onClick={cancel}>Back</button>
  </form>;
}
