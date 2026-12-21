# POA app — backend for onboarding on Cybrilla POA

Phone OTP login → browse mutual funds → KYC when the user wants to invest → bank account → ready to invest.
Next.js (App Router, TypeScript) + MongoDB. Screens and the order flow (ONDC `/select`, `/init`, `/confirm`) come next.

## The flow

| # | User does | Our route | POA route it calls | Tables written |
|---|---|---|---|---|
| 1 | Enters mobile number | `POST /api/auth/otp/send` | – (OTP printed in the server log for now) | `otp_requests` |
| 2 | OTP auto-fills | `POST /api/auth/otp/verify` | – | `otp_requests`, `users` (created), `sessions` |
| 3 | Browses funds (no KYC) | `GET /api/funds`, `GET /api/funds/[isin]` | `poa_references.fp_funds` (the funds FinPrim allows, built from Treasury → `scheme_masters.scheme_master` + `nav_master`; see Fund list below) | – |
| 4 | Taps Invest → consent + PAN, name, DOB, email | `POST /api/kyc/start` | `POST /poa/pre_verifications` | `users`, `consents`, `pre_verifications` |
| 5 | (app polls) | `GET /api/kyc/status` | `GET /poa/pre_verifications/:id` | `pre_verifications`, `users` |
| 6a | Already KYC'd → skip to 9 | – | – | – |
| 6b | Not KYC'd → KYC form | `POST /api/kyc/form` | `POST /poa/kyc_forms` | `kyc_details`, `users` |
| 7 | Fills details (marital status, occupation, income, PEP…) | `PATCH /api/kyc/form` | `PATCH /poa/kyc_forms` | `kyc_details`, `consents` |
| 7 | Uploads signature | `POST /api/kyc/form/signature` | `POST /poa/kyc_forms/:id/signature` | `kyc_details` |
| 7 | DigiLocker, then e-sign (opens the URLs returned) | `GET /api/kyc/form`, `POST /api/kyc/form/retry-proof`, `GET /api/kyc/callback/proof` · `/esign` | `GET /poa/kyc_forms/:id`, `POST /poa/kyc_forms/:id/retry_proof_details_fetch` | `kyc_details`, `users` |
| 8 | Waits for KRA approval | `POST /api/kyc/recheck` then `GET /api/kyc/status` | `POST` + `GET /poa/pre_verifications` | `pre_verifications`, `users` |
| 9 | Adds bank account + preferred payment mode | `POST /api/bank-accounts` | `POST /poa/pre_verifications` (name + bank_accounts) | `bank_accounts`, `pre_verifications`, `consents` |
| 10 | (app polls) → READY | `GET /api/bank-accounts/[id]` | `GET /poa/pre_verifications/:id` | `bank_accounts`, `users` |
| 10a | NRE/NRO proof if asked | `POST /api/bank-accounts/[id]/proof` | `POST /poa/files` + new pre-verification | `bank_accounts` |

Also: `GET /api/me` (user + stage + next step), `POST /api/auth/logout`, `GET /api/bank-accounts`,
`PATCH /api/bank-accounts/[id]` (default account / preferred mode), `GET /api/reference/[ref_table]` (dropdown values).

**Payment method:** POA has no API to set one up on its own. The bank is verified here, and the preferred mode
(NETBANKING / UPI) is stored with netbanking / eNACH support from `ref_bank_master`. Netbanking / UPI is chosen per
order in `/select` → `/init`; UPI Autopay / eNACH mandates are created during the first SIP order (`/confirm`) (old ONDC flow; the FinPrim SIP flow is below).

