import { Suspense } from 'react'
import { Loading } from '@/components/ui'
import RedemptionDetail from './RedemptionDetail'

async function WithId({ params }: { params: PageProps<'/redemptions/[id]'>['params'] }) {
  const { id } = await params
  return <RedemptionDetail id={id} />
}

export default function Page({ params }: PageProps<'/redemptions/[id]'>) {
  return <Suspense fallback={<Loading />}><WithId params={params} /></Suspense>
}
