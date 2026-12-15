import { useEffect, useRef, useState } from 'react';
import type { PublicMenu } from '../../../state/menu-types';

type Change = { id: string; kind: 'unavailable' } | { id: string; kind: 'choices'; name: string } | { id: string; kind: 'deal'; name: string } |
  { id: string; kind: 'price'; name: string; beforeCents: number; afterCents: number };
export type ServiceBlock = 'paused' | 'outside_hours' | 'hours_unavailable';
export type ReviewResponse =
  | { kind: 'ready'; currency: 'AUD'; revision: number; totalCents: number }
  | { kind: 'changed'; currency: 'AUD'; menu: PublicMenu; totalCents: number; changes: Change[] }
  | { kind: 'blocked'; reason: ServiceBlock }
  | { kind: 'error'; message: string };

const money = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
export const formatReviewTotal = (cents: number) => money.format(cents / 100);

type ReviewLine = { key: string; name: string; quantity: number; unitCents?: number; details?: string };

export function CartReviewPanel({ review, previous, lines, accept, cancel, remove }:
  { review: Extract<ReviewResponse, { kind: 'changed' }>; previous: number | null; lines: ReviewLine[];
    accept: () => void; cancel: () => void; remove: (key: string) => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => { heading.current?.focus(); }, []);
  const byKey = new Map(review.changes.map(change => [change.id, change]));
  const descriptions = {
    unavailable: ['Unavailable', 'This line will be removed if you accept.'],
    choices: ['Choices unavailable', 'This selection is no longer offered and will be removed if you accept. No substitutions are made.'],
    deal: ['Deal changed', 'Review the new deal on the menu or accept to remove this line.'],
  } as const;
  const updated = formatReviewTotal(review.totalCents);
  return <section className="rs-guest-card cart-review-panel" aria-labelledby="cart-review-heading">
    <p className="rs-eyebrow">Review required</p>
    <h3 id="cart-review-heading" ref={heading} tabIndex={-1}>Review changed cart</h3>
    <p className="cart-notice">{review.changes.length
      ? 'Menu prices, choices or availability changed. Review the differences before updating your draft.'
      : 'A newer menu was published. Your selected items and total haven’t changed.'}</p>
    <ul className="cart-review-lines">
      {lines.map(line => {
        const change = byKey.get(line.key);
        const unavailable = change && change.kind !== 'price' ? descriptions[change.kind] : null;
        return <li key={line.key}>
          <p className="rs-eyebrow">{unavailable?.[0] ?? (change ? 'Price updated' : 'Unchanged')}</p>
          <div className="cart-section-heading"><strong>{line.quantity} × {line.name}</strong>
            {change?.kind === 'price' ? <div className="cart-review-prices">
              <span><span className="cart-secondary">Before </span><s>{formatReviewTotal(change.beforeCents * line.quantity)}</s></span>
              <span><span className="cart-secondary">Now </span><strong>{formatReviewTotal(change.afterCents * line.quantity)}</strong></span>
            </div> : line.unitCents !== undefined && <span>{formatReviewTotal(line.unitCents * line.quantity)}</span>}
          </div>
          {line.details && <p className="cart-secondary">{line.details}</p>}
          {unavailable && <><p>{unavailable[1]}</p>
            <button type="button" aria-label={`Remove ${line.name} and return to cart`} onClick={() => remove(line.key)}>Remove item</button></>}
        </li>;
      })}
    </ul>
    <dl className="cart-review-totals">
      <div><dt>Previous total (AUD)</dt><dd>{previous === null ? 'Not saved' : formatReviewTotal(previous)}</dd></div>
      <div><dt>Updated total (AUD)</dt><dd>{updated}</dd></div>
    </dl>
    <label className="cart-review-consent">
      <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
      <span>I accept the updated items and total ({updated})</span>
    </label>
    <p className="cart-secondary">This updates your draft only. No order is placed and no payment is taken.</p>
    <div className="cart-review-actions">
      <button className="cart-primary" type="button" disabled={!confirmed} onClick={accept}>Accept updated cart</button>
      <button type="button" onClick={cancel}>Back to cart</button>
    </div>
  </section>;
}
