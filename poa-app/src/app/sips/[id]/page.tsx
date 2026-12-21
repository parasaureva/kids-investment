import { Suspense } from 'react'
import { Loading } from '@/components/ui'
import SipDetail from './SipDetail'

async function WithId({ params }: { params: PageProps<'/sips/[id]'>['params'] }) {
  const { id } = await params
  return <SipDetail id={id} />
}

export default function Page({ params }: PageProps<'/sips/[id]'>) {
  return <Suspense fallback={<Loading />}><WithId params={params} /></Suspense>
}
