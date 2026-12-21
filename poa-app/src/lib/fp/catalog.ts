import { EXAMPLE_KEYS } from './examples.generated'
import { SECTIONS, type FpField } from './sections.generated'

// Every FinPrim resource the console can call, in the order of the API reference sidebar
// (https://fintechprimitives.com/docs/api/cybrillapoa/). Field lists come from sections.generated.ts
// (parsed from the docs); this file adds what the docs table doesn't say: paths, which tab, where to save.

export type OpKind = 'create' | 'modify' | 'fetch' | 'list' | 'action' | 'report'
export type Input = 'json' | 'query' | 'none' | 'form'

export type FpOp = {
  key: string                  // URL segment of our route: /api/admin/fp/<resource>/<key>
  kind: OpKind
  label: string
  method: 'GET' | 'POST' | 'PATCH' | 'PUT'
  path: string                 // FinPrim path; ":name" = path parameter
  section?: string             // docs section (key of SECTIONS) for fields + doc link
  input: Input
  fields?: FpField[]           // extra / overriding fields
  fieldNames?: string[]        // limit the form to a documented request example's fields
  addGateway?: boolean         // add gateway "ondc" when missing (orders and plans)
  save?: boolean               // upsert the returned object(s) into the resource's collection
  note?: string
}

export type FpResource = {
  key: string
  label: string
  group: string
  collection?: string          // Mongo collection for saved objects
  statusField?: string         // shown as a pill + status filter
  panField?: string            // investor PAN in each row: the list's search box searches this only
  hideFields?: RegExp          // fields not shown on Create / Modify (e.g. guardian details)
  requireOnCreate?: string[]   // fields we make compulsory on Create, beyond what FinPrim requires
  fixedOnCreate?: Record<string, unknown> // always sent on Create with this value, so the field isn't shown (e.g. systematic: true on plans)
  columns: string[]            // table columns (dot paths into the FinPrim object)
  ops: FpOp[]
  note?: string
  /**
   * A FinPrim "Other Reports" report: its name and columns. Rows are saved in `collection`, one document per row.
   * With `unique` (a column, e.g. the purchase `id`) there is one document per value: a run adds new rows and updates
   * changed ones, so nothing is stored twice. Without it every run's rows are added as a new run.
   * `source: 'app'`: built by this app from its own tables instead of a FinPrim call (the KYC report).
   */
  report?: { name: string; columns: ReportColumn[]; unique?: string; source?: 'app' }
}

/** A report column as the docs give it: decimal → number, integer → integer. */
export type ReportColumn = { name: string; type: 'string' | 'number' | 'integer' }

export const DOCS = 'https://fintechprimitives.com/docs/api/cybrillapoa/'

const f = (name: string, type = 'string', required: FpField['required'] = 'n', extra: Partial<FpField> = {}): FpField =>
  ({ name, type, required, ...extra })

/**
 * One FinPrim "Other Reports" report (https://fintechprimitives.com/docs/api/cybrillapoa/#other-reports).
 * `columns` is "name:type …" in the order FinPrim returns them. Rows go to fp_report_<report name>.
 */
// Order states the purchase and redemption list reports filter on (FinPrim docs: "Supported states are …").
const ORDER_STATES = ['pending', 'confirmed', 'submitted', 'successful', 'failed', 'cancelled', 'refunded', 'reversed']
const statesFilter = [f('states', 'string[]', 'n', { enum: ORDER_STATES })]

const report = (key: string, label: string, name: string, path: string, section: string, columns: string, note?: string,
  fields?: FpField[], unique?: string): FpResource => {
  const cols = columns.split(/\s+/).map((c) => { const [n, t] = c.split(':'); return { name: n, type: (t ?? 'string') as ReportColumn['type'] } })
  return {
    key, label, group: 'Reports', collection: `fp_report_${name}`, columns: cols.map((c) => c.name), note,
    report: { name, columns: cols, unique },
    ops: [{ key: 'run', kind: 'report', label: 'Run report', method: 'POST', path, section, input: 'json', fields }],
  }
}

/**
 * KYC report: no POA or FinPrim endpoint returns one, so it is built from what the app stored during KYC on POA
 * (users + the latest pre-verification + the latest KYC form + bank check): src/lib/fp/kyc-report.ts. One saved row
 * per user, updated by each run. Columns must match KYC_REPORT_COLUMNS there and REPORT_COLUMNS in scripts/setup-db.mjs.
 */
