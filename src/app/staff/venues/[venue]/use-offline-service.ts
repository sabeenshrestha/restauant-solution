'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useStaffScope } from '../../../../state/staff-provider';
import { currentStaffRevision } from '../../../../state/staff-session-revision';
import { staffApi } from '../../../../state/staff-api';
import { clearResolvedReports, cacheRows, maxReplayAge, appendOfflineEdit } from '../../../../state/service-offline-model';
import { offlineTransaction, pruneOfflineStorage } from '../../../../state/service-offline-store';
import type { OfflineRole, OfflineState } from '../../../../state/service-offline-types';
import type { ServiceAction, ServiceQueue, ServiceRow } from '../../../../state/service-queue-types';

const touch = 'restaurant-offline-queue-changed';
function subscribeSession(notify: () => void) {
  window.addEventListener('focus', notify);
  window.addEventListener('pageshow', notify);
  const timer = window.setInterval(notify, 1000);
  return () => { window.removeEventListener('focus', notify); window.removeEventListener('pageshow', notify); window.clearInterval(timer); };
}
const readRevision = () => currentStaffRevision(document.cookie);
const serverRevision = () => null;

export function useOfflineService({ venue, role, snapshot, fresh, connected, denied }: {
  venue: string; role: OfflineRole | null; snapshot?: ServiceQueue; fresh: boolean; connected: boolean; denied: boolean;
}) {
  const session = useStaffScope();
  const revision = useSyncExternalStore(subscribeSession, readRevision, serverRevision);
  const active = !!(role && session?.revision && revision === session.revision && !denied);
  const key = role && session ? `${session.scope}:${role}` : '';
  const [state, setState] = useState<OfflineState>();
  const channel = useRef<BroadcastChannel | null>(null);
  const [problem, setProblem] = useState('');
  const [paused, setPaused] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [retry, setRetry] = useState(0);
  const running = useRef(false);
  const delay = useRef(0);
  const alive = useRef(false);
  const [send] = staffApi.useReplayOfflineServiceMutation();
  const visible = active && state?.key === key ? state : undefined;

  const stillCurrent = useCallback(() => active && !!session?.revision && readRevision() === session.revision,
    [active, session?.revision]);

  const refresh = useCallback(async () => {
    if (!key || !stillCurrent()) return;
    try {
      const next = await offlineTransaction(key);
      if (stillCurrent() && alive.current) setState(next);
    } catch { if (alive.current) setProblem('Offline storage is unavailable on this device.'); }
  }, [key, stillCurrent]);

  useEffect(() => {
    if (denied && key) {
      void pruneOfflineStorage(key).catch(() => {});
      setState(undefined);
    }
    // A fresh role response also removes caches for the role the employee no
    // longer has, even if they did not open that old workspace.
    if (session?.scope && fresh && snapshot && revision === session.revision) {
      if (snapshot.role !== 'cook') void pruneOfflineStorage(`${session.scope}:kitchen`).catch(() => {});
      if (snapshot.role !== 'runner') void pruneOfflineStorage(`${session.scope}:runner`).catch(() => {});
    }
  }, [denied, key, session?.scope, session?.revision, fresh, snapshot, revision]);

  const notify = useCallback(() => {
    channel.current?.postMessage('changed');
    window.dispatchEvent(new Event(touch));
  }, []);

  useEffect(() => {
    alive.current = true;
    if (active) {
      void refresh();
      if (typeof BroadcastChannel === 'function') {
        channel.current = new BroadcastChannel('restaurant-service-offline');
        channel.current.onmessage = () => void refresh();
      }
      const listener = () => void refresh();
      window.addEventListener(touch, listener);
      return () => {
        alive.current = false;
        window.removeEventListener(touch, listener);
        channel.current?.close();
        channel.current = null;
      };
    }
    return () => { alive.current = false; };
  }, [active, refresh]);

  useEffect(() => {
    const roleMatches = role === 'kitchen' ? snapshot?.role === 'cook' : snapshot?.role === 'runner';
    if (!active || !role || !fresh || !snapshot || !roleMatches || !stillCurrent()) return;
    void offlineTransaction(key, stored => {
      if (!stillCurrent() || (stored.snapshot && stored.snapshot.asOf >= snapshot.asOf)) return stored;
      const { rows, limited } = cacheRows(snapshot.rows, role);
      // Do not persist guest notes, presence information, or details outside this role's current work queue.
      const trimmed = rows.map(row => ({ ...row,
        note: row.note ? 'A dish note is not cached. Check the original ticket with the pass.' : '' }));
      const visibleIds = new Set(trimmed.map(row => row.ticketId));
      const edits = stored.edits.filter(edit => edit.status !== 'applied' || visibleIds.has(edit.body.ticketId))
        .map(edit => visibleIds.has(edit.body.ticketId) ? edit : {
          ...edit, reference: 'Saved action', table: 'Previous work', name: 'Ticket details removed',
        });
      return { ...stored, limited, edits, cacheRevision: session?.revision ?? undefined,
        snapshot: { asOf: snapshot.asOf, acknowledgementWarningMinutes: snapshot.acknowledgementWarningMinutes,
          role: snapshot.role, truncated: false, stations: snapshot.stations.map(({ id, name }) => ({ id, name })), rows: trimmed } };
    }).then(next => { if (alive.current && stillCurrent()) setState(next); })
      .catch(() => { if (alive.current) setProblem('Offline storage is unavailable on this device.'); });
  }, [active, fresh, key, role, session?.revision, snapshot, stillCurrent]);

  const deviceId = visible?.deviceId;
  const reports = visible?.edits.flatMap(edit =>
    edit.conflictId && (edit.status === 'conflict' || edit.status === 'blocked') ? [edit.conflictId] : []).join(',');
  const asOf = snapshot?.asOf;
  useEffect(() => {
    if (!fresh || !connected || !asOf || !deviceId || !reports || !stillCurrent()) return;
    let cancelled = false;
    async function reconcile(deviceId: string, conflictIds: string[]) {
      try {
        const { resolvedIds } = await send({ venue, deviceId, conflictIds }).unwrap();
        if (cancelled || !stillCurrent() || !resolvedIds?.length) return;
        const next = await offlineTransaction(key, stored =>
          stillCurrent() ? clearResolvedReports(stored, deviceId, resolvedIds) : stored);
        if (!cancelled && stillCurrent()) { setState(next); notify(); }
      } catch { /* Preserve every report and retry with the next fresh queue. */ }
    }
    void reconcile(deviceId, reports.split(','));
    return () => { cancelled = true; };
  }, [fresh, connected, asOf, deviceId, reports, stillCurrent, key, venue, send, notify]);

  const setNow = useCallback(() => { delay.current = 0; setPaused(false); setRetry(n => n + 1); }, []);
  const hasPending = visible?.edits.some(edit => edit.status === 'pending') ?? false;

  // biome-ignore lint/correctness/useExhaustiveDependencies: retry wakes the effect after a delay or a completed batch.
  useEffect(() => {
    if (!active || !connected || !fresh || !hasPending || paused || !stillCurrent()) return;
    let timer = 0;
    async function replay() {
      if (running.current || !stillCurrent() || !alive.current) return;
      if (delay.current > Date.now()) {
        timer = window.setTimeout(() => setRetry(n => n + 1), delay.current - Date.now());
        return;
      }
      // An expired backoff must not suppress the next batch after a successful retry.
      delay.current = 0;
      running.current = true;
      setReplaying(true);
      try {
        const stored = await offlineTransaction(key, value => ({ ...value,
          edits: value.edits.map(edit => edit.status === 'pending' && Date.now() - Date.parse(edit.occurredAt) > maxReplayAge
            ? { ...edit, status: 'blocked' } : edit) }));
        if (!stillCurrent()) return;
        const pending = stored.edits.filter(edit => edit.status === 'pending').slice(0, 12);
        if (!pending.length) { setState(stored); return; }
        const received = await send({ venue, deviceId: stored.deviceId, actions: pending.map(({ body, occurredAt, dependsOn }) =>
          ({ body, occurredAt, ...(dependsOn && { dependsOn }) })) }).unwrap();
        const results = new Map(received.results.map(item => [item.actionId, item]));
        if (results.size !== pending.length || pending.some(edit => !results.has(edit.body.actionId)))
          throw Error('Incomplete replay reply.');
        const saved = await offlineTransaction(key, value => ({ ...value,
          edits: value.edits.map(edit => {
            const outcome = results.get(edit.body.actionId);
            return outcome && edit.status === 'pending' ? { ...edit, status: outcome.status, conflictId: outcome.conflictId } : edit;
          }) }));
        if (alive.current && stillCurrent()) { setState(saved); setProblem(''); }
        notify();
      } catch {
        delay.current = Date.now() + 10_000;
        if (alive.current && stillCurrent()) {
          setProblem('Sync could not finish. Saved actions will retry when the queue is reachable.');
          timer = window.setTimeout(() => setRetry(n => n + 1), 10_000);
        }
      } finally {
        running.current = false;
        if (alive.current) { setReplaying(false); if (!delay.current) setRetry(n => n + 1); }
      }
    }
    // Other tabs may be viewing the same staff account. The server also deduplicates
    // action IDs, so a browser without Web Locks still cannot apply a unit twice.
    if (navigator.locks?.request) void navigator.locks.request(`restaurant-service:${key}`, { ifAvailable: true },
      lock => lock ? replay() : undefined).catch(() => {});
    else void replay();
    // A request already sent stays billed to its original account; do not cancel
    // it here as its reply may be necessary to record the result.
    return () => { if (timer) window.clearTimeout(timer); };
  }, [active, connected, fresh, hasPending, key, notify, paused, retry, send, stillCurrent, venue]);

  async function queue(row: ServiceRow, kind: ServiceAction['kind'], quantity: number) {
    if (!role || !stillCurrent() || !alive.current) return;
    try {
      const next = await offlineTransaction(key, stored => {
        if (!stillCurrent()) throw Error('The staff account changed before saving.');
        return appendOfflineEdit(stored, role, row.ticketId, row.version, kind, quantity, crypto.randomUUID(), Date.now());
      });
      if (stillCurrent() && alive.current) { setState(next); setProblem(''); notify(); }
    } catch (error) {
      if (alive.current && stillCurrent())
        setProblem(error instanceof Error ? error.message : 'The action could not be saved. Coordinate manually.');
    }
  }

  async function dismissLocalBlocks() {
    const ids = new Set(visible?.edits.filter(edit => edit.status === 'blocked' && !edit.conflictId)
      .map(edit => edit.body.actionId));
    if (!ids.size || !stillCurrent() || !window.confirm('Have you checked these blocked actions with a manager? This removes the local notices without changing any tickets.')) return;
    try {
      const next = await offlineTransaction(key, stored => !stillCurrent() ? stored : { ...stored,
        edits: stored.edits.filter(edit => edit.status !== 'blocked' || edit.conflictId || !ids.has(edit.body.actionId)) });
      if (stillCurrent() && alive.current) { setState(next); notify(); }
    } catch { if (alive.current) setProblem('Unable to clear blocked notices.'); }
  }

  async function dismissApplied() {
    if (!stillCurrent()) return;
    try {
      const next = await offlineTransaction(key, value => ({ ...value, edits: value.edits.filter(edit => edit.status !== 'applied') }));
      if (stillCurrent() && alive.current) { setState(next); notify(); }
    } catch { if (alive.current) setProblem('Unable to clear the applied entries.'); }
  }

  return { state: visible, problem: active ? problem : '', paused, setPaused, retry: setNow, replaying, queue, dismissApplied, dismissLocalBlocks };
}
