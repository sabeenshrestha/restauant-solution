'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import './payment-handoff.css';

type Summary = {
  reference: string;
  table: { venueName: string; floorName: string; tableLabel: string };
  lines: { id: string; name: string; choices: string[]; quantity: number; unitCents: number }[];
  totalCents: number;
  state: string;
  needsReconciliation?: boolean;
  refunds?: { pendingCents: number; refundedCents: number; needsFollowUp: boolean };
  dispatch?: 'sent' | 'held' | 'review';
};
type FoodStage = 'sent' | 'preparing' | 'ready' | 'cancelled';
const foodSteps = [['sent', 'Sent to Kitchen'], ['preparing', 'Preparing'], ['ready', 'Ready']] as const;
const foodStage = (value: unknown): value is FoodStage =>
  value === 'sent' || value === 'preparing' || value === 'ready' || value === 'cancelled';
type Bill = Pick<Summary, 'table' | 'lines' | 'totalCents' | 'refunds'>;
type Recovery = { checkoutGeneration: number; quote?: string; lines?: Summary['lines']; previousTotalCents?: number; totalCents?: number };
type Status = { kind: string; dispatch?: Summary['dispatch']; bill?: Bill; checkoutGeneration?: number;
  quote?: string; lines?: Summary['lines']; previousTotalCents?: number; totalCents?: number; reason?: string; url?: string };
