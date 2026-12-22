'use client';

import { useState } from 'react';
import './payment-handoff.css';

export function ClaimAssistedBill({ endpoint, attempt }: { endpoint: string; attempt: string }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  async function claim() {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      const submit = () => fetch(endpoint, { method: 'POST', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'claim', key: attempt }) });
      const exchange = async () => {
        let response = await submit();
        let result = await response.json();
        if (response.status === 428 && result.kind === 'device_required') {
          response = await submit();
          result = await response.json();
        }
        return { response, result };
      };
      const { response, result } = navigator.locks
        ? await navigator.locks.request(`claim:${attempt}`, exchange) : await exchange();
      if (response.ok && result.kind === 'claimed') window.location.reload();
      else setNotice('This link can’t be opened here. Use the original diner’s browser or ask staff to check the bill. Do not start a new payment.');
    } catch { setNotice('Couldn’t open this bill. Check your connection and try again on this device.'); }
    finally { setBusy(false); }
  }
  return <main className="s13-page"><div className="s13-main">
    <h1>Open your bill</h1>
    <p>Open this link on the diner’s device. It can only be claimed once and does not start a payment.</p>
    <button className="s13-checkout" type="button" disabled={busy} onClick={() => void claim()}>{busy ? 'Opening…' : 'Open bill on this device'}</button>
    {notice && <p className="s13-message" role="alert">{notice}</p>}
  </div></main>;
}