function kycReport(): FpResource {
  const names = ('user_id phone pan name date_of_birth email onboarding_stage kyc_status readiness_status readiness_code readiness_reason ' +
    'pan_check name_check date_of_birth_check pre_verification_id pre_verification_status checked_at kyc_form_id kyc_form_type ' +
    'kyc_form_status kyc_form_reason fields_needed digilocker_status esign_status signature_provided residential_status gender ' +
    'marital_status father_name spouse_name occupation_type income_slab pep_details country_of_birth place_of_birth ' +
    'nationality_country citizenship_countries tax_residency_other_than_india aadhaar_last4 bank_account_verified user_created_at ' +
    'kyc_form_updated_at').split(' ')
  return {
    key: 'kyc-report', label: 'KYC report', group: 'Reports', collection: 'fp_report_kyc_report',
    columns: ['phone', 'pan', 'name', 'kyc_status', 'readiness_status', 'readiness_code', 'kyc_form_type', 'kyc_form_status',
      'digilocker_status', 'esign_status', 'occupation_type', 'income_slab', 'bank_account_verified', 'user_created_at'],
    note: 'Every user who started KYC, with the KRA check (POA pre-verification), the KYC form status and the answers they gave. ' +
      'Built from this app\'s own records: POA has no KYC report endpoint. Tick “Refresh from POA” to fetch checks and forms still in progress first.',
    report: { name: 'kyc_report', columns: names.map((name) => ({ name, type: 'string' as const })), unique: 'user_id', source: 'app' },
    ops: [{ key: 'run', kind: 'report', label: 'Build report', method: 'POST', path: '', input: 'json', fields: [
      f('pan', 'string', 'n', { help: 'One PAN, e.g. XXXPX3753X' }),
      f('phone', 'string', 'n', { help: '10-digit mobile number' }),
      f('kyc_status', 'string', 'n', { enum: ['CHECKING', 'VERIFIED', 'NOT_COMPLIANT', 'FORM_IN_PROGRESS', 'SUBMITTED', 'BLOCKED'], help: 'The app\'s KYC status for the user' }),
      f('kyc_form_status', 'string', 'n', { enum: ['under_review', 'created', 'awaiting_esign', 'awaiting_submission', 'submitted', 'failed', 'expired'], help: 'POA KYC form status (fresh / modify KYC only)' }),
      f('created_from', 'string', 'n', { help: 'Users who signed up on or after this day (yyyy-mm-dd)' }),
      f('created_to', 'string', 'n', { help: 'Users who signed up on or before this day (yyyy-mm-dd)' }),
      f('refresh_from_poa', 'boolean', 'n', { enum: ['true', 'false'], help: 'Fetch KYC checks and forms still in progress from POA before building (up to 25 of each)' }),
    ] }],
  }
}

const SIM_STATUS_PAYMENT = ['SUBMITTED', 'APPROVED', 'REJECTED', 'INITIATED', 'PENDING', 'TIMEDOUT', 'SUCCESS', 'FAILED']
const SIM_STATUS_MANDATE = ['SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED']

/** Standard create / modify / fetch / list for a /v2 resource. */
function crud(path: string, names: { create?: string; modify?: string; fetch?: string; list?: string }, opts: { gateway?: boolean; noModify?: boolean } = {}): FpOp[] {
  const ops: FpOp[] = []
  if (names.create) ops.push({ key: 'create', kind: 'create', label: 'Create', method: 'POST', path, section: names.create, input: 'json', save: true, addGateway: opts.gateway })
  if (names.modify && !opts.noModify) ops.push({ key: 'modify', kind: 'modify', label: 'Modify', method: 'PATCH', path, section: names.modify, input: 'json', save: true })
  if (names.fetch) ops.push({ key: 'fetch', kind: 'fetch', label: 'Fetch', method: 'GET', path: `${path}/:id`, section: names.fetch, input: 'none', save: true })
  if (names.list) ops.push({ key: 'list', kind: 'list', label: 'List all', method: 'GET', path, section: names.list, input: 'query' })
  return ops
}