type IconName = 'restaurant' | 'receipt' | 'lock' | 'info' | 'check' | 'refresh' | 'alert' | 'wifi' | 'kitchen' | 'card' | 'help' | 'clock';
const icons: Record<IconName, string> = {
  restaurant: 'M4 3v7a3 3 0 0 0 6 0V3M7 3v19M16 3v11h4M20 3c-2 0-4 2-4 4v7m4-11v19',
  receipt: 'M6 3l2 2 2-2 2 2 2-2 2 2 2-2v16a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3h3zm0 13h9v3a2 2 0 0 0 2 2M9 8h6m-6 3h6',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5zM12 14v3',
  check: 'm6 12 4 4 8-8',
  refresh: 'M20 8a8 8 0 1 0 0 8M20 3v5h-5',
  alert: 'M12 7v6m0 4h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z',
  wifi: 'm3 3 18 18M3 9a15 15 0 0 1 3-2m4-1a15 15 0 0 1 11 4M6 13a10 10 0 0 1 4-2m4 0 4 2m-9 4a5 5 0 0 1 6 0m-3 4h.01',
  kitchen: 'M5 13h12v5a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-5Zm12 2 5-2M8 10c2-3-2-3 0-6m4 6c2-3-2-3 0-6',
  card: 'M3 5h18v14H3zM3 10h18M7 15h4',
  help: 'M4 13v-2a8 8 0 0 1 16 0v2m-16 0h3v5H4zM17 13h3v5h-3zm3 5a3 3 0 0 1-3 3h-5',
  clock: 'M12 7v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z',
  info: 'M12 10v7m0-10h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z',
};
function Icon({ name }: { name: IconName }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
    strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

const format = (value: number) => `A$${(value / 100).toFixed(2)}`;

function BillLines({ lines }: { lines: Summary['lines'] }) {
  return <ul>{lines.map(line => <li key={line.id}>
    <b>{line.quantity}x</b>
    <span>{line.name}{line.choices.length > 0 && <small>{line.choices.join(' · ')}</small>}</span>
    <span>{format(line.quantity * line.unitCents)}</span>
  </li>)}</ul>;
}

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
  const [food, setFood] = useState<{ key: string; stage: FoodStage }>();
  const liveFood = stage === 'paid' && dispatch === 'sent';
  const currentFood = food?.key === attempt ? food.stage : 'sent';
  const [refreshing, setRefreshing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const orderDetails = useRef<HTMLDetailsElement>(null);
  const running = useRef(false);
  const location = `${bill.table.floorName} ${bill.table.tableLabel}`;
  const count = bill.lines.reduce((total, line) => total + line.quantity, 0);
  const expired = stage === 'expired';
  const canRecover = (initial === 'checking' && stage !== 'paid') || Boolean(summary.needsReconciliation && !dispatch);
  // Discovery can need two 10s pages and a 10s intent read, plus database time.
  const statusTimeout = stage === 'paid' && !canRecover ? 15000 : 45000;
  const post = useCallback(async (action: 'open' | 'status' | 'retry', selection?: Recovery) => {
    const response = await fetch(endpoint, { method: 'POST', ...(action === 'status' && { signal: AbortSignal.timeout(statusTimeout) }), cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, key: attempt, ...(selection && { checkoutGeneration: selection.checkoutGeneration, quote: selection.quote }) }) });
    return { response, result: await response.json() as Status };
  }, [endpoint, attempt, statusTimeout]);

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
      if (response.status === 429) setNotice('Checkout is busy. Keep this bill and check again in five minutes.');
      else setNotice('');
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

  useEffect(() => {
    if (stage !== 'paid') return;
    const refresh = () => { if (!document.hidden && navigator.onLine) void check(); };
    const timer = dispatch ? window.setInterval(refresh, 30000) : undefined;
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [stage, dispatch, check]);

  useEffect(() => {
    if (!liveFood) return;
    let pending: AbortController | undefined;
    const update = async () => {
      if (pending || document.hidden || !navigator.onLine) return;
      const request = new AbortController();
      pending = request;
      const timeout = window.setTimeout(() => request.abort(), 8000);
      try {
        const response = await fetch(endpoint, { method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'progress', key: attempt }),
          signal: request.signal });
        if (!response.ok) return;
        const result: { kind?: unknown; progress?: unknown } = await response.json();
        if (!request.signal.aborted && result.kind === 'progress' && foodStage(result.progress))
          setFood({ key: attempt, stage: result.progress });
      } catch { /* Keep the last confirmed state during a temporary loss of connection. */ }
      finally { window.clearTimeout(timeout); pending = undefined; }
    };
    void update();
    const timer = window.setInterval(() => void update(), 10000);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('online', update);
    return () => {
      pending?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('online', update);
    };
  }, [attempt, endpoint, liveFood]);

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
      } else if (response.status === 429) {
        setNotice('Checkout is busy. Keep this bill and try again in five minutes.');
      } else if (response.status === 409) {
        setBlocked(true);
        setNotice(result.kind === 'routing_unavailable'
          ? 'Kitchen routing is unavailable. Ask staff to check the venue and stations. No payment was started.'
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

  const ready = stage === 'ready';
  const paid = stage === 'paid';
  const pending = stage === 'checking';
  const open = stage === 'open';
  const review = stage === 'retry_review';
  const statusLabel = paid ? 'Payment Confirmed' : pending ? offline ? 'Connection Lost • Pending' : 'Payment Pending'
    : open ? 'Payment not completed' : 'Checkout expired';
  const refundMessage = [
    bill.refunds?.refundedCents ? `${format(bill.refunds.refundedCents)} refunded.` : '',
    bill.refunds?.pendingCents ? `${format(bill.refunds.pendingCents)} pending verification.` : '',
    bill.refunds?.needsFollowUp ? 'Ask staff about the refund.' : '',
  ].filter(Boolean).join(' ');
  const paidMessage = dispatch === 'sent' && receiptHref ? 'Test order sent to the kitchen.'
    : dispatch === 'sent' ? 'Test order sent to the kitchen. No receipt was issued.'
    : dispatch === 'review' ? 'Payment was confirmed. An item became unavailable and was sent to staff for refund review.'
    : dispatch === 'held' ? 'Payment was confirmed, but the test order was not sent. Ask a manager to check the venue, table and stations.'
    : summary.needsReconciliation ? 'Payment confirmed. Ask a manager to check this order before ordering again.'
    : receiptHref ? 'This Sandbox payment did not send a kitchen order.' : 'No kitchen order or receipt was issued by this test.';
  const statusPill = <p className="s14-pill" data-tone={paid ? 'paid' : pending ? 'pending' : 'unpaid'} role="status">
    <Icon name={paid ? 'check' : pending ? offline ? 'wifi' : 'clock' : 'alert'} />{statusLabel}
  </p>;
  const checkoutAction = (stage === 'retryable' || review) && recovery
    ? <button className="s13-checkout" type="button" disabled={busy || refreshing || offline} onClick={() => void checkout(recovery)}>
      <Icon name="refresh" />{busy ? 'Checking bill…' : review ? 'Accept updated bill & retry' : 'Try payment again'}
    </button>
    : pending || stage === 'retry_blocked'
      ? <button className="s13-checkout" type="button" disabled={busy || refreshing || offline} onClick={() => void check()}>
        <Icon name="refresh" />{refreshing ? 'Checking status…' : 'Check status again'}
      </button>
      : blocked || expired
        ? cartHref ? <a className={ready ? undefined : 's14-secondary'} href={cartHref}>Return to cart</a>
          : ready ? <p className="s13-message">Ask staff for help with this bill.</p> : null
        : <button className="s13-checkout" type="button" disabled={busy || offline} onClick={() => void checkout()}>
          <Icon name={open ? 'refresh' : 'lock'} />{busy ? 'Connecting to Stripe…' : open ? 'Resume secure checkout' : 'Continue to secure checkout'}
        </button>;
  const heading = review ? 'Review changed bill' : pending ? 'Checking payment'
    : open ? 'Payment was not completed' : 'Payment link expired';
  const description = open ? 'Your order is still saved. Resume the same Stripe checkout. If your card was declined, try a different card there.'
    : pending ? offline ? 'Your connection dropped while checking your payment. Your order is saved while we wait to reconnect.'
      : 'Your order is saved while we verify the outcome with Stripe. Don’t pay again while it’s unknown.'
    : review ? 'Review the available items and new total before opening another checkout.'
    : stage === 'retryable' ? 'Stripe confirmed the previous checkout expired without payment. You can try again with the same order reference.'
    : stage === 'retry_blocked' ? 'No new payment attempt was started.' : 'This link can no longer accept payment.';
  const venue = ready ? bill.table.venueName : `${bill.table.venueName} • ${location}`;

  return <div className={ready ? 's13-page' : 's13-page s14-page'}>
    <header className="s13-bar"><div>
      <span className="s13-restaurant"><Icon name="restaurant" /></span>
      <span className="s13-venue" title={venue}>{venue}</span>
      {ready ? <a className="s13-receipt" href="#bill-summary" aria-label="View order summary"><Icon name="receipt" /></a>
        : <button className="s13-receipt s14-summary-button" type="button" aria-label="View order summary" onClick={() => {
          const details = orderDetails.current;
          if (!details) return;
          details.open = true;
          details.querySelector('summary')?.focus();
          details.scrollIntoView?.({ block: 'start' });
        }}><Icon name="receipt" /></button>}
    </div></header>
    {ready ? <main className="s13-main">
      <section className="s13-intro" aria-label="Payment status">
        <span className="s13-pill"><i aria-hidden="true" />{blocked ? 'Review required' : 'Ready to Pay'}</span>
        <h1>Review &amp; pay your bill</h1>
      </section>
      <section className="s13-reference" aria-label="Order reference">
        <div><span>Order Reference</span><strong>#{summary.reference}</strong></div>
        <div><span>Location</span><strong>{location}</strong></div>
      </section>
      <section className="s13-card" id="bill-summary" aria-labelledby="bill-heading">
        <div className="s13-summary-bar"><h2 id="bill-heading">Order Summary</h2><span>{count} {count === 1 ? 'item' : 'items'}</span></div>
        <BillLines lines={bill.lines} />
        <div className="s13-totals"><div><span>Subtotal</span><span>{format(bill.totalCents)}</span></div>
          <div><strong>Total</strong><strong>{format(bill.totalCents)}</strong></div></div>
      </section>
      {notice && <p className="s13-message" role="alert">{notice}</p>}
      {checkoutAction}
      <aside className="s13-security" aria-label="Payment security information"><Icon name="info" /><p>
        Stripe hosts card entry securely. Return to this bill in the same browser to check or resume payment.
      </p></aside>
      <p className="s13-test">Stripe test mode only. No real charge.</p>
    </main> : <main className="s13-main s14-main">
      {paid ? <section className="s14-paid s14-card" aria-label="Payment status">
        <div className="s14-paid-top">{statusPill}</div>
        <h1>{format(bill.totalCents)}</h1>
        <p>Paid via Stripe Checkout (Sandbox).</p>
        <dl className="s14-paid-reference" aria-label="Order reference">
          <div><dt>Order Reference</dt><dd>#{summary.reference}</dd></div>
          <div><dt>Table Location</dt><dd>{location}</dd></div>
        </dl>
      </section> : <>
        <section className="s14-intro" aria-label="Payment status">
          {statusPill}<h1>{heading}</h1><p>{description}</p>
        </section>
        <section className="s14-card s14-bill" aria-label="Order reference">
          <dl>
            <div><dt>Order Reference</dt><dd>#{summary.reference}</dd></div>
            <div><dt>{review ? 'Previous Total' : pending ? 'Total' : 'Total Due'}</dt><dd>{format(bill.totalCents)}</dd></div>
            <div><dt>Location</dt><dd>{location}</dd></div>
          </dl>
        </section>
      </>}

      {review && recovery?.lines && recovery.totalCents !== undefined &&
        <section className="s13-card" aria-labelledby="retry-review">
          <div className="s13-summary-bar"><h2 id="retry-review">Updated order summary</h2></div>
          <BillLines lines={recovery.lines} />
          <div className="s13-totals"><div><span>Previous total</span><span>{format(recovery.previousTotalCents ?? bill.totalCents)}</span></div>
            <div><strong>Updated total</strong><strong>{format(recovery.totalCents)}</strong></div></div>
        </section>}

      {paid ? <section className="s14-card s14-progress" aria-label="Food progress">
        <div><h2>Food Progress</h2><Icon name="kitchen" /></div>
        <p aria-live="polite">{dispatch === 'sent'
          ? currentFood === 'cancelled' ? 'Order cancelled' : foodSteps.find(([value]) => value === currentFood)?.[1]
          : dispatch === 'review' ? 'Staff review needed' : 'Kitchen dispatch not confirmed'}</p>
        {liveFood && currentFood !== 'cancelled' && <ol aria-label="Confirmed kitchen stage">
          {foodSteps.map(([value, label], index) => <li key={value}
            data-complete={index < foodSteps.findIndex(([step]) => step === currentFood) || undefined}
            aria-current={value === currentFood ? 'step' : undefined}>{label}</li>)}
        </ol>}
        {refundMessage && <p className="s13-message" role="status">{refundMessage}</p>}
        <p className="s13-message">{liveFood && currentFood === 'cancelled' ? 'Ask staff about this order.' : paidMessage}</p>
      </section> : pending ? <>
        <section className="s14-card s14-pending" aria-label="Payment outcome">
          <Icon name="clock" /><div><h2>Payment outcome: Pending verification</h2><p>Waiting to verify Stripe Checkout.</p></div>
        </section>
        <section className="s14-card s14-pending" aria-label="Food progress">
          <Icon name="kitchen" /><div><h2>Food progress: Not confirmed</h2><p>Kitchen status will be shown once payment is confirmed.</p></div>
        </section>
      </> : <section className="s14-card s14-outcome" aria-label="Payment and food progress">
        <dl>
          <div><dt><Icon name="card" />Payment Outcome</dt><dd>{open ? 'Not completed' : 'Checkout expired'}</dd></div>
          <div><dt><Icon name="kitchen" />Food Progress</dt><dd>Order not sent to kitchen yet</dd></div>
        </dl>
      </section>}

      <aside className="s14-note" aria-label="Order recovery"><Icon name="info" /><p>
        Reopening this page recovers <strong>#{summary.reference}</strong>{pending
          ? ' so you can check the outcome without paying again.' : paid ? ' so you can check your confirmed payment.'
            : ' so you can complete payment on the same bill.'}
      </p></aside>
      {notice && !paid && <p className="s13-message" role="alert">{notice}</p>}
      <div className="s14-actions">
        {paid ? receiptHref && <a className="s13-checkout" href={receiptHref}><Icon name="receipt" />View receipt</a> : checkoutAction}
        {!paid && <>
          <button className="s14-secondary" type="button" aria-expanded={showHelp} aria-controls="s14-server-help"
            onClick={() => setShowHelp(value => !value)}><Icon name="help" />Ask Server for Help</button>
          <p className="s14-help s14-note" id="s14-server-help" hidden={!showHelp}>
            Show this screen to a member of staff and quote <strong>#{summary.reference}</strong>. This button doesn’t send a request.
          </p>
        </>}
      </div>
      <details className="s13-card s14-details" id="bill-summary" ref={orderDetails}>
        <summary>{review ? 'Previous order details' : 'Order details'} · {count} {count === 1 ? 'item' : 'items'}</summary>
        <BillLines lines={bill.lines} />
      </details>
      <p className="s13-test">Stripe test mode only. No real charge.</p>
    </main>}
  </div>;
}
