'use client';

import { setupListeners } from '@reduxjs/toolkit/query';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Provider } from 'react-redux';
import { makeStaffStore } from './store';

const StaffScopeContext = createContext<{ scope: string; revision: string | null } | null>(null);
export const useStaffScope = () => useContext(StaffScopeContext);
export function StaffProvider({ children, scope, revision = null }: { children: ReactNode; scope: string; revision?: string | null }) {
  const [store] = useState(() => makeStaffStore(scope));
  useEffect(() => setupListeners(store.dispatch), [store]);
  const identity = useMemo(() => ({ scope, revision }), [scope, revision]);
  return <Provider store={store}><StaffScopeContext.Provider value={identity}>{children}</StaffScopeContext.Provider></Provider>;
}
