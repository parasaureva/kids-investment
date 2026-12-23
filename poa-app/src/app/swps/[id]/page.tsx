import { Suspense } from 'react'
import { Loading } from '@/components/ui'
import SwpDetail from './SwpDetail'

async function WithId({ params }: { params: PageProps<'/swps/[id]'>['params'] }) {
  const { id } = await params
  return <SwpDetail id={id} />
}

export default function Page({ params }: PageProps<'/swps/[id]'>) {
  return <Suspense fallback={<Loading />}><WithId params={params} /></Suspense>
}
