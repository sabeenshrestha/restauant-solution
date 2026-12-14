'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Provider, useDispatch, useSelector } from 'react-redux';
import { MenuDisplay } from '../../menu-display';
import { guestCartActions as actions, makeGuestCartStore, maxCartQuantity, readCart, type GuestCartStore } from '../../../state/guest-cart';
import type { PublicMenu } from '../../../state/menu-types';

type Table = { venueName: string; floorName: string; tableLabel: string };
type Props = { scope: string; menu: PublicMenu; table: Table };
const money = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

function monitorConnection(notify: () => void) {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
}

function Cart({ menu, table, canSave }: Omit<Props, 'scope'> & { canSave: boolean }) {
  const { ready, lines } = useSelector((state: ReturnType<GuestCartStore['getState']>) => state);
  const dispatch = useDispatch<GuestCartStore['dispatch']>();
  const online = useSyncExternalStore(monitorConnection, () => navigator.onLine, () => true);
  const visibleItems = new Map(menu.items.map(item => [item.id, item]));
  const count = lines.reduce((n, line) => n + line.quantity, 0);
  const cents = lines.reduce((n, line) => n + (visibleItems.get(line.id)?.priceCents ?? 0) * line.quantity, 0);
  const unavailable = lines.some(line => !visibleItems.has(line.id));

  return <div className="guest-cart">
    <p className="guest-cart-link"><a href="#your-cart">View cart ({count})</a></p>
    <MenuDisplay menu={menu} addItem={ready ? id => dispatch(actions.increment(id)) : undefined} />
    <section className="guest-cart-panel" id="your-cart" aria-labelledby="guest-cart-title">
      <h2 id="guest-cart-title">Your cart</h2>
      <p>{table.venueName} · {table.floorName} · {table.tableLabel}</p>
      {!online && <p role="status">You’re offline. No order will be sent.</p>}
      {!canSave && <p role="status">This browser can’t save your cart. Keep this page open to retain it.</p>}
      {count === 0 ? <p>Your cart is empty. Add a dish from the menu above.</p> : <ul>
        {lines.map(line => {
          const item = visibleItems.get(line.id);
          if (!item) return <li key={line.id}>
            <span>An item in your cart is no longer on the current menu ({line.quantity}).</span>
            <button type="button" onClick={() => dispatch(actions.remove(line.id))}>Remove unavailable item</button>
          </li>;
          return <li key={line.id}>
            <div><strong>{item.name}</strong><span>{money.format(item.priceCents * line.quantity / 100)}</span></div>
            <div className="guest-cart-quantity">
              <button type="button" aria-label={`Decrease ${item.name} quantity`} onClick={() => dispatch(actions.decrement(line.id))}>−</button>
              <span>Qty {line.quantity}</span>
              <button type="button" aria-label={`Increase ${item.name} quantity`} disabled={line.quantity >= maxCartQuantity} onClick={() => dispatch(actions.increment(line.id))}>+</button>
            </div>
          </li>;
        })}
      </ul>}
      <p aria-live="polite"><strong>{unavailable ? 'Available items subtotal' : 'Cart total'} (AUD):</strong> {money.format(cents / 100)}</p>
      <p>Cart only. Ordering and payment aren’t available yet.</p>
    </section>
  </div>;
}

export function GuestCart({ scope, menu, table }: Props) {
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
    <Cart menu={menu} table={table} canSave={canSave} />
  </Provider>;
}
