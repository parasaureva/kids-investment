import { Suspense } from 'react'
import { Loading } from '@/components/ui'
import RedeemForm from './RedeemForm'

// ?folio= picks the folio (from /holdings); ?mode=swp opens the SWP form.
async function WithIsin({ params, searchParams }: PageProps<'/redeem/[isin]'>) {
  const [{ isin }, q] = await Promise.all([params, searchParams])
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''
  const mode = one(q.mode) === 'swp' ? 'swp' : 'once'
  return <RedeemForm key={mode} isin={isin} mode={mode} initialFolio={one(q.folio)} />
}

export default function Page({ params, searchParams }: PageProps<'/redeem/[isin]'>) {
  return <Suspense fallback={<Loading />}><WithIsin params={params} searchParams={searchParams} /></Suspense>
}