export const RESOURCES: FpResource[] = [
  // ── Master data (looked up live, not saved) ───────────────────────────────────────────────────────────
  { key: 'pincode', label: 'Pincode', group: 'Master data', columns: [], ops: [
    { key: 'fetch', kind: 'fetch', label: 'Look up', method: 'GET', path: '/api/onb/pincodes/:id', section: 'Pincode', input: 'none' }] },
  { key: 'ifsc', label: 'IFSC', group: 'Master data', columns: [], ops: [
    { key: 'fetch', kind: 'fetch', label: 'Look up', method: 'GET', path: '/api/onb/ifsc_codes/:id', section: 'IFSC', input: 'none' }] },
  { key: 'states', label: 'States', group: 'Master data', columns: ['state_code', 'name', 'country_ansi_code'], ops: [
    { key: 'list', kind: 'list', label: 'List all', method: 'GET', path: '/api/onb/states', section: 'States', input: 'none' }] },
  { key: 'countries', label: 'Countries', group: 'Master data', columns: ['ansi_code', 'name'], ops: [
    { key: 'list', kind: 'list', label: 'List all', method: 'GET', path: '/api/onb/countries', section: 'Countries', input: 'none' }] },
  { key: 'amcs', label: 'AMCs', group: 'Master data', columns: ['amc_id', 'name', 'active', 'amc_code', 'fund_code'], ops: [
    { key: 'list', kind: 'list', label: 'List all', method: 'GET', path: '/api/oms/amcs', section: 'AMCs', input: 'none' }] },
  { key: 'fund-schemes', label: 'Fund scheme (V2)', group: 'Master data', columns: [], ops: [
    { key: 'fetch', kind: 'fetch', label: 'Look up ISIN', method: 'GET', path: '/v2/mf_scheme_plans/cybrillapoa/:id?expand=mf_scheme,mf_fund', section: 'Fund Scheme - V2', input: 'none',
      note: 'Limits for lumpsum, SIP, withdrawal, switch, SWP and STP on the cybrillapoa gateway.' }] },

  // ── Setup ──────────────────────────────────────────────────────────────────────────────────────────────
  { key: 'partners', label: 'Partners', group: 'Setup', collection: 'fp_partners',
    columns: ['id', 'name', 'license_code', 'location', 'euins', 'created_at'],
    note: 'Register a sub-broker. It is not attached to any order.',
    ops: [
      { key: 'create', kind: 'create', label: 'Create', method: 'POST', path: '/v2/partners', section: 'Create a Partner', input: 'json', save: true,
        fields: [f('default_broker_codes', 'hash', 'y', { help: 'JSON, e.g. {"cams":"ARN-12345","karvy":"ARN-12345"}. Cannot be changed later.' }),
          f('euins', 'string[]', 'c', { help: 'Comma-separated EUINs. Required for ARN holders.' })] },
      { key: 'fetch', kind: 'fetch', label: 'Fetch', method: 'GET', path: '/v2/partners/:id', section: 'Fetch a Partner', input: 'none', save: true },
      { key: 'list', kind: 'list', label: 'Search', method: 'GET', path: '/v2/partners', section: 'Search a Partner', input: 'query',
        note: 'FinPrim searches by licence code (code=ARN-…). "Our DB" lists every partner created here.' },
    ] },

  // ── Investor ───────────────────────────────────────────────────────────────────────────────────────────
  { key: 'investor-profiles', panField: 'pan', label: 'Investor profiles', group: 'Investor', collection: 'investor_profiles',
    columns: ['id', 'name', 'pan', 'tax_status', 'date_of_birth', 'created_at'],
    ops: crud('/v2/investor_profiles', { create: 'Create an Investor Profile', modify: 'Modify an Investor Profile', fetch: 'Fetch an Investor Profile', list: 'List all Investor Profiles' })
      .map((op) => op.kind === 'create' ? { ...op, fieldNames: ['type', 'tax_status', 'name', 'date_of_birth', 'gender', 'occupation', 'pan', 'country_of_birth', 'place_of_birth', 'use_default_tax_residences', 'first_tax_residency', 'source_of_wealth', 'income_slab', 'pep_details', 'ip_address'] }
        // Modify: the docs say its other fields are the same as Create (its example only shows income_slab). Left out:
        // tax_status, date_of_birth, country_of_birth ("Once set, this cannot be modified"), type (always individual)
        // and ip_address (the IP the profile was created from). Also locked though the docs don't say so: name, gender,
        // occupation and pan. FinPrim answers "<field> is already set and cannot be modified" even when the same value is
        // sent (sandbox, 16 Dec 2026). place_of_birth, first_tax_residency, source_of_wealth, income_slab and pep_details
        // were accepted.
        : op.kind === 'modify' ? { ...op, fieldNames: ['id', 'place_of_birth', 'use_default_tax_residences', 'first_tax_residency', 'source_of_wealth', 'income_slab', 'pep_details'] }
        : op) },
  { key: 'bank-accounts', label: 'Bank accounts', group: 'Investor', collection: 'bank_accounts', // poa_user_data, shared with the app
    columns: ['id', 'old_id', 'profile', 'bank_name', 'account_number', 'ifsc_code', 'type'],
    ops: crud('/v2/bank_accounts', { create: 'Create a Bank Account', modify: 'Modify a Bank Account', fetch: 'Fetch a Bank Account', list: 'List all Bank Accounts' }) },
  { key: 'addresses', label: 'Addresses', group: 'Investor', collection: 'addresses',
    columns: ['id', 'profile', 'line1', 'city', 'state', 'postal_code', 'nature'],
    // country and nature are in the docs' table and example request, but missing from the parsed table (it stops at postal_code).
    // line3, city and state are in the docs' table but not its example, so they are listed here to show on the form.
    ops: crud('/v2/addresses', { create: 'Create an Address', modify: 'Modify an Address', fetch: 'Fetch an Address', list: 'List all Addresses' })
      .map((op) => op.kind === 'create' ? { ...op, fields: [
        f('line3', 'string', 'n', { help: 'Address line 3. Once set, this cannot be modified.' }),
        f('city', 'string', 'n', { help: 'City. Once set, this cannot be modified. Filled in by FinPrim from an Indian postal_code when country = IN.' }),
        f('state', 'string', 'n', { help: 'State. Once set, this cannot be modified. Filled in by FinPrim from an Indian postal_code when country = IN.' }),
        f('country', 'string', 'y', { help: 'Country ANSI Code. Once set, this cannot be modified. If country = IN and an Indian postal_code is given, city and state are filled in from the postal_code.' }),
        f('nature', 'enum', 'n', { enum: ['residential', 'business_location'], help: 'Allowed values for investor_profile are residential, business_location. Once set, this cannot be modified.' }),
      ] } : op) },
  { key: 'phone-numbers', label: 'Phone numbers', group: 'Investor', collection: 'phone_numbers',
    columns: ['id', 'profile', 'isd', 'number', 'belongs_to'],
    ops: crud('/v2/phone_numbers', { create: 'Create a Phone Number', modify: 'Modify a Phone Number', fetch: 'Fetch a Phone Number', list: 'List all Phone Numbers' }) },
  { key: 'email-addresses', label: 'Email addresses', group: 'Investor', collection: 'email_addresses',
    columns: ['id', 'profile', 'email', 'belongs_to'],
    ops: crud('/v2/email_addresses', { create: 'Create an Email Address', modify: 'Modify an Email Address', fetch: 'Fetch an Email Address', list: 'List all Email Addresses' }) },
  { key: 'related-parties', panField: 'pan', requireOnCreate: ['name', 'relationship', 'date_of_birth'],
    note: 'Enter the date of birth first. 18 or older: the nominee’s own email, phone, address and one ID proof. Under 18: the guardian’s name, email, phone, address and one ID proof.',
    label: 'Related parties (nominees)', group: 'Investor', collection: 'related_parties',
    columns: ['id', 'profile', 'name', 'relationship', 'date_of_birth'],
    ops: crud('/v2/related_parties', { create: 'Create a Related Party', modify: 'Modify a Related Party', fetch: 'Fetch a Related Party', list: 'List all Related Parties' })
      // Create: every documented field; src/lib/fp/nominee.ts shows the adult or guardian ones from the date of birth.
      // _identity_proof / _guardian_identity_proof only choose which ID number to ask for (types as in folio_defaults).
      .map((op) => (op.kind === 'create' ? {
        ...op,
        fields: [
          f('_identity_proof', 'enum', 'y', { enum: ['pan', 'aadhaar', 'passport', 'driving_licence'], help: 'Not sent to FinPrim: picks which of the nominee’s ID numbers to enter. The docs ask for any one supported identity proof before a new folio is created.' }),
          f('_guardian_identity_proof', 'enum', 'y', { enum: ['pan', 'aadhaar', 'passport', 'driving_licence'], help: 'Not sent to FinPrim: picks which of the guardian’s ID numbers to enter. The docs ask for any one supported identity proof before a new folio is created.' }),
        ],
        fieldNames: ['profile', 'name', 'relationship', 'date_of_birth',
          'email_address', 'phone_number', 'address', '_identity_proof', 'pan', 'aadhaar_number', 'passport_number', 'driving_licence_number',
          'guardian_name', 'guardian_email_address', 'guardian_phone_number', 'guardian_address', '_guardian_identity_proof',
          'guardian_pan', 'guardian_aadhaar_number', 'guardian_passport_number', 'guardian_driving_licence_number'],
      }
      // Modify: only what FinPrim's "Modify a Related Party" example allows (email, phone and address are marked "upcoming" in the docs).
      : op.kind === 'modify' ? {
        ...op,
        note: 'You can change a nominee’s email, phone number and address. Name, relationship, date of birth and PAN are fixed once the nominee is created. FinPrim marks these three as “upcoming”, so it may not accept them yet.',
        fields: [f('id', 'string', 'y'), f('email_address'), f('phone_number', 'hash'), f('address', 'hash')],
        fieldNames: ['id', 'email_address', 'phone_number', 'address'],
      } : op)) },
  { key: 'investment-accounts', panField: 'primary_investor_pan', label: 'MF investment accounts', group: 'Investor', collection: 'investment_accounts', // poa_user_data
    columns: ['id', 'old_id', 'primary_investor', 'primary_investor_pan', 'holding_pattern', 'created_at'],
    // folio_defaults on Create too: the docs accept it there ("This can be set only if primary_investor is given") though its
    // example leaves it out. Set it before any order: FinPrim uses it for every order and new folio (src/lib/fp/folio.ts).
    ops: crud('/v2/mf_investment_accounts', { create: 'Create an MF Investment Account', modify: 'Update an MF Investment Account', fetch: 'Fetch an MF Investment Account', list: 'List all MF Investment Accounts' })
      .map((op) => op.kind === 'create' ? { ...op, fields: [f('folio_defaults', 'hash', 'n', { help: 'This hash contains the transaction data preferences that can be set. This can be set only if primary_investor is given.' })] } : op) },

  // ── Orders ─────────────────────────────────────────────────────────────────────────────────────────────
  { key: 'purchases', label: 'MF purchases', group: 'Orders', collection: 'fp_purchases', statusField: 'state',
    columns: ['id', 'old_id', 'scheme', 'amount', 'state', 'folio_number', 'created_at'],
    ops: [
      ...crud('/v2/mf_purchases', { create: 'Create a MF Purchase', modify: 'Update a MF Purchase', fetch: 'Fetch a MF Purchase', list: 'List all MF Purchases' }, { gateway: true }),
      { key: 'batch', kind: 'action', label: 'Create batch', method: 'POST', path: '/v2/mf_purchases/batch', section: 'Create batch purchase orders', input: 'json', save: true, addGateway: true,
        fields: [f('mf_purchases', 'array', 'y', { help: 'JSON array of purchase objects (same fields as Create).' })] },
      { key: 'cancel', kind: 'action', label: 'Cancel', method: 'POST', path: '/v2/mf_purchases/:id/cancel', input: 'none', save: true },
      { key: 'retry', kind: 'action', label: 'Retry', method: 'POST', path: '/v2/mf_purchases/:id/retry', input: 'none', save: true },
    ] },
  { key: 'redemptions', label: 'MF redemptions', group: 'Orders', collection: 'fp_redemptions', statusField: 'state',
    columns: ['id', 'old_id', 'scheme', 'amount', 'units', 'state', 'folio_number', 'created_at'],
    ops: [
      ...crud('/v2/mf_redemptions', { create: 'Create a MF Redemption', modify: 'Update a MF Redemption', fetch: 'Fetch a MF Redemption', list: 'List all MF Redemptions' }, { gateway: true }),
      { key: 'summary', kind: 'action', label: 'Pre-redemption summary', method: 'POST', path: '/v2/mf_redemptions/summary', section: 'Pre redemption summary', input: 'json' },
    ] },
  { key: 'switches', label: 'MF switches', group: 'Orders', collection: 'fp_switches', statusField: 'state',
    columns: ['id', 'old_id', 'switch_out_scheme', 'switch_in_scheme', 'amount', 'state', 'created_at'],
    ops: crud('/v2/mf_switches', { create: 'Create a MF Switch', modify: 'Update a MF Switch', fetch: 'Fetch a MF Switch', list: 'List all MF Switches' }, { gateway: true }) },

  // ── Plans ──────────────────────────────────────────────────────────────────────────────────────────────
  ...([
    ['purchase-plans', 'Purchase plans (SIP)', 'fp_purchase_plans', '/v2/mf_purchase_plans', 'purchase plan', 'Create a purchase plan', 'Update a purchase plan', 'Fetch a purchase plan by its id', 'List all purchase plans', 'Cancel a purchase plan'],
    ['redemption-plans', 'Redemption plans (SWP)', 'fp_redemption_plans', '/v2/mf_redemption_plans', 'redemption plan', 'Create a redemption plan', 'Update a redemption plan', 'Fetch a redemption plan by its id', 'List all redemption plans', 'Cancel a redemption plan'],
    ['switch-plans', 'Switch plans (STP)', 'fp_switch_plans', '/v2/mf_switch_plans', 'switch plan', 'Create a switch plan', 'Update a switch plan', 'Fetch a switch plan by its id', 'List all switch plans', 'Cancel a switch plan'],
  ] as const).map(([key, label, collection, path, , create, modify, fetch, list, cancel]): FpResource => ({
    key, label, group: 'Plans', collection, statusField: 'state',
    // A SIP / SWP / STP is always systematic, so it isn't asked.
    fixedOnCreate: { systematic: true },
    columns: ['id', 'scheme', 'amount', 'frequency', 'installment_day', 'number_of_installments', 'state', 'created_at'],
    ops: [
      ...crud(path, { create, modify, fetch, list }, { gateway: true }),
      { key: 'cancel', kind: 'action', label: 'Cancel', method: 'POST', path: `${path}/:id/cancel`, section: cancel, input: 'json', save: true },
      { key: 'skip', kind: 'action', label: 'Skip instalments', method: 'POST', path: `${path}/:id/skip_instructions`, input: 'json',
        fields: [f('from', 'string', 'y', { help: 'yyyy-mm-dd' }), f('to', 'string', 'y', { help: 'yyyy-mm-dd' })] },
    ],
  })),
  { key: 'plan-modifications', label: 'Plan modifications', group: 'Plans', collection: 'fp_plan_modifications', statusField: 'state',
    columns: ['id', 'plan', 'state', 'created_at'],
    ops: [
      { key: 'create', kind: 'create', label: 'Create', method: 'POST', path: '/v2/mf_plan_modification_instructions', section: 'Create a modification instruction', input: 'json', save: true },
      { key: 'fetch', kind: 'fetch', label: 'Fetch', method: 'GET', path: '/v2/mf_plan_modification_instructions/:id', section: 'Fetch a modification instruction', input: 'none', save: true },
    ] },
  { key: 'folio-input-details', label: 'Folio input details', group: 'Plans', collection: 'fp_folio_input_details', columns: ['id', 'created_at'], ops: [
    { key: 'create', kind: 'create', label: 'Create', method: 'POST', path: '/v2/mf_folio_input_details', section: 'Create a MF Folio Input Detail', input: 'json', save: true }] },
  { key: 'settlement-details', label: 'Settlement details', group: 'Plans', collection: 'fp_settlement_details', columns: ['id', 'created_at'],
    ops: crud('/v2/mf_settlement_details', { create: 'Create a MF Settlement Detail', modify: 'Update a MF Settlement Detail', fetch: 'Fetch a MF Settlement Detail', list: 'Search MF Settlement Details' }) },

  // ── Payments ───────────────────────────────────────────────────────────────────────────────────────────
  { key: 'mandates', label: 'Mandates', group: 'Payments', collection: 'fp_mandates', statusField: 'mandate_status',
    columns: ['id', 'mandate_type', 'mandate_limit', 'bank_account_id', 'mandate_status', 'umrn', 'created_at'],
    ops: [
      { key: 'create', kind: 'create', label: 'Create', method: 'POST', path: '/api/pg/mandates', section: 'Create a mandate (eNACH & UPI Autopay)', input: 'json', save: true,
        fields: [f('mandate_type', 'string', 'y', { enum: ['UPI', 'E_MANDATE'], help: 'UPI = UPI Autopay (≤ ₹1 lakh/day), E_MANDATE = eNACH (≤ ₹1 Cr)' }),
          f('provider_name', 'string', 'y', { enum: ['CYBRILLAPOA'] })] },
      { key: 'fetch', kind: 'fetch', label: 'Fetch', method: 'GET', path: '/api/pg/mandates/:id', section: 'Fetch a mandate', input: 'none', save: true },
      { key: 'list', kind: 'list', label: 'List all', method: 'GET', path: '/api/pg/mandates', section: 'List all mandates', input: 'query' },
      { key: 'authorize', kind: 'action', label: 'Authorize', method: 'POST', path: '/api/pg/payments/emandate/auth', section: 'Authorize a mandate (eNACH and UPI Autopay)', input: 'json',
        fields: [f('upi', 'hash', 'n', { help: 'UPI Autopay only: {"type":"uri"} for intent/QR or {"type":"collect","vpa":"name@bank"}' })] },
      { key: 'cancel', kind: 'action', label: 'Cancel', method: 'POST', path: '/api/pg/mandates/:id/cancel', input: 'none', save: true },
      { key: 'simulate', kind: 'action', label: 'Simulate (sandbox)', method: 'POST', path: '/api/pg/simulate/mandates/:id', section: 'Mandate Simulation', input: 'json', fieldNames: ['status'],
        fields: [f('status', 'string', 'y', { enum: SIM_STATUS_MANDATE })] },
    ] },
  { key: 'payments', label: 'Payments', group: 'Payments', collection: 'fp_payments', statusField: 'status',
    columns: ['id', 'payment_type', 'method', 'amount', 'status', 'amc_order_ids', 'created_at'],
    ops: [
      { key: 'create', kind: 'create', label: 'Create (UPI / netbanking)', method: 'POST', path: '/api/pg/payments/netbanking', section: 'Create a payment', input: 'json', save: true,
        fields: [f('method', 'string', 'y', { enum: ['UPI', 'NETBANKING'] }), f('provider_name', 'string', 'n', { enum: ['ONDC'] }),
          f('upi', 'hash', 'n', { help: 'UPI only: {"type":"uri"} for intent/QR (link arrives after the order is confirmed), or {"type":"collect","vpa":"name@bank"}' })] },
      { key: 'nach', kind: 'action', label: 'Create (mandate debit)', method: 'POST', path: '/api/pg/payments/nach', input: 'json', save: true,
        fields: [f('amc_order_ids', 'array', 'y', { help: 'JSON array of purchase old_ids, e.g. [1571]' }), f('mandate_id', 'integer', 'y')] },
      { key: 'fetch', kind: 'fetch', label: 'Fetch', method: 'GET', path: '/api/pg/payments/:id', section: 'Fetch a payment', input: 'none', save: true },
      { key: 'list', kind: 'list', label: 'List all', method: 'GET', path: '/api/pg/payments', section: 'List all payments', input: 'query' },
      { key: 'simulate', kind: 'action', label: 'Simulate (sandbox)', method: 'POST', path: '/api/pg/simulate/payments/:id', section: 'Payment Simulation', input: 'json', fieldNames: ['status'],
        fields: [f('status', 'string', 'y', { enum: SIM_STATUS_PAYMENT })] },
    ] },

  // ── Holdings ───────────────────────────────────────────────────────────────────────────────────────────
  { key: 'folios', panField: 'primary_investor_pan', label: 'Folios', group: 'Holdings', columns: ['number', 'amc', 'primary_investor_name', 'primary_investor_pan', 'holding_pattern'], ops: [
    { key: 'list', kind: 'list', label: 'List', method: 'GET', path: '/v2/mf_folios', section: 'Fetch all folios', input: 'query',
      note: 'Sandbox needs mf_investment_account (and folio_number) or it returns an empty list.' }] },
  { key: 'holdings', label: 'Holdings', group: 'Holdings', columns: [], ops: [
    { key: 'fetch', kind: 'fetch', label: 'Holdings of account', method: 'GET', path: '/api/oms/investment_accounts/:id/holdings', input: 'none',
      note: 'Id = the investment account’s old_id.' }] },
  { key: 'transactions', label: 'Transactions', group: 'Holdings', columns: ['folio_number', 'isin', 'type', 'amount', 'units', 'traded_on'], ops: [
    { key: 'list', kind: 'list', label: 'List all', method: 'GET', path: '/transactions', section: 'List all transactions', input: 'query' }] },

    // ── Reports: FinPrim's "Other Reports", one page and one collection each ──────────────────────────────
  report('type-summary', 'Transaction type summary', 'transaction_type_wise_amount_summary',
    '/v2/transactions/reports/transaction_type_wise_amount_summary', 'Transaction type wise amount summary report', 'type value:number',
    'Total amount per transaction type, for transactions the RTA has processed (traded_on) in the date range. Purchase includes SIP instalments.'),
  report('aum-summary', 'Category AUM', 'fund_scheme_category_wise_aum_summary',
    '/v2/transactions/reports/fund_scheme_category_wise_aum_summary', 'Fund scheme category wise AUM summary report', 'fund_category value:number',
    'AUM per fund category (equity, debt, liquid, others). Without “Traded on from” every transaction since inception counts.',
    // The docs parser read the fund_category values ("equity") as traded_on_to's choices; it is a plain yyyy-mm-dd date.
    [f('traded_on_to', 'string', 'n', { enum: [] })]),
  report('transaction-list', 'Transaction list', 'transaction_list',
    '/v2/transactions/reports/transaction_list', 'Transaction list report',
    'folio_number primary_investor_name isin type amount:number units:number traded_on traded_at:number corporate_action rta_product_code rta_order_reference rta_investment_option',
    'Every transaction the RTA has processed, newest first. Without “Traded on from” you get the latest 2,000.'),
  report('purchase-list', 'Purchase list', 'mf_purchase_list',
    '/v2/mf_purchases/reports/mf_purchase_list', 'Mf Purchase list report',
    'id old_id:integer mf_investment_account folio_number state amount:number allotted_units:number purchased_amount:number purchased_price:number scheme type scheduled_on traded_on',
    // Not stored: object (always "mf_purchase"), plan (SIP id), reversed_at (when a successful purchase was undone),
    // failure_reason (always empty here; the reason is the order's failure_code) and order_reference.
    // type: "sip" for SIP instalments (they have a plan), the docs' name for them; otherwise FinPrim's own type. See reports.ts.
    'Purchase orders and SIP instalments in any state. Pick states from the list; ids and plans are typed comma-separated.',
    statesFilter, 'id'), // one saved document per purchase id: runs update it, never copy it
  report('redemption-list', 'Redemption list', 'mf_redemption_list',
    '/v2/mf_redemptions/reports/mf_redemption_list', 'Mf Redemption list report',
    'object id old_id:integer mf_investment_account folio_number state amount:number redeemed_units:number redeemed_amount:number redeemed_price:number failure_reason scheme type plan reversed_at scheduled_on traded_on order_reference',
    'Redemption orders and SWP instalments in any state. Pick states from the list; ids and plans are typed comma-separated.',
    statesFilter),
  kycReport(),

  // Older report calls not in the Reports tab yet (investor reports; the investor list needs a partner).
  { key: 'reports', label: 'Reports', group: 'Reports', columns: [], ops: ([
    ['capital-gains', 'Capital gains', '/v2/transactions/reports/capital_gains', 'Capital gains report'],
    ['scheme-returns', 'Scheme-wise returns', '/v2/transactions/reports/scheme_wise_returns', 'Scheme wise returns'],
    ['account-returns', 'Account-wise returns', '/v2/transactions/reports/investment_account_wise_returns', 'Investment account wise returns'],
    ['investor-list', 'Investor list', '/v2/investors/reports/investor_list', 'Investor list report'],
  ] as const).map(([key, label, path, section]): FpOp => ({
    key, kind: 'action', label, method: 'POST', path, section, input: 'json',
    fields: (SECTIONS[section]?.tables[0]?.fields.length ? undefined : [f('mf_investment_account'), f('scheme'), f('folios', 'array', 'n', { help: 'JSON array of folio numbers' })]),
  })) },

  // ── Events ─────────────────────────────────────────────────────────────────────────────────────────────
  { key: 'events', label: 'Events', group: 'Events', collection: 'fp_events', columns: ['id', 'type', 'data.object.id', 'time'], ops: [
    { key: 'fetch', kind: 'fetch', label: 'Fetch', method: 'GET', path: '/v2/events/:id', section: 'Fetch an event', input: 'none', save: true },
    { key: 'list', kind: 'list', label: 'List all', method: 'GET', path: '/v2/events', section: 'List all Events', input: 'query' }] },
  { key: 'webhooks', label: 'Webhooks', group: 'Events', collection: 'fp_webhooks', columns: ['id', 'url', 'events', 'active', 'created_at'], ops: [
    { key: 'create', kind: 'create', label: 'Create', method: 'POST', path: '/v2/notification_webhooks', section: 'Create a notification webhook', input: 'json', save: true },
    { key: 'modify', kind: 'modify', label: 'Modify', method: 'PUT', path: '/v2/notification_webhooks/:id', section: 'Update a notification webhook', input: 'json', save: true },
    { key: 'fetch', kind: 'fetch', label: 'Fetch', method: 'GET', path: '/v2/notification_webhooks/:id', section: 'Fetch a notification webhook', input: 'none', save: true },
    { key: 'list', kind: 'list', label: 'List all', method: 'GET', path: '/v2/notification_webhooks', section: 'List all Notification Webhooks', input: 'query' }] },

  // ── Sandbox ────────────────────────────────────────────────────────────────────────────────────────────
  { key: 'simulate', label: 'Simulate', group: 'Sandbox', columns: [],
    note: 'Sandbox only. ONDC orders can’t be simulated: once submitted, amounts ending 0 succeed and ending 1 fail on their own (orders confirmed after the 3 pm cut-off are processed the next business day).',
    ops: [
      { key: 'payment', kind: 'action', label: 'Payment status', method: 'POST', path: '/api/pg/simulate/payments/:id', section: 'Payment Simulation', input: 'json', fieldNames: ['status'],
        fields: [f('status', 'string', 'y', { enum: SIM_STATUS_PAYMENT })] },
      { key: 'mandate', kind: 'action', label: 'Mandate status', method: 'POST', path: '/api/pg/simulate/mandates/:id', section: 'Mandate Simulation', input: 'json', fieldNames: ['status'],
        fields: [f('status', 'string', 'y', { enum: SIM_STATUS_MANDATE })] },
    ] },
]

