// Builds central mf_data.temp_isin: every ISIN in Treasury → scheme_masters.scheme_master that is not in mf_data.amfi_data
// (neither isin_growth nor isin_reinvest), one document per ISIN in amfi_data's format. ISINs not starting with INF
// (test/junk entries in scheme_master) are skipped. A reinvestment ISIN whose payout ISIN is also here is merged into that document.
//   node --env-file=.env.local scripts/build-temp-isin.mjs --dry-run   counts + samples, writes nothing
//   node --env-file=.env.local scripts/build-temp-isin.mjs             replaces temp_isin's contents
//   … --nav-report=/path/latestNAV_Reports.xlsx   also uses AMFI's latest-NAV report (needs python3 with openpyxl), matched on
//     the ISIN (growth/payout or reinvestment column). For ISINs it lists: latest_nav, latest_nav_date, scheme_code, scheme_type,
//     fund_house and sub_category (in amfi_data's wording), and isin_reinvest when the ISIN is the row's growth/payout ISIN.
//     Without it latest_nav / latest_nav_date are null and the other fields come from the database sources only.
// Filled where known: scheme_code from mf_data.nav_data, only when it can be AMFI's code (see reliableCode); name and
// fund house from fund_details.scheme_details, mf_data.scheme_details, then scheme_master (scheme_plan: nav_data's name first). category is scheme_master's scheme_type;
// sub_category is scheme_master's scheme_Sub_Category in amfi_data's wording (see subCategoryName). Only amfi_data's fields up to updated_at are written.
// Safe to rerun: temp_isin is emptied and rebuilt. Nothing else is written.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { MongoClient } from 'mongodb'

const dryRun = process.argv.includes('--dry-run')
const navReport = process.argv.find((a) => a.startsWith('--nav-report='))?.slice('--nav-report='.length)
if (navReport && !existsSync(navReport)) { console.error(`--nav-report: no file at ${navReport}`); process.exit(1) }

/** AMFI's latest-NAV report (.xlsx). Rows: Scheme Code, Scheme Name, Plan, Option, ISIN Div Payout / ISIN Growth, ISIN Div
 *  Reinvestment, Net Asset Value, Date. Header rows have only column A, in this order: structure ("Open Ended Scheme"), category
 *  ("Open Ended Scheme (Debt Scheme - Liquid Fund)", "Interval Fund (Income)"), fund house ("Axis Mutual Fund").
 *  Returns every fund row with the headers above it. */
function readNavReport(path) {
  const py = `import json, re, sys, openpyxl
ws = openpyxl.load_workbook(sys.argv[1], read_only=True, data_only=True).worksheets[0]
out, structure, category, amc = [], None, None, None
for r in list(ws.iter_rows(values_only=True))[1:]:
    if all(c in (None, '') for c in r[1:]):
        t = str(r[0]).strip() if r[0] is not None else ''
        if not t: continue
        if re.match(r'^(Open Ended|Close Ended|Interval Fund) Schemes?$', t): structure, category, amc = t, None, None
        elif re.match(r'^(Open Ended Schemes?|Close Ended Schemes?|Interval Funds?) \\(', t): category, amc = t, None
        else: amc = t
        continue
    if not isinstance(r[0], int): continue
    d = r[7]
    out.append({'code': r[0], 'name': r[1], 'plan': r[2], 'option': r[3], 'isin_g': r[4], 'isin_r': r[5], 'nav': r[6], 'date': d.strftime('%Y-%m-%d') if hasattr(d, 'strftime') else None,
                'structure': structure, 'category': category, 'amc': amc})
print(json.dumps(out))`
  return JSON.parse(execFileSync('python3', ['-c', py, path], { maxBuffer: 64 * 1024 * 1024 }).toString())
}

/** Passwords containing a literal '@' must be percent-encoded (same as src/lib/db.ts). */
function fixMongoUri(uri) {
  const m = uri.match(/^(mongodb(?:\+srv)?:\/\/)([^:@]+):([\s\S]+)@([^@][\s\S]*)$/)
  if (!m || !m[3].includes('@')) return uri
  return `${m[1]}${m[2]}:${encodeURIComponent(m[3])}@${m[4]}`
}
/** Private-CA TLS, as in src/lib/db.ts: a file path in *_TLS_CA_FILE, or the certificate's text in *_TLS_CA. */
function tlsWith(caFileVar) {
  const file = process.env[caFileVar]
  if (file && existsSync(file)) return { tls: true, tlsCAFile: file }
  const pem = process.env[caFileVar.replace(/_FILE$/, '')]?.replace(/\\n/g, '\n')
  return pem ? { tls: true, ca: pem } : {}
}
for (const v of ['MFDATA_MONGODB_URI', 'FUNDS_MONGODB_URI']) {
  if (!process.env[v]) { console.error(`${v} is not set (put it in .env.local)`); process.exit(1) }
}

