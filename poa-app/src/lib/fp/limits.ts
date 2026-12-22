// A fund's order limits on the cybrillapoa gateway, from FinPrim's Fund Scheme V2 lookup
// (GET /v2/mf_scheme_plans/cybrillapoa/:isin, https://fintechprimitives.com/docs/api/cybrillapoa/#fund-scheme-v2),
// as the order and SIP screens read them (src/lib/purchases.ts, src/lib/sips.ts).

export type Threshold = {
  type: string; frequency?: string
  amount_min?: number | null; amount_max?: number | null; amount_multiples?: number | null
  additional_amount_min?: number | null; additional_amount_max?: number | null; additional_amount_multiples?: number | null
  units_min?: number | null; units_max?: number | null; units_multiples?: number | null
  installments_min?: number | null; dates?: number[] | null
}
export type SchemePlan = {
  isin: string; active: boolean; type?: string; option?: string
  mf_scheme?: { name?: string }; mf_fund?: { name?: string }; thresholds: Threshold[]
}

/** The thresholds of one type; plans pick the row for their frequency. */
export function thresholdsFor(plan: SchemePlan, type: string) {
  return plan.thresholds.filter((t) => t.type === type)
}
