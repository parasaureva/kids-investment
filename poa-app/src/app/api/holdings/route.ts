import { handle, ok } from '@/lib/http'
import { holdingsView } from '@/lib/holdings'
import { requireUser } from '@/lib/session'

/** GET — what the user holds, live from FinPrim: totals, each fund and folio, and paid purchases not allotted yet. */
export const GET = handle(async () => ok(await holdingsView(await requireUser())))
