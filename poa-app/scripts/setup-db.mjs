// Creates the collections, with $jsonSchema validators and indexes, in three databases:
//   poa_user_data  the investor's details: users, consents, lookups, pre_verifications (KYC checks), kyc_details (KYC forms),
//                  bank_accounts, investor_profiles, email_addresses, phone_numbers, addresses, related_parties, investment_accounts
//   poa_app        the app: OTPs, orders, FinPrim orders / payments / SIPs / mandates, logs, cron state
//   poa_reports    FinPrim report rows (fp_report_*)
//   node --env-file=.env.local scripts/setup-db.mjs
//   node --env-file=.env.local scripts/setup-db.mjs --only=consents,users   only these collections (others untouched)
// Logins need no table: the session is a signed cookie (src/lib/session.ts).
// Safe to rerun: existing collections are kept (validators are updated with collMod), nothing is dropped.
import { MongoClient } from 'mongodb'

const uri = process.env.MONGODB_URI
const dbName = process.env.APP_DB || 'poa_app'
const reportsDbName = process.env.REPORTS_DB || 'poa_reports'
const userDataDbName = process.env.USER_DATA_DB || 'poa_user_data'
const referencesDbName = process.env.REFERENCES_DB || 'poa_references'
if (!uri) {
  console.error('MONGODB_URI is not set (put it in .env.local)')
  process.exit(1)
}

const str = { bsonType: 'string' }
const strOrNull = { bsonType: ['string', 'null'] }
const date = { bsonType: 'date' }
const dateOrNull = { bsonType: ['date', 'null'] }
const id = { bsonType: 'objectId' }
const bool = { bsonType: 'bool' }
const int = { bsonType: ['int', 'long'] }
const oneOf = (...values) => ({ enum: values })
const schema = (required, properties) => ({ $jsonSchema: { bsonType: 'object', required, properties } })

const STAGES = ['PHONE_VERIFIED', 'KYC_STARTED', 'KYC_SUBMITTED', 'KYC_VERIFIED', 'READY']

