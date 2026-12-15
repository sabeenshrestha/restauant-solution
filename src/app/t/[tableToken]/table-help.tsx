'use client';

import { useRef, useState } from 'react';

export function TableHelp({ url, destination, online }: { url: string; destination: string; online: boolean }) {
  const key = useRef<string>(null);
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [notice, setNotice] = useState('');
  const [invalid, setInvalid] = useState(false);

  async function send() {
    if (!online || inFlight.current || sent || invalid) return;
    inFlight.current = true;
    setSending(true);
    setNotice('');
    try {
      key.current ??= crypto.randomUUID();
      const response = await fetch(url, { method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(12_000),
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key.current },
        body: JSON.stringify({ kind: 'water' }) });
      const body = await response.json();
      if (response.ok && body.received === true) {
        setSent(true);
      } else if (body.code === 'already_requested') {
        setNotice('There is already a water request for your table.');
        setSent(true);
      } else if (body.code === 'table_unavailable') {
        setInvalid(true);
        setNotice('Scan the current QR code at your table or ask staff in person.');
      } else if (body.code === 'wait_before_requesting') {
        setNotice('Water was just marked delivered. Wait a moment or ask staff in person.');
      } else {
        throw new Error('Request not confirmed');
      }
    } catch {
      setNotice('We couldn’t confirm your request. Try again or ask staff in person.');
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  return <details className="s09-table-help rs-table-help">
    <summary>Need table help?</summary>
    <div className="rs-table-help-panel">
      <h2>Immediate table help</h2>
      <p>Sending help to <strong>{destination}</strong></p>
      <div className="rs-water-option"><strong>Water</strong><span>Refill water or bring fresh glasses</span></div>
      {sent
        ? <p role="status"><strong>{notice || 'Water request received.'}</strong> Staff can see it in Floor requests.</p>
        : <>
          {!online && <p role="status">You’re offline. Ask a staff member in person.</p>}
          {notice && <p role="status">{notice}</p>}
          {!invalid && <button className="cart-primary" type="button" onClick={send} disabled={!online || sending}>
            {sending ? 'Sending…' : 'Request water'}
          </button>}
        </>}
      <p>For anything else, ask a staff member in person.</p>
    </div>
  </details>;
}
