'use client';

import { useEffect } from 'react';
import { currentStaffRevision } from '../../state/staff-session-revision';
import { pruneOfflineStorage } from '../../state/service-offline-store';

export function OfflineRetentionWatch() {
  useEffect(() => {
    let last: string | null | undefined;
    let checked = 0;
    function check() {
      const revision = currentStaffRevision(document.cookie);
      const now = Date.now();
      if (revision === last && now - checked < 60_000) return;
      last = revision;
      checked = now;
      void pruneOfflineStorage().then(() => window.dispatchEvent(new Event('restaurant-offline-queue-changed')))
        .catch(() => { checked = 0; });
    }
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
  }, []);
  return null;
}