const collections = {
  // 1. One row per app user. Created at OTP verify with only the phone; filled in as onboarding goes on.
  users: {
    validator: schema(['phone', 'phone_verified_at', 'onboarding_stage', 'kyc_status', 'created_at', 'updated_at'], {
      phone: { bsonType: 'string', pattern: '^[6-9][0-9]{9}$' }, // Indian mobile: 10 digits starting 6–9
      phone_verified_at: date,
      onboarding_stage: oneOf(...STAGES),
      pan: { bsonType: 'string', pattern: '^[A-Z]{5}[0-9]{4}[A-Z]$' },
      name: strOrNull,
      date_of_birth: strOrNull,
      email: strOrNull,
      kyc_status: oneOf('NOT_STARTED', 'CHECKING', 'VERIFIED', 'NOT_COMPLIANT', 'FORM_IN_PROGRESS', 'SUBMITTED', 'BLOCKED'),
      kyc_readiness_code: strOrNull,
      latest_pre_verification_id: strOrNull,
      latest_kyc_form_id: strOrNull,
      default_bank_account_id: { bsonType: ['objectId', 'null'] },
      // "Fetch my details" (/kyc/fetch): null = not offered yet, else what the user chose. Shown once.
      lookup_offer: { enum: ['fetched', 'skipped', null] },
      lookup_customer: { bsonType: ['object', 'null'] }, // details lookup consented at login, waiting for a name
      lookup_bank_error: { bsonType: ['string', 'null'] },
      last_login_at: dateOrNull,
      created_at: date,
      updated_at: date,
    }),
    indexes: [
      [{ phone: 1 }, { unique: true }],
      [{ pan: 1 }, { unique: true, partialFilterExpression: { pan: { $type: 'string' } } }],
      [{ onboarding_stage: 1 }],
    ],
  },

  // 2. OTPs. Only an HMAC of the code is stored. Rows are deleted by MongoDB once expired (TTL index).
  otp_requests: {
    validator: schema(['phone', 'otp_hash', 'purpose', 'expires_at', 'attempts', 'created_at'], {
      phone: str,
      otp_hash: str,
      purpose: oneOf('login', 'order_consent'),
      expires_at: date,
      attempts: int,
      verified_at: dateOrNull,
      ip: strOrNull,
      created_at: date,
    }),
    indexes: [[{ expires_at: 1 }, { expireAfterSeconds: 0 }], [{ phone: 1, created_at: -1 }]],
  },

  // 4. What the user agreed to, word for word, and when.
  consents: {
    validator: schema(['user_id', 'type', 'text', 'version', 'accepted_at'], {
      user_id: id,
      type: oneOf('kyc_data_consent', 'kyc_declarations', 'bank_verification', 'nominee_opt_out', 'order_consent',
        'customer_data_lookup', 'bank_account_lookup'),
      text: str,
      version: str,
      accepted_at: date,
      ip: strOrNull,
    }),
    indexes: [[{ user_id: 1, type: 1, version: 1 }, { unique: true }]],
  },

  // 5. The POA KYC form (https://poa.cybrilla.com/docs/additional-apis/kyc-forms#kyc-form-object-parameters).
  kyc_details: {
    validator: schema(['user_id', 'kyc_form_id', 'type', 'status', 'created_at', 'updated_at'], {
      user_id: id,
      kyc_form_id: str,
      type: oneOf('fresh', 'modify'),
      status: oneOf('under_review', 'created', 'awaiting_esign', 'awaiting_submission', 'submitted', 'failed', 'expired'),
      reason: strOrNull,
      fields_needed: { bsonType: 'array' },
      proof_fetch_url: strOrNull,
      proof_fetch_status: { enum: ['pending', 'fetched', 'failed', null] },
      esign_url: strOrNull,
      esign_status: { enum: ['pending', 'successful', null] },
      signature_provided: { bsonType: ['bool', 'null'] },
      form: { bsonType: 'object', description: 'fields sent to POA: marital_status, occupation_type, income_slab, ...' },
      poa_object: { bsonType: 'object', description: 'last kyc_form object returned by POA' },
      created_at: date,
      updated_at: date,
    }),
    indexes: [[{ kyc_form_id: 1 }, { unique: true }], [{ user_id: 1, created_at: -1 }], [{ status: 1 }]],
  },

  // 6. POA pre-verifications: KYC readiness + PAN/name/DOB checks, or bank account checks.
  pre_verifications: {
    validator: schema(['user_id', 'pre_verification_id', 'purpose', 'status', 'created_at', 'updated_at'], {
      user_id: id,
      pre_verification_id: str,
      purpose: oneOf('kyc', 'bank'),
      status: oneOf('accepted', 'completed'),
      readiness: { bsonType: ['object', 'null'] },
      pan: { bsonType: ['object', 'null'] },
      name: { bsonType: ['object', 'null'] },
      date_of_birth: { bsonType: ['object', 'null'] },
      bank_accounts: { bsonType: ['array', 'null'] },
      bank_account_id: { bsonType: ['objectId', 'null'] },
      poa_object: { bsonType: 'object' },
      completed_at: dateOrNull,
      created_at: date,
      updated_at: date,
    }),
    indexes: [[{ pre_verification_id: 1 }, { unique: true }], [{ user_id: 1, purpose: 1, created_at: -1 }]],
  },

  // 7. The user's bank accounts, one document per account. The number is stored only encrypted; verified by POA penny drop.
  // Added in the app: the app fields (penny-drop check, default). Once on FinPrim: fp_id, resource, state, data
  // (FinPrim's object, number masked). The same account has both in one document.
  bank_accounts: {
    validator: schema(['account_number_last4', 'ifsc_code', 'created_at', 'updated_at'], {
      user_id: { bsonType: ['objectId', 'null'] },
      account_number_encrypted: str,
      account_number_last4: str,
      ifsc_code: { bsonType: 'string', pattern: '^[A-Z]{4}0[A-Z0-9]{6}$' },
      bank_name: strOrNull,
      account_type: oneOf('savings', 'current', 'nre_savings', 'nro_savings'),
      verification_status: oneOf('pending', 'verified', 'failed'),
      verification_code: strOrNull,
      verification_reason: strOrNull,
      pre_verification_id: strOrNull,
      proof_file_id: strOrNull,
      preferred_payment_mode: { enum: ['NETBANKING', 'UPI', null] },
      netbanking_supported: { bsonType: ['bool', 'null'] },
      enach_supported: { bsonType: ['bool', 'null'] },
      is_default: bool,
      verified_at: dateOrNull,
      profile: strOrNull, // investor profile id (invp_…) the account belongs to
      fp_id: str, resource: str, state: strOrNull, data: { bsonType: 'object' }, source: strOrNull,
      created_at: date,
      updated_at: date,
    }),
    indexes: [[{ user_id: 1 }], [{ user_id: 1, ifsc_code: 1, account_number_last4: 1 }],
      [{ fp_id: 1 }, { unique: true, partialFilterExpression: { fp_id: { $exists: true } } }], [{ user_id: 1, updated_at: -1 }], [{ profile: 1 }]],
  },

  // 8. Every call to POA, with PAN / account numbers / phone masked.
  poa_api_logs: {
    validator: schema(['method', 'path', 'created_at'], {
      user_id: { bsonType: ['objectId', 'null'] },
      method: str,
      path: str,
      http_status: { bsonType: ['int', 'null'] },
      duration_ms: { bsonType: ['int', 'null'] },
      request: {},
      response: {},
      error: strOrNull,
      created_at: date,
    }),
    indexes: [[{ created_at: -1 }], [{ user_id: 1, created_at: -1 }], [{ path: 1, created_at: -1 }]],
  },

  // 8a. Cybrilla Lookup APIs (https://poa.cybrilla.com/docs/additional-apis/lookups): one row per lookup. Cybrilla allows
  // one lookup of each type per phone number, ever, so (type, phone_number) is unique. The fetched details are kept
  // only encrypted (data_enc, AES-256-GCM, src/lib/crypto.ts) and wiped when sign-up finishes or after 7 days.
  lookups: {
    validator: schema(['user_id', 'type', 'lookup_id', 'source_ref_id', 'phone_number', 'status', 'consent_at', 'created_at', 'updated_at'], {
      user_id: id,
      type: oneOf('customer_data', 'bank_account'),
      lookup_id: str,
      source_ref_id: str,
      phone_number: { bsonType: 'string', pattern: '^[6-9][0-9]{9}$' },
      name_sent: strOrNull,
      status: oneOf('pending', 'successful', 'failed'),
      data_enc: strOrNull,
      fields_found: { bsonType: 'array', items: str },
      consent_at: date,
      completed_at: dateOrNull,
      wiped_at: dateOrNull,
      simulated: { bsonType: 'bool' }, // answered by src/lib/lookup-sandbox.ts (sandbox test numbers), not Cybrilla
      created_at: date,
      updated_at: date,
    }),
    indexes: [[{ type: 1, phone_number: 1 }, { unique: true }], [{ lookup_id: 1 }, { unique: true }], [{ user_id: 1, type: 1 }]],
  },

  // 8b. Where the daily fund check stands. _id = job id ("funds-sync"): chain = the pass now running, next_from = the ISIN
  // the next part starts at, pass_done = ISINs checked so far in this pass, locked_until = set while a part runs (src/lib/fund-sync.ts).
  cron_state: {
    validator: schema(['_id'], {
      _id: str,
      chain: strOrNull,
      next_from: strOrNull,
      pass_done: { bsonType: ['int', 'long', 'null'] },
      locked_until: dateOrNull,
      updated_at: dateOrNull,
    }),
    indexes: [],
  },

  // ── Orders over ONDC (POA = seller/BPP, this app = buyer/BAP). Sources: https://poa.cybrilla.com/docs/schema ──

  // 9. One ONDC order: a single scheme or a cart. SIP instalments arrive as child orders (parent_order_id).
  orders: {
    validator: schema(['user_id', 'transaction_id', 'kind', 'status', 'created_at', 'updated_at'], {
      user_id: id,
      transaction_id: str,
      poa_order_id: strOrNull,
      kind: oneOf('lumpsum', 'sip', 'redemption', 'switch', 'swp', 'stp', 'sip_instalment', 'swp_instalment', 'stp_instalment'),
      status: oneOf('DRAFT', 'SELECTING', 'FORMS_PENDING', 'READY_TO_INIT', 'INITIATING', 'CREATED', 'CONFIRMING',
        'ACCEPTED', 'REJECTED', 'CANCELLED', 'COMPLETED', 'FAILED'),
      parent_order_id: { bsonType: ['objectId', 'null'] },
      quote: { bsonType: ['object', 'null'] },
      bpp_terms: { bsonType: ['object', 'null'] },
      last_action: strOrNull,
      last_message_id: strOrNull,
      error: { bsonType: ['object', 'null'] },
      created_at: date,
      updated_at: date,
    }),
    indexes: [
      [{ transaction_id: 1 }, { unique: true }],
      [{ poa_order_id: 1 }, { unique: true, partialFilterExpression: { poa_order_id: { $type: 'string' } } }],
      [{ user_id: 1, created_at: -1 }], [{ parent_order_id: 1 }], [{ status: 1 }],
    ],
  },

  // 10. Scheme plans in an order (https://poa.cybrilla.com/docs/schema/item).
  order_items: {
    validator: schema(['order_id', 'isin', 'created_at', 'updated_at'], {
      order_id: id,
      poa_item_id: strOrNull,
      scheme_item_id: strOrNull,
      isin: str,
      name: strOrNull,
      amc_name: strOrNull,
      selected: { bsonType: ['object', 'null'], description: '{ value, unit: INR | MF_UNITS }' },
      allocated_units: { bsonType: ['double', 'decimal', 'int', 'long', 'null'] },
      price: { bsonType: ['double', 'decimal', 'int', 'long', 'null'] },
      nav: { bsonType: ['double', 'decimal', 'int', 'long', 'null'] },
      nav_date: dateOrNull,
      fulfillment_ids: { bsonType: 'array' },
      payment_ids: { bsonType: 'array' },
      created_at: date,
      updated_at: date,
    }),
    indexes: [[{ order_id: 1 }], [{ isin: 1 }]],
  },

  // 11. Transaction per item: lumpsum, SIP registration, instalment, redemption… (https://poa.cybrilla.com/docs/schema/fulfillment).
  order_fulfillments: {
    validator: schema(['order_id', 'type', 'created_at', 'updated_at'], {
      order_id: id,
      poa_fulfillment_id: strOrNull,
      type: oneOf('LUMPSUM', 'SIP', 'SIP_INSTALMENT', 'REDEMPTION', 'SWP', 'SWP_INSTALMENT', 'SWITCH_OUT', 'STP_OUT',
        'STP_OUT_INSTALMENT', 'SWITCH_IN', 'STP_IN', 'STP_IN_INSTALMENT'),
      state: { enum: ['PENDING', 'INITIATED', 'ONGOING', 'PAUSED', 'COMPLETED', 'CANCELLED', 'SUCCESSFUL', 'FAILED', null] },
      folio_number: strOrNull,
      schedule: { bsonType: ['object', 'null'], description: 'SIP/SWP/STP: { frequency: P1M | P1D, day_type, start, instalments }' },
      customer: { bsonType: ['object', 'null'] },
      agent: { bsonType: ['object', 'null'] },
      rta_source_ref: strOrNull,
      thresholds: { bsonType: ['object', 'null'] },
      created_at: date,
      updated_at: date,
    }),
    indexes: [[{ order_id: 1 }], [{ poa_fulfillment_id: 1 }], [{ state: 1 }]],
  },

  // 12. Payment attempts: purchase payment or redemption payout (https://poa.cybrilla.com/docs/schema/payment).
  order_payments: {
    validator: schema(['order_id', 'status', 'attempt', 'created_at', 'updated_at'], {
      order_id: id,
      poa_payment_id: strOrNull,
      collected_by: { enum: ['BPP', 'BAP', 'CONSUMER', null] },
      type: { enum: ['PRE_FULFILLMENT', 'ON_FULFILLMENT', null] },
      status: oneOf('OPTION', 'CHOSEN', 'NOT-PAID', 'PAID', 'FAILED'),
      mode: { enum: ['UPI', 'NETBANKING', 'UPI_AUTOPAY', 'NACH', null] },
      auth: { enum: ['URI', 'COLLECT', 'EXISTING_MANDATE', 'NETBANKING', 'DEBIT_CARD', 'AADHAAR', null] },
      amount: { bsonType: ['double', 'decimal', 'int', 'long', 'null'] },
      currency: strOrNull,
      url: strOrNull,
      vpa: strOrNull,
      mandate_id: strOrNull,
      mandate_limit: { bsonType: ['double', 'int', 'long', 'null'] },
      bank_account_id: { bsonType: ['objectId', 'null'] },
      source_bank: { bsonType: ['object', 'null'] },
      utr: strOrNull,
      attempt: int,
      created_at: date,
      updated_at: date,
    }),
    indexes: [[{ order_id: 1, attempt: -1 }], [{ poa_payment_id: 1 }], [{ status: 1 }]],
  },

  // 13. Every state change of an order, item, fulfillment, payment or form (append-only).
  order_history: {
    validator: schema(['order_id', 'object', 'to', 'at'], {
      order_id: id,
      object: oneOf('order', 'item', 'fulfillment', 'payment', 'form'),
      object_id: strOrNull,
      from: strOrNull,
      to: str,
      action: strOrNull,
      message_id: strOrNull,
      note: strOrNull,
      at: date,
    }),
    indexes: [[{ order_id: 1, at: 1 }]],
  },

  // 14. xinput forms during /select: new folio, KYC, DigiLocker, e-sign.
  // https://github.com/ONDC-Official/ONDC-FIS-Specifications/blob/release-FIS14-2.1.0/api/components/docs/forms-and-redirects.md
  order_forms: {
    validator: schema(['order_id', 'form_id', 'status', 'created_at', 'updated_at'], {
      order_id: id,
      form_id: str,
      type: strOrNull,
      url: strOrNull,
      mime_type: strOrNull,
      submission_id: strOrNull,
      status: oneOf('PENDING', 'SUBMITTED', 'FAILED', 'SUCCESS'),
      created_at: date,
      updated_at: date,
    }),
    indexes: [[{ order_id: 1 }], [{ order_id: 1, form_id: 1 }, { unique: true }]],
  },

  // 15. UPI Autopay / eNACH mandates (https://poa.cybrilla.com/docs/capabilities/upi-autopay).
  mandates: {
    validator: schema(['user_id', 'mode', 'status', 'created_at', 'updated_at'], {
      user_id: id,
      mandate_identifier: strOrNull,
      mode: oneOf('UPI_AUTOPAY', 'NACH'),
      limit: { bsonType: ['double', 'int', 'long', 'null'] },
      masked_bank_account_number: strOrNull,
      bank_account_name: strOrNull,
      bank_name: strOrNull,
      status: oneOf('PENDING', 'ACTIVE', 'FAILED', 'CANCELLED'),
      first_order_id: { bsonType: ['objectId', 'null'] },
      created_at: date,
      updated_at: date,
    }),
    indexes: [[{ user_id: 1 }], [{ mandate_identifier: 1 }, { unique: true, partialFilterExpression: { mandate_identifier: { $type: 'string' } } }]],
  },

  // 16. POA catalog from /on_search: maps an ISIN to POA's item id and the fulfillment (transaction type) ids it accepts.
  poa_catalog: {
    validator: schema(['poa_item_id', 'updated_at'], {
      poa_item_id: str,
      parent_item_id: strOrNull,
      isin: strOrNull,
      name: strOrNull,
      amc_name: strOrNull,
      plan: strOrNull,
      option: strOrNull,
      idcw_option: strOrNull,
      rta_identifier: strOrNull,
      amfi_identifier: strOrNull,
      fulfillments: { bsonType: 'array' },
      raw: { bsonType: ['object', 'null'] },
      updated_at: date,
    }),
    indexes: [[{ poa_item_id: 1 }, { unique: true }], [{ isin: 1 }]],
  },

  // 17. Every signed ONDC request we send and callback we receive (https://poa.cybrilla.com/docs/schema/context).
  ondc_messages: {
    validator: schema(['direction', 'action', 'created_at'], {
      direction: oneOf('outgoing', 'incoming'),
      action: str,
      transaction_id: strOrNull,
      message_id: strOrNull,
      order_id: { bsonType: ['objectId', 'null'] },
      http_status: { bsonType: ['int', 'null'] },
      signature_valid: { bsonType: ['bool', 'null'] },
      ack: { enum: ['ACK', 'NACK', null] },
      error: strOrNull,
      body: {},
      response: {},
      created_at: date,
    }),
    indexes: [[{ transaction_id: 1, created_at: 1 }], [{ message_id: 1 }], [{ action: 1, created_at: -1 }]],
  },
}

