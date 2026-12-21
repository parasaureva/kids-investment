import { Suspense } from 'react'
import { Loading } from '@/components/ui'
import Reports from './Reports'

export const metadata = { title: 'Reports' }

// Admin → Reports: every report endpoint, whether it answers, and a page per report (?r=<report>).
async function WithQuery({ searchParams }: { searchParams: PageProps<'/admin/reports'>['searchParams'] }) {
  const r = (await searchParams).r
  return <Reports current={(Array.isArray(r) ? r[0] : r) ?? ''} />
}

export default function Page({ searchParams }: PageProps<'/admin/reports'>) {
  return <Suspense fallback={<Loading />}><WithQuery searchParams={searchParams} /></Suspense>
}
