'use client';

import Image from 'next/image';
import { useState, type FormEvent } from 'react';
import { staffApi } from '../../../../../../state/staff-api';

type Table = { id: string, label: string, floor: string, venueName: string, revision: number };
type TableQrState = { version: number, code?: { url: string, image: string } };

export default function TableQrPanel({ venue, tables }: { venue: string, tables: Table[] }) {
  const [tableId, setTableId] = useState(tables[0]?.id ?? '');
  const [issued, setIssued] = useState<Record<string, TableQrState>>({});
  const [confirmed, setConfirmed] = useState<number | null>(null);
  const [existingLink, setExistingLink] = useState('');
  const [message, setMessage] = useState('');
  const [conflict, setConflict] = useState(false);
  const [issue, { isLoading }] = staffApi.useIssueTableQrMutation();
  const table = tables.find(row => row.id === tableId);
  const { currentData: savedCode, isFetching, isError } = staffApi.useTableQrQuery(
    { venue, table: tableId }, { skip: !table || table.revision === 0, refetchOnMountOrArgChange: true },
  );
  if (!table) return <p>Configure at least one floor and table in Venue settings first.</p>;
  const current = issued[tableId];
  const revision = Math.max(current?.version ?? 0, savedCode?.version ?? table.revision);
  const result = (savedCode?.version === revision ? savedCode.code : null)
    ?? (current?.version === revision ? current.code : undefined);
  const busy = isLoading || isFetching;
  const reprintMissing = revision > 0 && !busy && !result && !conflict && !isError;
  const replacementConfirmed = confirmed === revision;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!table || busy || conflict || isError || (revision > 0 && !replacementConfirmed)) return;
    await save();
  }

  async function restore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reprintMissing || !existingLink) return;
    let token: string | undefined;
    try {
      const url = new URL(existingLink.trim());
      if (url.origin === window.location.origin && !url.search && !url.hash && !url.username && !url.password)
        token = /^\/t\/([A-Za-z0-9_-]{43})$/.exec(url.pathname)?.[1];
    } catch { /* Show the same validation message for malformed links. */ }
    if (!token) {
      setMessage('Paste the full guest table link from this site.');
      return;
    }
    setExistingLink('');
    await save(token);
  }

  async function save(restoreToken?: string) {
    if (!table) return;
    setMessage('');
    setConfirmed(null);
    // Replacement can commit before the response. Preserve the version, not the old links.
    setIssued(before => ({ ...before, [table.id]: { version: revision } }));
    try {
      const saved = await issue({ venue, table: table.id, revision, restoreToken }).unwrap();
      setIssued(before => ({ ...before, [table.id]: {
        version: saved.version, code: { url: saved.url, image: saved.image },
      } }));
    } catch (error) {
      if (restoreToken && error && typeof error === 'object' && 'status' in error && error.status === 422) {
        setMessage('That link is not the current code for this table.');
      } else if (error && typeof error === 'object' && 'status' in error && error.status === 409) {
        setConflict(true);
        setMessage('This code changed. Reload this page before issuing another code.');
      } else {
        setMessage('Could not issue the table code. Reload to check the current code status before trying again.');
        setConflict(true);
      }
    }
  }

  return <div className="qr-flow staff-operation">
    <p>View, download or print the current QR without replacing it. Replacing a code disables its previous printed copies.</p>
    <form onSubmit={submit}>
      <label>Table
        <select value={tableId} disabled={isLoading} onChange={event => {
          setTableId(event.target.value);
          setConfirmed(null);
          setExistingLink('');
          setMessage('');
        }}>
          {tables.map(row => <option key={row.id} value={row.id}>{row.floor}: {row.label}</option>)}
        </select>
      </label>
      {revision > 0 && <label><input type="checkbox" checked={replacementConfirmed} disabled={busy || conflict || isError}
        onChange={event => setConfirmed(event.target.checked ? revision : null)} /> Replace the current printed QR code</label>}
      <button type="submit" disabled={busy || conflict || isError || (revision > 0 && !replacementConfirmed)}>
        {revision ? 'Replace code' : 'Issue code'}
      </button>
    </form>
    {isFetching && <p role="status">Loading current QR code…</p>}
    {isError && !conflict && <p role="alert">Could not load the current QR code. Reload this page to try again.</p>}
    {reprintMissing && <form onSubmit={restore}>
      <p>This QR still works, but no printable copy is saved. Paste the guest link from your saved copy to show it here without replacing the code.</p>
      <label>Existing guest link
        <input type="url" autoComplete="off" maxLength={512} value={existingLink}
          onChange={event => setExistingLink(event.target.value)} />
      </label>
      <button type="submit" disabled={!existingLink}>Restore printable copy</button>
    </form>}
    {message && <p role="alert">{message} <button type="button" onClick={() => window.location.reload()}>Reload</button></p>}
    {result && !busy && !conflict && !isError && <section className="rs-qr-result" aria-label="Current table code">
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