// amfi_data's fields up to updated_at, in its order, plus latest_nav / latest_nav_date (from --nav-report). The other fields
// after updated_at (nav_date, age, inception_date, returns, CAGR, volatility, …, empanelled) are left out on purpose.
const AMFI_FIELDS = ['created_at', 'scheme_type', 'scheme_code', 'category', 'sub_category', 'fund_house', 'fund_name', 'scheme_plan',
  'isin_growth', 'isin_reinvest', 'idcw', 'active', 'updated_at', 'latest_nav', 'latest_nav_date']

const norm = (v) => (typeof v === 'string' ? v.trim().toUpperCase() : null)
const text = (v) => (typeof v === 'string' && v.trim() && v.trim() !== '-' ? v.trim() : null)
/** scheme_master's scheme_type in amfi_data's casing: "DEBT" → "Debt"; ELSS, MIP, STP, ETF, FOF stay capitals. */
const ACRONYMS = new Set(['ELSS', 'MIP', 'STP', 'ETF', 'FOF'])
const typeCase = (v) => (ACRONYMS.has(v) ? v : v.toLowerCase().replace(/\b[a-z]/g, (ch) => ch.toUpperCase()))
/** category = scheme_master's scheme_type for the ISIN; null if its rows disagree (e.g. DEBT on one row, LIQUID on another). */
const categoryOf = (rows) => { const v = [...new Set(rows.map((r) => text(r.scheme_type)?.toUpperCase() ?? null))]; return v.length === 1 && v[0] ? typeCase(v[0]) : null }
/** Repairs text saved with the wrong encoding in amfi_data, e.g. "Childrenâ€™s Fund" → "Children’s Fund" (as cleanText in src/lib/funds.ts). */
const MOJIBAKE = [['â€™', '’'], ['â€˜', '‘'], ['â€œ', '“'], ['â€\u009d', '”'], ['â€“', '–'], ['â€”', '—'], ['Â ', ' ']]
const cleanText = (v) => MOJIBAKE.reduce((t, [bad, good]) => t.split(bad).join(good), v).trim()

const central = await new MongoClient(fixMongoUri(process.env.MFDATA_MONGODB_URI),
  { serverSelectionTimeoutMS: 15_000, retryWrites: false, ...tlsWith('MFDATA_TLS_CA_FILE') }).connect()
const treasury = await new MongoClient(fixMongoUri(process.env.FUNDS_MONGODB_URI),
  { serverSelectionTimeoutMS: 15_000, family: 4, ...tlsWith('FUNDS_TLS_CA_FILE') }).connect()

