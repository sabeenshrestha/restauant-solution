'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import './payment-handoff.css';

type Summary = {
  reference: string;
  table: { venueName: string; floorName: string; tableLabel: string };
  lines: { id: string; name: string; choices: string[]; quantity: number; unitCents: number }[];
  totalCents: number;
  state: string;
  dispatch?: 'sent' | 'held' | 'review';
};
type Bill = Pick<Summary, 'table' | 'lines' | 'totalCents'>;
type Recovery = { checkoutGeneration: number; quote?: string; lines?: Summary['lines']; previousTotalCents?: number; totalCents?: number };
type Status = { kind: string; dispatch?: Summary['dispatch']; bill?: Bill; checkoutGeneration?: number;
  quote?: string; lines?: Summary['lines']; previousTotalCents?: number; totalCents?: number; reason?: string; url?: string };
type IconName = 'restaurant' | 'receipt' | 'lock' | 'info' | 'check' | 'refresh';
const icons: Record<IconName, string> = {
  restaurant: 'M4 3v7a3 3 0 0 0 6 0V3M7 3v19M16 3v11h4M20 3c-2 0-4 2-4 4v7m4-11v19',
  receipt: 'M6 3l2 2 2-2 2 2 2-2 2 2 2-2v16a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3h3zm0 13h9v3a2 2 0 0 0 2 2M9 8h6m-6 3h6',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5zM12 14v3',
  check: 'm6 12 4 4 8-8',
  refresh: 'M20 8a8 8 0 1 0 0 8M20 3v5h-5',
  info: 'M12 10v7m0-10h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z',
};
function Icon({ name }: { name: IconName }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
    strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

const format = (value: number) => `A$${(value / 100).toFixed(2)}`;

export function PaymentHandoff({ summary, endpoint, attempt, returned, cancelled, cartHref, receiptHref }: {
  summary: Summary; endpoint: string; attempt: string; returned: boolean; cancelled: boolean; cartHref?: string; receiptHref?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [blocked, setBlocked] = useState(false);
  const initial = summary.state === 'paid' ? 'paid' : summary.state === 'expired' ? 'expired'
    : returned || cancelled || summary.state === 'started' || summary.state === 'uncertain' ? 'checking' : 'ready';
  const [stage, setStage] = useState<string>(initial);
  const [bill, setBill] = useState<Bill>(summary);
  const [recovery, setRecovery] = useState<Recovery>();
  const [dispatch, setDispatch] = useState(summary.dispatch);
  const [refreshing, setRefreshing] = useState(false);
  const [offline, setOffline] = useState(false);
  const running = useRef(false);
  const location = `${bill.table.floorName} ${bill.table.tableLabel}`;
  const count = bill.lines.reduce((total, line) => total + line.quantity, 0);
  const expired = stage === 'expired';
  const canRecover = initial === 'checking';
  const post = useCallback(async (action: 'open' | 'status' | 'retry', selection?: Recovery) => {
    const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, key: attempt, ...(selection && { checkoutGeneration: selection.checkoutGeneration, quote: selection.quote }) }) });
    return { response, result: await response.json() as Status };
  }, [endpoint, attempt]);

  const applyStatus = useCallback((result: Status) => {
    if (result.bill) setBill(result.bill);
    if (result.kind === 'paid' && result.dispatch) setDispatch(result.dispatch);
    if ((result.kind === 'retryable' || result.kind === 'retry_review') && typeof result.checkoutGeneration === 'number') {
      setRecovery({ checkoutGeneration: result.checkoutGeneration, quote: result.quote, lines: result.lines,
        previousTotalCents: result.previousTotalCents, totalCents: result.totalCents });
    } else {
      setRecovery(undefined);
    }
    setStage(current => current === 'paid' ? current : result.kind);
  }, []);

  const check = useCallback(async () => {
    if (running.current) return;
    if (!navigator.onLine) { setOffline(true); return; }
    running.current = true;
    setRefreshing(true);
    try {
      const { response, result } = await post('status');
      applyStatus(response.ok && ['paid', 'open', 'expired', 'retryable'].includes(result.kind) ? result : { kind: 'checking' });
    } catch {
      setStage(current => current === 'paid' ? current : 'checking');
    } finally {
      running.current = false;
      setRefreshing(false);
    }
  }, [applyStatus, post]);

  useEffect(() => {
    const down = () => setOffline(true);
    const up = () => { setOffline(false); if (canRecover) void check(); };
    if (!navigator.onLine) down();
    else if (canRecover) void check();
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, [canRecover, check]);

  async function checkout(selection?: Recovery) {
    if (running.current || offline || blocked || expired || (!selection && !['ready', 'open'].includes(stage))) return;
    running.current = true;
    setBusy(true);
    setNotice('');
    try {
      const { response, result } = await post(selection ? 'retry' : 'open', selection);
      if (response.ok && result.kind === 'checkout' && result.url && new URL(result.url).origin === 'https://checkout.stripe.com') {
        window.location.assign(result.url);
        return;
      }
      if (response.ok && ['paid', 'expired', 'retryable', 'retry_review', 'retry_blocked'].includes(result.kind)) {
        applyStatus(result);
        if (result.kind === 'retry_blocked') setNotice(result.reason === 'ordering_unavailable'
          ? 'New orders are paused or outside service hours. Keep this bill and check again when service resumes.'
          : 'This bill can’t be paid at the moment. Keep its reference and ask staff for help.');
      } else if (response.status === 409) {
        setBlocked(true);
        setNotice(result.kind === 'routing_unavailable'
          ? 'An item has no available kitchen station. Ask staff to check its menu setup. No payment was started.'
          : cartHref ? 'The bill or table availability changed before payment. Return to your cart to check the latest details.'
          : 'This bill is no longer available at the agreed terms. Ask staff to review it. No payment was started.');
      } else {
        setStage('checking');
        setNotice('Checkout couldn’t be confirmed. Try opening this same link again; don’t start a new order for this bill.');
      }
    } catch {
      setStage('checking');
      setNotice('Couldn’t connect. Keep this link and try again when you’re online.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const expiredStatus = expired || ['retryable', 'retry_review', 'retry_blocked'].includes(stage);
  return <div className="s13-page">
    <header className="s13-bar"><div>
      <span className="s13-restaurant"><Icon name="restaurant" /></span>
      <span className="s13-venue" title={summary.table.venueName}>{summary.table.venueName}</span>
      <a className="s13-receipt" href="#bill-summary" aria-label="View order summary"><Icon name="receipt" /></a>
    </div></header>
    <main className="s13-main">
      {stage !== 'ready' && <section className="s14-status s13-card" aria-label="Payment status">
        <span className="s14-icon"><Icon name={stage === 'paid' ? 'check' : 'refresh'} /></span>
        <p className="s13-pill" role="status"><i aria-hidden="true" />{stage === 'paid' ? 'Payment Confirmed' :
          expiredStatus ? 'Checkout expired' : stage === 'open' ? 'Payment not completed' : 'Payment Pending'}</p>
        <h1>{stage === 'paid' ? format(bill.totalCents) : stage === 'retry_review' ? 'Review changed bill'
          : expiredStatus ? 'Payment link expired'
          : stage === 'open' ? 'Resume your checkout' : offline ? 'Connection lost' : 'Checking payment'}</h1>
        <p>{stage === 'paid' ? 'Paid via Stripe Checkout (sandbox test).'
          : stage === 'retryable' ? 'Stripe confirmed the previous checkout expired without payment. You can try again with the same order reference.'
          : stage === 'retry_review' ? 'Review the available items and new total before opening another checkout.'
          : stage === 'retry_blocked' ? 'No new payment attempt was started.'
          : expired ? 'This link can no longer accept payment.'
          : stage === 'open' ? 'Reopen the same Stripe checkout. If your card was declined, try another card there.'
          : 'Keep this bill link and check again when you’re online. Don’t pay again while the outcome is unknown.'}</p>
      </section>}

      {stage === 'ready' && <section className="s13-intro" aria-label="Payment status">
        <span className="s13-pill"><i aria-hidden="true" />{blocked ? 'Review required' : 'Ready to Pay'}</span>
        <h1>Review &amp; pay your bill</h1>
      </section>}
      <section className="s13-reference" aria-label="Order reference">
        <div><span>Order Reference</span><strong>#{summary.reference}</strong></div>
        <div><span>Location</span><strong>{location}</strong></div>
      </section>
      <section className="s13-card" id="bill-summary" aria-labelledby="bill-heading">
        <div className="s13-summary-bar"><h2 id="bill-heading">{stage === 'retry_review' ? 'Previous Order Summary' : 'Order Summary'}</h2><span>{count} {count === 1 ? 'item' : 'items'}</span></div>
        <ul>{bill.lines.map(line => <li key={line.id}>
          <b>{line.quantity}x</b>
          <span>{line.name}{line.choices.length > 0 && <small>{line.choices.join(' · ')}</small>}</span>
          <span>{format(line.quantity * line.unitCents)}</span>
        </li>)}</ul>
        <div className="s13-totals"><div><span>Subtotal</span><span>{format(bill.totalCents)}</span></div>
          <div><strong>Total</strong><strong>{format(bill.totalCents)}</strong></div>
        </div>
      </section>
      {stage === 'retry_review' && recovery?.lines && recovery.totalCents !== undefined &&
        <section className="s13-card" aria-labelledby="retry-review">
          <div className="s13-summary-bar"><h2 id="retry-review">Updated order summary</h2></div>
          <ul>{recovery.lines.map(line => <li key={line.id}>
            <b>{line.quantity}x</b><span>{line.name}{line.choices.length > 0 && <small>{line.choices.join(' · ')}</small>}</span>
            <span>{format(line.unitCents * line.quantity)}</span>
          </li>)}</ul>
          <div className="s13-totals"><div><span>Previous total</span><span>{format(recovery.previousTotalCents ?? bill.totalCents)}</span></div>
            <div><strong>Updated total</strong><strong>{format(recovery.totalCents)}</strong></div></div>
        </section>}
      {notice && stage !== 'paid' && <p className="s13-message" role="alert">{notice}</p>}
      {stage === 'paid' && receiptHref && <a className="s13-checkout" href={receiptHref}><Icon name="receipt" />View receipt</a>}
      {stage === 'paid' ? <p className="s13-message">{dispatch === 'sent' && receiptHref ? 'Test order sent to the kitchen.'
        : dispatch === 'sent' ? 'Test order sent to the kitchen. No receipt was issued.'
        : dispatch === 'review' ? 'Payment was confirmed. An item became unavailable and was sent to staff for refund review. No refund has been issued.'
        : dispatch === 'held' ? 'Payment was confirmed, but the test order was not sent. Ask a manager to check the venue, table and stations.'
        : receiptHref ? 'This Sandbox payment did not send a kitchen order.' : 'No kitchen order or receipt was issued by this test.'}</p>
        : (stage === 'retryable' || stage === 'retry_review') && recovery
          ? <button className="s13-checkout" type="button" disabled={busy || refreshing || offline}
            onClick={() => void checkout(recovery)}><Icon name="lock" />{busy ? 'Checking bill…'
              : stage === 'retry_review' ? 'Accept updated bill & retry' : 'Try payment again'}</button>
        : stage === 'checking' || stage === 'retry_blocked' ? <button className="s13-checkout" type="button" disabled={busy || refreshing || offline}
          onClick={() => void check()}><Icon name="refresh" />{refreshing ? 'Checking status…' : 'Check status again'}</button>
        : blocked || expired ? cartHref ? <a href={cartHref}>Return to cart</a> : <p className="s13-message">Ask staff for help with this bill.</p>
        : <button className="s13-checkout" type="button" disabled={busy || offline} onClick={() => void checkout()}>
          <Icon name="lock" />{busy ? 'Connecting to Stripe…' : stage === 'open' ? 'Resume secure checkout' : 'Continue to secure checkout'}
        </button>}
      <aside className="s13-security" aria-label="Payment security information"><Icon name="info" /><p>
        Stripe hosts card entry securely. Opening this same link on a second phone uses the same payment attempt.
      </p></aside>
      <p className="s13-test">Stripe test mode only. No real charge.</p>
    </main>
  </div>;
}
