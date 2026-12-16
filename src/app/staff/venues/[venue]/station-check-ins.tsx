'use client';

import { useEffect, useState } from 'react';
import { staffApi } from '../../../../state/staff-api';
import { heartbeatInterval, heartbeatStaleAfter } from '../../../../state/service-queue-types';

export function StationCheckIns({ venue, stationId, online }: { venue: string; stationId: string; online: boolean }) {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState<'sending' | 'sent' | 'failed'>('sending');
  const [send] = staffApi.useReportStationHeartbeatMutation();
  useEffect(() => {
    if (!enabled || !online) return;
    let cancelled = false;
    let pending: ReturnType<typeof send> | undefined;
    async function checkIn() {
      if (cancelled || pending || document.visibilityState !== 'visible') return;
      pending = send({ venue, stationId });
      try {
        await pending.unwrap();
        if (!cancelled) setStatus('sent');
      } catch {
        if (!cancelled) setStatus('failed');
      } finally { pending = undefined; }
    }
    void checkIn();
    const timer = window.setInterval(() => void checkIn(), heartbeatInterval);
    const visible = () => void checkIn();
    document.addEventListener('visibilitychange', visible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
      pending?.abort();
    };
  }, [enabled, online, send, stationId, venue]);

  return <div className="rs-station-check-in">
    <button type="button" disabled={!enabled && !online} onClick={() => {
      if (!enabled) setStatus('sending');
      setEnabled(!enabled);
    }}>{enabled ? 'Stop station check-ins' : 'Start station check-ins'}</button>
    <p role="status">{!enabled ? 'Check-ins run while this station board is visible.'
      : !online ? 'Offline. Check-ins resume when you reconnect.'
      : status === 'failed' ? 'Last check-in failed. Retrying while this board is visible.'
      : status === 'sending' ? 'Sending first check-in…' : 'Station check-ins active while this board is visible.'}</p>
  </div>;
}

export function StationPresence({ at, now, stale }: { at?: string | null; now: number; stale: boolean }) {
  if (!at) return <span>{stale ? 'Check-in status unavailable' : 'No check-in recorded'}</span>;
  const age = Math.max(0, now - Date.parse(at));
  const state = stale ? 'Last known check-in' : age < heartbeatStaleAfter ? 'Checked in recently' : 'No recent check-in';
  return <span>{state} · <time dateTime={at}>{new Date(at).toLocaleString('en-AU')}</time></span>;
}