export const GROUPS = [...new Set(RESOURCES.map((r) => r.group))]
export const resourceByKey = (key: string) => RESOURCES.find((r) => r.key === key)

/** Fields that point at another saved object: the console offers a picker of saved ids. */
export const REFS: Record<string, { resource: string; value: 'id' | 'old_id' }> = {
  profile: { resource: 'investor-profiles', value: 'id' },
  primary_investor: { resource: 'investor-profiles', value: 'id' },
  investor: { resource: 'investor-profiles', value: 'id' },
  mf_investment_account: { resource: 'investment-accounts', value: 'id' },
  bank_account_id: { resource: 'bank-accounts', value: 'old_id' },
  mandate_id: { resource: 'mandates', value: 'id' },
  payment_source: { resource: 'mandates', value: 'id' },
  plan: { resource: 'purchase-plans', value: 'id' },
  amc_order_id: { resource: 'purchases', value: 'old_id' },
}

/** Path parameter names in an op path, e.g. ['id']. */
export const pathParams = (path: string) => [...path.matchAll(/:([a-z_]+)/g)].map((m) => m[1])

/**
 * Fields shown for an op: the docs table (top-level) with catalog overrides merged in.
 * Modify ops whose docs table only lists `id` reuse the create fields that can still be changed.
 */