**KYC decision** (from `readiness.code`, per
[kyc-forms#note-on-kyc-form-reviewing-the-investors-eligibility](https://poa.cybrilla.com/docs/additional-apis/kyc-forms#note-on-kyc-form-reviewing-the-investors-eligibility)):
verified → done · `kyc_unavailable` → fresh form · `kyc_onhold` / `kyc_incomplete` / `kyc_legacy` → modify form ·
`kyc_underprocess` → wait · `kyc_rejected` / `kyc_deactivated` / `unknown` → contact support.

## Screens (first version — plain look, all colours in `src/app/globals.css` variables)

| Screen | Path | Calls |
|---|---|---|
| Welcome | `/` | `/api/me` |
| Mobile number → OTP | `/login`, `/login/verify` | `/api/auth/otp/send`, `/api/auth/otp/verify` |
| Explore funds, fund detail | `/funds`, `/funds/[isin]` | `/api/funds`, `/api/funds/[isin]` |
| KYC start → checking | `/kyc`, `/kyc/checking` | `/api/kyc/start`, `/api/kyc/status` |
| KYC form (steps from `fields_needed`) | `/kyc/form` | `/api/kyc/form` (POST/PATCH/GET), `/signature`, `/retry-proof`, `/api/reference/*` |
| KYC waiting for KRA | `/kyc/pending` | `/api/kyc/recheck` |
| Bank account | `/bank` | `/api/bank-accounts`, `/api/bank-accounts/[id]` |
| Profile | `/profile` | `/api/me`, `/api/bank-accounts`, `/api/auth/logout` |
| **Database viewer (dev only)** | `/dev/db` | `/api/dev/db` — row counts + latest rows of the `poa_user_data` and `poa_app` tables |

## Tables (created by `scripts/setup-db.mjs`, and `master-db/` for references)

Four databases on the same cluster:

| Database | What's in it |
|---|---|
| **`poa_user_data`** (`USER_DATA_DB`) | The investor's details: `bank_accounts`, `investor_profiles`, `email_addresses`, `phone_numbers`, `addresses`, `related_parties` (nominees), `investment_accounts`. Named without the `fp_` prefix |
| **`poa_app`** (`APP_DB`) | The app: `users`, `kyc_details`, OTPs, sessions, consents, checks, POA logs, ONDC orders, FinPrim orders / plans / payments / mandates |
| **`poa_reports`** (`REPORTS_DB`) | FinPrim report rows (`fp_report_*`) |
| **`poa_references`** (`REFERENCES_DB`) | The `ref_*` tables built from the POA docs (dropdowns + validation). Built and loaded by `master-db/` (`npm run refs:seed`), not by setup-db. See [master-db/README.md](master-db/README.md) |

Other collections point to a user by `user_id`, which works across databases.

### `poa_user_data`

| Table | What it stores | Source |
|---|---|---|
| `bank_accounts` | one per bank account: the app's fields (encrypted number, IFSC, type, penny-drop result, preferred payment mode, netbanking / eNACH support) and FinPrim's copy (`fp_id`, `data`) | [bank-account-hash](https://poa.cybrilla.com/docs/additional-apis/pre-verifications#bank-account-hash), [Bank Accounts](https://fintechprimitives.com/docs/api/cybrillapoa/#bank-accounts) |
| `investor_profiles`, `email_addresses`, `phone_numbers`, `addresses`, `related_parties` | FinPrim's object (`fp_id`, `user_id`, `data`), saved by the console |
| `investment_accounts` | FinPrim's MF investment account (`data`: investors and PANs, holding pattern, `folio_defaults` = the email, phone, address, payout bank account and nominees used for its folios) | [MF Investment Accounts](https://fintechprimitives.com/docs/api/cybrillapoa/#mf-investment-accounts) | [API reference](https://fintechprimitives.com/docs/api/cybrillapoa/) |

**`bank_accounts`: one document per bank account.** It replaced `bank_account_info` (accounts added in the app) and
`fp_bank_accounts` (accounts made on FinPrim from the console), which described the same accounts with different fields.

- **Added in the app:** the app fields above.
- **Made on FinPrim:** `fp_id` (`bac_…`), `resource`, `state`, and `data` = FinPrim's object with the number **masked**.
- **The same account** (same owner, IFSC and last 4 digits) has both in one document. The owner is the console's
  "Acting for" user, else the user of the investor profile the account belongs to.
- **A FinPrim account with no app account** gets its own document (encrypted number, IFSC, bank name, type). The app's bank
  list skips it until the user adds that account in the app, which then fills in the same document.
- The full account number is stored only encrypted (`account_number_encrypted`, `DATA_ENCRYPTION_KEY`).
- **`profile`**: the investor profile id (`invp_…`) the account belongs to (FinPrim's field name), indexed. FinPrim accounts
  take it from FinPrim; accounts added in the app take the user's investor profile, and get it later if the profile is
  made after the account. All accounts of one investor: `GET /api/admin/fp/bank-accounts/saved?profile=invp_…`
  (number masked).

### `poa_app`

| Table | What it stores | Source |
|---|---|---|
| `users` | phone, onboarding_stage, kyc_status, PAN, name, DOB, email, latest check / form ids, default bank (an id in `poa_user_data.bank_accounts`) | ours |
| `kyc_details` | POA KYC form: status, fields sent, fields_needed, DigiLocker + e-sign links | [kyc-forms](https://poa.cybrilla.com/docs/additional-apis/kyc-forms#kyc-form-object-parameters) |
| `otp_requests` | phone, HMAC of the OTP, expiry (TTL-deleted), attempts | ours |
| `sessions` | hash of the session cookie token, expiry (TTL) | ours |
| `consents` | exact consent text + version, accepted_at, IP (one row per user/type/version) | ours |
| `pre_verifications` | KYC readiness / PAN / name / DOB results, or bank check results | [pre-verifications](https://poa.cybrilla.com/docs/additional-apis/pre-verifications#pre-verification-object-parameters) |
| `poa_api_logs` | every POA call with PAN / account / phone / email masked | ours |

**Fund list (`poa_references.fp_funds`).** `src/lib/fund-sync.ts` takes every ISIN in Treasury → `scheme_masters.scheme_master`
(16,095 rows = 7,635 ISINs; a fund has 2–4 scheme codes) and calls FinPrim's
[Fund Scheme V2](https://fintechprimitives.com/docs/api/cybrillapoa/#fund-scheme-v2) once for each:
`GET /v2/mf_scheme_plans/cybrillapoa/:isin?expand=mf_scheme,mf_fund`. A 200 is stored as FinPrim returns it, replacing the
earlier row for that ISIN; the only change is that the names are plain columns (`mf_scheme_name`, `mf_fund_name`). A 404 is
not stored (and removed if it was). `/funds` lists what is stored. surplo's cron refreshes scheme_master nightly at 00:30 UTC.
The sync sends 80% of FinPrim's per-second limit, read from its rate-limit headers (our sandbox tenant: 5 a second, 300 a
minute, 18,000 an hour, so 4 a second), and a full run takes about 32 minutes. Rows that aren't Fund Scheme V2 objects are removed first; failed ISINs are retried at the end.
Run the whole check in one go with `POST /api/admin/funds/sync` (locally: a Vercel function can't run 32 minutes); only failed
calls are logged in `poa_api_logs`.

**Daily check (every fund, in one go).** Vercel runs `GET /api/cron/funds-sync` at 12am IST (`30 18 * * *` UTC in
`vercel.json`; on Hobby it fires somewhere in that hour). A pass over every scheme_master ISIN takes ~35 minutes but a
Vercel function stops at 300 s, so it runs as parts back to back: each part (`runFundsCheckPart` in `src/lib/fund-sync.ts`)
checks ISINs in order for 250 s (~870), saves where it stopped in `poa_app.cron_state` (`_id: "funds-sync"`: `chain`,
`next_from`, `pass_done`), then calls `GET /api/cron/funds-sync?chain=…&part=N` itself (with `CRON_SECRET`, on the
production domain) and lets go after 10 s; Vercel keeps the called function running. About 9 parts finish the pass. The
ISIN list is read again by each part, so funds surplo adds meanwhile are included. The rules are the full run's: a complete
200 is stored or replaces the old row (new funds are added; a fund turning `active: false` is saved, and `/funds` lists
only active funds), a 404 or incomplete answer removes the fund if it was stored, and funds whose ISIN left scheme_master
are removed (skipped if scheme_master suddenly lists fewer than half as many ISINs as fp_funds holds). A lock in
`cron_state` stops two parts running at once (409); Run now starts a new pass and a part of an older pass then stops.
Each part writes one row to `poa_app.poa_api_logs`: filter `{ path: "cron:/api/cron/funds-sync" }` (`part`, `added`,
`removed`, `became_inactive`, `became_active`, `not_on_finprim`, `incomplete`, `failed`, `left_scheme_master`, `pass_done`
of `isins_total`, `stopped` if the chain broke).
**Admin → Cron Jobs** (`/admin`, behind `CONSOLE_PASSWORD` on the deployed site) shows each job's schedule, last run,
next run, status and run history (who started it: Vercel's schedule, recognised by its `vercel-cron` user agent, or a manual
call), with a **Run now** button (`POST /api/admin/cron/funds-sync/run`). A run that breaks is recorded as failed with its error.
It warns when a scheduled run didn't happen. Jobs are listed in `src/lib/cron-jobs.ts`; keep them in step with `vercel.json`.
The Admin pages (`src/app/admin/(panel)/`) use the app's usual screen and navbar with Cron Jobs | Reports tabs (`src/components/admin/AdminShell.tsx`, `.adm` styles in globals.css); the FinPrim console at `/admin/finprim` keeps its own frame.
**Admin → Reports** (`/admin/reports`): **Overview** lists every report endpoint and **Test all** calls each once
(`POST /api/admin/reports/check`, `src/lib/report-check.ts`; saves no report rows). Each report also has its own page there
(`?r=purchase-list` …), the same page as the FinPrim console's, which saves its rows in `poa_reports`. Tested 21 Dec 2026: 9
of 10 answer. Investor list returns 404 "Route Not Found" on the cybrillapoa gateway. The three returns reports need an
`mf_investment_account` and have no page yet.
Needs `CRON_SECRET` in Vercel's environment (Vercel sends it as `Authorization: Bearer …`); without it the route refuses every call.

`onboarding_stage`: PHONE_VERIFIED → KYC_STARTED → KYC_SUBMITTED → KYC_VERIFIED → READY (only moves forward).
Only READY users may invest (`can_invest` in `/api/me`).

### Order tables (ONDC; created now, filled from build step 2 onwards)

| Table | One row per | Filled by |
|---|---|---|
| `orders` | ONDC order (SIP instalments = child orders via `parent_order_id`) | our `/select`; `on_init` (POA order id, quote), `on_confirm`, `on_status` (status) |
| `order_items` | scheme plan in an order | `on_select`, `on_status` (units, NAV) |
| `order_fulfillments` | transaction: lumpsum, SIP, instalment, redemption… | `on_select`, `on_status` (state, folio) |
| `order_payments` | payment attempt or redemption payout | `on_init`, `on_confirm` (UPI link), `on_status` (PAID / FAILED), `on_update` (retry) |
| `order_history` | every status change (append-only) | every callback |
| `order_forms` | new-folio / KYC / DigiLocker / e-sign form during `/select` | `on_select`, `/ondc/form-callback` |
| `mandates` | UPI Autopay / eNACH mandate | `on_confirm`, `on_status` |
| `poa_catalog` | scheme plan in POA's catalog (ISIN → POA item id) | `on_search` |
| `ondc_messages` | every signed request and callback, in full | every call |

## SIPs (Phase 3): UPI Autopay mandate, then the SIP — `src/lib/sips.ts`

Sandbox-tested 21 Dec 2026 on FinPrim's cybrillapoa gateway ([MF purchase plans](https://fintechprimitives.com/docs/api/cybrillapoa/#mf-purchase-plans)).

| Step | Screen | App endpoint | FinPrim call |
|---|---|---|---|
| Set up UPI Autopay | `/mandates/new` | `POST /api/mandates` `{limit}` | `POST /api/pg/mandates` (UPI, payout bank's `old_id`, CYBRILLAPOA) → CREATED |
| Approve it | `/mandates/new` | `POST /api/mandates/[id]/authorize` | `POST /api/pg/payments/emandate/auth` → `token_url` |
| (sandbox) approve / reject | `/mandates/new` | `POST /api/mandates/[id]/simulate` | `POST /api/pg/simulate/mandates/:id` → APPROVED + UMRN |
| List / cancel mandates | `/mandates` | `GET /api/mandates`, `POST /api/mandates/[id]/cancel` | `GET /api/pg/mandates/:id`, `POST /api/pg/mandates/:id/cancel` |
| SIP limits | `/invest/[isin]?mode=sip` | `GET /api/sips/limits/[isin]` | Fund Scheme V2 `sip` thresholds (monthly, daily, calendar_day_daily) |
| Start the SIP | `/invest/[isin]?mode=sip` | `POST /api/sips` | `POST /v2/mf_purchase_plans` (systematic, `payment_method: mandate`, `gateway: ondc`) → created → review_completed |
| Consent | `/sips/[id]` | `POST /api/sips/[id]/otp`, `POST /api/sips/[id]/confirm` | `PATCH /v2/mf_purchase_plans {state: confirmed, consent}` → active |
| Instalments | `/sips/[id]` | `GET /api/sips/[id]` (debits unpaid ones), `POST /api/sips/[id]/instalments/[pid]/pay` | `GET /v2/mf_purchases?plan=`, **`POST /api/pg/payments/nach`** |
| (sandbox) next instalment now / debit result | `/sips/[id]` | `POST /api/sips/[id]/instalments`, `…/instalments/[pid]/simulate` | `POST /v2/mf_purchases {plan}`, `POST /api/pg/simulate/payments/:id` |
| Skip / cancel | `/sips/[id]` | `POST /api/sips/[id]/skip`, `POST /api/sips/[id]/cancel` | `…/:id/skip_instructions`, `POST /v2/mf_purchase_plans/cancel` |
| All users' due instalments | console | `POST /api/admin/sips/collect` | the same debit, for every active SIP (a cron later) |

**FinPrim does not debit instalments by itself.** It creates each instalment's purchase, but an unpaid one fails with
`fp_payment_expired`, and after a few FinPrim cancels the plan (the 14 Dec console test). The app starts the debit with
`POST /api/pg/payments/nach {amc_order_ids: [old_id], mandate_id}` whenever a SIP is opened, and for everyone through
`/api/admin/sips/collect`, which needs a daily cron before going live.

**Sandbox findings (21 Dec):** `POST /v2/mf_purchase_plans/cancel` works. It answers with the plan still `active`, and
the plan turns `cancelled` a few seconds later, so the SIP page re-checks every 3 s after a cancel. FinPrim stored
`cancellation_code: custom_reason` although we sent `invest_later`.

**Stored (no new collections), all in `poa_app` with `source: "app"`:**
- `fp_mandates`: the mandates.
- `fp_purchase_plans`: the SIPs.
- `fp_purchases`: each instalment, with `data.plan` set to the SIP id. These also appear under Orders as "SIP instalment".
- `fp_payments`: each mandate debit (`payment_type: NACH`), and each approval link (`payment_type: MANDATE_AUTH`).
- `otp_requests` / `consents`: the OTP and consent, using the order's `order_consent` purpose and type.
- `poa_api_logs`: every call.

## Orders on ONDC (build step 1 done: signing, callbacks, message log)

All calls are signed POSTs. POA replies ACK at once; the real answer comes later to our `/ondc/on_<action>`.

| Step | We call POA | POA calls us | Result |
|---|---|---|---|
| Catalog | `/search` | `/ondc/on_search` | schemes, ISIN → item id, allowed transaction types |
| Select | `/select` | `/ondc/on_select` | folio options, forms needed, payment options |
| Init | `/init` | `/ondc/on_init` | POA order id, quote (amount + stamp duty) |
| Confirm | `/confirm` | `/ondc/on_confirm` | order ACCEPTED, payment link / UPI URI |
| Pay / process | `/status` (optional) | `/ondc/on_status` | payment PAID, units allotted, folio |
| Retry payment | `/update` | `/ondc/on_update` | new payment link |

Docs: [POA API](https://poa.cybrilla.com/docs/api) · [signing](https://github.com/ONDC-Official/developer-docs/blob/main/registry/signing-verification.md) ·
[onboarding](https://github.com/ONDC-Official/developer-docs/blob/main/registry/Onboarding%20of%20Participants.md) ·
[states](https://github.com/ONDC-Official/ONDC-FIS-Specifications/blob/release-FIS14-2.1.0/api/components/docs/lifecycle-and-states.md)

Code: `src/lib/ondc/` — `sign.ts` (Ed25519 + BLAKE-512), `verify.ts` + `registry.ts` (check incoming signatures),
`context.ts`, `client.ts` (send + log), `handlers.ts` (what callbacks change), `messages.ts` (`ondc_messages`).
Routes: `POST /ondc/[action]`, `POST /ondc/on_subscribe`, `GET /ondc-site-verification.html`, `GET /ondc/form-callback`.

**Lumpsum order screens (built):** `/funds/[isin]` Invest → `/invest/[isin]` (amount, UPI / netbanking) →
`/orders/[id]` (status, review quote, forms) → `/orders/[id]/pay` (UPI app buttons on phones, QR on desktop, netbanking link) · `/orders` (list).
APIs: `POST/GET /api/orders`, `GET/DELETE /api/orders/[id]`, `POST /api/orders/[id]/resume | confirm | retry-payment | refresh`,
`GET /api/orders/limits/[isin]`, `POST /api/catalog/sync` (→ `/search`). ONDC payloads: `src/lib/ondc/fis14.ts` (lines marked CHECK
need confirming with Cybrilla). Until the ONDC_* settings are filled in, orders stay as drafts and nothing is sent.

**Before the first real order** (outside the code):
1. A public HTTPS domain = `ONDC_SUBSCRIBER_ID` (localhost can't receive callbacks; a tunnel works for testing).
2. `node scripts/ondc-keys.mjs`, then register on portal.ondc.org (pre-prod) and `POST {registry}/ondc/subscribe` as a buyer (`ops_no: 1`).
3. From Cybrilla: POA `ONDC_BPP_ID` / `ONDC_BPP_URI` (Service Enablement Form), plus your ARN and EUIN.

## FinPrim console (development only) — `/admin/finprim`

A page per FinPrim resource (sidebar in the order of the [API reference](https://fintechprimitives.com/docs/api/cybrillapoa/)),
each with **Create · Modify · Fetch · List all · More actions** tabs, to test every FinPrim (Cybrilla POA gateway) API by hand.

- **Keys**: `FP_BASE_URL`, `FP_TENANT`, `FP_CLIENT_ID`, `FP_CLIENT_SECRET`, `FP_SANDBOX` in `.env.local` (sandbox keys from aureva-redesign).
- **Our endpoints**: `POST /api/admin/fp/<resource>/<op>` (runs the call), `GET /api/admin/fp/<resource>/saved` (our copy),
  `GET /api/admin/fp/settings`, `GET /api/admin/fp/users`. All return 404 in production.
- **Storage**: what FinPrim returns is upserted into `fp_<resource>` in `poa_app` (`fp_id`, `user_id`, `state`, `data`).
  Investor details go to `poa_user_data` without the prefix (`investor_profiles`, `email_addresses`, `phone_numbers`,
  `addresses`, `related_parties`, `investment_accounts`); bank accounts to `poa_user_data.bank_accounts`, merged with the app's copy (see Tables). Every call
  is logged (masked) in `poa_api_logs` with `service: "finprim"`. Run `node --env-file=.env.local scripts/setup-db.mjs` once.
- **Nominees** (Create a Related Party): enter the date of birth first. 18 or older → the nominee's own email, phone,
  address and one ID proof (PAN, Aadhaar last 4 digits, passport or driving licence); under 18 → the guardian's name,
  email, phone, address and one ID proof (`guardian_*` fields). Only that set is checked and sent
  ([docs](https://fintechprimitives.com/docs/api/cybrillapoa/#create-a-related-party): "age > 18" / "age < 18"; exactly 18
  is treated as an adult, which the docs leave open). Logic in `src/lib/fp/nominee.ts`.
- **Investment accounts** (Create / Update an MF Investment Account): **Folio defaults** are chosen on Create as well as
  Modify. They are the email, phone, address, payout bank account and nominee FinPrim uses for the account. Every dropdown
  lists only the account's investor's own saved records, and on Create a contact the investor has exactly one of is
  filled in. **One nominee for now, at 100%:** pick one of the investor's nominees, and only the ID proof type that
  applies is shown (`nominee1_identity_proof_type` for an adult, `nominee1_guardian_identity_proof_type` for a minor,
  limited to the proofs that nominee has a number for). Nominees 2 and 3 are not shown or sent. Orders have no nominee
  field: FinPrim uses the account's folio_defaults for every order ("make sure to set the folio_defaults … before you
  place any order"). Logic in `src/lib/fp/folio.ts`.
- **KYC before purchases and SIPs**: FinPrim accepts an order and only the AMC then checks KYC, failing it with
  `pan_kyc_incomplete` ("KYC verification of the investor PAN is not completed"). So console purchase, batch purchase
  and SIP Create first run the POA readiness check (`POST /poa/pre_verifications`, the same check the app's KYC uses) for
  the investment account's investor. The result is shown when the account is chosen, Create stays off unless it's
  verified, and the server refuses it too (`kyc_not_verified`). A result is reused for 10 minutes; *Check again*
  runs a new one. In the sandbox only PANs like `XXXPX3751X` are KYC compliant
  ([testing](https://docs.fintechprimitives.com/identity/kyc-check/#testing)). Logic in `src/lib/fp/kyc.ts`.
  In the app itself, Invest already sends anyone whose KYC isn't verified to `/kyc`.
- **Partners** are sub-brokers. The Partners page only registers them for reference: no partner id or EUIN is added to orders.
  `gateway: "ondc"` is added to every purchase, redemption, switch and plan created from the console.
- **Fields** come from `src/lib/fp/sections.generated.ts` (parsed from the docs); paths, tabs and overrides live in `src/lib/fp/catalog.ts`.
- **Sandbox**: amount ending 0 succeeds / 1 fails; *Payments → More actions → Simulate* marks a payment SUCCESS/FAILED.

### Reports tab — FinPrim's [Other Reports](https://fintechprimitives.com/docs/api/cybrillapoa/#other-reports)

One page per report: fill the filters (all optional), **Run report**, see the rows. The report collections live in their
**own database, `poa_reports`** (`REPORTS_DB` in `.env.local`, default `poa_reports`), apart from the app's `poa_app`; the
setup script creates them there. Each run's rows are saved in the report's own collection, **one document per row**: `{ run_id, ran_at, filters, row_no, user_id, <the report's columns> }`.
`filters` is what FinPrim actually applied (`filter_by`); every run adds rows and old runs are kept, so **Saved runs** can
show what a report said on any day. A run with no rows saves nothing. FinPrim returns at most 2,000 rows, no paging.

**Exception: the purchase list stores no repeats.** `fp_report_mf_purchase_list` has one document per purchase `id`
(unique index; `_id` is MongoDB's own ObjectId): `{ <columns>, created_at (first seen), updated_at (last run that changed it) }`. A run inserts purchases not
seen before, updates the ones whose values changed (e.g. `state` pending → successful) and leaves the rest alone; the page
says how many were new / changed / unchanged and shows all stored purchases. Set per report with `unique` in `catalog.ts`
and `REPORT_UNIQUE` in `scripts/setup-db.mjs`.

| Page | Collection | One document = | Columns (fields) |
|---|---|---|---|
| Transaction type summary | `fp_report_transaction_type_wise_amount_summary` | total for one transaction type | type, value |
| Category AUM | `fp_report_fund_scheme_category_wise_aum_summary` | AUM of one fund category | fund_category, value |
| Transaction list | `fp_report_transaction_list` | one RTA-processed transaction | folio_number, primary_investor_name, isin, type, amount, units, traded_on, traded_at, corporate_action, rta_product_code, rta_order_reference, rta_investment_option |
| Purchase list | `fp_report_mf_purchase_list` | one purchase / SIP instalment (once per `id`) | id, old_id, mf_investment_account, folio_number, state, amount, allotted_units, purchased_amount, purchased_price, scheme, type, scheduled_on, traded_on (FinPrim's object, plan, reversed_at, failure_reason and order_reference are not stored; `type` is `sip` for SIP instalments, the docs' transaction type name, because FinPrim sends `purchase` for them too; other rows keep FinPrim's type) |
| Redemption list | `fp_report_mf_redemption_list` | one redemption / SWP instalment | object, id, old_id, mf_investment_account, folio_number, state, amount, redeemed_units, redeemed_amount, redeemed_price, failure_reason, scheme, type, plan, reversed_at, scheduled_on, traded_on, order_reference |

The first three only count transactions the RTA has processed (`traded_on` set), so they stay empty until an order succeeds.
**Investor list** is on hold: it needs a `partner` (ARN/RIA), which we don't use yet. Code: `src/lib/fp/reports.ts` (save /
read runs), `src/components/admin/ReportConsole.tsx` (page); columns live in `report()` entries in `src/lib/fp/catalog.ts`
and in `REPORT_COLUMNS` in `scripts/setup-db.mjs` (keep both in step).

## Run it

```bash
npm install
cp -n .env.example .env.local   # -n never overwrites an existing .env.local; then fill it in (POA keys = CYBRILLA_PREVERIFY_* from aureva-redesign/.env)
npm run db:setup                                      # creates the app's tables (safe to rerun, drops nothing)
npm run refs:seed                                     # loads the poa_references tables from master-db/data (safe to rerun)
node scripts/ondc-keys.mjs                            # adds ONDC keys to .env.local if missing
npm run dev
```

### Deploying (Vercel)

- **Root Directory:** `poa-app`. Framework: Next.js. Install `npm install`, build `npm run build` (Vercel's defaults).
  Vercel runs the app itself, so no start command is needed (`npm start` is only for running a build on your own server).
- **From this machine with the CLI:** `npm i -g vercel`, then in `poa-app/`: `vercel login`, `vercel link`,
  `node scripts/vercel-env.mjs` (copies `.env.local` to Vercel, certificates as text), `vercel deploy --prod`, then
  `node scripts/vercel-env.mjs --only APP_BASE_URL --url https://<project>.vercel.app` and `vercel deploy --prod` again.
  `.vercelignore` keeps `.env.local` and certificate files out of the upload; `vercel.json` runs functions in Mumbai (`bom1`).
- **Environment variables:** everything in `.env.local`, except:
  - `APP_BASE_URL`: the deployed address.
  - `FUNDS_TLS_CA` / `MFDATA_TLS_CA`: the certificate **text**, in place of the `*_TLS_CA_FILE` paths (no files on Vercel).
- **Atlas → Network Access:** allow `0.0.0.0/0` (Vercel has no fixed IPs).
- **Test login (on by default until an SMS provider is added):** any mobile number starting with 6–9 logs in with OTP `123456`
  (or `TEST_LOGIN_CODE` if set), no SMS is sent, and the login screens show it. Anyone with the link can sign in as any
  number, including existing users. Set `SMS_PROVIDER` (e.g. `msg91`) once real SMS sending works to turn it off.
- **Test switches** (sandbox only, i.e. `FP_SANDBOX=true`; leave unset for real users):
  - `CONSOLE_PASSWORD=…`: opens `/admin/finprim` and `/dev` behind the browser's password prompt (any username).
    Without it they return 404 in production.

Try the calls in `requests.http`. The OTP appears in the terminal running `npm run dev`.

**Sandbox test values** ([api#testing-in-sandbox](https://poa.cybrilla.com/docs/api#testing-in-sandbox)):
PAN `XXXPX3751X` = already KYC'd · `XXXPX3753X` = not KYC'd (fresh form) · bank account ending `1193` verifies,
`1515` fails · KYC form PAN `XXXPXNNNNX` = KRA accepts, `XXXPXNNNNR` = KRA rejects.

## Things the POA docs get wrong (found while testing, 9 Dec 2026)
- **Sandbox base and tenant:** the partner keys work on `https://s.finprim.com` with header `x-tenant-id: cybrillarta`.
  The main FinPrim keys get 403 on `/poa/*`.
- **Phone country code:** `phone_number.isd` must be `+91`, not `91`.
- **Investor profile name, gender, occupation and PAN are locked once set:** the docs only mark tax status, date of
  birth and country of birth as "cannot be modified", but Modify an Investor Profile answers 400 "<field> is already
  set and cannot be modified" for all four, even when the same value is sent (FinPrim sandbox, 16 Dec 2026). Place of
  birth, tax residency, source of wealth, income and PEP status are accepted. The console's Modify form shows only
  those. A wrong name, gender or PAN means a new investor profile.
- **Location field name:** the docs call it `geo_location`, but POA only accepts `geolocation`. The app takes
  `geo_location` and sends `geolocation`.
- **Rate limit:** POA returns 429 when calls come in quick succession. The app passes it on as 429 (`poa_rate_limited`).
- **Not testable automatically:** DigiLocker and e-sign need a person to open the returned URLs. Everything before them
  has been tested against the sandbox.
