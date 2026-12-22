import { ENDPOINTS } from './api'
import { DATABASES } from './databases'
import { ENV_VARS } from './env'
import { STEPS } from './flow'
import { STATUS } from './status'
import { TEST_DATA } from './testing'

// The Knowledge tab's search box: one entry per endpoint, env variable, collection, flow step, status item, test value.
export const anchor = (...parts: string[]) => parts.join('-').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

export type Hit = { label: string; sub: string; href: string; kind: string; text: string }

export const SEARCH_INDEX: Hit[] = [
  ...ENDPOINTS.map((e) => ({ kind: 'API', label: `${e.method} ${e.path}`, sub: e.summary, href: `/knowledge/api#${anchor(e.method, e.path)}`,
    text: `${e.method} ${e.path} ${e.group} ${e.summary} ${e.details ?? ''} ${(e.calls ?? []).join(' ')} ${(e.writes ?? []).join(' ')}` })),
  ...ENV_VARS.map((v) => ({ kind: 'Env', label: v.name, sub: v.purpose, href: `/knowledge/env#${anchor(v.name)}`, text: `${v.name} ${v.alt ?? ''} ${v.group} ${v.purpose}` })),
  ...DATABASES.flatMap((d) => d.collections.map((c) => ({ kind: 'Collection', label: `${d.name}.${c.name}`, sub: c.what,
    href: `/knowledge/databases#${anchor(d.name, c.name)}`, text: `${d.name} ${c.name} ${c.what} ${c.writtenBy}` }))),
  ...STEPS.map((s) => ({ kind: 'Flow', label: `${s.n}. ${s.title}`, sub: s.user, href: `/knowledge/flow#${anchor('step', s.n)}`,
    text: `${s.title} ${s.screen} ${s.user} ${s.app} ${s.apis.join(' ')} ${s.calls.join(' ')}` })),
  ...STATUS.flatMap((g) => g.items.map((i) => ({ kind: 'Status', label: i.title, sub: i.note, href: `/knowledge/status#${anchor(i.title)}`,
    text: `${i.title} ${i.note} ${g.area}` }))),
  ...TEST_DATA.flatMap((g) => g.rows.map((r) => ({ kind: 'Test', label: `${r.value}`, sub: r.result, href: `/knowledge/testing#${anchor(g.title)}`,
    text: `${g.title} ${r.value} ${r.result}` }))),
]

export function search(q: string, limit = 12): Hit[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return SEARCH_INDEX.filter((h) => { const t = h.text.toLowerCase(); return words.every((w) => t.includes(w)) }).slice(0, limit)
}
