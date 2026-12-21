import { Suspense } from 'react'
import { Loading } from '@/components/ui'
import InvestForm from './InvestForm'

// Server page: reads the ISIN from the URL (inside Suspense, as Next.js 16 requires) and hands it to the client screen.
// ?mode=sip opens the SIP form; ?amount= fills its amount (when coming back from setting up UPI Autopay).
async function WithIsin({ params, searchParams }: PageProps<'/invest/[isin]'>) {
  const [{ isin }, q] = await Promise.all([params, searchParams])
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''
  return <InvestForm isin={isin} mode={one(q.mode) === 'sip' ? 'sip' : 'once'} initialAmount={one(q.amount).replace(/\D/g, '')} />
}

export default function Page({ params, searchParams }: PageProps<'/invest/[isin]'>) {
  return (
    <Suspense fallback={<Loading />}>
      <WithIsin params={params} searchParams={searchParams} />
    </Suspense>
  )
}