try {
  const mf = central.db('mf_data')
  const amfi = mf.collection('amfi_data')
  const sm = treasury.db(process.env.FUNDS_DB || 'scheme_masters').collection('scheme_master')

  // 1. ISINs amfi_data has.
  const have = new Set([...(await amfi.distinct('isin_growth')), ...(await amfi.distinct('isin_reinvest'))].map(norm).filter(Boolean))

  // 2. scheme_master rows by ISIN; keep the ISINs amfi_data lacks.
  const smRows = await sm.find({}, { projection: { _id: 0, isin: 1, scheme_name: 1, fund_house_name: 1, scheme_Category: 1,
    scheme_Sub_Category: 1, scheme_start_date: 1, purchase_allowed: 1, scheme_type: 1 } }).toArray()
  const byIsin = new Map()
  for (const r of smRows) {
    const i = norm(r.isin)
    if (!i || !/^IN[A-Z0-9]{10}$/.test(i)) continue
    if (!byIsin.has(i)) byIsin.set(i, [])
    byIsin.get(i).push(r)
  }
  const notInAmfi = [...byIsin.keys()].filter((i) => !have.has(i)).sort()
  const isins = notInAmfi.filter((i) => i.startsWith('INF'))
  const skipped = notInAmfi.filter((i) => !i.startsWith('INF'))

  // 3. Other facts, in bulk. nav_data: latest row per ISIN.
  const nav = new Map((await mf.collection('nav_data').aggregate([
    { $match: { isin: { $in: isins } } }, { $sort: { isin: 1, date: -1 } },
    { $group: { _id: '$isin', scheme_code: { $first: '$scheme_code' }, scheme_name: { $first: '$scheme_name' }, nav: { $first: '$nav' }, date: { $first: '$date' } } },
  ], { allowDiskUse: true }).toArray()).map((r) => [r._id, r]))
  const details = new Map()
  const sifIsins = new Set()   // scheme_details says schemeCode "SIF-<n>": nav_data's scheme_code is that SIF number, not AMFI's
  for (const col of [central.db('fund_details').collection('scheme_details'), mf.collection('scheme_details')]) {
    for (const d of await col.find({ isin: { $in: isins } }, { projection: { isin: 1, schemeName: 1, fundHouse: 1, schemeCategoryLabel: 1, schemeCode: 1 } }).toArray()) {
      if (/^SIF-/i.test(String(d.schemeCode ?? ''))) sifIsins.add(d.isin)
      const prev = details.get(d.isin) ?? {}
      details.set(d.isin, { schemeName: prev.schemeName ?? text(d.schemeName), fundHouse: prev.fundHouse ?? text(d.fundHouse),
        schemeCategoryLabel: prev.schemeCategoryLabel ?? text(d.schemeCategoryLabel) })
    }
  }

  // nav_data's scheme_code is kept only if it can be AMFI's code for this ISIN alone. Dropped (null) when it is a SIF
  // number (below 1000, or scheme_details says "SIF-<n>"), already used in amfi_data by another ISIN, or tied to more
  // than one ISIN in nav_data.
  const navCodes = [...nav.values()].map((n) => n.scheme_code).filter((c) => typeof c === 'number')
  const codesInAmfi = new Set(await amfi.distinct('scheme_code', { scheme_code: { $in: navCodes } }))
  const sharedCodes = new Set((await mf.collection('nav_data').aggregate([
    { $match: { scheme_code: { $in: navCodes } } }, { $group: { _id: '$scheme_code', isins: { $addToSet: '$isin' } } },
    { $match: { 'isins.1': { $exists: true } } },
  ], { allowDiskUse: true }).toArray()).map((s) => s._id))
  const reliableCode = (isin, code) => typeof code === 'number' && code >= 1000 && !sifIsins.has(isin) && !codesInAmfi.has(code) && !sharedCodes.has(code)

  // scheme_master's scheme_Sub_Category ("Corporate Bond") → amfi_data's name for it ("Corporate Bond Fund"). Learnt from ISINs in
  // both collections: a scheme_master value gets amfi_data's name only if at least 10 such ISINs have it and 90% of them agree.
  // Anything else (SIF long-short funds, fixed maturity plans, values split between names) stays null.
  const amfiSub = new Map((await amfi.find({ isin_growth: { $ne: null }, sub_category: { $nin: [null, ''] } },
    { projection: { _id: 0, isin_growth: 1, sub_category: 1 } }).toArray()).map((a) => [norm(a.isin_growth), a.sub_category]))
  const votes = new Map()   // scheme_master value → { amfi_data name: ISIN count }
  for (const [isin, rows] of byIsin) {
    const a = amfiSub.get(isin)
    if (!a) continue
    for (const v of new Set(rows.map((r) => text(r.scheme_Sub_Category)).filter(Boolean))) {
      if (!votes.has(v)) votes.set(v, {})
      votes.get(v)[a] = (votes.get(v)[a] ?? 0) + 1
    }
  }
  const subName = new Map()
  for (const [v, o] of votes) {
    const total = Object.values(o).reduce((x, y) => x + y, 0)
    const [name, n] = Object.entries(o).sort((x, y) => y[1] - x[1])[0]
    if (total >= 10 && n / total >= 0.9) subName.set(v, cleanText(name))
  }
  /** amfi_data's sub_category for this ISIN's scheme_master rows; null if they have none, disagree, or have no clear amfi_data name. */
  const subCategoryName = (rows) => {
    const v = [...new Set(rows.map((r) => text(r.scheme_Sub_Category)).filter(Boolean))]
    return v.length === 1 ? subName.get(v[0]) ?? null : null
  }

  // 4. One amfi_data-shaped document per ISIN.
  // AMFI's report: ISIN → { row, via }. An ISIN on two rows is ambiguous and not used.
  const report = new Map()
  const reportRows = navReport ? readNavReport(navReport) : []
  for (const r of reportRows) {
    for (const [i, via] of [[norm(r.isin_g), 'growth'], [norm(r.isin_r), 'reinvest']]) {
      if (!i || !/^IN[A-Z0-9]{10}$/.test(i)) continue
      report.set(i, report.has(i) ? null : { r, via })
    }
  }
  // scheme_type: "Interval Fund" for interval-fund categories, else the structure ("Open Ended Scheme" → "Open Ended").
  const reportType = (r) => (/^Interval Fund/i.test(r.category ?? '') ? 'Interval Fund'
    : /^Open Ended/i.test(r.structure ?? '') ? 'Open Ended' : /^Close Ended/i.test(r.structure ?? '') ? 'Close Ended' : null)
  // The report's fund-house and category headers → amfi_data's fund_house / sub_category, learnt from scheme codes in both:
  // used when at least 10 such codes (3 for fund houses) have the header and 90% of them agree. A fund house the report has but
  // amfi_data never uses is stored as the report writes it.
  const amfiByCode = new Map((await amfi.find({}, { projection: { _id: 0, scheme_code: 1, fund_house: 1, sub_category: 1 } }).toArray())
    .map((a) => [a.scheme_code, a]))
  const learn = (key, field, minCount) => {
    const votes = new Map()
    for (const r of reportRows) {
      const a = amfiByCode.get(r.code), k = r[key], v = a?.[field]
      if (!a || !k || !text(v)) continue
      if (!votes.has(k)) votes.set(k, {})
      votes.get(k)[v] = (votes.get(k)[v] ?? 0) + 1
    }
    const out = new Map()
    for (const [k, o] of votes) {
      const total = Object.values(o).reduce((x, y) => x + y, 0)
      const [name, n] = Object.entries(o).sort((x, y) => y[1] - x[1])[0]
      out.set(k, total >= minCount && n / total >= 0.9 ? cleanText(name) : null)   // null: seen, but no clear name
    }
    return out
  }
  const houseName = learn('amc', 'fund_house', 3)
  const subNameByHeader = learn('category', 'sub_category', 10)
  const reportHouse = (r) => (houseName.has(r.amc) ? houseName.get(r.amc) : text(r.amc))
  // The report's own sub-category: "Open Ended Scheme (Index Funds - Equity Funds)" → "Equity Funds". Headers without " - "
  // ("Close Ended Scheme (Income)") have none.
  const reportSub = (r) => {
    const inner = (r.category ?? '').match(/^[^(]*\((.*)\)\s*$/)?.[1]
    const i = inner?.lastIndexOf(' - ') ?? -1
    return i >= 0 ? text(inner.slice(i + 3)) : null
  }
  // The report's names: Scheme Name is the fund ("Axis Children's Fund"); with Plan and Option it is the scheme
  // ("Axis Children's Fund- Regular Plan- Growth Option"). Rows with no Plan/Option carry the whole name in Scheme Name.
  const sp = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')
  const reportFund = (r) => (sp(r.plan) || sp(r.option) ? text(sp(r.name)) : null)
  const reportScheme = (r) => text([sp(r.name), sp(r.plan), sp(r.option)].filter(Boolean).join('- '))
  const now = new Date()
  const built = isins.map((isin) => {
    const rows = byIsin.get(isin)
    const s = rows.find((r) => /^y$/i.test(r.purchase_allowed ?? '')) ?? rows[0]
    const n = nav.get(isin), d = details.get(isin) ?? {}
    const name = text(n?.scheme_name) ?? d.schemeName ?? text(s.scheme_name)
    const rep = report.get(isin)   // this ISIN's row in AMFI's report, if any
    const doc = Object.fromEntries(AMFI_FIELDS.map((f) => [f, null]))
    Object.assign(doc, {
      created_at: now, updated_at: now,
      scheme_code: rep ? rep.r.code : reliableCode(isin, n?.scheme_code) ? n.scheme_code : null,
      scheme_type: rep ? reportType(rep.r) : null,
      category: categoryOf(rows),
      sub_category: (rep && (subNameByHeader.get(rep.r.category) || reportSub(rep.r))) || subCategoryName(rows),
      fund_house: (rep && reportHouse(rep.r)) ?? d.fundHouse ?? text(s.fund_house_name),
      isin_reinvest: rep?.via === 'growth' ? norm(rep.r.isin_r) && /^IN[A-Z0-9]{10}$/.test(norm(rep.r.isin_r)) ? norm(rep.r.isin_r) : null : null,
      // fund_name: the fund without plan/option, known only from the report; scheme_plan: the full scheme name.
      fund_name: rep ? reportFund(rep.r) : null, scheme_plan: text(n?.scheme_name) ?? (rep && reportScheme(rep.r)) ?? name, isin_growth: isin,
      latest_nav: typeof rep?.r.nav === 'number' ? rep.r.nav : null, latest_nav_date: typeof rep?.r.nav === 'number' ? rep.r.date : null,
    })
    return doc
  })
  // One document per scheme, as in amfi_data: an ISIN that is the report's reinvestment ISIN for a scheme whose growth/payout ISIN
  // also has a document here is not stored on its own; it is that document's isin_reinvest.
  const builtIsins = new Set(built.map((x) => x.isin_growth))
  const mergedAway = built.filter((x) => {
    const rep = report.get(x.isin_growth)
    if (rep?.via !== 'reinvest') return false
    const payout = norm(rep.r.isin_g)
    return builtIsins.has(payout) && built.find((y) => y.isin_growth === payout).isin_reinvest === x.isin_growth
  }).map((x) => x.isin_growth)
  const merged = new Set(mergedAway)
  const docs = built.filter((x) => !merged.has(x.isin_growth))

  const withNav = docs.filter((x) => nav.has(x.isin_growth)).length
  const withCode = docs.filter((x) => x.scheme_code !== null).length
  console.log(`scheme_master: ${smRows.length} rows, ${byIsin.size} valid ISINs · amfi_data ISINs: ${have.size}`)
  console.log(`not in amfi_data: ${notInAmfi.length} · skipped (not INF): ${skipped.length} ${JSON.stringify(skipped)}`)
  console.log(`reinvestment ISINs merged into their payout document: ${mergedAway.length}`)
  console.log(`to store: ${docs.length} · in nav_data: ${withNav} · scheme_code set: ${withCode} (from the report: ${docs.filter((x) => report.get(x.isin_growth)).length})`
    + ` · from scheme_details: ${docs.filter((x) => details.has(x.isin_growth)).length}`
    + ` · fund_house known: ${docs.filter((x) => x.fund_house).length} · category known: ${docs.filter((x) => x.category).length} · sub_category known: ${docs.filter((x) => x.sub_category).length}`)
  if (navReport) {
    const found = docs.filter((x) => report.get(x.isin_growth))
    console.log(`NAV report: ${found.length} ISINs found (${found.filter((x) => report.get(x.isin_growth).via === 'reinvest').length} as a reinvestment ISIN)`
      + ` · NAV ${docs.filter((x) => x.latest_nav !== null).length} · scheme_type ${docs.filter((x) => x.scheme_type).length}`
      + ` · isin_reinvest ${docs.filter((x) => x.isin_reinvest).length} · sub_category from report ${found.filter((x) => subNameByHeader.get(report.get(x.isin_growth).r.category)).length}`
      + ` · ambiguous ISINs skipped ${docs.filter((x) => report.has(x.isin_growth) && !report.get(x.isin_growth)).length}`)
  } else console.log('no --nav-report: latest_nav / latest_nav_date left null')

  if (dryRun) {
    console.log('\n--dry-run: nothing written. Samples:')
    for (const x of [docs.find((y) => y.scheme_code !== null), docs.find((y) => y.scheme_code === null), docs[0]]) {
      console.log(JSON.stringify(Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null))))
    }
  } else {
    // 5. Replace temp_isin's contents.
    const col = mf.collection('temp_isin')
    const removed = (await col.deleteMany({})).deletedCount
    const inserted = docs.length ? (await col.insertMany(docs, { ordered: false })).insertedCount : 0
    await col.createIndex({ isin_growth: 1 }, { sparse: true })
    console.log(`\nmf_data.temp_isin: removed ${removed} old docs, inserted ${inserted}, now ${await col.countDocuments()}`)
  }
} finally {
  await central.close()
  await treasury.close()
}
