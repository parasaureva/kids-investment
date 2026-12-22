'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'
import { ConsoleSignOut, Screen } from '@/components/ui'

// The Admin tab's frame and small pieces (Cron Jobs, Reports). Styles: .adm in src/app/globals.css.
// Behind the console sign-in (email + password, /admin/login) on the deployed site (src/proxy.ts).

const PATHS: Record<string, ReactNode> = {
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  file: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h6" /></>,
  grid: <><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>,
  bars: <><path d="M5 20V10M12 20V4M19 20v-7" /></>,
  pie: <><path d="M12 3a9 9 0 1 0 9 9h-9z" /><path d="M15 3.5A9 9 0 0 1 20.5 9H15z" /></>,
  list: <><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></>,
  down: <><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8.5 12.5 12 16l3.5-3.5" /></>,
  up: <><circle cx="12" cy="12" r="9" /><path d="M12 16V8M8.5 11.5 12 8l3.5 3.5" /></>,
  shield: <><path d="M12 3 5 6v6c0 4.2 3 7.5 7 9 4-1.5 7-4.8 7-9V6z" /><path d="m9 12 2 2 4-4" /></>,
  refresh: <><path d="M20 11a8 8 0 0 0-14.6-4.5L4 8" /><path d="M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16" /><path d="M20 20v-4h-4" /></>,
  play: <path d="M8 5.5v13l10-6.5z" />,
  back: <path d="M15 18l-6-6 6-6" />,
  check: <><circle cx="12" cy="12" r="9" /><path d="m8.5 12 2.5 2.5 4.5-5" /></>,
  cross: <><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></>,
  alert: <><path d="M12 4 2.5 20h19z" /><path d="M12 10v4M12 17h.01" /></>,
  chevron: <path d="m9 6 6 6-6 6" />,
}
export type IconName = keyof typeof PATHS

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">{PATHS[name]}</svg>
  )
}

const TABS = [
  { href: '/admin', label: 'Cron Jobs', icon: 'clock' as IconName },
  { href: '/admin/reports', label: 'Reports', icon: 'file' as IconName },
]

// The Admin tab (navbar → Admin): the app's usual screen and navbar, with the admin sections as tabs.
export default function AdminShell({ children }: { children: ReactNode }) {
  const path = usePathname()
  const on = (href: string) => (href === '/admin' ? path === '/admin' : path.startsWith(href))
  return (
    <Screen nav wide title="Admin" right={<><span className="badge warning">FinPrim sandbox</span> <ConsoleSignOut /></>}>
      <div className="adm">
        <nav className="adm-tabs" aria-label="Admin">
          {TABS.map((t) => (
            <Link key={t.href} href={t.href} className={on(t.href) ? 'on' : ''} aria-current={on(t.href) ? 'page' : undefined}>
              <Icon name={t.icon} />{t.label}
            </Link>
          ))}
        </nav>
        {children}
      </div>
    </Screen>
  )
}

/** A section's title, one line under it, and buttons on the right. */
export function AdminHead({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="adm-head">
      <div className="adm-head-text">
        <h2>{title}</h2>
        {children && <p>{children}</p>}
      </div>
      {actions && <div className="adm-head-actions">{actions}</div>}
    </header>
  )
}

export function StatusPill({ tone, children }: { tone: 'ok' | 'warn' | 'bad' | 'idle'; children: ReactNode }) {
  const icon: IconName = tone === 'ok' ? 'check' : tone === 'bad' ? 'cross' : tone === 'warn' ? 'alert' : 'clock'
  return <span className={`adm-status ${tone}`}><Icon name={icon} size={14} />{children}</span>
}
