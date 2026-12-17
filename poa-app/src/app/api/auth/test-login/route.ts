import { testLoginCode } from '@/lib/env'
import { connection } from 'next/server'
import { handle, ok } from '@/lib/http'

// GET /api/auth/test-login → { code: "123456" } while the test login switch is on (until SMS_PROVIDER is set),
// else { code: null }. The login screens show the code so testers can get in without an SMS.
export const GET = handle(async () => {
  await connection() // per request: the switch is read at run time, not at build time
  return ok({ code: testLoginCode() })
})
