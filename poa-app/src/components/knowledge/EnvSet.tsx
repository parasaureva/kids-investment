import { connection } from 'next/server'
import { ENV_VARS } from '@/lib/knowledge/env'

// "Set here?" for each env variable, read on this server at request time. Only true / false leaves the server: never a value.
export default async function EnvSet({ children }: { children: (isSet: Record<string, boolean>) => React.ReactNode }) {
  await connection()
  const isSet: Record<string, boolean> = {}
  for (const v of ENV_VARS) for (const n of [v.name, v.alt]) if (n) isSet[n] = Boolean(process.env[n]?.trim())
  return <>{children(isSet)}</>
}
