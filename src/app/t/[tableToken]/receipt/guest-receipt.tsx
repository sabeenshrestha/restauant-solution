import './guest-receipt.css';

type Receipt = {
  reference: string; paidAt: string; timeZone: string; totalCents: number;
  refunds?: { pendingCents: number; refundedCents: number; needsFollowUp: boolean };
  table: { venueName: string; floorName: string; tableLabel: string };
  lines: { id: string; name: string; choices: string[]; quantity: number; unitCents: number }[];
};
const glyphs = {
  place: 'M4 3v7a3 3 0 0 0 6 0V3M7 3v19M16 3v11h4M20 3c-2 0-4 2-4 4v7m4-11v19',
  receipt: 'M6 3l2 2 2-2 2 2 2-2 2 2 2-2v16a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3h3zm0 13h9v3a2 2 0 0 0 2 2M9 8h6m-6 3h6',
  check: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM7 12l3 3 6-6',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM12 11v6m0-10h.01',
  shield: 'M12 2l8 3v6c0 5-3 8-8 11-5-3-8-6-8-11V5zm-4 9 3 3 5-5',
  newRound: 'M2 3h3l3 11h11l3-8h-5M8 14l-2 3h13M12 2v8m-4-4h8M8 21h.01M19 21h.01',
  help: 'M2 19h20M4 16a8 8 0 0 1 16 0zM12 5V3',
  menu: 'm3 3 17 17M3 3v6l4 4 4-4-4-4m13-2-8 8m-3 3-6 6M20 3v5l-5 5',
  order: 'M5 7h14l1 14H4zM9 9V5a3 3 0 0 1 6 0v4',
};
function Icon({ name }: { name: keyof typeof glyphs }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
    strokeLinecap="round" strokeLinejoin="round"><path d={glyphs[name]} /></svg>;
}
const aud = (cents: number) => `A$${(cents / 100).toFixed(2)}`;

function receiptTime(iso: string, timeZone: string) {
  try { return new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(iso)); }
  catch { return `${new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(iso))} UTC`; }
}

export function GuestReceipt({ receipt, menuHref, roundHref }: { receipt: Receipt; menuHref: string; roundHref: string }) {
  const { table, lines, totalCents, reference, paidAt, timeZone, refunds } = receipt;
  const location = `${table.floorName} ${table.tableLabel}`;
  const count = lines.reduce((n, line) => n + line.quantity, 0);
  return <div className="s15" id="s15-status">
    <header className="s15-bar"><div>
      <Icon name="place" /><span title={`${table.venueName} · ${table.tableLabel}`}>{table.venueName} · {table.tableLabel}</span>
      <a href="#purchased-lines" aria-label="View purchased lines"><Icon name="receipt" /></a>
    </div></header>
    <main className="s15-main">
      <section className="s15-card s15-paid" aria-label="Paid receipt">
        <div className="s15-paid-top"><p className="s15-pill"><Icon name="check" />Paid • Receipt Granted</p><span>{location}</span></div>
        <p>Total Paid (AUD)</p><h1>{aud(totalCents)}</h1>
        <dl className="s15-meta">
          <div><dt>Original Reference</dt><dd>#{reference}</dd></div>
          <div><dt>Paid Time</dt><dd><time dateTime={paidAt}>{receiptTime(paidAt, timeZone)}</time></dd></div>
        </dl>
      </section>
      <section className="s15-card s15-lines" id="purchased-lines" aria-labelledby="purchase-title">
        <div className="s15-lines-head"><h2 id="purchase-title">Purchased Lines</h2><span>{count} {count === 1 ? 'item' : 'items'}</span></div>
        <ul>{lines.map(line => <li key={line.id}>
          <b>{line.quantity}x</b><span>{line.name}{line.choices.length > 0 && <small>{line.choices.join(' · ')}</small>}</span>
          <strong>{aud(line.quantity * line.unitCents)}</strong>
        </li>)}</ul>
        <div className="s15-total"><strong>Total Paid</strong><strong>{aud(totalCents)}</strong></div>
      </section>
      <section className="s15-card s15-refund" aria-label="Refund status">
        <Icon name="info" /><h2>Refund Status</h2><span>{!refunds ? 'Not available in Sandbox'
          : refunds.pendingCents ? 'Pending verification' : refunds.needsFollowUp ? 'Follow-up needed'
            : refunds.refundedCents ? 'Confirmed by Stripe' : 'No refund recorded'}</span>
        {refunds && (refunds.refundedCents > 0 || refunds.pendingCents > 0 || refunds.needsFollowUp) &&
          <dl className="s15-refund-balances">
            {refunds.refundedCents > 0 && <>
              <div><dt>Refund confirmed</dt><dd>{aud(refunds.refundedCents)}</dd></div>
              <div><dt>Net paid after refunds</dt><dd>{aud(totalCents - refunds.refundedCents)}</dd></div>
            </>}
            {refunds.pendingCents > 0 && <div><dt>Refund pending</dt><dd>{aud(refunds.pendingCents)}</dd></div>}
            {refunds.needsFollowUp && <div><dt>Follow-up needed</dt><dd>Ask staff to check your refund.</dd></div>}
          </dl>}
      </section>
      <aside className="s15-card s15-note">
        <Icon name="shield" /><p>Need a paid-order correction? Ask your server at {location}. Staff handle all post-payment adjustments. No email required. This Sandbox receipt is available only on the browser that started checkout.</p>
      </aside>
      <div className="s15-actions">
        <a className="s15-primary" href={`${roundHref}#menu`}><Icon name="newRound" />Start Another Round (New Receipt)</a>
        <a className="s15-secondary" href={`${menuHref}#table-help`}><Icon name="help" />Request Table Help</a>
      </div>
    </main>
    <nav className="s15-nav" aria-label="Table navigation"><div>
      <a href={`${menuHref}#menu`}><Icon name="menu" />Menu</a>
      <a href={`${menuHref}#order`}><Icon name="order" />Order</a>
      <a href="#s15-status" aria-current="page"><Icon name="receipt" />Status</a>
    </div></nav>
  </div>;
}