export function fieldsFor(resource: FpResource, op: FpOp): FpField[] {
  let base: FpField[] = op.section ? SECTIONS[op.section]?.tables[0]?.fields ?? [] : []
  if (op.kind === 'modify' && base.length <= 2) {
    const create = resource.ops.find((o) => o.kind === 'create')
    const createFields = create ? fieldsFor(resource, create) : []
    const changeable = createFields.filter((x) => !/cannot be modified/i.test(x.help ?? '') && x.name !== 'profile')
    base = [...base.filter((x) => !changeable.some((c) => c.name === x.name)), ...changeable.map((x) => ({ ...x, required: 'n' as const }))]
    if (!base.some((x) => x.name === 'id') && op.method === 'PATCH') base = [f('id', 'string', 'y'), ...base]
  }
  const params = pathParams(op.path)
  const merged = new Map(base.filter((x) => !params.includes(x.name)).map((x) => [x.name, x]))
  for (const o of op.fields ?? []) merged.set(o.name, { ...merged.get(o.name), ...o })
  let fields = [...merged.values()]
  if (resource.hideFields) fields = fields.filter((x) => !resource.hideFields!.test(x.name))
  if (resource.fixedOnCreate && (op.kind === 'create' || op.kind === 'modify')) fields = fields.filter((x) => !(x.name in resource.fixedOnCreate!))
  if (op.kind === 'create' && resource.requireOnCreate) {
    fields = fields.map((x) => (resource.requireOnCreate!.includes(x.name) ? { ...x, required: 'y' as const } : x))
  }
  if (op.fieldNames) return fields.filter((x) => op.fieldNames?.includes(x.name))
  // Only the fields in the docs' example request for this endpoint (plus fields we add on purpose:
  // op.fields from other FinPrim pages, and fields we make compulsory on Create).
  const example = op.section && op.kind !== 'fetch' && op.kind !== 'list' && op.kind !== 'report' ? EXAMPLE_KEYS[op.section] : undefined
  if (example) {
    // Fields FinPrim marks as required stay too, even when its example leaves them out (e.g. `systematic` on SWP / STP).
    const keep = new Set([...example, ...(op.fields ?? []).map((x) => x.name), ...(op.kind === 'create' ? resource.requireOnCreate ?? [] : []),
      ...fields.filter((x) => x.required === 'y' || x.required === 'm').map((x) => x.name)])
    fields = fields.filter((x) => keep.has(x.name))
  }
  return fields
}

/** Attributes of hash fields (consent, phone_number, address…), from the docs' later tables. */
export function hashHints(op: FpOp): { caption: string; names: string[] }[] {
  const tables = op.section ? SECTIONS[op.section]?.tables.slice(1) ?? [] : []
  return tables.map((t) => ({ caption: t.caption, names: t.fields.map((x) => `${x.name}${x.required === 'y' ? '*' : ''}`) }))
}

export const docLink = (op?: FpOp) => (op?.section && SECTIONS[op.section] ? `${DOCS}#${SECTIONS[op.section].anchor}` : DOCS)
