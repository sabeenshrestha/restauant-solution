'use client';

import { useRef, useState } from 'react';
import type { MenuEditorData, MenuItem } from '../../../../../../../state/menu-types';

type Target = { itemId: string; optionId?: string; label: string; soldOut: boolean };

export function MenuAvailability({ initial, venue, scope }: { initial: MenuEditorData; venue: string; scope: string }) {
  const [menu, setMenu] = useState(initial);
  const [filter, setFilter] = useState('');
  const [pending, setPending] = useState<Target>();
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const lock = useRef(false);
  const base = `/api/v1/venues/${encodeURIComponent(venue)}/menu`;
  const items = menu.items.filter(item => item.name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));

  async function refresh() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice('');
    setPending(undefined);
    try {
      const response = await fetch(base, { cache: 'no-store', headers: { 'X-Staff-Scope': scope } });
      if (!response.ok) throw new Error('Menu unavailable');
      setMenu(await response.json());
      setStale(false);
      setNotice('Published menu refreshed. Review before changing availability.');
    } catch {
      setStale(true);
      setNotice('Could not refresh the published menu. Check your connection and staff sign-in.');
    } finally { setBusy(false); lock.current = false; }
  }

  async function save() {
    if (!pending || stale || lock.current) return;
    const target = pending;
    lock.current = true;
    setBusy(true);
    setNotice('');
    try {
      const response = await fetch(`${base}/items/${encodeURIComponent(target.itemId)}/availability`, {
        method: 'PATCH', cache: 'no-store',
        headers: { 'X-Staff-Scope': scope, 'Content-Type': 'application/json', 'If-Match': `"${menu.revision}"` },
        body: JSON.stringify({ soldOut: target.soldOut, ...(target.optionId && { optionId: target.optionId }) }),
      });
      const result = await response.json();
      if (!response.ok || !Number.isSafeInteger(result.revision) || result.itemId !== target.itemId ||
          result.soldOut !== target.soldOut) {
        setStale(true);
        setNotice(result.message ?? 'The change could not be confirmed. Refresh before retrying.');
        return;
      }
      const update = (item: MenuItem) => item.id !== target.itemId ? item : !target.optionId
        ? { ...item, soldOut: target.soldOut }
        : { ...item, choices: item.choices?.map(group => ({ ...group, options: group.options.map(option =>
          option.id === target.optionId ? { ...option, soldOut: target.soldOut } : option) })) };
      setMenu(current => ({ ...current, revision: result.revision, items: current.items.map(update) }));
      setNotice(`${target.label} is now ${target.soldOut ? 'sold out' : 'available'}.`);
    } catch {
      setStale(true);
      setNotice('The change could not be confirmed. Refresh before retrying.');
    } finally { setPending(undefined); lock.current = false; setBusy(false); }
  }

  return <section className="venue-settings" aria-label="Published menu availability">
    <p>{menu.revision ? `Published revision ${menu.revision}` : 'Publish a menu before changing live availability.'}</p>
    <button type="button" disabled={busy} onClick={() => void refresh()}>Refresh published menu</button>
    {notice && <p role="status">{notice}</p>}
    {stale && <p>Availability controls are paused until this view is refreshed.</p>}
    <label>Find a published dish <input type="search" value={filter} onChange={event => setFilter(event.target.value)} /></label>
    {pending && <section className="rs-guest-card" aria-label="Confirm live change">
      <h2>{pending.soldOut ? 'Mark sold out?' : 'Restore availability?'}</h2>
      <p>{pending.label}. This changes the published menu now. Existing orders remain unchanged.</p>
      <button type="button" disabled={busy} onClick={() => void save()}>Confirm live change</button>{' '}
      <button type="button" disabled={busy} onClick={() => setPending(undefined)}>Keep current availability</button>
    </section>}
    {menu.revision > 0 && !items.length && <p>No published dishes match.</p>}
    {items.map(item => <section className="rs-guest-card" key={item.id}>
      <h2>{item.name}</h2>
      <p>{item.soldOut ? 'Dish marked sold out' : 'Dish not marked sold out'}</p>
      <button type="button" disabled={busy || stale || !!pending} onClick={() => setPending({
        label: item.name, itemId: item.id, soldOut: !item.soldOut,
      })}>{item.soldOut ? 'Restore dish' : 'Mark dish sold out'}</button>
      {item.choices?.map(group => <fieldset key={group.id}><legend>{group.name}</legend>
        {group.options.map(option => <div key={option.id}><p>{option.name} · {option.soldOut ? 'Sold out' : 'Not marked sold out'}</p>
          <button type="button" disabled={busy || stale || !!pending} onClick={() => setPending({
            label: `${item.name}: ${group.name} · ${option.name}`, itemId: item.id, optionId: option.id, soldOut: !option.soldOut,
          })}>{option.soldOut ? `Restore ${option.name}` : `Mark ${option.name} sold out`}</button>
        </div>)}
      </fieldset>)}
    </section>)}
  </section>;
}
