'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Provider, useDispatch, useSelector } from 'react-redux';
import { MenuDisplay } from '../../menu-display';
import { RestaurantBrand } from '../../restaurant-brand';
import { guestCartActions as actions, makeGuestCartStore, maxCartNote, maxCartQuantity, readCart, type GuestCartStore } from '../../../state/guest-cart';
import { CartReviewPanel, formatReviewTotal, type ReviewResponse, type ServiceBlock } from './cart-review-panel';
import type { PublicMenu } from '../../../state/menu-types';

type Table = { venueName: string; floorName: string; tableLabel: string };
type Ordering = 'open' | 'paused' | 'outside_hours' | 'hours_unavailable';
type Props = { scope: string; menu: PublicMenu; table: Table; ordering: Ordering; reviewUrl?: string };
const money = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const serviceLabels: Record<Ordering, string> = {
  open: 'Active table', paused: 'Ordering paused', outside_hours: 'Outside service hours', hours_unavailable: 'Service hours unavailable',
};

function monitorConnection(notify: () => void) {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
}
function monitorView(notify: () => void) {
  window.addEventListener('hashchange', notify);
  return () => window.removeEventListener('hashchange', notify);
}

function Cart({ menu: initialMenu, table, ordering, reviewUrl, canSave }: Omit<Props, 'scope'> & { canSave: boolean }) {
  const [menu, setMenu] = useState(initialMenu);
  const [review, setReview] = useState<{ key: string; response: ReviewResponse }>();
  const [checking, setChecking] = useState(false);
  const activeCheck = useRef<AbortController>(null);
  const [serviceBlock, setServiceBlock] = useState<ServiceBlock>();
  useEffect(() => () => activeCheck.current?.abort(), []);
  const { ready, lines } = useSelector((state: ReturnType<GuestCartStore['getState']>) => state);
  const dispatch = useDispatch<GuestCartStore['dispatch']>();
  const online = useSyncExternalStore(monitorConnection, () => navigator.onLine, () => true);
  const isOrder = useSyncExternalStore(monitorView, () => location.hash === '#order', () => false);
  const tableHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (isOrder) {
      tableHeading.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }, [isOrder]);

  const visibleItems = new Map(menu.items.map(item => [item.id, item]));
  const count = lines.reduce((n, line) => n + line.quantity, 0);
  const cents = lines.reduce((n, line) => n + (visibleItems.get(line.id)?.priceCents ?? 0) * line.quantity, 0);
  const unavailable = lines.some(line => !visibleItems.has(line.id));
  const service = serviceBlock ?? ordering;
  const readOnly = service !== 'open';
  const request = { revision: menu.revision, totalCents: cents, lines: lines.map(line => ({
    id: line.id, quantity: line.quantity, unitPriceCents: visibleItems.get(line.id)?.priceCents ?? 0,
  })) };
  const reviewKey = JSON.stringify(request);
  const result = review?.key === reviewKey ? review.response : undefined;

  async function checkCart() {
    if (!reviewUrl || !online || readOnly || activeCheck.current || !count) return;
    const controller = new AbortController();
    activeCheck.current = controller;
    setChecking(true);
    setReview(undefined);
    try {
      const res = await fetch(reviewUrl, { method: 'POST', body: reviewKey, cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, referrerPolicy: 'no-referrer', signal: controller.signal });
      const reply = await res.json();
      if (controller.signal.aborted) return;
      const parsed: ReviewResponse = (
        res.ok && reply.kind === 'ready' || res.status === 409 && ['changed', 'blocked'].includes(reply.kind)
      ) ? reply : { kind: 'error', message: typeof reply.message === 'string' ? reply.message : 'Try checking the cart again.' };
      if (parsed.kind === 'blocked') setServiceBlock(parsed.reason);
      setReview({ key: reviewKey, response: parsed });
    } catch {
      if (!controller.signal.aborted) setReview({ key: reviewKey, response: { kind: 'error', message: 'Couldn’t check the cart. Your draft hasn’t changed.' } });
    } finally {
      activeCheck.current = null;
      if (!controller.signal.aborted) setChecking(false);
    }
  }
  const add = ready && !readOnly ? (id: string) => dispatch(actions.increment(id)) : undefined;

  return <div className="guest-cart" id={isOrder ? 'order' : 'menu'}>
    <RestaurantBrand context={isOrder ? 'Your order' : 'Table menu'} />
    <header className="rs-guest-card cart-table">
      <div className="cart-table-heading">
        <p className="rs-eyebrow">{isOrder ? 'Confirmed seating' : table.venueName}</p>
        <span className="cart-badge" data-notice={!online || readOnly}>{online ? serviceLabels[service] : 'Offline'}</span>
      </div>
      <h1 ref={tableHeading} tabIndex={-1}>{isOrder ? table.venueName : table.tableLabel}</h1>
      <p>{isOrder ? `${table.floorName} · ${table.tableLabel}` : table.floorName}</p>
    </header>
    {!online && <p className="cart-notice" role="status">Connection lost. {canSave ? 'Your cart is saved on this device.' : 'Keep this page open to retain your cart.'} No order will be sent.</p>}
    {readOnly && <p className="cart-notice" role="status">{serviceLabels[service]}. You can browse the menu and review your existing cart. <button type="button" disabled={!online} onClick={() => window.location.reload()}>Refresh service status</button></p>}
    {!canSave && <p className="cart-notice" role="status">This browser can’t save your cart. Keep this page open to retain it.</p>}
    {isOrder ? <section className="cart-order" aria-labelledby="guest-cart-title">
      <div className="cart-section-heading">
        <h2 id="guest-cart-title">{readOnly && count > 0 ? 'Preserved cart' : 'Your order'}</h2>
        <span className="cart-badge">{count} {count === 1 ? 'item' : 'items'}</span>
      </div>
      {!ready ? <p role="status">Loading your saved cart…</p> : count === 0 ? <div className="rs-guest-card cart-empty">
        <span className="cart-empty-icon" aria-hidden="true">▤</span>
        <h3>Your cart is empty</h3>
        <p>Browse the menu for {table.venueName} and add a dish to start an order for {table.tableLabel}.</p>
        <a className="cart-primary" href="#menu">Return to menu</a>
      </div> : <>
        <ul className="cart-lines">
          {lines.map(line => {
            const item = visibleItems.get(line.id);
            if (!item) return <li className="rs-guest-card" key={line.id}>
              <p>An item in your cart is no longer on the current menu ({line.quantity}).</p>
              {!readOnly && <button type="button" onClick={() => dispatch(actions.remove(line.id))}>Remove unavailable item</button>}
            </li>;
            return <li className="rs-guest-card" key={line.id}>
              <div className="cart-section-heading"><strong>{item.name}</strong><strong>{money.format(item.priceCents * line.quantity / 100)}</strong></div>
              <p className="cart-secondary">{money.format(item.priceCents / 100)} each</p>
              {readOnly ? <>
                {line.note && <p className="cart-line-note">Note: {line.note}</p>}
                <p>Qty {line.quantity}</p>
              </> : <>
                {line.note && <p className="cart-line-note">Note: {line.note}</p>}
                <details className="cart-notes">
                  <summary>{line.note ? 'Edit note' : 'Add note'}</summary>
                  <label>Note for {item.name}
                    <textarea maxLength={maxCartNote} rows={2} value={line.note ?? ''} placeholder="Optional dish note"
                      onChange={event => dispatch(actions.setNote({ id: line.id, note: event.target.value }))} />
                  </label>
                  <small>Saved on this device only. Don’t include personal details.</small>
                </details>
                <div className="cart-quantity">
                  <span>Quantity</span>
                  <button type="button" aria-label={`Decrease ${item.name} quantity`} onClick={() => dispatch(actions.decrement(line.id))}>−</button>
                  <span>Qty {line.quantity}</span>
                  <button type="button" className="cart-increment" aria-label={`Increase ${item.name} quantity`} disabled={line.quantity >= maxCartQuantity}
                    onClick={() => dispatch(actions.increment(line.id))}>+</button>
                </div>
              </>}
            </li>;
          })}
        </ul>
        <div className="rs-guest-card cart-summary">
          <h3>Order summary</h3>
          <p className="cart-section-heading" aria-live="polite">
            <strong>{unavailable ? 'Available items subtotal' : 'Cart total'} (AUD):</strong> <strong>{money.format(cents / 100)}</strong>
          </p>
        </div>
        {result?.kind === 'changed' ? <CartReviewPanel review={result} previous={cents}
          nameById={id => visibleItems.get(id)?.name ?? 'A saved item'}
          cancel={() => setReview(undefined)} accept={() => {
            setMenu(result.menu);
            dispatch(actions.removeUnavailable(result.changes.filter(change => change.kind === 'unavailable').map(change => change.id)));
            setReview(undefined);
          }} /> : <>
          {reviewUrl && <button className="cart-primary cart-checkout" type="button"
            disabled={checking || !online || readOnly} onClick={() => void checkCart()}>
            {checking ? 'Checking cart…' : 'Check cart'}
          </button>}
          {result?.kind === 'ready' && <p className="cart-notice" role="status">
            Cart verified at {formatReviewTotal(result.totalCents)}. No order was placed.
          </p>}
          {result?.kind === 'error' && <p className="cart-notice" role="alert">{result.message}</p>}
          {(!reviewUrl || result?.kind === 'ready') && <button className="cart-primary cart-checkout" type="button"
            disabled aria-describedby="cart-checkout-hint">Continue to payment · {money.format(cents / 100)}</button>}
        </>}
        <p className="cart-secondary cart-checkout-hint" id="cart-checkout-hint">Ordering and payment aren’t available yet.</p>
        <p className="cart-continue"><a href="#menu">{readOnly ? 'Browse menu (read-only)' : 'Add more items'}</a></p>
      </>}
    </section> : <MenuDisplay menu={menu} addItem={add} />}
    <nav aria-label="Guest navigation" className="cart-navigation">
      <a href="#menu" aria-current={!isOrder ? 'page' : undefined}>Menu</a>
      <a href="#order" aria-current={isOrder ? 'page' : undefined}>Order <span className="cart-count">{count}</span></a>
    </nav>
  </div>;
}

export function GuestCart({ scope, menu, table, ordering, reviewUrl }: Props) {
  const [store] = useState(makeGuestCartStore);
  const [canSave, setCanSave] = useState(true);
  useEffect(() => {
    const key = `restaurant:guest-cart:v1:${scope}`;
    try {
      store.dispatch(actions.load(readCart(window.localStorage.getItem(key))));
    } catch {
      store.dispatch(actions.load([]));
      setCanSave(false);
    }

    const unsubscribe = store.subscribe(() => {
      try {
        const { lines } = store.getState();
        if (lines.length) window.localStorage.setItem(key, JSON.stringify(lines));
        else window.localStorage.removeItem(key);
      } catch {
        setCanSave(false);
      }
    });
    return unsubscribe;
  }, [scope, store]);

  return <Provider store={store}>
    <Cart menu={menu} table={table} ordering={ordering} reviewUrl={reviewUrl} canSave={canSave} />
  </Provider>;
}
