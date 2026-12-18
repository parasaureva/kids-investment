import { handle, ok } from '@/lib/http'
import { syncReady } from '@/lib/onboarding'
import { requireUser } from '@/lib/session'
import { nextStep, publicUser } from '@/lib/users'

// Current user, onboarding stage and what to show next.
export const GET = handle(async () => {
  const user = await syncReady(await requireUser())
  return ok({ user: publicUser(user), next_step: nextStep(user) })
})
