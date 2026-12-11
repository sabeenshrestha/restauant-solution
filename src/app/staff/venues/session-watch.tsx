'use client';

import { useEffect } from 'react';
import { currentStaffRevision } from '../../../state/staff-session-revision';

export function StaffSessionWatch({ revision }: { revision: string | null }) {
  useEffect(() => {
    let navigating = false;
    function check() {
      if (!navigating && currentStaffRevision(document.cookie) !== revision) {
        navigating = true;
        window.location.replace('/staff/venues');
      }
    }
    // Focus and pageshow also cover suspended tabs and restored browser history.
    check();
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
    const timer = window.setInterval(check, 1000);
    return () => {
      window.removeEventListener('focus', check);
      window.removeEventListener('pageshow', check);
      document.removeEventListener('visibilitychange', check);
      window.clearInterval(timer);
    };
  }, [revision]);
  return null;
}
