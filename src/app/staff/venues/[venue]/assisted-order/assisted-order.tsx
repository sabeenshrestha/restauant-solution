'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { cartLineKey, priceChoices } from '../../../../../state/menu-choices.mjs';
import './assisted-order.css';

type Choice = { id: string; name: string; priceCents: number; soldOut?: boolean };
type Item = { id: string; categoryId: string; name: string; priceCents: number; dealKey?: string;
  choices?: { id: string; name: string; kind: string; options: Choice[] }[] };
type Menu = { revision: number; categories: { id: string; name: string }[]; items: Item[] };
type Table = { tableId: string; tableLabel: string; floorName: string };
type Workspace = { venue: string; role: string; tables: Table[]; menu: Menu; ordering: string };
type Line = { item: Item; quantity: number; options: string[]; labels: string[]; unitPriceCents: number };
type Handoff = { url: string; qr: string; reference: string };
const money = (cents: number) => `A$${(cents / 100).toFixed(2)}`;
const lineId = (line: Line) => cartLineKey(line.item.id, line.options);
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), value => value.toString(16).padStart(2, '0')).join('');
const location = (table?: Table) => table ? `${table.floorName} ${table.tableLabel}` : 'Select a table';

function StepIcon({ type }: { type: 'table' | 'order' | 'qr' }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {type === 'table' ? <path d="M4 6h16l2 6H2l2-6Zm1 6-2 6m16-6 2 6M4 15h16" />
      : type === 'order' ? <path d="M6 3l2 2 2-2 2 2 2-2 2 2 2-2v17H6V3Zm3 5h6m-6 4h6m-6 4h6" />
        : <path d="M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM14 12h4v4h-4zM21 12v3m-9 4v2m4-2v2m4-3v3" />}
  </svg>;
}

function updatedLines(lines: Line[], menu: Menu) {
  const items = new Map(menu.items.map(item => [item.id, item]));
  return lines.flatMap(line => {
    const item = items.get(line.item.id);
    const priced = item && item.dealKey === line.item.dealKey && priceChoices(item, line.options);
    return item && priced ? [{ ...line, item, ...priced }] : [];
  });
}

