import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import EnvSet from '@/components/knowledge/EnvSet'
import { AccessTag, Chips, Code, FieldTable, KbHead, List, MethodBadge, Text } from '@/components/knowledge/parts'
import { ENDPOINTS, GROUPS } from '@/lib/knowledge/api'
import { DATABASES } from '@/lib/knowledge/databases'
import { ENV_GROUP_NOTES, ENV_GROUPS, ENV_VARS } from '@/lib/knowledge/env'
import { EXTERNALS } from '@/lib/knowledge/external'
import { FLOW_DIAGRAM, STEPS } from '@/lib/knowledge/flow'
import { FOLDERS, INTRO, PEOPLE, RULES, STACK } from '@/lib/knowledge/overview'
import { COMMANDS, CRON, SETUP, TASKS } from '@/lib/knowledge/runbook'
import { anchor } from '@/lib/knowledge/search'
import { SECTIONS, sectionOf } from '@/lib/knowledge/sections'
import { STATUS } from '@/lib/knowledge/status'
import { TEST_DATA } from '@/lib/knowledge/testing'
import type { EnvVar, StatusItem } from '@/lib/knowledge/types'

// One Knowledge section: /knowledge/<slug>. Content: src/lib/knowledge/.
export function generateStaticParams() {
  return SECTIONS.map((s) => ({ section: s.slug }))
}

// The section is read from the URL inside Suspense, as Next.js 16 requires (same as /funds/[isin]).
export default function Page({ params }: PageProps<'/knowledge/[section]'>) {
  return <Suspense fallback={<p className="dim">Loading…</p>}><Section params={params} /></Suspense>
}

async function Section({ params }: { params: PageProps<'/knowledge/[section]'>['params'] }) {
  const { section } = await params
  const s = sectionOf(section)
  if (!s) notFound()
  const Body = BODIES[s.slug]
  return <article className="kb-article"><KbHead title={s.title}>{s.blurb}</KbHead><Body /></article>
}

const BODIES: Record<(typeof SECTIONS)[number]['slug'], () => React.ReactNode> = {
  overview: Overview, status: Status, flow: Flow, api: Api, env: Env, databases: Databases, external: External, testing: Testing, runbook: Runbook,
}

// ── Overview ─────────────────────────────────────────────────────────────────────────────────────────────────────────
function Overview() {
  const counts = STATUS.flatMap((g) => g.items).reduce<Record<string, number>>((a, i) => ({ ...a, [i.state]: (a[i.state] ?? 0) + 1 }), {})
  return (
    <>
      {INTRO.map((p) => <p key={p} className="kb-p">{p}</p>)}
      <div className="kb-stats">
        <Stat n={ENDPOINTS.length} label="API endpoints" href="/knowledge/api" />
        <Stat n={ENV_VARS.length} label="Env variables" href="/knowledge/env" />
        <Stat n={DATABASES.reduce((a, d) => a + d.collections.length, 0)} label="Collections" href="/knowledge/databases" />
        <Stat n={counts.done ?? 0} label="Done" href="/knowledge/status" />
        <Stat n={(counts.blocked ?? 0) + (counts.todo ?? 0) + (counts.progress ?? 0)} label="Open items" href="/knowledge/status" />
      </div>
      <h2>Stack</h2>
      <table className="kb-table"><tbody>{STACK.map((x) => <tr key={x.name}><td className="kb-key"><b>{x.name}</b></td><td>{x.what}</td></tr>)}</tbody></table>
      <h2>Run it locally</h2>
      <p className="kb-p">Step by step, from cloning to a working sign-up: <Link className="kb-link" href="/knowledge/runbook#setup">Runbook → Set it up on your machine</Link>.</p>
      <h2>Where things are</h2>
      <table className="kb-table"><tbody>{FOLDERS.map((f) => <tr key={f.path}><td className="kb-key"><code>{f.path}</code></td><td>{f.what}</td></tr>)}</tbody></table>
      <h2>Rules to keep</h2>
      <List items={RULES} />
      <h2>People</h2>
      <table className="kb-table"><tbody>{PEOPLE.map((p) => <tr key={p.who}><td className="kb-key"><b>{p.who}</b></td><td>{p.role}</td></tr>)}</tbody></table>
    </>
  )
}

function Stat({ n, label, href }: { n: number; label: string; href: string }) {
  return <Link className="kb-stat" href={href}><b>{n}</b><span>{label}</span></Link>
}

// ── Status ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const STATE: Record<StatusItem['state'], string> = { done: 'Done', progress: 'In progress', blocked: 'Blocked', todo: 'To do' }

