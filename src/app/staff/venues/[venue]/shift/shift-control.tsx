'use client';

import { staffApi } from '../../../../../state/staff-api';

export default function ShiftControl({ venue }: { venue: string }) {
  const { currentData: shift, isFetching, error, refetch } = staffApi.useMyShiftQuery(venue);
  const [record, result] = staffApi.useRecordShiftMutation();
  if (error) return <div role="alert">Could not load this shift. <button type="button" onClick={refetch}>Retry</button></div>;
  if (!shift) return <p role="status">Checking shift…</p>;
  return <>
    <p role="status">{shift.clockedIn ? 'Clocked in' : 'Clocked out'}
      {shift.at && <> · <time dateTime={shift.at}>{new Date(shift.at).toLocaleString('en-AU')}</time></>}
    </p>
    <p>Clock events are visible to venue management. Signing out does not end a shift.</p>
    {result.error && <p role="alert">Could not confirm that change. Check the latest status before trying again.</p>}
    <button type="button" disabled={isFetching || result.isLoading}
      onClick={() => void record({ venue, version: shift.version, clockedIn: !shift.clockedIn })}>
      {shift.clockedIn ? 'Clock out' : 'Clock in'}
    </button>
  </>;
}
