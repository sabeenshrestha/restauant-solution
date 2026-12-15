'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { StaffSaveContext, type HeaderSave } from './staff-header-save';
type Venue = { id: string; name: string; workspace: string };

const icons = {
  utensils: 'M4 3v5a3 3 0 0 0 6 0V3M7 3v18m12-18c-2 2-3 5-3 9h3m0-9v18',
  bell: 'M18 8a6 6 0 0 0-12 0v5l-2 3v1h16v-1l-2-3V8m-8 12a2 2 0 0 0 4 0',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20m-2.6-12a2.6 2.6 0 1 1 4.1 2.1c-.9.6-1.5 1.2-1.5 2.2m0 3h.01',
} as const;

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

export function StaffHeader({ profile, venues, children, signOutAction }: { profile: { name: string; hasPhoto: boolean; version: number };
  venues: Venue[]; children: ReactNode; signOutAction?: () => Promise<void> }) {
  const [save, registerSave] = useState<HeaderSave>();
  const tools = useRef<HTMLDivElement>(null);
  const path = usePathname();
  useEffect(() => {
    if (path) for (const item of tools.current?.querySelectorAll('details[open]') ?? []) item.removeAttribute('open');
  }, [path]);
  const manage = venues.filter(row => row.workspace === 'management');
  const initials = profile.name.trim().split(/\s+/u).slice(0, 2).map(word => [...word][0]?.toLocaleUpperCase()).join('') || 'RS';
  return <StaffSaveContext.Provider value={registerSave}>
    <header className="rs-staff-header">
      <Link className="rs-staff-home" href="/staff/venues"><span><Icon name="utensils" /></span>Restaurant Solution</Link>
      <div className="rs-staff-tools" ref={tools}>
        <details>
          <summary aria-label="Notifications"><Icon name="bell" /></summary>
          <div className="rs-staff-popover"><strong>Notifications</strong>
            {manage.length ? <ul>{manage.map(row => <li key={row.id}>
              <Link href={`/staff/venues/${encodeURIComponent(row.id)}/management/feedback?view=attention`}>Feedback needing attention · {row.name}</Link>
            </li>)}</ul> : <p>There is no personal notifications inbox yet. Check your venue workspace for service updates.</p>}
          </div>
        </details>
        <details>
          <summary aria-label="Help"><Icon name="help" /></summary>
          <div className="rs-staff-popover"><strong>Need help?</strong><p>Ask your venue manager for account, access or shift support.</p>
            <Link href="/staff/venues">Choose venue or workspace</Link></div>
        </details>
        {save && <button className="rs-header-save" type="submit" form={save.formId} disabled={save.disabled}>{save.label}</button>}
        <details>
          <summary aria-label="Profile menu" className="rs-profile-avatar">
            {profile.hasPhoto
              // biome-ignore lint/performance/noImgElement: This is an authenticated, same-origin image for the current account only.
              ? <img src={`/api/v1/staff/profile/photo?v=${profile.version}`} width={44} height={44} alt="" />
              : <span aria-hidden="true">{initials}</span>}
          </summary>
          <div className="rs-staff-popover"><strong>{profile.name || 'Staff profile'}</strong><Link href="/staff/profile">Edit profile</Link>
            <form action={signOutAction}><button type="submit">Sign out</button></form>
          </div>
        </details>
      </div>
    </header>
    {children}
  </StaffSaveContext.Provider>;
}