// ── FinPrim objects: what FinPrim returned, one collection per resource (saved by src/lib/fp/store.ts). The ones the
// app doesn't write (redemptions, switches, webhooks, …) were filled by the FinPrim console, removed on 22 Dec 2026. ──
// https://fintechprimitives.com/docs/api/cybrillapoa/ — `data` holds FinPrim's full object, `state` its status.
const FP_COLLECTIONS = ['fp_partners', 'investor_profiles', 'addresses', 'phone_numbers',
  'email_addresses', 'related_parties', 'investment_accounts', 'fp_purchases', 'fp_redemptions', 'fp_switches',
  'fp_purchase_plans', 'fp_redemption_plans', 'fp_switch_plans', 'fp_plan_modifications', 'fp_folio_input_details',
  'fp_settlement_details', 'fp_mandates', 'fp_payments', 'fp_events', 'fp_webhooks']
for (const name of FP_COLLECTIONS) {
  collections[name] = {
    validator: schema(['fp_id', 'resource', 'data', 'created_at', 'updated_at'], {
      fp_id: str, resource: str, user_id: { bsonType: ['objectId', 'null'] }, state: strOrNull,
      data: { bsonType: 'object' }, source: strOrNull, created_at: date, updated_at: date,
    }),
    indexes: [[{ fp_id: 1 }, { unique: true }], [{ user_id: 1, updated_at: -1 }], [{ state: 1 }]],
  }
}

