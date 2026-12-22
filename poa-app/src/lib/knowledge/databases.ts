import type { Database } from './types'

// The databases and collections, for the Knowledge tab's "Databases" section (/knowledge/databases).
// env = the connection the database is on (the poa_* names are fixed in src/lib/db.ts). Validators and indexes: scripts/setup-db.mjs (npm run db:setup). Collections point to a user by user_id across databases.

const c = (name: string, what: string, writtenBy: string) => ({ name, what, writtenBy })

export const DATABASES: Database[] = [
  {
    name: 'poa_user_data', env: 'MONGODB_URI', purpose: 'Everything about the investor (moved here from poa_app on 22 Dec 2026)',
    collections: [
      c('users', 'One per mobile number: stage, KYC status, PAN, name, DOB, email, "About you" answers (about), lookup choice, default bank', 'Login, KYC check, About you, Bank'),
      c('consents', 'Every consent: exact text + version, time, IP (one per user / type / version)', 'Login boxes, KYC check, About you, Bank, Nominee opt-out, Orders'),
      c('lookups', 'One per Cybrilla lookup: type, status, name sent, fields found; fetched details only encrypted (data_enc), wiped when sign-up ends or after 7 days; simulated = sandbox simulator', 'Login, KYC screen'),
      c('pre_verifications', 'POA checks: KYC readiness + PAN / name / DOB, and the ₹1 bank checks', 'KYC check, Bank'),
      c('kyc_details', 'POA KYC form: status, fields sent, fields still needed, DigiLocker + e-sign links', 'KYC form'),
      c('bank_accounts', 'One per bank account: encrypted number, IFSC, type, ₹1-check result, payment mode, and FinPrim’s copy (fp_id, data)', 'Bank, Investor account'),
      c('investor_profiles', 'FinPrim investor profile (fp_id, user_id, data)', 'Investor account (prepare)'),
      c('phone_numbers', 'FinPrim phone number', 'Investor account (prepare)'),
      c('email_addresses', 'FinPrim email address', 'Investor account (prepare)'),
      c('addresses', 'FinPrim address', 'Investor account (prepare)'),
      c('related_parties', 'FinPrim nominees', 'Nominee'),
      c('investment_accounts', 'FinPrim MF investment account (holding pattern, folio defaults)', 'Nominee → Create my investment account'),
    ],
  },
  {
    name: 'poa_app', env: 'MONGODB_URI', purpose: 'The app’s own working data: logins, orders, payments, logs',
    collections: [
      c('otp_requests', 'Login and order-consent OTPs: HMAC only, expiry (deleted automatically), attempts', 'Login, Orders, SIPs'),
      c('sessions', 'Hash of each session cookie, expiry', 'Login'),
      c('fp_purchases', 'Lumpsum orders and SIP instalments (FinPrim mf_purchases), source "app"', 'Orders, SIPs'),
      c('fp_purchase_plans', 'SIPs (FinPrim mf_purchase_plans)', 'SIPs'),
      c('fp_payments', 'Payments: UPI order payments, mandate debits (NACH), mandate approval links', 'Orders, SIPs, Mandates'),
      c('fp_mandates', 'UPI Autopay mandates', 'Mandates'),
      c('fp_* (others)', 'Other FinPrim objects (redemptions, switches, webhooks, …): filled by the FinPrim console, removed 22 Dec 2026; nothing writes them now', '—'),
      c('poa_api_logs', 'Every Cybrilla / FinPrim call: method, path, status, time; PAN / account / phone / email masked, names / DOB / addresses [redacted]; cron run summaries', 'Every call'),
      c('cron_state', 'Where the nightly fund check is', 'Cron'),
      c('orders, order_items, order_fulfillments, order_payments, order_history, order_forms', 'ONDC orders (built, not used yet: orders go through FinPrim today)', 'ONDC callbacks'),
      c('ondc_messages', 'Every ONDC message in and out', 'ONDC'),
      c('poa_catalog', 'Schemes from ONDC /on_search', 'ONDC catalog sync'),
      c('poa_lookup_requests', 'The standalone /lookups tester’s requests (delete with it)', 'Standalone lookups'),
    ],
  },
  {
    name: 'poa_references', env: 'MONGODB_URI', purpose: 'Reference tables from the POA docs and the fund list',
    collections: [
      c('ref_*', 'Allowed values for dropdowns and validation: ref_country, ref_occupation, ref_income_slab, ref_gender, ref_marital_status, ref_pep_status, ref_bank_master, … (≈40 tables)', 'npm run refs:seed (master-db/)'),
      c('fp_funds', 'Funds the app sells: every Treasury scheme_master ISIN FinPrim returned data for (Fund Scheme V2), active flag', 'Nightly cron, Admin → Run now'),
    ],
  },
  {
    name: 'poa_reports', env: 'MONGODB_URI', purpose: 'FinPrim "Other Reports" rows, one collection per report',
    collections: [
      c('fp_report_*', 'mf_purchase_list, mf_redemption_list, transaction_list, transaction_type_wise_amount_summary, fund_scheme_category_wise_aum_summary, kyc_report (built by the app)', 'Admin → Reports'),
    ],
  },
  {
    name: 'scheme_masters (Surplo Treasury)', env: 'FUNDS_MONGODB_URI', readOnly: true, purpose: 'Read-only. Never written by this app',
    collections: [c('scheme_master', 'All schemes: ISINs, cut-off times, SIP flags (16,095 rows, 7,635 ISINs)', '— (Surplo)')],
  },
  {
    name: 'mf_data / fund_details (Surplo central)', readOnly: true, purpose: 'Not used by the app. Only scripts/build-temp-isin.mjs reads it (and writes temp_isin), and the old ONDC order code that nothing calls',
    collections: [
      c('mf_data.amfi_data', 'Curated fund list with returns (old ONDC order code only)', '— (Surplo)'),
      c('mf_data.nav_data', 'Daily NAVs', '— (Surplo)'),
      c('mf_data.temp_isin', 'scheme_master ISINs missing from amfi_data, in amfi_data’s format (1,277 rows)', 'scripts/build-temp-isin.mjs'),
      c('fund_details.scheme_details', 'AUM, expense ratio, risk, managers, exit load', '— (Surplo)'),
    ],
  },
]
