'use client';

import { useEffect } from 'react';
import { currentStaffRevision } from '../../../state/staff-session-revision';

export function StaffSessionWatch({ revision }: { revision: string | null }) {
  useEffect(() => {
    let navigating = false;
    let lastActivity = 0;
    let checking = false;
    let disposed = false;
    function expire() {
      if (!navigating && !disposed) {
        navigating = true;
        window.location.replace('/staff?state=expired');
      }
    }
    function checkRevision() {
      if (!navigating && currentStaffRevision(document.cookie) !== revision) {
        navigating = true;
        window.location.replace('/staff/venues');
      }
    }
    async function check(activity = false) {
      checkRevision();
      if (disposed || navigating || !revision || !navigator.onLine || checking) return;
      checking = true;
      try {
        const response = await fetch('/staff/session', {
          method: activity ? 'POST' : 'GET', cache: 'no-store',
          headers: { 'X-Staff-Revision': revision },
        });
        // Network/server outages are not evidence of expiry; protected requests still fail closed.
        if (response.status === 401) expire();
      } catch { /* Offline work remains queued for the same account on reconnect. */ }
      finally { checking = false; }
    }
    function active(event: Event) {
      if (!event.isTrusted || document.visibilityState !== 'visible') return;
      if (Date.now() - lastActivity < 30_000 || checking) return;
      lastActivity = Date.now();
      void check(true);
    }
    function foreground() { if (document.visibilityState === 'visible') void check(); }
    checkRevision();
    void check();
    window.addEventListener('focus', foreground);
    window.addEventListener('pageshow', foreground);
    window.addEventListener('online', foreground);
    document.addEventListener('visibilitychange', foreground);
    document.addEventListener('pointerdown', active);
    document.addEventListener('keydown', active);
    const revisionTimer = window.setInterval(checkRevision, 1000);
    const serverTimer = window.setInterval(foreground, 60_000);
    return () => {
      disposed = true;
      window.removeEventListener('focus', foreground);
      window.removeEventListener('pageshow', foreground);
      window.removeEventListener('online', foreground);
      document.removeEventListener('visibilitychange', foreground);
      document.removeEventListener('pointerdown', active);
      document.removeEventListener('keydown', active);
      window.clearInterval(revisionTimer);
      window.clearInterval(serverTimer);
    };
  }, [revision]);
  return null;
}
