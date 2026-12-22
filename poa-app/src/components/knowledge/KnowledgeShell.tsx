'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState, type ReactNode } from 'react'
import { Icon } from '@/components/admin/AdminShell'
import { ConsoleSignOut, Screen } from '@/components/ui'
import { search } from '@/lib/knowledge/search'
import { SECTIONS } from '@/lib/knowledge/sections'

// The Knowledge tab's frame (navbar → Knowledge): the sections on the left, a search box over everything, the section on
// the right. Content: src/lib/knowledge/. Behind the console password on the deployed site (src/proxy.ts).
export default function KnowledgeShell({ children }: { children: ReactNode }) {
  const path = usePathname()
  const [q, setQ] = useState('')
  const hits = search(q)
  // A link to an endpoint (#post-api-kyc-start, from search or a shared URL) opens it.
  useEffect(() => {
    const open = () => {
      const el = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)))
      if (el instanceof HTMLDetailsElement) { el.open = true; el.scrollIntoView({ block: 'start' }) }
    }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [path])
  return (
    <Screen nav wide title="Knowledge" right={<><span className="badge">For the team: how this app works</span> <ConsoleSignOut /></>}>
      <div className="kb">
        <aside className="kb-side">
          <div className="kb-search">
            <input className="input" placeholder="Search endpoints, env, collections…" value={q} onChange={(e) => setQ(e.target.value)}
              aria-label="Search the knowledge base" />
            {q && (
              <div className="kb-hits" role="listbox">
                {hits.length ? hits.map((h) => (
                  <Link key={h.kind + h.href + h.label} href={h.href} onClick={() => setQ('')} role="option" aria-selected="false">
                    <span className="kb-hit-kind">{h.kind}</span>
                    <span className="kb-hit-label">{h.label}</span>
                    <span className="kb-hit-sub">{h.sub}</span>
                  </Link>
                )) : <p className="dim small">Nothing found.</p>}
              </div>
            )}
          </div>
          <nav aria-label="Knowledge sections">
            {SECTIONS.map((s) => {
              const on = path === `/knowledge/${s.slug}`
              return (
                <Link key={s.slug} href={`/knowledge/${s.slug}`} className={on ? 'on' : ''} aria-current={on ? 'page' : undefined}>
                  <Icon name={s.icon} />{s.title}
                </Link>
              )
            })}
          </nav>
        </aside>
        <div className="kb-main">{children}</div>
      </div>
    </Screen>
  )
}