export function AssistedOrder({ workspace, venueId, scope }: { workspace: Workspace; venueId: string; scope: string }) {
  const router = useRouter();
  const [menu, setMenu] = useState(workspace.menu);
  const [tableId, setTableId] = useState('');
  const [editingTable, setEditingTable] = useState(false);
  const tablePicker = useRef<HTMLSelectElement>(null);
  const changeTableButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (editingTable) tablePicker.current?.focus();
    else if (tableId) changeTableButton.current?.focus();
  }, [editingTable, tableId]);
  const [category, setCategory] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [selected, setSelected] = useState<Item>();
  const [options, setOptions] = useState<string[]>([]);
  const [proposal, setProposal] = useState<Menu>();
  const [removedForProposal, setRemovedForProposal] = useState<string[]>([]);
  const [handoff, setHandoff] = useState<Handoff>();
  const [attempt, setAttempt] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [scopeChanged, setScopeChanged] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [payment, setPayment] = useState('Awaiting Guest Payment');
  const [linkExpired, setLinkExpired] = useState(false);
  const [paid, setPaid] = useState(false);
  const [existingCheckout, setExistingCheckout] = useState(false);
  const [verifiedTotal, setVerifiedTotal] = useState<number>();
  const linkClosed = linkExpired || paid;
  const qrDialog = useRef<HTMLDialogElement>(null);
  const cancelDialog = useRef<HTMLDialogElement>(null);
  const inFlight = useRef(false);
  const total = (rows: Line[]) => rows.reduce((sum, line) => sum + line.quantity * line.unitPriceCents, 0);
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);
  const table = workspace.tables.find(value => value.tableId === tableId);
  const unavailable = workspace.ordering !== 'open' || blocked;
  const locked = Boolean(attempt || busy);
  const endpoint = `/api/v1/venues/${encodeURIComponent(venueId)}/assisted-order`;

  function add(item: Item, ids: string[]) {
    const priced = priceChoices(item, ids);
    if (!priced || locked || unavailable) return;
    const line: Line = { item, quantity: 1, options: ids, ...priced };
    setLines(current => current.some(row => lineId(row) === lineId(line))
      ? current.map(row => lineId(row) === lineId(line) ? { ...row, quantity: Math.min(99, row.quantity + 1) } : row)
      : [...current, line]);
    setSelected(undefined);
    setOptions([]);
  }

  async function submit(rows: Line[], revision: number) {
    if (scopeChanged || inFlight.current || !table || !rows.length || unavailable) return;
    const key = attempt ?? newKey();
    setAttempt(key);
    setNotice('');
    setBusy(true);
    inFlight.current = true;
    try {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json', 'X-Staff-Scope': scope },
        body: JSON.stringify({ action: 'submit', key, table: table.tableId, cart: { revision,
          totalCents: total(rows), lines: rows.map(line => ({ id: line.item.id, quantity: line.quantity,
            unitPriceCents: line.unitPriceCents, ...(line.options.length && { optionIds: line.options }),
            ...(line.item.dealKey && { dealKey: line.item.dealKey }) })) } }) });
      const result = await response.json();
      if (response.status === 401 || result.kind === 'scope_changed') {
        setScopeChanged(true);
        return;
      }
      if (response.ok && result.kind === 'prepared') { setLinkExpired(false); setPaid(false); setExistingCheckout(false); setVerifiedTotal(undefined); setHandoff(result); setPayment('Awaiting Guest Payment'); return; }
      if (result.kind === 'changed') { setAttempt(undefined); setRemovedForProposal([]); setProposal(result.menu); return; }
      if (result.kind === 'blocked') {
        setAttempt(undefined);
        setBlocked(true);
        return;
      }
      // Preserve the key and draft when the write outcome is uncertain.
      if (response.status >= 500 || result.kind === 'mismatch') throw new Error('Unknown handoff');
      setAttempt(undefined);
      setNotice(result.kind === 'table_unavailable' ? 'This table is no longer available. Check the table selection.'
        : result.kind === 'routing_unavailable' ? 'A dish has no available kitchen station. Ask a manager to check the published menu.'
        : result.kind === 'amount_unavailable' ? 'This total cannot be paid in Sandbox.'
          : 'Could not submit this order. Check your staff access, table and cart.');
    } catch {
      setNotice('Couldn’t confirm the link. Retry this same order rather than starting another one.');
    } finally { inFlight.current = false; setBusy(false); }
  }

  async function cancel() {
    if (scopeChanged || !attempt || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice('');
    try {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json', 'X-Staff-Scope': scope }, body: JSON.stringify({ action: 'cancel', key: attempt }) });
      if (response.status === 401 || response.status === 409 && (await response.json()).kind === 'scope_changed') {
        setScopeChanged(true);
        return;
      }
      if (response.ok) { setHandoff(undefined); setAttempt(undefined); setLines([]); setNotice('Unpaid link cancelled.'); }
      else setNotice('The link could not be cancelled. If checkout opened, verify the payment state before taking another payment.');
    } catch { setNotice('Cancellation could not be confirmed. Do not assume the link is inactive.'); }
    finally { inFlight.current = false; cancelDialog.current?.close(); setBusy(false); }
  }

  async function checkPayment() {
    if (scopeChanged || !attempt || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store',
        referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json', 'X-Staff-Scope': scope },
        body: JSON.stringify({ action: 'status', key: attempt }) });
      const result = await response.json();
      if (response.status === 401 || result.kind === 'scope_changed') {
        setScopeChanged(true);
        return;
      }
      if (response.ok && result.kind === 'expired') setLinkExpired(true);
      if (response.ok && result.kind === 'paid') setPaid(true);
      if (response.ok && ['open', 'retryable', 'checking'].includes(result.kind)) setExistingCheckout(true);
      if (!response.ok) setExistingCheckout(true);
      if (response.ok && Number.isSafeInteger(result.bill?.totalCents)) setVerifiedTotal(result.bill.totalCents);
      setPayment(result.kind === 'rate_limited' ? 'Checkout is busy · check the same bill in five minutes' : !response.ok ? 'Payment status unavailable'
        : result.kind === 'paid' ? result.dispatch === 'sent' ? 'Payment confirmed · sent to kitchen'
          : result.dispatch === 'review' ? 'Payment confirmed · unavailable items sent for refund review'
            : 'Payment confirmed · kitchen dispatch held'
          : result.kind === 'expired' ? 'Payment link expired'
            : result.kind === 'retryable' ? 'Checkout expired · retry from the same guest link'
            : result.kind === 'open' || result.kind === 'not_started' ? 'Awaiting Guest Payment' : 'Checking payment');
    } catch { setExistingCheckout(true); setPayment('Payment status unavailable'); }
    finally { inFlight.current = false; setBusy(false); }
  }

  if (scopeChanged) return <div className="s18-page">
    <section className="s18-card" role="status">
      <h1>Staff session changed</h1>
      <p>Your staff session changed. Reload before continuing this order.</p>
      <p>Check the original order with the original staff account before preparing another bill. This action did not cancel or recreate a payment link.</p>
      <button type="button" onClick={() => window.location.reload()}>Reload workspace</button>
    </section>
  </div>;

  const proposed = proposal ? updatedLines(lines, proposal) : [];
  const quantitiesByItem = new Map<string, number>();
  for (const line of lines) {
    quantitiesByItem.set(line.item.id, (quantitiesByItem.get(line.item.id) ?? 0) + line.quantity);
  }
  const categoryNames = new Map(menu.categories.map(group => [group.id, group.name]));
  const proposedById = new Map(proposed.map(row => [lineId(row), row]));
  const awaitingRemoval = lines.some(row => !proposedById.has(lineId(row)) && !removedForProposal.includes(lineId(row)));
  const initials = workspace.venue.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  const roleLabel = workspace.role === 'super_admin' ? 'Super Admin' : workspace.role === 'manager' ? 'Manager' : 'Runner';
  const paused = workspace.ordering === 'paused';
  return <div className="s18-page">
    <header className="s18-header">
      <span className="s18-avatar" aria-hidden="true">{initials}</span>
      <div className="s18-identity"><strong title={workspace.venue}>{workspace.venue}</strong><small>{roleLabel} · Sandbox</small></div>
      {table && <span className="s18-pill s18-destination"><StepIcon type="table" />{location(table)}</span>}
    </header>
    {!proposal && <nav className="s18-steps" aria-label="Assisted order steps">
      {handoff ? <span><StepIcon type="table" />Tables</span> : <a href={unavailable ? '#s18-order' : '#s18-table'}><StepIcon type="table" />Tables</a>}
      {handoff ? <span><StepIcon type="order" />Order</span> : <a href="#s18-order" aria-current="step"><StepIcon type="order" />Order</a>}
      {handoff ? <a href="#s18-order" aria-current="step"><StepIcon type="qr" />Pay Link</a> : <span><StepIcon type="qr" />Pay Link</span>}
    </nav>}
    {!handoff && !unavailable && !proposal && <section className="s18-card s18-table" id="s18-table">
      <span className="s18-pill s18-ready"><span aria-hidden="true">● </span>Assisted Order · {table ? 'Ready' : 'Select a table'}</span>
      <h1><StepIcon type="table" />{location(table)}</h1>
      {table && <button type="button" ref={changeTableButton} disabled={locked} aria-expanded={editingTable}
        aria-controls="s18-table-picker" onClick={() => setEditingTable(value => !value)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M13 4l4 4-4 4m4-4H5m6 4-4 4 4 4m-4-4h12" />
        </svg>
        {editingTable ? 'Cancel Change' : 'Change'}
      </button>}
      <div id="s18-table-picker" className="s18-table-picker" hidden={Boolean(table) && !editingTable}>
        <label className="s18-sr" htmlFor="s18-table-id">Table</label>
        <select ref={tablePicker} id="s18-table-id" disabled={locked} value={tableId} onChange={event => {
          setTableId(event.target.value);
          setEditingTable(false);
        }}>
          <option value="" disabled>Choose a table</option>
          {workspace.tables.map(row => <option key={row.tableId} value={row.tableId}>{location(row)}</option>)}
        </select>
      </div>
    </section>}
    {notice && <p className="s18-notice" role="status">{notice}</p>}
    {handoff ? <section className="s18-handoff" id="s18-order" aria-label="Guest Payment Link">
      <p className={`s18-pill ${paid ? 's18-ready' : 's18-warning'}`} role="status">{payment}</p>
      <dl className="s18-card s18-payment-summary">
        <div><dt>Order Reference</dt><dd><strong>#{handoff.reference}</strong> <span className="s18-pill">{location(table)}</span></dd></div>
        <div><dt>{paid ? 'Total Paid' : 'Total Amount Due'}</dt><dd className="s18-amount">{money(verifiedTotal ?? total(lines))}</dd></div>
      </dl>
      {paid ? <p>This order is already paid. Do not ask the guest to pay again.</p>
        : linkExpired ? <p>Start a new assisted order to give the guest a fresh payment link.</p> : <div className="s18-card s18-qr">
      <Image unoptimized src={handoff.qr} width={224} height={224} alt="Scan to open this order’s guest payment link" />
      <p>Ask the guest to scan with their phone camera to pay.</p>
      <button type="button" onClick={() => void navigator.clipboard.writeText(handoff.url)
        .then(() => setNotice('Payment link copied.'), () => setNotice('Couldn’t copy. Use Open payment link instead.'))}>Copy Payment Link</button>
      <button type="button" className="s18-action" onClick={() => qrDialog.current?.showModal()}>Show Fullscreen QR</button>
      <a href={handoff.url} target="_blank" rel="noreferrer">Open payment link</a>
      </div>}
      <p className="s18-inset">Order held for <strong>{location(table)}</strong>. Kitchen tickets are created only after verified Sandbox payment.</p>
      {!linkClosed && <button type="button" disabled={busy} onClick={() => void checkPayment()}>Check Payment Status</button>}
      <button type="button" disabled={busy || existingCheckout && !linkClosed}
        onClick={() => { setAttempt(undefined); setHandoff(undefined); setLines([]); setNotice(''); }}>Start New Assisted Order</button>
      {existingCheckout && !linkClosed && <p>Keep this reference. Don’t create another bill to retry this payment.</p>}
      {!linkClosed && <>
      {!existingCheckout && <button type="button" className="s18-danger" onClick={() => cancelDialog.current?.showModal()}>Cancel Unpaid Order</button>}
      <dialog ref={qrDialog} aria-label="Guest payment QR"><h2>Scan to Pay · {money(verifiedTotal ?? total(lines))}</h2>
        <p>Order #{handoff.reference} · {location(table)}</p>
        <Image unoptimized src={handoff.qr} width={384} height={384} alt="Scan to open the guest payment link" />
        <button type="button" onClick={() => qrDialog.current?.close()}>Close Fullscreen QR</button></dialog>
      <dialog ref={cancelDialog} aria-label="Cancel unpaid order"><h2>Cancel Unpaid Order?</h2>
        <p>This disables the link only if the guest hasn’t opened Stripe Checkout.</p>
        <button type="button" onClick={() => cancelDialog.current?.close()}>Keep Order</button>
        <button type="button" className="s18-danger" disabled={busy} onClick={() => void cancel()}>Yes, Cancel</button></dialog>
      </>}
    </section> : unavailable ? <section className="s18-unavailable" id="s18-order">
      <span className="s18-pill s18-warning">Ordering Unavailable{paused ? ' · Service Paused' : ''}</span>
      <div className="s18-card">
        <h1>Assisted ordering is currently {paused ? 'paused' : 'unavailable'}</h1>
        <p>New guest and assisted orders are unavailable. Paid orders already in the kitchen continue normally.</p>
        <dl className="s18-inset"><dt>Current Window</dt><dd>{paused ? 'Service paused' : 'Ordering unavailable'}</dd>
          <dt>Selected Table</dt><dd>{location(table)}</dd></dl>
        <p className="s18-total"><strong>Saved Draft Total</strong><strong>{money(total(lines))} ({count} {count === 1 ? 'item' : 'items'})</strong></p>
        <button type="button" className="s18-action" disabled>Submit Order &amp; Generate Guest Link</button>
      </div>
      <button type="button" className="s18-action" onClick={() => { setBlocked(false); router.refresh(); }}>Check Service Status</button>
      <Link className="s18-secondary" href={`/staff/venues/${encodeURIComponent(venueId)}/menu`}>Browse Published Menu</Link>
    </section> : proposal ? <section className="s18-changed" id="s18-order">
      <div className="s18-warning s18-callout"><h1>Cart Updated Before Submission</h1>
        <p>Menu availability or pricing changed while reviewing with the diner. Confirm the updated items before generating the guest payment link.</p></div>
      <div className="s18-card s18-revisions">
        <div className="s18-card-heading"><h2>Order Items</h2><span className="s18-pill">{count} {count === 1 ? 'item' : 'items'}</span></div>
        <ul>{lines.filter(line => !removedForProposal.includes(lineId(line))).map(line => {
          const id = lineId(line);
          const replacement = proposedById.get(id);
          const changed = replacement && replacement.unitPriceCents !== line.unitPriceCents;
          const prior = money(line.unitPriceCents * line.quantity);
          return <li key={id} className={!replacement ? 's18-removed' : undefined}>
            <div className="s18-change-label"><strong>{line.quantity}× {line.item.name}</strong>
              <span className={`s18-pill ${!replacement ? 's18-error' : changed ? 's18-warning' : ''}`}>{!replacement ? 'Unavailable' : changed ? 'Price Updated' : 'Unchanged'}</span></div>
            {line.labels.length > 0 && <small>{line.labels.join(' · ')}</small>}
            {!replacement ? <><p>No longer available. Remove this item to continue.</p><s>{prior}</s>
              <button type="button" className="s18-remove" aria-label={`Remove ${line.item.name}`} onClick={() =>
                setRemovedForProposal(previous => [...previous, id])}>Remove Item</button></>
              : changed ? <p><s>{prior}</s> <span aria-hidden="true">→</span> <strong>{money(replacement.unitPriceCents * replacement.quantity)}</strong></p> : <p>{prior}</p>}
          </li>;
        })}</ul>
      </div>
      <div className="s18-card">
        <h2>Revised Total Summary</h2>
        <p className="s18-total"><span>Previous Total</span> <s>{money(total(lines))}</s></p>
        <p className="s18-total"><strong>New Total</strong> <strong className="s18-amount">{money(total(proposed))}</strong></p>
        {awaitingRemoval && <p className="s18-error s18-callout">Remove unavailable items before submitting.</p>}
        <button type="button" className="s18-action" disabled={!proposed.length || awaitingRemoval} onClick={() => {
          setMenu(proposal); setLines(proposed); setProposal(undefined); void submit(proposed, proposal.revision);
        }}>Accept Updated Total &amp; Submit</button>
        <button type="button" onClick={() => setProposal(undefined)}>Back to Menu</button>
      </div>
    </section> : <>
      <div className="s18-layout" id="s18-order"><div className="s18-grid">
        <section className="s18-menu" aria-label="Menu">
          <fieldset className="s18-categories"><legend>Categories</legend>
            <button type="button" aria-pressed={!category} onClick={() => setCategory('')}>All</button>
            {menu.categories.map(group => <button type="button" aria-pressed={category === group.id}
              key={group.id} onClick={() => setCategory(group.id)}>{group.name}</button>)}
          </fieldset>
          <ul>{menu.items.filter(item => !category || item.categoryId === category).map(item => {
            const quantityInDraft = quantitiesByItem.get(item.id) ?? 0;
            return <li key={item.id} className={selected?.id === item.id ? 's18-active-item' : undefined}
              data-in-draft={quantityInDraft > 0 || undefined}>
            <div><div className="s18-item-kicker">{selected?.id === item.id && <span className="s18-pill s18-ready">Active Item</span>}
              <small>{categoryNames.get(item.categoryId)}</small></div>
              <strong>{item.name}</strong><span className="s18-price">{money(item.priceCents)}</span></div>
            <div className="s18-item-actions">
              <span className="s18-item-quantity" aria-live="polite" aria-atomic="true">
                {quantityInDraft > 0 && <><span className="s18-sr">{item.name} in this draft: </span>×{quantityInDraft}</>}
              </span>
              <button type="button" className={selected?.id === item.id ? 's18-action' : undefined} disabled={locked} onClick={() => {
              if (item.choices?.length) { setSelected(item); setOptions([]); }
              else add(item, []);
            }}>{item.choices?.length ? 'Choose options' : 'Add'}</button>
            </div>
            {selected?.id === item.id && <div className="s18-options">
              <p><strong>Modifiers</strong></p>
              {item.choices?.map(group => <fieldset key={group.id}><legend>{group.name}</legend>
                {group.options.map(option => <label key={option.id}><input type={group.kind === 'required' ? 'radio' : 'checkbox'}
                  name={group.id} disabled={option.soldOut || locked} checked={options.includes(option.id)} onChange={event => {
                    const checked = event.target.checked;
                    setOptions(previous => {
                      const next = previous.filter(id => group.kind === 'required' ? !group.options.some(value => value.id === id) : id !== option.id);
                      return checked ? [...next, option.id] : next;
                    });
                  }} /> {option.name}{option.priceCents ? ` (+${money(option.priceCents)})` : ''}</label>)}
              </fieldset>)}
              <button type="button" disabled={locked || !priceChoices(item, options)} onClick={() => add(item, options)}>Add with options</button>
              <button type="button" onClick={() => setSelected(undefined)}>Cancel options</button>
            </div>}
          </li>;
          })}</ul>
        </section>
        <section className="s18-card s18-review"><div className="s18-card-heading"><h2>Diner Review Summary</h2>
          <span className="s18-pill">{count} {count === 1 ? 'item' : 'items'}</span></div>
          <ul>{lines.map(line => <li key={lineId(line)}><strong>{line.quantity}× {line.item.name}
            {line.labels.length > 0 && <small>{line.labels.join(' · ')}</small>}</strong>
            <span>{money(line.quantity * line.unitPriceCents)}</span>
            <button type="button" aria-label={`Remove one ${line.item.name}`} disabled={locked} onClick={() =>
              setLines(current => current.flatMap(row => lineId(line) !== lineId(row) ? [row]
                : row.quantity > 1 ? [{ ...row, quantity: row.quantity - 1 }] : []))}>−</button></li>)}</ul>
          <p className="s18-total"><strong>Total</strong><strong className="s18-amount">{money(total(lines))}</strong></p>
          <button type="button" className="s18-action" disabled={!table || !lines.length || busy}
            onClick={() => void submit(lines, menu.revision)}><StepIcon type="qr" />{busy ? 'Checking…' : attempt ? 'Retry same order' : 'Submit Order & Generate Guest Link'}</button>
        </section>
      </div></div>
    </>}
  </div>;
}
