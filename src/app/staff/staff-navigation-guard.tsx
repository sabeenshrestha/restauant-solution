'use client';

import { createContext, useCallback, useContext, useEffect } from 'react';

export type NavigationGuard = (event: { preventDefault(): void }) => boolean;
export const StaffNavigationGuardContext = createContext<((guard?: NavigationGuard) => void) | null>(null);

export function useMenuNavigationGuard(dirty: boolean, busy: boolean) {
  const register = useContext(StaffNavigationGuardContext);
  const guard = useCallback<NavigationGuard>(event => {
    if (!busy && (!dirty || window.confirm('Leave without publishing your menu edits?'))) return true;
    event.preventDefault();
    return false;
  }, [dirty, busy]);

  useEffect(() => {
    if (!register || (!dirty && !busy)) return;
    register(guard);
    return () => register();
  }, [dirty, busy, guard, register]);

  return guard;
}
