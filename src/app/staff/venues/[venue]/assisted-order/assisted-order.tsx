'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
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

function updatedLines(lines: Line[], menu: Menu) {
  const items = new Map(menu.items.map(item => [item.id, item]));
  return lines.flatMap(line => {
    const item = items.get(line.item.id);
    const priced = item && item.dealKey === line.item.dealKey && priceChoices(item, line.options);
    return item && priced ? [{ ...line, item, ...priced }] : [];
  });
}

export function AssistedOrder({ workspace, venueId }: { workspace: Workspace; venueId: string }) {
  const router = useRouter();
  const [menu, setMenu] = useState(workspace.menu);
  const [tableId, setTableId] = useState('');
  const [category, setCategory] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [selected, setSelected] = useState<Item>();
  const [options, setOptions] = useState<string[]>([]);
  const [proposal, setProposal] = useState<Menu>();
  const [handoff, setHandoff] = useState<Handoff>();
  const [attempt, setAttempt] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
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
    if (inFlight.current || !table || !rows.length || unavailable) return;
    const key = attempt ?? newKey();
    setAttempt(key);
    setNotice('');
    setBusy(true);
    inFlight.current = true;
    try {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'submit', key, table: table.tableId, cart: { revision,
          totalCents: total(rows), lines: rows.map(line => ({ id: line.item.id, quantity: line.quantity,
            unitPriceCents: line.unitPriceCents, ...(line.options.length && { optionIds: line.options }),
            ...(line.item.dealKey && { dealKey: line.item.dealKey }) })) } }) });
      const result = await response.json();
      if (response.ok && result.kind === 'prepared') { setLinkExpired(false); setPaid(false); setExistingCheckout(false); setVerifiedTotal(undefined); setHandoff(result); setPayment('Awaiting Guest Payment'); return; }
      if (result.kind === 'changed') { setAttempt(undefined); setProposal(result.menu); return; }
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
    if (!attempt || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice('');
    try {
      const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'cancel', key: attempt }) });
      if (response.ok) { setHandoff(undefined); setAttempt(undefined); setLines([]); setNotice('Unpaid link cancelled.'); }
      else setNotice('The link could not be cancelled. If checkout opened, verify the payment state before taking another payment.');
    } catch { setNotice('Cancellation could not be confirmed. Do not assume the link is inactive.'); }
    finally { inFlight.current = false; cancelDialog.current?.close(); setBusy(false); }
  }

  async function checkPayment() {
    if (!attempt || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const response = await fetch('/api/v1/tables/staff-assisted/checkout', { method: 'POST', cache: 'no-store',
        referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'status', key: attempt }) });
      const result = await response.json();
      if (response.ok && result.kind === 'expired') setLinkExpired(true);
      if (response.ok && result.kind === 'paid') setPaid(true);
      if (response.ok && ['open', 'retryable', 'checking'].includes(result.kind)) setExistingCheckout(true);
      if (!response.ok) setExistingCheckout(true);
      if (response.ok && Number.isSafeInteger(result.bill?.totalCents)) setVerifiedTotal(result.bill.totalCents);
      setPayment(!response.ok ? 'Payment status unavailable'
        : result.kind === 'paid' ? result.dispatch === 'sent' ? 'Payment confirmed · sent to kitchen'
          : result.dispatch === 'review' ? 'Payment confirmed · unavailable items sent for refund review'
            : 'Payment confirmed · kitchen dispatch held'
          : result.kind === 'expired' ? 'Payment link expired'
            : result.kind === 'retryable' ? 'Checkout expired · retry from the same guest link'
            : result.kind === 'open' || result.kind === 'not_started' ? 'Awaiting Guest Payment' : 'Checking payment');
    } catch { setExistingCheckout(true); setPayment('Payment status unavailable'); }
    finally { inFlight.current = false; setBusy(false); }
  }

  const proposed = proposal ? updatedLines(lines, proposal) : [];
  const roleLabel = workspace.role === 'super_admin' ? 'Super Admin' : workspace.role === 'manager' ? 'Manager' : 'Runner';
  return <div className="s18-page">
    <header className="s18-header"><div><strong>{workspace.venue}</strong><small>{roleLabel} · Sandbox</small></div>
      <Link href={`/staff/venues/${encodeURIComponent(venueId)}/menu`}>Browse menu</Link></header>
    <nav className="s18-steps" aria-label="Assisted order steps">
      <a href="#s18-table">Tables</a><a href="#s18-order" aria-current={!handoff ? 'step' : undefined}>Order</a>
      {handoff ? <a href="#s18-order" aria-current="step">Pay Link</a> : <span>Pay Link</span>}
    </nav>
    <section className="s18-card s18-table" id="s18-table">
      <label htmlFor="s18-table-id">Table</label>
      <select id="s18-table-id" disabled={locked} value={tableId} onChange={event => setTableId(event.target.value)}>
        <option value="">Choose a table</option>
        {workspace.tables.map(row => <option key={row.tableId} value={row.tableId}>{location(row)}</option>)}
      </select>
    </section>
    {notice && <p className="s18-notice" role="status">{notice}</p>}
    {handoff ? <section className="s18-card s18-handoff" id="s18-order">
      <span className="s18-pill">Guest Payment Link</span>
      <h1>{location(table)}</h1>
      <p role="status">{payment}</p>
      {!linkClosed && <button type="button" disabled={busy} onClick={() => void checkPayment()}>Check Payment Status</button>}
      <dl><div><dt>Order Reference</dt><dd>#{handoff.reference}</dd></div><div><dt>Total Amount Due</dt><dd>{money(verifiedTotal ?? total(lines))}</dd></div></dl>
      {paid ? <p>This order is already paid. Do not ask the guest to pay again.</p>
        : linkExpired ? <p>Start a new assisted order to give the guest a fresh payment link.</p> : <>
      <Image unoptimized src={handoff.qr} width={224} height={224} alt="Scan to open this order’s guest payment link" />
      <p>Ask the guest to scan with their phone camera to pay.</p>
      <button type="button" className="s18-action" onClick={() => void navigator.clipboard.writeText(handoff.url)
        .then(() => setNotice('Payment link copied.'), () => setNotice('Couldn’t copy. Use Open payment link instead.'))}>Copy Payment Link</button>
      <button type="button" onClick={() => qrDialog.current?.showModal()}>Show Fullscreen QR</button>
      <a href={handoff.url} target="_blank" rel="noreferrer">Open payment link</a>
      </>}
      <p>Kitchen tickets are created only after verified Sandbox payment.</p>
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
    </section> : unavailable ? <section className="s18-card" id="s18-order">
      <span className="s18-pill">Ordering Unavailable</span><h1>Assisted ordering is currently unavailable</h1>
      <p>Service is paused or outside ordering hours. Paid orders already in the kitchen continue normally.</p>
      <p>{location(table)} · Saved Draft Total {money(total(lines))}</p>
      <button type="button" onClick={() => { setBlocked(false); router.refresh(); }}>Check Service Status</button>
    </section> : proposal ? <section className="s18-card" id="s18-order">
      <span className="s18-pill">Review required</span><h1>Cart Updated Before Submission</h1>
      <p>Review price and availability changes before generating a payment link.</p>
      <ul>{lines.map(line => {
        const replacement = proposed.find(row => lineId(row) === lineId(line));
        return <li key={lineId(line)}>{line.quantity}× {line.item.name} · {money(line.unitPriceCents * line.quantity)}
          {replacement ? ` → ${money(replacement.unitPriceCents * replacement.quantity)}` : ' · Unavailable; removed if accepted'}</li>;
      })}</ul>
      <p>Previous Total: {money(total(lines))}</p><p>Revised Total: {money(total(proposed))}</p>
      <button type="button" className="s18-action" disabled={!proposed.length} onClick={() => {
        setMenu(proposal); setLines(proposed); setProposal(undefined); void submit(proposed, proposal.revision);
      }}>Accept Updated Total &amp; Submit</button>
      <button type="button" onClick={() => setProposal(undefined)}>Back to Menu</button>
    </section> : <>
      <div className="s18-title" id="s18-order"><h1>Assisted Order</h1><span className="s18-pill">Ready</span></div>
      <div className="s18-grid">
        <section className="s18-card"><h2>Menu</h2>
          <fieldset className="s18-categories"><legend>Categories</legend>
            <button type="button" aria-pressed={!category} onClick={() => setCategory('')}>All</button>
            {menu.categories.map(group => <button type="button" aria-pressed={category === group.id}
              key={group.id} onClick={() => setCategory(group.id)}>{group.name}</button>)}
          </fieldset>
          <ul>{menu.items.filter(item => !category || item.categoryId === category).map(item => <li key={item.id}>
            <strong>{item.name}</strong><span>{money(item.priceCents)}</span>
            <button type="button" disabled={locked} onClick={() => {
              if (item.choices?.length) { setSelected(item); setOptions([]); }
              else add(item, []);
            }}>{item.choices?.length ? 'Choose options' : 'Add'}</button>
            {selected?.id === item.id && <div className="s18-options">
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
          </li>)}</ul>
        </section>
        <section className="s18-card s18-review"><h2>Diner Review Summary</h2><p>{count} {count === 1 ? 'item' : 'items'}</p>
          <ul>{lines.map(line => <li key={lineId(line)}><strong>{line.quantity}× {line.item.name}
            {line.labels.length > 0 && <small>{line.labels.join(' · ')}</small>}</strong>
            <span>{money(line.quantity * line.unitPriceCents)}</span>
            <button type="button" aria-label={`Remove one ${line.item.name}`} disabled={locked} onClick={() =>
              setLines(current => current.flatMap(row => lineId(line) !== lineId(row) ? [row]
                : row.quantity > 1 ? [{ ...row, quantity: row.quantity - 1 }] : []))}>−</button></li>)}</ul>
          <p className="s18-total"><strong>Total</strong><strong>{money(total(lines))}</strong></p>
          <button type="button" className="s18-action" disabled={!table || !lines.length || busy}
            onClick={() => void submit(lines, menu.revision)}>{busy ? 'Checking…' : attempt ? 'Retry same order' : 'Submit Order & Generate Guest Link'}</button>
        </section>
      </div>
    </>}
  </div>;
}
