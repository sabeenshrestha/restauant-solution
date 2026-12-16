'use client';

import { createContext, type ReactNode, useContext, useState } from 'react';

function useFilters() {
  const [station, setStation] = useState('');
  const [floor, setFloor] = useState('');
  const [completed, setCompleted] = useState(false);
  const [showOffline, setShowOffline] = useState(false);
  return { station, setStation, floor, setFloor, completed, setCompleted, showOffline, setShowOffline };
}

const Filters = createContext<ReturnType<typeof useFilters> | null>(null);

export function ServiceFilters({ children }: { children: ReactNode }) {
  const filters = useFilters();
  return <Filters.Provider value={filters}>{children}</Filters.Provider>;
}

export function useServiceFilters() {
  const shared = useContext(Filters);
  const local = useFilters();
  return shared ?? local;
}

export function QueueViewButton({ view, children }: {
  view: 'active' | 'completed' | 'stations' | 'deliveries' | 'offline'; children: ReactNode;
}) {
  const filters = useContext(Filters);
  const active = view === 'offline' ? filters?.showOffline : view === 'completed' ? filters?.completed && !filters.showOffline : view === 'active' ? !filters?.completed && !filters?.showOffline : undefined;
  return <button type="button" aria-controls="work-queue" aria-pressed={active}
    className={active ? 'queue-nav-action s08-current' : 'queue-nav-action'}
    onClick={() => {
      if (!filters) return;
      filters.setShowOffline(view === 'offline');
      if (view === 'offline') {
        document.getElementById('work-queue')?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if (view === 'deliveries') filters.setFloor('');
      else if (view === 'stations') filters.setStation('');
      else filters.setCompleted(view === 'completed');
      document.getElementById('work-queue')?.scrollIntoView({ block: 'nearest' });
    }}>{children}</button>;
}
