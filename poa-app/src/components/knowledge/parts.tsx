import type { ReactNode } from 'react'
import type { Access, Field, Method } from '@/lib/knowledge/types'

// Small pieces the Knowledge sections share (server components, no state).

export function KbHead({ title, children }: { title: string; children?: ReactNode }) {
  return <header className="kb-head"><h1>{title}</h1>{children && <p>{children}</p>}</header>
}

export function MethodBadge({ method }: { method: Method }) {
  return <span className={`kb-method ${method.toLowerCase()}`}>{method}</span>
}

const ACCESS: Record<Access, [string, string]> = {
  public: ['Public', 'No login'],
  user: ['Investor', 'Logged-in investor (session cookie)'],
  admin: ['Console', 'Open in development; on the deployed sandbox site, sign in on /admin/login (CONSOLE_EMAIL + CONSOLE_PASSWORD)'],
  cron: ['Cron', 'Authorization: Bearer CRON_SECRET'],
  partner: ['POA / ONDC', 'Called by Cybrilla POA or the ONDC registry, signed'],
  browser: ['Redirect', 'The investor’s browser, sent back by POA'],
}
export function AccessTag({ access }: { access: Access }) {
  const [label, title] = ACCESS[access]
  return <span className={`kb-tag access-${access}`} title={title}>{label}</span>
}

export function FieldTable({ fields, title }: { fields: Field[]; title: string }) {
  return (
    <div className="kb-block">
      <h4>{title}</h4>
      <table className="kb-table kb-fields">
        <thead><tr><th>Name</th><th>Type</th><th>Required</th><th>Notes</th></tr></thead>
        <tbody>
          {fields.map((f) => (
            <tr key={f.name}><td><code>{f.name}</code></td><td className="dim">{f.type}</td><td>{f.required ? 'yes' : 'no'}</td><td>{f.note}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Code({ children, title }: { children: string; title?: string }) {
  return <div className="kb-block">{title && <h4>{title}</h4>}<pre className="kb-code"><code>{children}</code></pre></div>
}

export function Chips({ title, items, mono }: { title: string; items?: string[]; mono?: boolean }) {
  if (!items?.length) return null
  return (
    <div className="kb-block">
      <h4>{title}</h4>
      <ul className="kb-chips">{items.map((i) => <li key={i}>{mono ? <code>{i}</code> : i}</li>)}</ul>
    </div>
  )
}

export function List({ title, items }: { title?: string; items?: string[] }) {
  if (!items?.length) return null
  return <div className="kb-block">{title && <h4>{title}</h4>}<ul className="kb-list">{items.map((i) => <li key={i}><Text>{i}</Text></li>)}</ul></div>
}

/** Inline `code` in plain strings: text between backticks is shown as code. */
export function Text({ children }: { children: string }) {
  const parts = children.split('`')
  return <>{parts.map((p, i) => (i % 2 ? <code key={i}>{p}</code> : p))}</>
}