// poa_references.fp_funds — the fund list: for every ISIN in Treasury → scheme_masters.scheme_master, FinPrim's Fund
// Scheme V2 object (GET /v2/mf_scheme_plans/cybrillapoa/:isin?expand=mf_scheme,mf_fund) stored as returned, except the two
// names are plain columns (mf_scheme.name → mf_scheme_name, mf_fund.name → mf_fund_name); ISINs
// FinPrim doesn't have (404) are not stored. Built by src/lib/fund-sync.ts (POST /api/admin/funds/sync).
// master-db/seed.mjs only touches ref_* tables, so it leaves this one alone.
const referenceCollections = {}
referenceCollections.fp_funds = {
  validator: schema(['isin', 'gateway', 'active', 'thresholds'], {
    object: strOrNull, gateway: str, isin: str, type: strOrNull, option: strOrNull, idcw_option: strOrNull, active: bool,
    mf_scheme_name: strOrNull, mf_fund_name: strOrNull,
    thresholds: { bsonType: 'array', items: { bsonType: 'object', required: ['type'], properties: { type: str } } },
  }),
  indexes: [[{ isin: 1 }, { unique: true }], [{ mf_scheme_name: 1 }], [{ mf_fund_name: 1 }], [{ option: 1 }]],
}

// poa_user_data: the investor's details, named without the fp_ prefix. FinPrim bank accounts are in bank_accounts
// (above), merged with the app's. The user, their consents, lookups and KYC are here too.
const userCollections = {}
for (const name of ['users', 'consents', 'lookups', 'pre_verifications', 'kyc_details', 'bank_accounts', 'investor_profiles', 'email_addresses', 'phone_numbers', 'addresses', 'related_parties', 'investment_accounts']) {
  userCollections[name] = collections[name]
  delete collections[name]
}

