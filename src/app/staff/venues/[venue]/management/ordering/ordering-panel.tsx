'use client';

import { useEffect, useState } from 'react';
import { staffApi } from '../../../../../../state/staff-api';
import type { OrderingControl } from '../../../../../../state/ordering-control-types';

export function OrderingPanel({ venue, initial }: { venue: string; initial: OrderingControl }) {
  const live = staffApi.useOrderingControlQuery(venue, { pollingInterval: 15000, skipPollingIfUnfocused: true });
  const [update, saving] = staffApi.useUpdateOrderingControlMutation();
  const [lastWrite, setLastWrite] = useState<OrderingControl>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const { refetch } = live;
  const current = live.currentData ?? initial;
  const state = lastWrite && lastWrite.version > current.version ? lastWrite : current;

  useEffect(() => {
    function refresh() {
      if (document.visibilityState === 'visible') void refetch();
    }
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [refetch]);

  async function refresh() {
    try {
      await refetch().unwrap();
      setNeedsRefresh(false);
    } catch {
      setError('Couldn’t verify the latest ordering status. Try refreshing again.');
    }
  }

  const [confirmPause, setConfirmPause] = useState(false);
  const cannotChange = saving.isLoading || live.isError || needsRefresh || live.isLoading;

  async function change(paused: boolean) {
    if (cannotChange || state.paused === paused) return;
    setConfirmPause(false);
    setNotice('');
    setError('');
    try {
      const next = await update({ venue, paused, version: state.version }).unwrap();
      setLastWrite(next);
      setNotice(paused ? 'New orders paused.' : 'Pause lifted. Service hours still apply.');
    } catch (caught) {
      const status = caught && typeof caught === 'object' && 'status' in caught ? caught.status : null;
      setError(status === 409 ? 'Ordering changed in another session. Check the current status before trying again.'
        : 'Couldn’t confirm the change. Refresh the ordering status before trying again.');
      setNeedsRefresh(true);
      await refresh();
    }
  }

  const label = state.paused ? 'Paused'
    : state.service === 'open' ? 'Accepting new orders'
    : state.service === 'outside_hours' ? 'Closed outside service hours'
    : 'Closed: service hours unavailable';
  return <section className="staff-operation rs-guest-card" aria-label="New order availability">
    <h2>{label}</h2>
    <p>Service hours use {state.timeZone}. Resuming doesn’t open the venue outside service hours.</p>
    <p>This setting applies to new orders only. It does not edit existing order records.</p>
    {(live.isError || needsRefresh) && <p role="status">The latest ordering status couldn’t be verified. Refresh before changing it.</p>}
    <button type="button" onClick={() => state.paused ? void change(false) : setConfirmPause(true)} disabled={cannotChange}>
      {saving.isLoading ? 'Saving…' : state.paused ? 'Resume new orders' : 'Pause new orders'}
    </button>
    {' '}<button type="button" onClick={() => { setError(''); void refresh(); }} disabled={saving.isLoading || live.isFetching}>
      Refresh ordering status
    </button>
    {confirmPause && !state.paused && <section className="rs-confirm-panel" aria-label="Confirm ordering pause">
      <h3>Pause new orders?</h3>
      <p>This changes new-order availability only. Existing order records aren’t edited.</p>
      <button type="button" disabled={cannotChange} onClick={() => void change(true)}>Confirm pause</button>{' '}
      <button type="button" onClick={() => setConfirmPause(false)}>Keep current setting</button>
    </section>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
