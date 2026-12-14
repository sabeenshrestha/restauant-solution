'use client';

import Image from 'next/image';
import { useState, type FormEvent } from 'react';
import { staffApi } from '../../../../../../state/staff-api';

type Table = { id: string, label: string, floor: string, venueName: string, revision: number };
type TableQrState = { version: number, code?: { url: string, image: string } };

export default function TableQrPanel({ venue, tables }: { venue: string, tables: Table[] }) {
  const [tableId, setTableId] = useState(tables[0]?.id ?? '');
  const [issued, setIssued] = useState<Record<string, TableQrState>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState('');
  const [conflict, setConflict] = useState(false);
  const [issue, { isLoading }] = staffApi.useIssueTableQrMutation();
  const table = tables.find(row => row.id === tableId);
  if (!table) return <p>Configure at least one floor and table in Venue settings first.</p>;
  const current = issued[tableId];
  const result = current?.code;
  const revision = current?.version ?? table.revision;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!table || isLoading || conflict || (revision > 0 && !confirmed)) return;
    setMessage('');
    setConfirmed(false);
    // Replacement can commit before the response. Preserve the version, not the old links.
    setIssued(before => ({ ...before, [table.id]: { version: revision } }));
    try {
      const saved = await issue({ venue, table: table.id, revision }).unwrap();
      setIssued(before => ({ ...before, [table.id]: {
        version: saved.version, code: { url: saved.url, image: saved.image },
      } }));
    } catch (error) {
      if (error && typeof error === 'object' && 'status' in error && error.status === 409) {
        setConflict(true);
        setMessage('This code changed. Reload this page before issuing another code.');
      } else {
        setMessage('Could not issue the table code. Reload to check the current code status before trying again.');
        setConflict(true);
      }
    }
  }

  return <div className="qr-flow staff-operation">
    <p>Download and keep the QR image when you issue it. Replacing a code disables its previous printed copies.</p>
    <form onSubmit={submit}>
      <label>Table
        <select value={tableId} disabled={isLoading} onChange={event => {
          setTableId(event.target.value);
          setConfirmed(false);
        }}>
          {tables.map(row => <option key={row.id} value={row.id}>{row.floor}: {row.label}</option>)}
        </select>
      </label>
      {revision > 0 && <label><input type="checkbox" checked={confirmed} disabled={isLoading || conflict}
        onChange={event => setConfirmed(event.target.checked)} /> Replace the current printed QR code</label>}
      <button type="submit" disabled={isLoading || conflict || (revision > 0 && !confirmed)}>
        {revision ? 'Replace code' : 'Issue code'}
      </button>
    </form>
    {message && <p role="alert">{message} <button type="button" onClick={() => window.location.reload()}>Reload</button></p>}
    {result && !isLoading && !conflict && <section className="rs-qr-result" aria-label="Issued table code">
      <div className="rs-qr-card rs-guest-card">
        <p className="rs-eyebrow">{table.venueName}</p><p>{table.floor} · {table.label}</p>
        <h2>Scan for the table menu</h2>
        <Image src={result.image} alt={`Ordering QR for ${table.floor}: ${table.label}`} width={256} height={256} unoptimized />
      </div>
      <p><button type="button" onClick={() => window.print()}>Print table card</button></p>
      <p><a href={result.image} download={`table-${table.id}-qr.png`}>Download QR image</a></p>
      <p><a href={result.url} target="_blank" rel="noreferrer">Open guest table page</a></p>
    </section>}
  </div>;
}
