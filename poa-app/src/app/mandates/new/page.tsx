import { Suspense } from 'react'
import { Loading } from '@/components/ui'
import NewMandate from './NewMandate'

// ?amount= suggests the limit, ?next= is where to go once approved (the SIP form), ?id= resumes approving a mandate.
async function WithQuery({ searchParams }: { searchParams: PageProps<'/mandates/new'>['searchParams'] }) {
  const q = await searchParams
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''
  const next = one(q.next)
  return <NewMandate amount={Number(one(q.amount)) || 0} next={next.startsWith('/') && !next.startsWith('//') ? next : '/mandates'} resumeId={Number(one(q.id)) || null} />
}

export default function Page({ searchParams }: PageProps<'/mandates/new'>) {
  return <Suspense fallback={<Loading />}><WithQuery searchParams={searchParams} /></Suspense>
}
