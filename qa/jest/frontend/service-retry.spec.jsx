import { expect, jest, test } from '@jest/globals';
import { act, renderHook } from '@testing-library/react';
import { useOfflineService } from '../../../src/app/staff/venues/[venue]/use-offline-service';
import { staffApi } from '../../../src/state/staff-api';
import { offlineTransaction } from '../../../src/state/service-offline-store';

jest.mock('../../../src/state/staff-provider', () => ({ useStaffScope: () => ({ scope: 'staff', revision: 'a' }) }));
jest.mock('../../../src/state/staff-session-revision', () => ({ currentStaffRevision: () => 'a' }));
jest.mock('../../../src/state/staff-api', () => ({ staffApi: { useReplayOfflineServiceMutation: jest.fn() } }));
jest.mock('../../../src/state/service-offline-store', () => ({ offlineTransaction: jest.fn(), pruneOfflineStorage: async () => {} }));

test('automatic retry drains the next batch without another poll or manual refresh', async () => {
  jest.useFakeTimers();
  try {
    let saved = { key: 'staff:kitchen', deviceId: 'device',
      edits: Array.from({ length: 13 }, (_, i) => ({
        status: 'pending', occurredAt: new Date().toISOString(), body: { actionId: String(i) },
      })) };
    offlineTransaction.mockImplementation(async (_, update) => {
      if (update) saved = update(saved);
      return saved;
    });
    const send = jest.fn(({ actions }) => ({
      unwrap: async () => ({ results: actions.map(({ body }) => ({ actionId: body.actionId, status: 'applied' })) }),
    })).mockReturnValueOnce({ unwrap: async () => { throw Error('Offline'); } });
    staffApi.useReplayOfflineServiceMutation.mockReturnValue([send, {}]);
    const hook = renderHook(() => useOfflineService({
      venue: 'bistro', role: 'kitchen', fresh: true, connected: true, denied: false,
    }));
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => { await jest.advanceTimersByTimeAsync(10000); });
    expect(send.mock.calls.map(([body]) => body.actions.length)).toEqual([12, 12, 1]);
    expect(saved.edits.every(edit => edit.status === 'applied')).toBe(true);
    hook.unmount();
  } finally {
    jest.useRealTimers();
  }
});

test('a fresh queue checks manager decisions without replaying terminal reports', async () => {
  let saved = { key: 'staff:kitchen', deviceId: 'device', edits: [
    { status: 'conflict', conflictId: 'resolved', body: { ticketId: 'one' } },
    { status: 'blocked', conflictId: 'open', body: { ticketId: 'two' } },
  ] };
  offlineTransaction.mockImplementation(async (_, update) => {
    if (update) saved = update(saved);
    return saved;
  });
  const send = jest.fn(() => ({ unwrap: async () => ({ results: [], resolvedIds: ['resolved'] }) }));
  staffApi.useReplayOfflineServiceMutation.mockReturnValue([send, {}]);
  const snapshot = { role: 'cook', asOf: new Date().toISOString(), rows: [], stations: [] };
  const hook = renderHook(() => useOfflineService({
    venue: 'bistro', role: 'kitchen', fresh: true, connected: true, snapshot, denied: false,
  }));
  await act(async () => {});
  expect(send).toHaveBeenCalledWith({ venue: 'bistro', deviceId: 'device', conflictIds: ['resolved', 'open'] });
  expect(send.mock.calls.every(([body]) => !body.actions)).toBe(true);
  expect(hook.result.current.state.edits.map(e => e.conflictId)).toEqual(['open']);
  hook.unmount();
});