// ── FinPrim reports (Admin → Reports), in their own database `poa_reports`: one collection per report ──
// https://fintechprimitives.com/docs/api/cybrillapoa/#other-reports. Columns and types as FinPrim returns them; keep
// these in step with the report() entries in src/lib/fp/catalog.ts. Saved by src/lib/fp/reports.ts.
const REPORT_COLUMNS = {
  transaction_type_wise_amount_summary: 'type value:number',
  fund_scheme_category_wise_aum_summary: 'fund_category value:number',
  mf_purchase_list: 'id old_id:integer mf_investment_account folio_number state amount:number allotted_units:number purchased_amount:number purchased_price:number scheme type scheduled_on traded_on',
  mf_redemption_list: 'object id old_id:integer mf_investment_account folio_number state amount:number redeemed_units:number redeemed_amount:number redeemed_price:number failure_reason scheme type plan reversed_at scheduled_on traded_on order_reference',
  // Built by the app (src/lib/fp/kyc-report.ts), not FinPrim: one row per user who started KYC, all text.
  kyc_report: 'user_id phone pan name date_of_birth email onboarding_stage kyc_status readiness_status readiness_code readiness_reason pan_check name_check date_of_birth_check pre_verification_id pre_verification_status checked_at kyc_form_id kyc_form_type kyc_form_status kyc_form_reason fields_needed digilocker_status esign_status signature_provided residential_status gender marital_status father_name spouse_name occupation_type income_slab pep_details country_of_birth place_of_birth nationality_country citizenship_countries tax_residency_other_than_india aadhaar_last4 bank_account_verified user_created_at kyc_form_updated_at',
  transaction_list: 'folio_number primary_investor_name isin type amount:number units:number traded_on traded_at:number corporate_action rta_product_code rta_order_reference rta_investment_option',
}
// Reports saved once per value of this column (src/lib/fp/catalog.ts `unique`): a run updates the document, never copies it.
const REPORT_UNIQUE = { mf_purchase_list: 'id', kyc_report: 'user_id' }
const colType = { string: strOrNull, number: { bsonType: ['double', 'int', 'long', 'decimal', 'null'] }, integer: { bsonType: ['int', 'long', 'null'] } }
const reportCollections = {}
for (const [name, spec] of Object.entries(REPORT_COLUMNS)) {
  const columns = Object.fromEntries(spec.split(/\s+/).map((c) => { const [n, t = 'string'] = c.split(':'); return [n, colType[t]] }))
  const unique = REPORT_UNIQUE[name]
  reportCollections[`fp_report_${name}`] = unique
    ? {
        // { <columns>, created_at (first seen), updated_at (last run that changed it) }; _id is MongoDB's own ObjectId
        validator: schema([unique, 'created_at', 'updated_at'], { ...columns, [unique]: str, created_at: date, updated_at: date }),
        indexes: [[{ [unique]: 1 }, { unique: true }], [{ updated_at: -1 }]],
      }
    : {
        validator: schema(['run_id', 'ran_at', 'filters', 'row_no'], {
          run_id: str, ran_at: date, filters: { bsonType: 'object' }, row_no: int, user_id: { bsonType: ['objectId', 'null'] }, ...columns,
        }),
        indexes: [[{ run_id: 1, row_no: 1 }, { unique: true }], [{ ran_at: -1 }]],
      }
}