function Status() {
  return (
    <>
      <div className="kb-legend">{Object.entries(STATE).map(([k, v]) => <span key={k} className={`kb-state ${k}`}>{v}</span>)}</div>
      {STATUS.map((g) => (
        <section key={g.area}>
          <h2>{g.area}</h2>
          <div className="kb-status">
            {g.items.map((i) => (
              <div key={i.title} id={anchor(i.title)} className={`kb-status-row ${i.state}`}>
                <span className={`kb-state ${i.state}`}>{STATE[i.state]}</span>
                <div>
                  <b>{i.title}</b>
                  {i.note && <p>{i.note}</p>}
                  {(i.date || i.owner) && <p className="dim small">{[i.date, i.owner && `Waiting on / owner: ${i.owner}`].filter(Boolean).join(' · ')}</p>}
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  )
}

// ── Flow ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
function Flow() {
  return (
    <>
      <Code title="The path">{FLOW_DIAGRAM}</Code>
      <p className="kb-p dim">Which page comes next is decided in one place: <code>onboardingPath()</code> in src/lib/client.ts, from <code>/api/me</code>.</p>
      {STEPS.map((s) => (
        <section key={s.n} id={anchor('step', s.n)} className="kb-card">
          <header className="kb-card-head"><span className="kb-step-n">{s.n}</span><h3>{s.title}</h3><code className="dim">{s.screen}</code></header>
          <div className="kb-two">
            <div><h4>The investor</h4><p>{s.user}</p></div>
            <div><h4>Behind it</h4><p>{s.app}</p></div>
          </div>
          <Chips title="Our endpoints" items={s.apis} mono />
          <Chips title="Cybrilla / FinPrim calls" items={s.calls} mono />
          <Chips title="Collections written" items={s.writes} mono />
          <List title="Rules / edge cases" items={s.notes} />
        </section>
      ))}
    </>
  )
}

// ── API ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
function Api() {
  const groups = GROUPS.filter((g) => ENDPOINTS.some((e) => e.group === g))
  return (
    <>
      <p className="kb-p">Base URL: the app itself (<code>http://localhost:3000</code> locally). JSON in and out. Errors: <code>{'{ "error": { "code", "message", "details" } }'}</code> with the HTTP status. Investor routes need the session cookie set by <code>POST /api/auth/otp/verify</code>.</p>
      <nav className="kb-toc">{groups.map((g) => <a key={g} href={`#${anchor('group', g)}`}>{g} <span className="dim">{ENDPOINTS.filter((e) => e.group === g).length}</span></a>)}</nav>
      {groups.map((g) => (
        <section key={g}>
          <h2 id={anchor('group', g)}>{g}</h2>
          {ENDPOINTS.filter((e) => e.group === g).map((e) => (
            <details key={e.method + e.path} id={anchor(e.method, e.path)} className="kb-endpoint">
              <summary>
                <MethodBadge method={e.method} /><code className="kb-path">{e.path}</code>
                <span className="kb-summary">{e.summary}</span><AccessTag access={e.access} />
              </summary>
              <div className="kb-endpoint-body">
                {e.details && <p><Text>{e.details}</Text></p>}
                {e.screen && <p className="dim small">Used by: <code>{e.screen}</code></p>}
                {e.query && <FieldTable title="Path / query" fields={e.query} />}
                {e.body && <FieldTable title="Body" fields={e.body} />}
                {e.response && <Code title="Response">{e.response}</Code>}
                <List title="Errors" items={e.errors} />
                <Chips title="Calls" items={e.calls} mono />
                <Chips title="Writes" items={e.writes} mono />
              </div>
            </details>
          ))}
        </section>
      ))}
    </>
  )
}

// ── Env ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const NEED: Record<EnvVar['need'], string> = { required: 'Required', optional: 'Optional', deploy: 'Vercel only', ondc: 'ONDC only' }

function Env() {
  return (
    <>
      <p className="kb-p">Values are never shown here. Locally they live in <code>.env.local</code> (copy <code>.env.example</code>); on the deployed site in Vercel → Settings → Environment Variables. <b>Set here</b> says whether the server showing this page has a value: on localhost that is your <code>.env.local</code>, on the deployed site it is Vercel’s settings (Vercel hides the values, so this is how to check them).</p>
      <Suspense fallback={<EnvTables isSet={null} />}>
        <EnvSet>{(isSet) => <EnvTables isSet={isSet} />}</EnvSet>
      </Suspense>
      <p className="kb-p dim">Not listed: settings with built-in defaults, ones Vercel sets itself, and ones only scripts read. The full list with reasons is <code>NOT_LISTED</code> in src/lib/knowledge/env.ts.</p>
    </>
  )
}

/** A variable name that may wrap only after an underscore, never mid-word. */
function Name({ children }: { children: string }) {
  return children.split('_').map((part, i, all) => <span key={i}>{part}{i < all.length - 1 && <>_<wbr /></>}</span>)
}

function EnvTables({ isSet }: { isSet: Record<string, boolean> | null }) {
  return ENV_GROUPS.map((g) => (
    <section key={g}>
      <h2>{g}</h2>
      {ENV_GROUP_NOTES[g] && <p className="note info kb-note"><Text>{ENV_GROUP_NOTES[g]!}</Text></p>}
      <table className="kb-table kb-env">
        <thead><tr><th>Variable</th><th>Needed</th><th>What it is for</th><th>Example / where to get it</th><th>Set here</th></tr></thead>
        <tbody>
          {ENV_VARS.filter((v) => v.group === g).map((v) => (
            <tr key={v.name} id={anchor(v.name)}>
              <td><code><Name>{v.name}</Name></code>{v.alt && <><br /><span className="dim small">or </span><code><Name>{v.alt}</Name></code></>}{v.secret && <span className="kb-tag secret">secret</span>}</td>
              <td><span className={`kb-need ${v.need}`}>{NEED[v.need]}</span></td>
              <td>{v.purpose}</td>
              <td className="small">{v.example && <code>{v.example}</code>}{v.example && v.source && <br />}{v.source && <span className="dim">{v.source}</span>}</td>
              <td>{isSet === null ? <span className="dim">…</span> : isSet[v.name] || (v.alt && isSet[v.alt]) ? <span className="kb-yes">yes</span> : <span className="kb-no">no</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  ))
}

// ── Databases ────────────────────────────────────────────────────────────────────────────────────────────────────────
function Databases() {
  return DATABASES.map((d) => (
    <section key={d.name}>
      <h2>{d.name} {d.env && <span className="kb-tag">{d.env}</span>} {d.readOnly && <span className="kb-tag secret">read-only</span>}</h2>
      <p className="kb-p dim">{d.purpose}</p>
      <table className="kb-table kb-db">
        <thead><tr><th>Collection</th><th>What it holds</th><th>Written by</th></tr></thead>
        <tbody>{d.collections.map((c) => <tr key={c.name} id={anchor(d.name, c.name)}><td><code>{c.name}</code></td><td>{c.what}</td><td className="dim">{c.writtenBy}</td></tr>)}</tbody>
      </table>
    </section>
  ))
}

// ── External ─────────────────────────────────────────────────────────────────────────────────────────────────────────
function External() {
  return EXTERNALS.map((x) => (
    <section key={x.name} className="kb-card">
      <header className="kb-card-head"><h3>{x.name}</h3></header>
      <p>{x.what}</p>
      <table className="kb-table"><tbody>
        <tr><td className="kb-label dim">Host</td><td>{x.host}</td></tr>
        <tr><td className="kb-label dim">Auth</td><td>{x.auth}</td></tr>
        <tr><td className="kb-label dim">Settings</td><td>{x.env.map((n) => <code key={n} className="kb-inline">{n}</code>)}</td></tr>
        {x.docs.length > 0 && <tr><td className="kb-label dim">Docs</td><td>{x.docs.map((d) => <a key={d.url} href={d.url} target="_blank" rel="noreferrer" className="kb-link">{d.label} ↗</a>)}</td></tr>}
      </tbody></table>
      <Chips title="Used for" items={x.usedFor} mono />
      <List title="Gotchas" items={x.gotchas} />
    </section>
  ))
}

// ── Testing ──────────────────────────────────────────────────────────────────────────────────────────────────────────
function Testing() {
  return TEST_DATA.map((g) => (
    <section key={g.title} id={anchor(g.title)}>
      <h2>{g.title}</h2>
      {g.note && <p className="kb-p dim">{g.note}</p>}
      <table className="kb-table"><tbody>{g.rows.map((r) => <tr key={r.value}><td className="kb-key"><code>{r.value}</code></td><td>{r.result}</td></tr>)}</tbody></table>
    </section>
  ))
}

// ── Runbook ──────────────────────────────────────────────────────────────────────────────────────────────────────────
function Runbook() {
  return (
    <>
      <h2 id="setup">Set it up on your machine</h2>
      <ol className="kb-steps">
        {SETUP.map((st) => (
          <li key={st.title}>
            <h3>{st.title}</h3>
            <p><Text>{st.text}</Text></p>
            {st.code && <Code>{st.code}</Code>}
            <List items={st.notes} />
          </li>
        ))}
      </ol>

      <h2 id="commands">Commands you’ll use</h2>
      <table className="kb-table"><tbody>{COMMANDS.map((c) => <tr key={c.cmd}><td className="kb-key"><code>{c.cmd}</code></td><td>{c.what}</td></tr>)}</tbody></table>

      <h2 id="cron">{CRON.name} (cron)</h2>
      <h4 className="kb-sub">Why it exists</h4>
      {CRON.why.map((p) => <p key={p} className="kb-p"><Text>{p}</Text></p>)}
      <h4 className="kb-sub">What it does, fund by fund</h4>
      <List items={CRON.what} />
      <h4 className="kb-sub">Why it runs in parts</h4>
      <p className="kb-p"><Text>{CRON.parts}</Text></p>
      <table className="kb-table"><tbody>{CRON.facts.map(([k, v]) => <tr key={k}><td className="kb-label dim">{k}</td><td>{v}</td></tr>)}</tbody></table>
      <h4 className="kb-sub">On your machine</h4>
      <List items={CRON.local} />
      <h4 className="kb-sub">If something goes wrong</h4>
      <List items={CRON.problems} />

      <h2 id="tasks">Common jobs</h2>
      {TASKS.map((t) => (
        <section key={t.title} className="kb-card">
          <header className="kb-card-head"><h3>{t.title}</h3><span className="dim small">{t.when}</span></header>
          <Code>{t.steps}</Code>
          <List items={t.notes} />
        </section>
      ))}
    </>
  )
}
