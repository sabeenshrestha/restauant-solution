'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Provider, useDispatch, useSelector } from 'react-redux';
import { MenuDisplay } from '../../menu-display';
import { guestCartActions as actions, makeGuestCartStore, cartLineDisplay, keyOfLine, maxCartLines, maxCartNote, maxCartQuantity, readCart, type CartLine, type GuestCartStore } from '../../../state/guest-cart';
import { CartReviewPanel, formatReviewTotal, type ReviewResponse, type ServiceBlock } from './cart-review-panel';
import { priceChoices } from '../../../state/menu-choices.mjs';
import { TableHelp } from './table-help';
import { DishChoices } from './dish-choices';
import { type GuestService, type NextService, type PublicMenu, menuDays } from '../../../state/menu-types';

type Table = { venueName: string; floorName: string; tableLabel: string };
type Ordering = GuestService | 'table_unavailable';
type Props = { scope: string; menu: PublicMenu; table: Table; ordering: GuestService;
  nextService?: NextService; helpUrl?: string; reviewUrl?: string; statusUrl?: string; checkoutUrl?: string; dispatchPreview?: boolean };
const statusInterval = 30_000;
const hour = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function readNextService(value: unknown): NextService | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const row = value as Partial<NextService>;
  if (row.day && menuDays.includes(row.day) && typeof row.opensAt === 'string' && hour.test(row.opensAt) &&
      typeof row.closesAt === 'string' && hour.test(row.closesAt) && typeof row.timeZone === 'string') {
    return { day: row.day, opensAt: row.opensAt, closesAt: row.closesAt, timeZone: row.timeZone };
  }
  return undefined;
}
function describeSelection(item: PublicMenu['items'][number], labels: string[]) {
  const components = item.deal?.components.map(component => `${component.quantity} × ${component.name}`) ?? [];
  return [...new Set([...labels, ...components])].join(' · ');
}
const money = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const serviceLabels: Record<Ordering, string> = {
  open: 'Active table', paused: 'Ordering paused', outside_hours: 'Outside service hours', hours_unavailable: 'Service hours unavailable', table_unavailable: 'Table code unavailable',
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

function Cart({ scope, checkoutUrl, dispatchPreview, menu: initialMenu, table, ordering, nextService, helpUrl, reviewUrl, statusUrl, canSave }: Props & { canSave: boolean }) {
  const [customising, setCustomising] = useState<{ itemId: string; line?: CartLine }>();
  const opener = useRef<HTMLElement>(null);
  const [menu, setMenu] = useState(initialMenu);
  const [review, setReview] = useState<{ key: string; response: ReviewResponse }>();
  const [draftNotice, setDraftNotice] = useState<string>();
  const [existingCheckout, setExistingCheckout] = useState<{ href: string; cartKey: string }>();
  const [checking, setChecking] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const activeCheck = useRef<AbortController>(null);
  const [serviceBlock, setServiceBlock] = useState<ServiceBlock>();
  const [serviceInfo, setServiceInfo] = useState<{ ordering: Ordering; nextService?: NextService }>({ ordering, nextService });
  const [dealsOnly, setDealsOnly] = useState(false);
  const [refreshStatus, setRefreshStatus] = useState(0);
  const [statusNotice, setStatusNotice] = useState<string>();
  const reviewEpoch = useRef(0);
  const cartHeading = useRef<HTMLHeadingElement>(null);
  const restoreCartFocus = useRef(false);
  const invalidateReview = useRef(() => {
    reviewEpoch.current++;
    activeCheck.current?.abort();
    activeCheck.current = null;
    setChecking(false);
    setReview(undefined);
  }).current;
  useEffect(() => {
    if (!statusUrl) return;
    let pending: AbortController | undefined;
    async function poll(force = false) {
      if (pending || (!force && !navigator.onLine) || document.visibilityState === 'hidden' || !statusUrl) return;
      const controller = new AbortController();
      pending = controller;
      const epoch = reviewEpoch.current;
      try {
        const response = await fetch(statusUrl, { cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal });
        const data = await response.json();
        if (controller.signal.aborted || epoch !== reviewEpoch.current) return;
        if (response.status === 404 && data.code === 'table_unavailable') {
          invalidateReview();
          setServiceInfo({ ordering: 'table_unavailable' });
        } else if (response.ok && ['open', 'paused', 'outside_hours', 'hours_unavailable'].includes(data.ordering)) {
          if (data.ordering !== 'open') invalidateReview();
          setServiceInfo({ ordering: data.ordering, nextService: readNextService(data.nextService) });
        } else {
          setStatusNotice(navigator.onLine ? 'Couldn’t refresh service status. Try again or ask staff.'
            : 'Still offline. Your draft hasn’t been sent.');
          return;
        }
        setStatusNotice(undefined);
        setServiceBlock(undefined);
      } catch {
        if (!controller.signal.aborted) setStatusNotice(navigator.onLine ? 'Couldn’t refresh service status. Try again or ask staff.'
            : 'Still offline. Your draft hasn’t been sent.');
      } finally {
        pending = undefined;
      }
    }
    const checkStatus = () => { void poll(); };
    const timer = window.setInterval(checkStatus, statusInterval);
    document.addEventListener('visibilitychange', checkStatus);
    window.addEventListener('focus', checkStatus);
    window.addEventListener('online', checkStatus);
    if (refreshStatus) void poll(true);
    return () => {
      pending?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', checkStatus);
      window.removeEventListener('focus', checkStatus);
      window.removeEventListener('online', checkStatus);
    };
  }, [statusUrl, refreshStatus, invalidateReview]);
  useEffect(() => {
    const onNavigation = () => {
      if (location.hash !== '#order') {
        invalidateReview();
        setDraftNotice(undefined);
      }
    };
    window.addEventListener('offline', invalidateReview);
    window.addEventListener('hashchange', onNavigation);
    return () => {
      window.removeEventListener('offline', invalidateReview);
      window.removeEventListener('hashchange', onNavigation);
      activeCheck.current?.abort();
    };
  }, [invalidateReview]);
  const ready = useSelector((state: ReturnType<GuestCartStore['getState']>) => state.ready);
  const lines = useSelector((state: ReturnType<GuestCartStore['getState']>) => state.lines);
  const dispatch = useDispatch<GuestCartStore['dispatch']>();
  const online = useSyncExternalStore(monitorConnection, () => navigator.onLine, () => true);
  const hash = useSyncExternalStore(monitorView, () => location.hash, () => '');
  const isOrder = hash === '#order';
  const isStatus = hash === '#status';
  const tableHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (isOrder || isStatus) {
      tableHeading.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
  }, [isOrder, isStatus]);

  const visibleItems = new Map(menu.items.map(item => [item.id, item]));
  const count = lines.reduce((n, line) => n + line.quantity, 0);
  const pricedLines = new Map(lines.map(line => {
    const item = visibleItems.get(line.id);
    return [keyOfLine(line), item && item.dealKey === line.dealKey ? priceChoices(item, line.optionIds) : null];
  }));
  const quotedPrices = new Map(lines.map(line => {
    const current = pricedLines.get(keyOfLine(line));
    return [keyOfLine(line), current ? line.quotedUnitCents ?? current.unitPriceCents : 0];
  }));
  const cents = lines.reduce((sum, line) => sum + (quotedPrices.get(keyOfLine(line)) ?? 0) * line.quantity, 0);
  const quotedRevision = lines.reduce((revision, line) => Math.min(revision, line.quotedRevision ?? menu.revision), menu.revision);
  const unavailable = lines.some(line => !pricedLines.get(keyOfLine(line)));
  const service = serviceBlock ?? serviceInfo.ordering;
  const next = service === 'outside_hours' ? serviceInfo.nextService : undefined;
  const canFilterDeals = [...menu.items, ...(menu.unavailableItems ?? [])].some(item => item.deal);
  const onlyDeals = canFilterDeals && dealsOnly;
  const dealItems = onlyDeals ? menu.items.filter(item => item.deal) : menu.items;
  const unavailableDeals = onlyDeals ? (menu.unavailableItems ?? []).filter(item => item.deal) : menu.unavailableItems;
  const dealCategories = new Set([...dealItems, ...(unavailableDeals ?? [])].map(item => item.categoryId));
  const shownMenu = { ...menu, items: dealItems, unavailableItems: unavailableDeals,
    categories: onlyDeals ? menu.categories.filter(category => dealCategories.has(category.id)) : menu.categories };
  const readOnly = service !== 'open';
  const reviewUnit = (line: CartLine) => line.quotedUnitCents ?? pricedLines.get(keyOfLine(line))?.unitPriceCents;
  const previousTotal = lines.every(line => reviewUnit(line) !== undefined)
    ? lines.reduce((sum, line) => sum + (reviewUnit(line) ?? 0) * line.quantity, 0) : null;
  const request = { revision: quotedRevision, totalCents: lines.reduce((sum, line) => sum + (reviewUnit(line) ?? 0) * line.quantity, 0), lines: lines.map(line => ({
    id: line.id, quantity: line.quantity, unitPriceCents: reviewUnit(line) ?? 0,
    ...(line.optionIds?.length ? { optionIds: line.optionIds } : {}), ...(line.dealKey ? { dealKey: line.dealKey } : {}),
  })) };
  const reviewKey = JSON.stringify(request);
  const result = online && !readOnly && review?.key === reviewKey ? review.response : undefined;

  useEffect(() => {
    if (restoreCartFocus.current && result?.kind !== 'changed') {
      restoreCartFocus.current = false;
      cartHeading.current?.focus();
    }
  }, [result]);
  function closeReview(message?: string) {
    restoreCartFocus.current = true;
    setReview(undefined);
    setDraftNotice(message);
  }

  async function checkCart() {
    if (!reviewUrl || !online || readOnly || activeCheck.current || !count) return;
    const controller = new AbortController();
    activeCheck.current = controller;
    setChecking(true);
    setDraftNotice(undefined);
    setReview(undefined);
    try {
      const res = await fetch(reviewUrl, { method: 'POST', body: reviewKey, cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, referrerPolicy: 'no-referrer', signal: controller.signal });
      const reply = await res.json();
      if (controller.signal.aborted) return;
      const parsed: ReviewResponse = (
        res.ok && reply.kind === 'ready' || res.status === 409 && ['changed', 'blocked'].includes(reply.kind)
      ) ? reply : { kind: 'error', message: typeof reply.message === 'string' ? reply.message : 'Try checking the cart again.' };
      if (parsed.kind === 'blocked') {
        reviewEpoch.current++;
        setServiceBlock(parsed.reason);
      }
      setReview({ key: reviewKey, response: parsed });
    } catch {
      if (!controller.signal.aborted) setReview({ key: reviewKey, response: { kind: 'error', message: 'Couldn’t check the cart. Your draft hasn’t changed.' } });
    } finally {
      if (activeCheck.current === controller) {
        activeCheck.current = null;
        setChecking(false);
      }
    }
  }
  async function preparePayment() {
    if (!checkoutUrl || !online || readOnly || preparing || result?.kind !== 'ready') return;
    setPreparing(true);
    setDraftNotice(undefined);
    setExistingCheckout(undefined);
    try {
      // Keep the same bill key when only a note changes. Never start a second payment for that edit.
      const checkoutCart = dispatchPreview ? { ...request, lines: request.lines.map((line, index) => {
        const note = lines[index]?.note?.trim();
        return note ? { ...line, note } : line;
      }) } : request;
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(reviewKey));
      const hash = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
      const storage = `s13:${scope}:${hash}`;
      const key = await navigator.locks.request(storage, () => {
        const existing = localStorage.getItem(storage);
        if (existing && /^[a-f0-9]{64}$/.test(existing)) return existing;
        const fresh = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
        localStorage.setItem(storage, fresh);
        return fresh;
      });
      const candidate = new URLSearchParams(window.location.search).get('round');
      const round = candidate && /^[a-f0-9]{32}$/.test(candidate) ? candidate : undefined;
      const prepare = () => fetch(checkoutUrl, { method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'prepare', key, cart: checkoutCart, round }) });
      const { response, payload } = await navigator.locks.request(storage, async () => {
        let response = await prepare();
        let payload = await response.json();
        if (response.status === 428 && payload.kind === 'device_required') {
          response = await prepare();
          payload = await response.json();
        }
        return { response, payload };
      });
      const originalPath = `${window.location.pathname}/pay?attempt=${key}`;
      if ((response.ok && payload.kind === 'prepared' && payload.path === originalPath) ||
        (response.status === 409 && payload.kind === 'mismatch')) {
        const destination = new URL(originalPath, window.location.origin);
        if (round) destination.searchParams.set('round', round);
        const href = destination.pathname + destination.search;
        if (response.status === 409) {
          setDraftNotice('This draft does not match the prepared bill. Reopen the original bill to check its payment status.');
          setExistingCheckout({ href, cartKey: reviewKey });
        } else window.location.assign(href);
      } else if (response.status === 409 && ['changed', 'blocked'].includes(payload.kind)) {
        if (payload.kind === 'blocked') setServiceBlock(payload.reason);
        setReview({ key: reviewKey, response: payload });
      } else if (response.status === 429) {
        setDraftNotice('Checkout is busy. Your cart is unchanged. Please wait five minutes and try again.');
      } else {
        setDraftNotice('Couldn’t prepare checkout. Your cart is unchanged. Try again from this device.');
      }
    } catch {
      setDraftNotice('Couldn’t prepare checkout. Your cart is unchanged. Try again from this device.');
    } finally {
      setPreparing(false);
    }
  }
  function openChoices(itemId: string, line?: CartLine) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setCustomising({ itemId, line });
  }
  function closeChoices() {
    setCustomising(undefined);
    requestAnimationFrame(() => {
      if (opener.current?.isConnected) opener.current.focus();
      else tableHeading.current?.focus();
    });
  }
  function saveChoices(line: CartLine) {
    const previous = customising?.line ? keyOfLine(customising.line) : undefined;
    const next = keyOfLine(line);
    const same = lines.find(entry => keyOfLine(entry) === next && next !== previous);
    const item = visibleItems.get(line.id);
    const price = item && priceChoices(item, line.optionIds);
    if (!item || !price) return 'This selection can’t be priced. Return to the menu and try again.';
    if (same && same.dealKey !== line.dealKey) return 'This deal changed. Open your cart and review the saved deal before adding another.';
    if (same?.quotedUnitCents !== undefined && same.quotedUnitCents !== price.unitPriceCents) return 'The price of the line already in your cart changed. Check your cart before adding another.';
    if (same && (same.note ?? '') !== (line.note ?? '')) return 'This choice is already in your cart with a different note. Change that line’s note or select different options.';
    if (same && same.quantity + line.quantity > maxCartQuantity) return 'This choice would exceed 99 items. Reduce the quantity.';
    if (!same && !previous && lines.length >= maxCartLines) return 'Your cart is full. Remove a line before adding another dish.';
    dispatch(actions.saveChoices({ previous, line: { ...line, ...cartLineDisplay(item.name, describeSelection(item, price.labels)),
      quotedUnitCents: price.unitPriceCents, quotedRevision: menu.revision } }));
    setReview(undefined);
    closeChoices();
    return undefined;
  }
  const add = ready && !readOnly ? (id: string) => {
    const item = visibleItems.get(id);
    if (item?.deal || item?.choices?.length) openChoices(id);
    else if (item) dispatch(actions.addPlainItem({ id, ...cartLineDisplay(item.name), quotedUnitCents: item.priceCents, quotedRevision: menu.revision }));
  } : undefined;
  const selectedItem = customising && visibleItems.get(customising.itemId);

  return <div className="guest-cart" id={isStatus ? 'status' : isOrder ? 'order' : 'menu'}>
    <header className="cart-table">
      <h1 ref={tableHeading} tabIndex={-1}>{table.venueName} <span aria-hidden="true">·</span> {table.tableLabel}</h1>
      <div className="cart-table-heading">
        <span className="cart-table-floor">{table.floorName}</span>
        <span className="cart-badge" data-notice={!online || readOnly}>{online ? serviceLabels[service] : 'Offline'}</span>
      </div>
    </header>
    {!online && <section className="cart-notice" aria-label="Offline cart">
      <p role="status">Connection lost. {canSave ? 'Your cart is saved on this device.' : 'Keep this page open to retain your cart.'} No order will be sent.</p>
      <button type="button" onClick={() => statusUrl ? setRefreshStatus(value => value + 1)
        : setStatusNotice('Still offline. Your draft hasn’t been sent.')}>Retry connection</button>
    </section>}
    {readOnly && <section className="cart-notice" aria-label="Ordering status">
      <p role="status"><strong>{serviceLabels[service]}.</strong> {service === 'table_unavailable'
        ? 'Scan the current QR code at your table. This draft has not been sent.'
        : 'You can browse the menu and review your existing cart.'}</p>
      {next && <p>Next scheduled service: {next.day} {next.opensAt}–{next.closesAt}{next.closesAt < next.opensAt ? ' (ends next day)' : ''} · {next.timeZone}</p>}
      {service !== 'table_unavailable' && <button type="button" disabled={!online}
        onClick={() => statusUrl ? setRefreshStatus(value => value + 1) : window.location.reload()}>Refresh service status</button>}
    </section>}
    {statusNotice && <p className="cart-notice" role="status">{statusNotice}</p>}
    {!canSave && <p className="cart-notice" role="status">This browser can’t save your cart. Keep this page open to retain it.</p>}
    {!isOrder && !isStatus && !customising && service !== 'table_unavailable' && (helpUrl
      ? <TableHelp url={helpUrl} destination={`${table.floorName} · ${table.tableLabel}`} online={online} expanded={hash === '#table-help'} />
      : <details className="s09-table-help" id="table-help" open={hash === '#table-help' || undefined}>
      <summary>Need table help?</summary>
      <p>Ask a staff member in person and mention {table.floorName} · {table.tableLabel}. This page does not send a notification.</p>
    </details>)}
    {isStatus ? <section className="rs-guest-card cart-draft-status" aria-labelledby="draft-status-title">
      <h2 id="draft-status-title">No order sent</h2>
      <p>{count ? (canSave ? 'Your cart is a draft saved on this device.' : 'Keep this page open to retain your draft.')
        : 'There are no items in your draft cart.'}</p>
      <p>Checking the cart does not place an order or charge you.</p>
      <a className="cart-primary" href={count ? '#order' : '#menu'}>{count ? 'Return to your cart' : 'Browse menu'}</a>
    </section> : selectedItem && customising && service !== 'table_unavailable' ? <DishChoices key={customising.line ? keyOfLine(customising.line) : customising.itemId}
      item={selectedItem} existing={customising.line} disabled={readOnly} save={saveChoices} cancel={closeChoices} />
    : isOrder ? <section className="cart-order" aria-labelledby="guest-cart-title">
      <div className="cart-section-heading">
        <h2 id="guest-cart-title" ref={cartHeading} tabIndex={-1}>{readOnly && count > 0 ? 'Preserved cart' : 'Your order'}</h2>
        <span className="cart-badge">{count} {count === 1 ? 'item' : 'items'}</span>
      </div>
      {draftNotice && <p className="cart-notice" role="status">{draftNotice}</p>}
      {existingCheckout?.cartKey === reviewKey && <a href={existingCheckout.href}>Reopen original bill</a>}
      {result?.kind === 'changed' ? <CartReviewPanel key={reviewKey} review={result} previous={previousTotal}
        lines={lines.map(line => {
          const key = keyOfLine(line);
          const item = visibleItems.get(line.id) ?? menu.unavailableItems?.find(row => row.id === line.id);
          const price = pricedLines.get(key);
          return { key, name: line.displayName ?? item?.name ?? 'Saved item', quantity: line.quantity, unitCents: reviewUnit(line),
            details: line.displayDetails ?? (item && price ? describeSelection(item, price.labels) : undefined) };
        })}
        cancel={() => closeReview()}
        remove={key => {
          dispatch(actions.remove(key));
          closeReview('Item removed. Check the remaining cart when you’re ready.');
        }}
        accept={() => {
          setMenu(result.menu);
          const atCurrentPrice = new Map(result.menu.items.map(item => [item.id, item]));
          const removed = new Set(result.changes.filter(change => change.kind !== 'price').map(change => change.id));
          dispatch(actions.load(lines.flatMap(line => {
            const item = atCurrentPrice.get(line.id);
            const price = item && item.dealKey === line.dealKey ? priceChoices(item, line.optionIds) : null;
            return item && price && !removed.has(keyOfLine(line))
              ? [{ ...line, ...cartLineDisplay(item.name, describeSelection(item, price.labels)),
                quotedUnitCents: price.unitPriceCents, quotedRevision: result.menu.revision }] : [];
          })));
          closeReview('Draft updated. No order was placed.');
        }} /> : !ready ? <p role="status">Loading your saved cart…</p> : count === 0 ? <div className="rs-guest-card cart-empty">
        <span className="cart-empty-icon" aria-hidden="true">▤</span>
        <h3>Your cart is empty</h3>
        <p>Browse the menu for {table.venueName} and add a dish to start an order for {table.tableLabel}.</p>
        <a className="cart-primary" href="#menu">Return to menu</a>
      </div> : <>
        <ul className="cart-lines">
          {lines.map(line => {
            const item = visibleItems.get(line.id);
            const key = keyOfLine(line);
            const priced = pricedLines.get(key);
            if (!item) return <li className="rs-guest-card" key={key}>
              <p>{line.displayName ?? menu.unavailableItems?.find(row => row.id === line.id)?.name ?? 'An item in your cart'} is no longer available ({line.quantity}).</p>
              {!readOnly && <button type="button" onClick={() => dispatch(actions.remove(key))}>Remove unavailable item</button>}
            </li>;
            if (!priced) return <li className="rs-guest-card" key={key}>
              <strong>{item.name} · Qty {line.quantity}</strong>
              <p className="cart-notice">{item.dealKey !== line.dealKey ? 'This deal has changed. Review the latest details before saving it again.' : 'These choices need updating.'}</p>
              {!readOnly && <><button type="button" onClick={() => openChoices(item.id, line)}>{item.deal ? 'Review deal' : 'Edit choices'}</button>{' '}
                <button type="button" onClick={() => dispatch(actions.remove(key))}>Remove line</button></>}
            </li>;
            const quoted = quotedPrices.get(key) ?? 0;
            return <li className="rs-guest-card" key={key}>
              <div className="cart-item-heading">
                {item.photoUrl && (
                  // biome-ignore lint/performance/noImgElement: Use the public menu photo without sending the table link.
                  <img src={item.photoUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
                )}
                <div className="cart-section-heading"><strong>{item.name}</strong><strong>{money.format(quoted * line.quantity / 100)}</strong></div>
              </div>
              <p className="cart-secondary">{money.format(quoted / 100)} each</p>
              {quoted !== priced.unitPriceCents && <p className="cart-notice">Menu price changed. Check your cart to review the new price.</p>}
              {item.deal && <p className="cart-secondary">{item.deal.components.map(component =>
                `${component.quantity} × ${component.name}`).join(' · ')}</p>}
              {priced.labels.length > 0 && <ul className="cart-modifiers" aria-label="Selected options">
                {[...new Set(priced.labels)].map(label => <li key={label}>{label}</li>)}
              </ul>}
              {!readOnly && (item.deal || item.choices?.length) ? <button type="button" onClick={() => openChoices(item.id, line)}>{item.deal ? 'View deal details' : 'Edit choices'}</button> : null}
              {readOnly ? <>
                {line.note && <p className="cart-line-note">Note: {line.note}</p>}
                <p>Qty {line.quantity}</p>
              </> : <>
                {line.note && <p className="cart-line-note">Note: {line.note}</p>}
                <details className="cart-notes">
                  <summary>{line.note ? 'Edit note' : 'Add note'}</summary>
                  <label>Note for {item.name}
                    <textarea maxLength={maxCartNote} rows={2} value={line.note ?? ''} placeholder="Optional dish note"
                      onChange={event => dispatch(actions.setNote({ id: key, note: event.target.value }))} />
                  </label>
                  <small>{dispatchPreview ? 'Sent to the kitchen after payment. Don’t include personal details.' : 'Saved on this device only. Don’t include personal details.'}</small>
                </details>
                <div className="cart-quantity">
                  <span>Quantity</span>
                  <button type="button" aria-label={`Decrease ${item.name} quantity`} onClick={() => dispatch(actions.decrement(key))}>−</button>
                  <span>Qty {line.quantity}</span>
                  <button type="button" className="cart-increment" aria-label={`Increase ${item.name} quantity`} disabled={line.quantity >= maxCartQuantity}
                    onClick={() => dispatch(actions.increment(key))}>+</button>
                </div>
                <button className="cart-remove" type="button" aria-label={`Remove ${item.name}`}
                  onClick={() => dispatch(actions.remove(key))}>Remove</button>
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
        {reviewUrl && <button className="cart-primary cart-checkout" type="button"
          disabled={checking || !online || readOnly} onClick={() => void checkCart()}>
          {checking ? 'Checking cart…' : 'Check cart'}
        </button>}
        {result?.kind === 'ready' && <p className="cart-notice" role="status">
          Cart verified at {formatReviewTotal(result.totalCents)}. No order was placed.
        </p>}
        {result?.kind === 'error' && <p className="cart-notice" role="alert">{result.message}</p>}
        {(!online || readOnly || !reviewUrl || result?.kind === 'ready') && <button className="cart-primary cart-checkout" type="button"
          disabled={!checkoutUrl || !online || readOnly || result?.kind !== 'ready' || preparing} onClick={() => void preparePayment()} aria-describedby="cart-checkout-hint">{preparing ? 'Preparing checkout…' : 'Continue to payment'}{!online ? ' (Offline)' : ''} · {money.format(cents / 100)}</button>}
        <p className="cart-secondary cart-checkout-hint" id="cart-checkout-hint">{checkoutUrl ? (dispatchPreview ? 'Stripe test mode only. A successful test payment sends a test kitchen order.' : 'Stripe test mode only. No real charge or kitchen order.') : 'Ordering and payment aren’t available yet.'}</p>
        <p className="cart-continue"><a href="#menu">{readOnly ? 'Browse menu (read-only)' : 'Add more items'}</a></p>
      </>}
    </section> : service === 'table_unavailable' ? null : <>
      {canFilterDeals && <fieldset className="rs-category-links s09-menu-filters">
        <legend>Menu filters</legend>
        <button type="button" aria-pressed={!onlyDeals} onClick={() => setDealsOnly(false)}>All</button>
        <button type="button" aria-pressed={onlyDeals} onClick={() => setDealsOnly(true)}>Deals</button>
      </fieldset>}
      <MenuDisplay menu={shownMenu} addItem={add} readOnlyLabel={readOnly ? (service === 'paused' ? 'Ordering paused' : 'Ordering closed') : undefined} />
    </>}
    <nav aria-label="Guest navigation" className="cart-navigation">
      {/* biome-ignore lint/a11y/useValidAnchor: This link navigates to the menu hash and dismisses the intervening panel. */}
      <a href="#menu" onClick={() => setCustomising(undefined)} aria-current={!isOrder && !isStatus ? 'page' : undefined}>Menu</a>
      {/* biome-ignore lint/a11y/useValidAnchor: This link navigates to the order hash and dismisses the intervening panel. */}
      <a href="#order" onClick={() => setCustomising(undefined)} aria-current={isOrder ? 'page' : undefined}>Order <span className="cart-count">{count}</span></a>
      {/* biome-ignore lint/a11y/useValidAnchor: Hash navigation selects this local draft status view. */}
      <a href="#status" onClick={() => setCustomising(undefined)} aria-current={isStatus ? 'page' : undefined}>Status</a>
    </nav>
  </div>;
}

export function GuestCart({ scope, ...props }: Props) {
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
    <Cart scope={scope} {...props} canSave={canSave} />
  </Provider>;
}
