'use client';

import { createContext, useContext, useEffect } from 'react';

export type HeaderSave = { formId: string; label: string; disabled: boolean };
export const StaffSaveContext = createContext<((value?: HeaderSave) => void) | null>(null);

export function useStaffHeaderSave(formId: string, label: string, disabled: boolean, enabled = true) {
  const register = useContext(StaffSaveContext);
  useEffect(() => {
    if (!enabled || !register) return;
    register({ formId, label, disabled });
    return () => register(undefined);
  }, [formId, label, disabled, enabled, register]);
  return Boolean(enabled && register);
}
