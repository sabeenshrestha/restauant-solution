import { useEffect, useRef } from 'react';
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

export function CartReviewPanel({ review, previous, nameById, accept, cancel }:
  { review: Extract<ReviewResponse, { kind: 'changed' }>; previous: number; nameById: (id: string) => string;
    accept: () => void; cancel: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <section className="rs-guest-card cart-review-panel" aria-labelledby="cart-review-heading">
    <p className="rs-eyebrow">Review required</p>
    <h3 id="cart-review-heading" ref={heading} tabIndex={-1}>Review changed cart</h3>
    <p>Your draft is unchanged until you accept the updated cart.</p>
    {review.changes.length > 0 ? <ul>
      {review.changes.map(change => <li key={change.id}>
        {change.kind === 'unavailable' ? <>{nameById(change.id)}: no longer available</> :
          change.kind === 'choices' ? <>{change.name}: choices changed. Edit them in your cart, or accept to remove this line.</> :
          change.kind === 'deal' ? <>{change.name}: the deal contents changed. Accept to remove this line, then review the new deal on the menu.</> :
          <>{change.name}: {formatReviewTotal(change.beforeCents)} → {formatReviewTotal(change.afterCents)} each</>}
      </li>)}
    </ul> : <p>A newer menu was published. The selected options still fit and the total hasn’t changed.</p>}
    <dl className="cart-review-totals">
      <div><dt>Previous total (AUD)</dt><dd>{formatReviewTotal(previous)}</dd></div>
      <div><dt>Updated total (AUD)</dt><dd>{formatReviewTotal(review.totalCents)}</dd></div>
    </dl>
    <button className="cart-primary" type="button" onClick={accept}>Accept updated cart</button>{' '}
    <button type="button" onClick={cancel}>Back to cart</button>
  </section>;
}
