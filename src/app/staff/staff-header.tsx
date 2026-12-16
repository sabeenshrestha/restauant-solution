'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { StaffSaveContext, type HeaderSave } from './staff-header-save';
import { type NavigationGuard, StaffNavigationGuardContext } from './staff-navigation-guard';
type HeaderMenu = 'notifications' | 'help' | 'profile';
type Venue = { id: string; name: string; workspace: string };

const icons = {
  utensils: 'M4 3v5a3 3 0 0 0 6 0V3M7 3v18m12-18c-2 2-3 5-3 9h3m0-9v18',
  bell: 'M18 8a6 6 0 0 0-12 0v5l-2 3v1h16v-1l-2-3V8m-8 12a2 2 0 0 0 4 0',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20m-2.6-12a2.6 2.6 0 1 1 4.1 2.1c-.9.6-1.5 1.2-1.5 2.2m0 3h.01',
} as const;

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

const HeaderSignOutContext = createContext(false);

export function StaffSignOutFallback({ action }: { action: () => Promise<void> }) {
  const headerCanSignOut = useContext(HeaderSignOutContext);
  if (headerCanSignOut) return null;
  return <form action={action}><button type="submit">Sign out</button></form>;
}

export function StaffHeader({ profile, venues, children, signOutAction }: { profile: { name: string; hasPhoto: boolean; version: number };
  venues: Venue[]; children: ReactNode; signOutAction?: () => Promise<void> }) {
  const [save, registerSave] = useState<HeaderSave>();
  const guard = useRef<NavigationGuard | undefined>(undefined);
  const registerGuard = useCallback((value?: NavigationGuard) => { guard.current = value; }, []);
  const header = useRef<HTMLElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const [menu, setMenu] = useState<HeaderMenu>();
  const path = usePathname();
  useEffect(() => {
    const element = header.current;
    if (!element) return;
    const root = document.documentElement;
    const update = () => root.style.setProperty('--rs-staff-header-height', `${element.offsetHeight}px`);
    update();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
    observer?.observe(element, { box: 'border-box' });
    return () => {
      observer?.disconnect();
      root.style.removeProperty('--rs-staff-header-height');
    };
  }, []);
  useEffect(() => { if (path) setMenu(undefined); }, [path]);
  useEffect(() => {
    if (!menu) return;
    function dismissOutside(event: PointerEvent) {
      if (!(event.target instanceof Node) || !tools.current?.contains(event.target)) setMenu(undefined);
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const trigger = tools.current?.querySelector<HTMLButtonElement>('button[aria-expanded="true"]');
      if (event.target instanceof Node && tools.current?.contains(event.target)) trigger?.focus();
      setMenu(undefined);
    }
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('keydown', dismissOnEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('keydown', dismissOnEscape);
    };
  }, [menu]);
  const toggle = (id: HeaderMenu) => ({
    type: 'button' as const,
    'aria-controls': `${panelId}-${id}`,
    'aria-expanded': menu === id,
    onClick: () => setMenu(current => current === id ? undefined : id),
  });
  const dismiss = () => setMenu(undefined);
  const navigate = (event: { preventDefault(): void }) => {
    if (!guard.current || guard.current(event)) dismiss();
  };
  const manage = venues.filter(row => row.workspace === 'management');
  const initials = profile.name.trim().split(/\s+/u).slice(0, 2).map(word => [...word][0]?.toLocaleUpperCase()).join('') || 'RS';
  return <StaffNavigationGuardContext.Provider value={registerGuard}>
    <StaffSaveContext.Provider value={registerSave}>
    <header className="rs-staff-header" ref={header}>
      <Link className="rs-staff-home" aria-label="Restaurant Solution" onNavigate={navigate} href="/staff/venues"><span><Icon name="utensils" /></span><strong>Restaurant Solution</strong></Link>
      <div className="rs-staff-tools" ref={tools}>
        <button {...toggle('notifications')} className="rs-staff-tool" aria-label="Notifications"><Icon name="bell" /></button>
        <div className="rs-staff-popover" id={`${panelId}-notifications`} hidden={menu !== 'notifications'}><strong>Notifications</strong>
          {manage.length ? <ul>{manage.map(row => <li key={row.id}>
            <Link onNavigate={navigate} href={`/staff/venues/${encodeURIComponent(row.id)}/management/feedback?view=attention`}>Feedback needing attention · {row.name}</Link>
          </li>)}</ul> : <p>There is no personal notifications inbox yet. Check your venue workspace for service updates.</p>}
        </div>
        <button {...toggle('help')} className="rs-staff-tool" aria-label="Help"><Icon name="help" /></button>
        <div className="rs-staff-popover" id={`${panelId}-help`} hidden={menu !== 'help'}><strong>Need help?</strong>
          <p>Ask your venue manager for account, access or shift support.</p>
          <Link onNavigate={navigate} href="/staff/venues">Choose venue or workspace</Link>
        </div>
        {save && <button className="rs-header-save" type="submit" form={save.formId} disabled={save.disabled} onClick={dismiss}>{save.label}</button>}
        <button {...toggle('profile')} aria-label="Profile menu" className="rs-staff-tool rs-profile-avatar">
          {profile.hasPhoto
            // biome-ignore lint/performance/noImgElement: This is an authenticated, same-origin image for the current account only.
            ? <img src={`/api/v1/staff/profile/photo?v=${profile.version}`} width={44} height={44} alt="" />
            : <span aria-hidden="true">{initials}</span>}
        </button>
        <div className="rs-staff-popover" id={`${panelId}-profile`} hidden={menu !== 'profile'}><strong>{profile.name || 'Staff profile'}</strong>
          <Link onNavigate={navigate} href="/staff/profile">Edit profile</Link>
          {venues.map(row => <Link key={row.id} onNavigate={navigate}
            href={`/staff/venues/${encodeURIComponent(row.id)}/shift`}>My shift · {row.name}</Link>)}
          <form action={signOutAction} onSubmit={navigate}><button className="rs-staff-sign-out" type="submit">Sign out</button></form>
        </div>
      </div>
    </header>
    <HeaderSignOutContext.Provider value={Boolean(signOutAction)}>{children}</HeaderSignOutContext.Provider>
    </StaffSaveContext.Provider>
  </StaffNavigationGuardContext.Provider>;
}
