'use client';

import { useRef, useState } from 'react';
import type { FloorRequestKind } from '../../../state/floor-request-types';

const choices = {
  water: { label: 'Water', detail: 'Refill water or bring fresh glasses', action: 'Request water' },
  clearing: { label: 'Clearing', detail: 'Clear empty plates or glasses', action: 'Clear plates' },
} as const;

type Setup = { url: string; destination: string; online: boolean };
function HelpChoice({ url, online, kind }: Omit<Setup, 'destination'> & { kind: FloorRequestKind }) {
  const choice = choices[kind];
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
        body: JSON.stringify({ kind }) });
      const body = await response.json();
      if (response.ok && body.received === true) {
        setSent(true);
      } else if (body.code === 'already_requested') {
        setNotice(`A ${kind} request is already open for your table.`);
        setSent(true);
      } else if (body.code === 'table_unavailable') {
        setInvalid(true);
        setNotice('Scan the current QR code at your table or ask staff in person.');
      } else if (body.code === 'wait_before_requesting') {
        setNotice(`Your ${kind} request was just marked complete. Wait a moment or ask staff in person.`);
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

  return <section className="rs-table-help-option" aria-label={choice.label}>
    <strong>{choice.label}</strong><span>{choice.detail}</span>
    {sent
      ? <p role="status"><strong>{notice || `${choice.label} request received.`}</strong> Staff can see it in Floor requests.</p>
      : <>
        {notice && <p role="status">{notice}</p>}
        {!invalid && <button className="cart-primary" type="button" onClick={send} disabled={!online || sending}>
          {sending ? 'Sending…' : choice.action}
        </button>}
      </>}
  </section>;
}

export function TableHelp({ url, destination, online }: Setup) {
  return <details className="s09-table-help rs-table-help">
    <summary>Need table help?</summary>
    <div className="rs-table-help-panel">
      <h2>Immediate table help</h2>
      <p>Sending help to <strong>{destination}</strong></p>
      {!online && <p role="status">You’re offline. Ask a staff member in person.</p>}
      <HelpChoice url={url} online={online} kind="water" />
      <HelpChoice url={url} online={online} kind="clearing" />
      <p>For anything else, ask a staff member in person.</p>
    </div>
  </details>;
}
