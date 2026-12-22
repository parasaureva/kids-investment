import { About, aboutView, saveAbout } from '@/lib/about'
import { userDataDb } from '@/lib/db'
import { ApiError, clientIp, handle, ok } from '@/lib/http'
import { requireUser } from '@/lib/session'

// "About you" (/about): GET what the page starts with, POST the answers (src/lib/about.ts).

export const GET = handle(async () => ok(await aboutView(await requireUser())))

export const POST = handle(async (req: Request) => {
  const user = await requireUser()
  if (user.kyc_status === 'NOT_STARTED' || !user.pan) throw new ApiError(409, 'kyc_not_started', 'Start KYC first')
  const raw = await req.json().catch(() => { throw new ApiError(400, 'invalid_json', 'Request body must be JSON') })
  const r = About.safeParse(raw)
  if (!r.success) {
    const fields: Record<string, string[]> = {}
    for (const i of r.error.issues) (fields[i.path.join('.') || '_'] ??= []).push(i.message)
    throw new ApiError(400, 'validation_failed', 'Some fields are missing or invalid', fields)
  }
  await saveAbout(user, r.data, clientIp(req))
  // The email is the user's too (KYC form and FinPrim use it).
  if (!user.email) await (await userDataDb()).collection('users').updateOne({ _id: user._id }, { $set: { email: r.data.email } })
  return ok(await aboutView(await requireUser()))
})
