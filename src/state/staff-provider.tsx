'use client';

import { setupListeners } from '@reduxjs/toolkit/query';
import { useEffect, useState, type ReactNode } from 'react';
import { Provider } from 'react-redux';
import { makeStaffStore } from './store';

export function StaffProvider({ children, scope }: { children: ReactNode; scope: string }) {
  const [store] = useState(() => makeStaffStore(scope));
  useEffect(() => setupListeners(store.dispatch), [store]);
  return <Provider store={store}>{children}</Provider>;
}
