import { handle, ok } from '@/lib/http'
import { onboardingView } from '@/lib/onboarding'
import { requireUser } from '@/lib/session'

// GET — where the user is in the steps after KYC (details → address → nominee → finish), what's done and what to pre-fill.
export const GET = handle(async () => ok(await onboardingView(await requireUser())))
