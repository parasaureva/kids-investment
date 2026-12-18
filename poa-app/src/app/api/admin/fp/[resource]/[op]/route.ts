import { ApiError, clientIp, handle, ok } from '@/lib/http'
import { fpRaw, isFpSandbox } from '@/lib/finprim'
import { pathParams, resourceByKey } from '@/lib/fp/catalog'
import { consoleGuard, objectsIn, saveObjects, toObjectId, withGateway } from '@/lib/fp/store'
import { assertWithinLimits } from '@/lib/fp/schemes'
import { saveReportRun } from '@/lib/fp/reports'
import { assertKycVerified } from '@/lib/fp/kyc'
import { runKycReport } from '@/lib/fp/kyc-report'

// POST /api/admin/fp/<resource>/<op> — runs one FinPrim call from the console (src/lib/fp/catalog.ts),
// saves what comes back, and returns { request, response, status, ms, saved }.
// JSON body: { params: { id }, query: { … }, body: { … }, user_id }. File uploads: multipart with `file`, `purpose`, `user_id`.
type Ctx = { params: Promise<{ resource: string; op: string }> }

export const POST = handle(async (req: Request, ctx: Ctx) => {
  await consoleGuard()
  const { resource: rKey, op: oKey } = await ctx.params
  const resource = resourceByKey(rKey)
  const op = resource?.ops.find((o) => o.key === oKey)
  if (!resource || !op) throw new ApiError(404, 'unknown_operation', `No ${oKey} for ${rKey}`)

  let input: { params?: Record<string, string>; query?: Record<string, string>; body?: unknown; user_id?: string } = {}
  let form: FormData | undefined
  if (op.input === 'form') {
    const incoming = await req.formData()
    form = new FormData()
    for (const [k, v] of incoming.entries()) if (k !== 'user_id') form.append(k, v)
    input.user_id = (incoming.get('user_id') as string) || undefined
  } else {
    input = await req.json().catch(() => ({}))
  }
  const userId = toObjectId(input.user_id)

  // Reports this app builds from its own tables (the KYC report): same answer shape and saving as FinPrim's reports.
  if (op.kind === 'report' && resource.report?.source === 'app') {
    const started = Date.now()
    const filters = (input.body ?? {}) as Parameters<typeof runKycReport>[0]
    const data = await runKycReport(filters)
    const reportRun = await saveReportRun(resource, data, userId)
    return ok({
      report_run: reportRun, request: { method: 'POST', path: '(built by this app from poa_app)', body: filters },
      status: 200, ms: Date.now() - started, response: data, saved: [], collection: resource.collection,
    })
  }

  if ((op.key === 'simulate' || rKey === 'simulate') && !isFpSandbox()) throw new ApiError(403, 'sandbox_only', 'Simulation works only against the FinPrim sandbox')

  let path = op.path
  for (const p of pathParams(op.path)) {
    const v = input.params?.[p]
    if (!v) throw new ApiError(400, 'validation_failed', `${p} is required`, { [p]: ['Required'] })
    path = path.replace(`:${p}`, encodeURIComponent(v))
  }

  let body = op.input === 'json' ? (input.body ?? {}) : undefined
  if (op.addGateway && body && typeof body === 'object' && !Array.isArray(body)) {
    body = withGateway(body as Record<string, unknown>)
    if (op.kind === 'create' && resource.fixedOnCreate) body = { ...(body as Record<string, unknown>), ...resource.fixedOnCreate }
    // Orders and plans below the fund's minimum (or above its maximum) never reach FinPrim.
    await assertWithinLimits(rKey, body as Record<string, unknown>)
    // A new purchase or SIP for an investor whose KYC isn't verified would fail at the AMC (pan_kyc_incomplete).
    if (op.kind === 'create' || op.key === 'batch') await assertKycVerified(rKey, body as Record<string, unknown>)
  }
  if (body && typeof body === 'object' && 'user_ip' in (body as object) && !(body as Record<string, unknown>).user_ip) {
    (body as Record<string, unknown>).user_ip = [null, '::1', '::ffff:127.0.0.1'].includes(clientIp(req)) ? '127.0.0.1' : clientIp(req)
  }
  const query = op.input === 'query' ? Object.fromEntries(Object.entries(input.query ?? {}).filter(([, v]) => v !== '' && v != null)) : undefined

  const r = await fpRaw(op.method, path, { json: body, form, query, userId })
  const success = r.status >= 200 && r.status < 300
  let saved = success && op.save ? await saveObjects(resource, objectsIn(r.data), op.key, userId) : []
  // Some creates answer with only a few fields (a payment: id, token_url, upi). Fetch the full object right away
  // so what we store matches FinPrim's record (status, amount, order ids…).
  const fetchOp = resource.ops.find((o) => o.kind === 'fetch')
  if (success && op.kind === 'create' && fetchOp && resource.statusField) {
    for (const obj of objectsIn(r.data)) {
      if (obj[resource.statusField] !== undefined || obj.id === undefined) continue
      const full = await fpRaw(fetchOp.method, fetchOp.path.replace(':id', encodeURIComponent(String(obj.id))), { userId })
      if (full.status >= 200 && full.status < 300) saved = await saveObjects(resource, objectsIn(full.data), 'fetch-after-create', userId)
    }
  }
  // Reports: every row is saved in the report's own collection (src/lib/fp/reports.ts).
  const reportRun = success && op.kind === 'report' ? await saveReportRun(resource, r.data, userId) : null
  return ok({
    report_run: reportRun,
    request: { method: op.method, path: r.url, body: form ? '(file upload)' : body ?? null },
    status: r.status, ms: r.ms, response: r.data, saved, collection: resource.collection ?? null,
  })
})