// Creates (or updates) each collection with its validator and indexes in one database.
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',').map((n) => n.trim()).filter(Boolean)

async function setUp(db, dbLabel, all) {
  const colls = only ? Object.fromEntries(Object.entries(all).filter(([name]) => only.includes(name))) : all
  if (!Object.keys(colls).length) return
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name))
  console.log(`Setting up ${Object.keys(colls).length} collections in "${dbLabel}"`)
  for (const [name, { validator, indexes }] of Object.entries(colls)) {
    if (existing.has(name)) {
      await db.command({ collMod: name, validator, validationLevel: 'strict', validationAction: 'error' })
    } else {
      await db.createCollection(name, { validator, validationLevel: 'strict', validationAction: 'error' })
    }
    // Report collections and fp_funds can change how they store rows: drop their indexes that are no longer listed.
    if (name.startsWith('fp_report_') || name === 'fp_funds') {
      const wanted = new Set(indexes.map(([keys]) => JSON.stringify(keys)))
      for (const ix of await db.collection(name).indexes()) {
        if (ix.name !== '_id_' && !wanted.has(JSON.stringify(ix.key))) { await db.collection(name).dropIndex(ix.name); console.log(`  dropped  ${name} index ${ix.name}`) }
      }
    }
    for (const [keys, options] of indexes) await db.collection(name).createIndex(keys, options ?? {})
    console.log(`  ${existing.has(name) ? 'updated' : 'created'}  ${name.padEnd(20)} ${indexes.length} indexes`)
  }
}

const client = new MongoClient(uri)
try {
  await client.connect()
  await setUp(client.db(userDataDbName), userDataDbName, userCollections)
  await setUp(client.db(dbName), dbName, collections)
  await setUp(client.db(reportsDbName), reportsDbName, reportCollections)
  await setUp(client.db(referencesDbName), referencesDbName, referenceCollections)
  console.log('Done.')
} finally {
  await client.close()
}
