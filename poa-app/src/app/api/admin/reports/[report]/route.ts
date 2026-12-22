import { ApiError, handle, ok } from '@/lib/http'
import { fpRaw } from '@/lib/finprim'
import { resourceByKey } from '@/lib/fp/catalog'
import { consoleGuard } from '@/lib/fp/store'
import { reportRows, reportRuns, reportStored, saveReportRun } from '@/lib/fp/reports'
import { runKycReport } from '@/lib/fp/kyc-report'

// Admin → Reports → one report (src/components/admin/ReportConsole.tsx). <report> is a catalog resource with a report
// (src/lib/fp/catalog.ts), e.g. order-status or kyc-report. Admin only (same access as the rest of /api/admin).
type Ctx = { params: Promise<{ report: string }> }

async function reportOf(ctx: Ctx) {
  await consoleGuard()
  const resource = resourceByKey((await ctx.params).report)
  const op = resource?.ops.find((o) => o.kind === 'report')
  if (!resource?.report || !op) throw new ApiError(404, 'unknown_report', 'Unknown report')
  return { resource, op }
}

// GET — the saved rows. report.unique → { rows: every stored row }; otherwise ?run_id=… → { runs (latest saved runs),
// run_id, rows (that run, or the latest one) }.
export const GET = handle(async (req: Request, ctx: Ctx) => {
  const { resource } = await reportOf(ctx)
  if (resource.report!.unique) return ok({ runs: [], run_id: null, rows: await reportStored(resource), collection: resource.collection ?? null })
  const runs = await reportRuns(resource)
  const runId = new URL(req.url).searchParams.get('run_id') || runs[0]?.run_id || null
  return ok({ runs, run_id: runId, rows: runId ? await reportRows(resource, runId) : [], collection: resource.collection ?? null })
})

// POST { body: filters } — runs the report once (FinPrim's endpoint, or the app's own KYC report) and saves its rows
// in poa_reports. Returns { report_run, request, status, ms, response, collection }.
export const POST = handle(async (req: Request, ctx: Ctx) => {
  const { resource, op } = await reportOf(ctx)
  const input = (await req.json().catch(() => ({}))) as { body?: Record<string, unknown> }
  const filters = input.body ?? {}

  if (resource.report!.source === 'app') {
    const started = Date.now()
    const data = await runKycReport(filters as Parameters<typeof runKycReport>[0])
    return ok({
      report_run: await saveReportRun(resource, data, null), request: { method: 'POST', path: '(built by this app from poa_app)', body: filters },
      status: 200, ms: Date.now() - started, response: data, collection: resource.collection ?? null,
    })
  }

  const r = await fpRaw(op.method, op.path, { json: filters })
  const success = r.status >= 200 && r.status < 300
  return ok({
    report_run: success ? await saveReportRun(resource, r.data, null) : null,
    request: { method: op.method, path: r.url, body: filters }, status: r.status, ms: r.ms, response: r.data, collection: resource.collection ?? null,
  })
})
