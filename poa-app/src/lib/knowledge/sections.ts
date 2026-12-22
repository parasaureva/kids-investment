import type { IconName } from '@/components/admin/AdminShell'

// The Knowledge tab's sections, in sidebar order: /knowledge/<slug>.
export const SECTIONS = [
  { slug: 'overview', title: 'Overview', icon: 'grid', blurb: 'What the app is, the stack, how to run it, where things are' },
  { slug: 'status', title: 'Status', icon: 'check', blurb: 'What is done, in progress, blocked and still to do' },
  { slug: 'flow', title: 'User flow', icon: 'list', blurb: 'Every step from login to investing, and what happens behind it' },
  { slug: 'api', title: 'API endpoints', icon: 'file', blurb: 'Every route of this app: request, response, errors, calls' },
  { slug: 'env', title: 'Env variables', icon: 'shield', blurb: 'Every setting you need to fill in, and whether it is set here' },
  { slug: 'databases', title: 'Databases', icon: 'bars', blurb: 'Every database and collection, and which step writes it' },
  { slug: 'external', title: 'External APIs', icon: 'refresh', blurb: 'Cybrilla POA, FinPrim, Lookups, ONDC' },
  { slug: 'testing', title: 'Testing', icon: 'play', blurb: 'Sandbox test numbers, PANs, bank accounts' },
  { slug: 'runbook', title: 'Runbook', icon: 'clock', blurb: 'Set the app up on your machine, the nightly cron explained, common jobs' },
] as const satisfies readonly { slug: string; title: string; icon: IconName; blurb: string }[]

export type SectionSlug = (typeof SECTIONS)[number]['slug']
export const sectionOf = (slug: string) => SECTIONS.find((s) => s.slug === slug)
