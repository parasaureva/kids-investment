import { cookies } from 'next/headers'
import { connection } from 'next/server'
import { z } from 'zod'
import { CONSOLE_COOKIE, CONSOLE_HOURS, consoleToken, credentialsOk } from '@/lib/console-auth'
import { consoleOpen, isProduction } from '@/lib/env'
import { ApiError, body, handle, ok } from '@/lib/http'

// Sign in to Admin and Knowledge on the deployed sandbox site (/admin/login): email + CONSOLE_PASSWORD
// (src/lib/console-auth.ts). Open to everyone on purpose (src/proxy.ts lets it through): it is the way in.
const Body = z.object({ email: z.string().trim().min(3).max(200), password: z.string().min(1).max(200) })

/** POST {email, password} → sets the poa_console cookie for 12 hours. */
export const POST = handle(async (req: Request) => {
  await connection()
  if (!consoleOpen()) throw new ApiError(404, 'not_found', 'Not found')
  const input = await body(req, Body)
  if (!isProduction()) return ok({ signed_in: true, note: 'Development: Admin and Knowledge are open, no sign-in needed' })
  if (!credentialsOk(input.email, input.password)) {
    await new Promise((r) => setTimeout(r, 800)) // slows down guessing
    throw new ApiError(401, 'wrong_credentials', 'Email or password is wrong')
  }
  ;(await cookies()).set(CONSOLE_COOKIE, consoleToken(), {
    httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: CONSOLE_HOURS * 3600,
  })
  return ok({ signed_in: true })
})

/** DELETE → signs out (clears the cookie). */
export const DELETE = handle(async () => {
  ;(await cookies()).delete(CONSOLE_COOKIE)
  return ok({ signed_in: false })
})
