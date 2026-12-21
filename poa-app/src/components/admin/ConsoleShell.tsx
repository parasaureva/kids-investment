'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { createContext, Suspense, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from '@/lib/client'
import { AREAS, areaOf, firstResource } from '@/lib/fp/nav'

// FinPrim console frame, laid out like surplo's app: an icon rail of areas on the left, a top bar with the
// "acting for" user and the sandbox flag, and inside each area a card listing its sections. Development only.

export type ConsoleUser = {
  id: string; phone: string; name: string | null; pan: string | null; date_of_birth: string | null; email: string | null
  onboarding_stage: string; bank: { account_number: string | null; ifsc_code: string; type: string; bank_name: string | null } | null
}
export type Ctx = {
  users: ConsoleUser[]; user: ConsoleUser | null; setUserId: (id: string) => void
  clientIp: string; sandbox: boolean; tenant: string | null
}
export const ConsoleContext = createContext<Ctx | null>(null)
export const useConsole = () => useContext(ConsoleContext)!

const USER_KEY = 'fp_console_user'
const resourceIn = (path: string | null) => path?.split('/')[3] ?? null

const ICONS: Record<string, ReactNode> = {
  home: <path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" />,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5" /><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c1.9.7 3.1 2.4 3.5 5.2" /></>,
  orders: <><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></>,
  repeat: <><path d="M4 12a7 7 0 0 1 12-5l2 2" /><path d="M18 4v5h-5" /><path d="M20 12a7 7 0 0 1-12 5l-2-2" /><path d="M6 20v-5h5" /></>,
  card: <><rect x="3" y="5.5" width="18" height="13" rx="2" /><path d="M3 10h18M7 15h4" /></>,
  chart: <><path d="M4 20h16" /><path d="M7 16v-5M12 16V6M17 16v-8" /></>,
  pie: <><path d="M12 3a9 9 0 1 0 9 9h-9z" /><path d="M15 3.5A9 9 0 0 1 20.5 9H15z" /></>,
  settings: <><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>,
}
const Icon = ({ name }: { name: string }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICONS[name]}</svg>
)

function Rail({ path }: { path: string | null }) {
  const area = areaOf(resourceIn(path))
  return (
    <nav className="fpc-rail" aria-label="Console areas">
      {AREAS.map((a) => (
        <Link key={a.key} href={`/admin/finprim/${firstResource(a)}`} className={`fpc-rail-item${area?.key === a.key ? ' on' : ''}`}>
          <Icon name={a.icon} /><span>{a.label}</span>
        </Link>
      ))}
    </nav>
  )
}

function SectionNav({ path }: { path: string | null }) {
  const current = resourceIn(path)
  const area = areaOf(current)
  if (!area) return null
  return (
    <nav className="fpc-sections" aria-label={`${area.label} sections`}>
      {area.sections.map((s) => (
        <div key={s.title} className="fpc-sec">
          <div className="fpc-sec-title">{s.title}</div>
          {s.items.map((i) => (
            <Link key={i.resource} href={`/admin/finprim/${i.resource}`} className={current === i.resource ? 'on' : ''}>{i.label}</Link>
          ))}
        </div>
      ))}
    </nav>
  )
}

/** Reads the URL, so it renders inside <Suspense> (Next.js 16). */
function WithPath({ render }: { render: (path: string | null) => ReactNode }) {
  return render(usePathname())
}

export function ConsoleShell({ children }: { children: ReactNode }) {
  const [users, setUsers] = useState<ConsoleUser[]>([])
  const [userId, setUserIdState] = useState('')
  const [meta, setMeta] = useState({ clientIp: '127.0.0.1', sandbox: true, tenant: null as string | null })
  const [error, setError] = useState('')

  useEffect(() => {
    api<{ sandbox: boolean; client_ip: string; tenant: string | null }>('/api/admin/fp/settings').then(
      (d) => setMeta({ clientIp: d.client_ip, sandbox: d.sandbox, tenant: d.tenant }),
      () => setError('The FinPrim console only runs in development.'))
    api<{ users: ConsoleUser[] }>('/api/admin/fp/users').then((d) => {
      setUsers(d.users)
      const saved = localStorage.getItem(USER_KEY)
      setUserIdState(saved && d.users.some((u) => u.id === saved) ? saved : '')
    }, () => {})
  }, [])

  const setUserId = (id: string) => { setUserIdState(id); localStorage.setItem(USER_KEY, id) }
  const user = users.find((u) => u.id === userId) ?? null

  return (
    <ConsoleContext.Provider value={{ users, user, setUserId, clientIp: meta.clientIp, sandbox: meta.sandbox, tenant: meta.tenant }}>
      <div className="fpc">
        <Suspense fallback={<Rail path={null} />}><WithPath render={(p) => <Rail path={p} />} /></Suspense>
        <div className="fpc-main">
          <header className="fpc-top">
            <Link href="/admin/finprim/investor-profiles" className="fpc-brand">FinPrim console</Link>
            <span className="spacer" />
            <label className="fpc-user">
              <span className="dim small">Acting for</span>
              <select className="input" value={userId} onChange={(e) => setUserId(e.target.value)}>
                <option value="">No user</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>{u.name ?? 'No name'} · {u.phone}</option>
                ))}
              </select>
            </label>
            <span className={`fpc-pill ${meta.sandbox ? '' : 'bad'}`}>{meta.sandbox ? 'Sandbox' : 'Production'}</span>
          </header>
          {error ? <div className="note error" style={{ margin: 24 }}>{error}</div> : (
            <div className="fpc-content">
              <Suspense fallback={null}><WithPath render={(p) => <SectionNav path={p} />} /></Suspense>
              <div className="fpc-page">{children}</div>
            </div>
          )}
        </div>
      </div>
    </ConsoleContext.Provider>
  )
}
