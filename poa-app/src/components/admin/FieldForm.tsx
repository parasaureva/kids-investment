'use client'

import { useEffect, useRef, useState } from 'react'
import type { FpField } from '@/lib/fp/sections.generated'
import { SECTIONS } from '@/lib/fp/sections.generated'
import { REFS } from '@/lib/fp/catalog'
import { labelFor } from '@/lib/fp/labels'
import { chosenNominee, FOLIO_HIDDEN, folioDetails, folioProfile, folioShows, onNomineePicked, proofTypes, type FolioOption } from '@/lib/fp/folio'
import { isDateField, toIsoDate, type FieldErrors } from '@/lib/fp/validate'
import type { AmountSlider } from '@/lib/fp/limits'

export type Values = Record<string, string | File | undefined>
export type RefOptions = Record<string, FolioOption[]>

const NUMERIC = /^(integer|int|long|decimal|number|float|double|numeric)$/i
const JSONISH = /^(hash|array|object|json|array of .*)$/i
const isRequired = (f: FpField) => f.required === 'y' || f.required === 'm'
/** List fields like amc_order_ids: typed as "3" or "3, 4", sent as [3] / [3, 4]. Lists of objects still use JSON. */
const isList = (f: FpField) => /^array$/i.test(f.type) && !/^(mf_purchases|mf_purchase_plans)$/.test(f.name)
const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const toList = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean).map((x) => (/^-?\d+(\.\d+)?$/.test(x) ? Number(x) : x))

/**
 * Countries for tax residency, by 2-letter code (FinPrim wants the code, e.g. IN for India). Names come from the browser's
 * built-in list (Intl.DisplayNames), so no country table is kept; codes that aren't countries are left out. India first.
 */
// Groupings and test codes, then old or unofficial codes the browser still names (e.g. UK, SU, YU): only the 249
// official ISO 3166 codes are offered.
const NOT_COUNTRIES = new Set(['EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ',
  'AC', 'AN', 'BU', 'CP', 'CQ', 'CS', 'DD', 'DG', 'DY', 'EA', 'FX', 'HV', 'IC', 'NH', 'RH', 'SU', 'TA', 'TP', 'UK', 'VD', 'XK', 'YD', 'YU', 'ZR'])
let countryList: { code: string; name: string }[] | null = null
function countries() {
  if (countryList) return countryList
  const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' })
  const out: { code: string; name: string }[] = []
  for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
    const code = String.fromCharCode(a, b)
    const name = NOT_COUNTRIES.has(code) ? undefined : names.of(code)
    if (name) out.push({ code, name })
  }
  out.sort((x, y) => (x.code === 'IN' ? -1 : y.code === 'IN' ? 1 : x.name.localeCompare(y.name)))
  return (countryList = out)
}
/** Fields that take a country code (FinPrim docs: "ANSI code"); shown as the same country dropdown. Create prefills IN. */
const COUNTRY_FIELDS = new Set(['country_of_birth', 'place_of_birth', 'country'])
/** Tax ID types FinPrim allows for a country (docs, Create an Investor Profile): India has its own list; other countries use tin. */
const taxIdTypes = (country: string) => country.toUpperCase() === 'IN'
  ? (SECTIONS['Create an Investor Profile']?.tables[1]?.fields.find((x) => x.name === 'taxid_type')?.enum ?? []).filter((t) => t !== 'tin')
  : country ? ['tin'] : []

/** Hash fields shown as separate inputs instead of a JSON box (from the docs' sub-tables). */
export const SUBFIELDS: Record<string, { key: string; label: string; required?: boolean }[]> = {
  phone_number: [{ key: 'isd', label: 'Country code', required: true }, { key: 'number', label: 'Mobile number', required: true }],
  consent: [{ key: 'isd_code', label: 'Consent country code' }, { key: 'mobile', label: 'Consent mobile (OTP sent here)' }, { key: 'email', label: 'Consent email (OTP sent here)' }],
  address: [
    { key: 'line1', label: 'Address line 1', required: true }, { key: 'line2', label: 'Address line 2' }, { key: 'line3', label: 'Address line 3' },
    { key: 'city', label: 'City' }, { key: 'state', label: 'State' }, { key: 'postal_code', label: 'Pincode', required: true },
    { key: 'country', label: 'Country', required: true },
  ],
}
// A minor nominee's guardian: same attributes (docs: "Phone Number / Guardian Phone Number hash", "Address / Guardian Address hash").
SUBFIELDS.guardian_phone_number = SUBFIELDS.phone_number
SUBFIELDS.guardian_address = SUBFIELDS.address

/**
 * folio_defaults on an MF investment account, from the docs' "Folio Defaults hash" table: which saved email, phone,
 * address, bank account and nominees FinPrim uses for the account's folios. Shown as one input per attribute.
 */
export const FOLIO_FIELDS = SECTIONS['Update an MF Investment Account']?.tables.find((t) => /Folio Defaults/i.test(t.caption))?.fields ?? []
/** Attributes that hold another object's id (docs: "email_address object ID" …): a dropdown of the saved ones. */
export const FOLIO_REFS: Record<string, string> = {
  communication_email_address: 'email-addresses', communication_mobile_number: 'phone-numbers',
  communication_address: 'addresses', overseas_communication_address: 'addresses', payout_bank_account: 'bank-accounts',
  nominee1: 'related-parties', nominee2: 'related-parties', nominee3: 'related-parties',
}
const FOLIO_LABELS: Record<string, string> = {
  communication_email_address: 'Email address', communication_mobile_number: 'Mobile number', communication_address: 'Address',
  overseas_communication_address: 'Overseas address', payout_bank_account: 'Bank account for payouts',
  // One line each, so the boxes in a row line up. The API name is shown under each box.
  nominee1: 'Nominee', nominee1_allocation_percentage: 'Allocation %', nominee1_identity_proof_type: 'Nominee ID proof type',
  nominee1_guardian_identity_proof_type: 'Guardian ID proof type', nominations_info_visibility: 'Show on statements',
}
const FOLIO_GROUPS: [string, RegExp][] = [['Communication', /^(communication|overseas)_/], ['Payouts', /^payout_/], ['Nominees', /^nomin/], ['Demat', /^demat_/]]

/** Turns form strings into the JSON FinPrim expects (numbers, booleans, objects, string lists). Empty fields are left out. */
export function toBody(fields: FpField[], values: Values): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  for (const fl of fields) {
    if (fl.name.startsWith('_')) continue // form-only fields (e.g. which ID proof), never sent
    if (/^(first|second|third|fourth)_tax_residency$/.test(fl.name)) {
      const nested: Record<string, string> = {}
      const raw = values[fl.name]
      if (typeof raw === 'string' && raw.trim()) {
        try { Object.assign(nested, JSON.parse(raw)) } catch { throw new Error(`${fl.name}: not valid JSON`) }
      }
      for (const key of ['country', 'taxid_type', 'taxid_number']) {
        const value = values[`${fl.name}.${key}`]
        if (typeof value === 'string' && value.trim()) nested[key] = value.trim()
      }
      if (Object.keys(nested).length) body[fl.name] = nested
      continue
    }
    if (fl.name === 'folio_defaults') {
      const nested: Record<string, unknown> = {}
      for (const sf of FOLIO_FIELDS) {
        if (FOLIO_HIDDEN.test(sf.name)) continue // one nominee for now
        const value = values[`${fl.name}.${sf.name}`]
        if (typeof value === 'string' && value.trim()) nested[sf.name] = NUMERIC.test(sf.type) ? Number(value) : value.trim()
      }
      if (Object.keys(nested).length) body[fl.name] = nested
      continue
    }
    if (SUBFIELDS[fl.name]) {
      const nested: Record<string, string> = {}
      for (const { key } of SUBFIELDS[fl.name]) {
        const value = values[`${fl.name}.${key}`]
        if (typeof value === 'string' && value.trim()) nested[key] = value.trim()
      }
      if (Object.keys(nested).length) body[fl.name] = nested
      continue
    }
    const raw = values[fl.name]
    if (raw === undefined || raw === '' || raw instanceof File) continue
    const v = raw.trim()
    if (NUMERIC.test(fl.type)) body[fl.name] = Number(v)
    else if (/^bool/i.test(fl.type)) body[fl.name] = v === 'true'
    else if (isList(fl) && !v.startsWith('[')) body[fl.name] = toList(v)
    else if (JSONISH.test(fl.type)) {
      let parsed: unknown
      try { parsed = JSON.parse(v) } catch { throw new Error(`${fl.name}: not valid JSON`) }
      body[fl.name] = isList(fl) && !Array.isArray(parsed) ? [parsed] : parsed
    }
    else if (fl.type === 'string[]') body[fl.name] = v.split(',').map((s) => s.trim()).filter(Boolean)
    else body[fl.name] = v
  }
  return body
}

/**
 * One input per documented field. Required and already-filled fields show first; the rest sit behind
 * "Show more fields". Help text from the docs is in the ⓘ tooltip.
 */
/** Pick several of a list field's choices (e.g. a report's states). The value is the picks, comma-separated. */
function MultiPick({ id, options, value, onChange }: { id: string; options: string[]; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const picked = value.split(',').map((x) => x.trim()).filter(Boolean)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close) }
  }, [open])
  const toggle = (o: string) => onChange(options.filter((x) => (x === o ? !picked.includes(o) : picked.includes(x))).join(', '))
  return (
    <div className="fpc-multi" ref={box}>
      <button id={id} type="button" className="input fpc-multi-btn" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={picked.length ? '' : 'dim'}>{picked.length ? picked.join(', ') : 'All'}</span>
        <span className="fpc-multi-caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="fpc-multi-menu" role="listbox" aria-multiselectable="true">
          {options.map((o) => (
            <label key={o} className="fpc-multi-opt">
              <input type="checkbox" checked={picked.includes(o)} onChange={() => toggle(o)} />{o}
            </label>
          ))}
          {picked.length > 0 && <button type="button" className="fpc-multi-clear" onClick={() => onChange('')}>Clear</button>}
        </div>
      )}
    </div>
  )
}

export function FieldForm({ fields, values, onChange, refs, expandAll, errors = {}, placeholders = {}, hints = {}, sliders = {}, onSlide }: {
  fields: FpField[]; values: Values; onChange: (name: string, v: string | File | undefined) => void; refs: RefOptions; expandAll?: boolean
  errors?: FieldErrors
  /** Text inside an empty input, e.g. Amount → "Min ₹5,000". */
  placeholders?: Record<string, string>
  /** A line under the input when it has no error, e.g. the fund's name under its ISIN. */
  hints?: Record<string, string>
  /** A slider under the input (Amount on purchases and SIPs). The input is read-only unless `editable`. */
  sliders?: Record<string, AmountSlider & { editable: boolean }>
  /** Called when a slider moves (the value is also sent through onChange). */
  onSlide?: (name: string, value: number) => void
}) {
  const [showAll, setShowAll] = useState(expandAll ?? false)
  // Fields stay on screen once shown, even if you clear them while typing.
  const [seen] = useState(() => new Set<string>())
  if (!fields.length) return <p className="dim small">This call takes no parameters.</p>
  const filled = (f: FpField) => values[f.name] !== undefined && values[f.name] !== ''
  const hasError = (f: FpField) => Object.keys(errors).some((k) => k === f.name || k.startsWith(`${f.name}.`))
  for (const f of fields) if (filled(f) || hasError(f)) seen.add(f.name)
  const primary = fields.filter((f) => isRequired(f) || f.required === 'c' || seen.has(f.name))
  const visible = showAll || primary.length === 0 ? fields : primary
  const hidden = fields.length - visible.length

  return (
    <>
      <div className="fpc-fields">
        {visible.map((fl) => {
          const id = `f-${fl.name}`
          const ref = REFS[fl.name]
          const options = ref ? refs[ref.resource] ?? [] : []
          const val = values[fl.name]
          const str = typeof val === 'string' ? val : ''
          const taxResidency = /^(first|second|third|fourth)_tax_residency$/.test(fl.name)
          let savedTaxResidency: Record<string, string> = {}
          if (taxResidency && str) {
            try { savedTaxResidency = JSON.parse(str) as Record<string, string> } catch { /* Keep saved values empty until corrected. */ }
          }
          const taxValue = (key: string) => typeof values[`${fl.name}.${key}`] === 'string'
            ? values[`${fl.name}.${key}`] as string
            : savedTaxResidency[key] ?? ''
          const tip = [`API field: ${fl.name}`, fl.type, fl.required === 'c' ? 'conditional' : '', fl.help].filter(Boolean).join(' · ')
          const err = errors[fl.name]
          const subErr = (key: string) => errors[`${fl.name}.${key}`]
          const date = isDateField(fl) && fl.type !== 'file' && !fl.enum?.length
          return (
            <div key={fl.name} className={`fpc-field${(JSONISH.test(fl.type) && !isList(fl)) || taxResidency || SUBFIELDS[fl.name] ? ' wide' : ''}${err ? ' has-error' : ''}`}>
              <label htmlFor={id}>
                {labelFor(fl.name)}{isRequired(fl) && <span className="fpc-star">*</span>}
                <span className="fpc-tip" title={tip} aria-label={tip}>ⓘ</span>
              </label>
              {fl.type === 'file' ? (
                <input id={id} className="input" type="file" onChange={(e) => onChange(fl.name, e.target.files?.[0])} />
              ) : COUNTRY_FIELDS.has(fl.name) ? (
                <select id={id} className="input" value={str.toUpperCase()} onChange={(e) => onChange(fl.name, e.target.value)}>
                  <option value="">Select</option>
                  {countries().map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
                </select>
              ) : fl.enum?.length && fl.type.endsWith('[]') ? (
                <MultiPick id={id} options={fl.enum} value={str} onChange={(v) => onChange(fl.name, v)} />
              ) : fl.enum?.length ? (
                <select id={id} className="input" value={str} onChange={(e) => onChange(fl.name, e.target.value)}>
                  <option value="">Select</option>
                  {fl.enum.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : /^bool/i.test(fl.type) ? (
                <select id={id} className="input" value={str} onChange={(e) => {
                  onChange(fl.name, e.target.value)
                  // "India as tax residence" = true means India with the PAN as the ID (FinPrim docs): fill Tax residency 1
                  // with those values. They stay editable.
                  if (fl.name === 'use_default_tax_residences' && e.target.value === 'true') {
                    const pan = typeof values.pan === 'string' ? values.pan.trim().toUpperCase() : ''
                    onChange('first_tax_residency.country', 'IN')
                    onChange('first_tax_residency.taxid_type', 'pan')
                    if (pan) onChange('first_tax_residency.taxid_number', pan)
                  }
                }}>
                  <option value="">Select</option><option value="true">true</option><option value="false">false</option>
                </select>
              ) : fl.name === 'folio_defaults' ? (
                <div className="fpc-folio">
                  {FOLIO_GROUPS.map(([title, re]) => (
                    <fieldset key={title} className="fpc-folio-group">
                      <legend>{title}</legend>
                      <div className="fpc-fields">
                        {FOLIO_FIELDS.filter((sf) => re.test(sf.name) && folioShows(sf.name, values, refs)).map((sf) => {
                          const k = `${fl.name}.${sf.name}`
                          const v = typeof values[k] === 'string' ? values[k] as string : ''
                          const refKey = FOLIO_REFS[sf.name]
                          // Only the account's investor's own records (primary_investor on Create, the loaded account's on Modify).
                          const profile = folioProfile(values)
                          // The box shows the id that is sent; the record's data is in the card below it.
                          const saved = refKey ? (refs[refKey] ?? []).filter((o) => profile && o.profile === profile)
                            .map((o) => ({ id: o.id ?? o.value, label: o.id ?? o.value })) : []
                          // Proof types: only those the chosen nominee (or its guardian) has a number for.
                          const nominee = /identity_proof_type$/.test(sf.name) ? chosenNominee(values, refs) : null
                          const proofOptions = nominee ? proofTypes(nominee) : sf.enum ?? []
                          const fixed = sf.name === 'nominee1_allocation_percentage' // one nominee: always 100
                          const sfTip = [`API field: folio_defaults.${sf.name}`, sf.help].filter(Boolean).join(' · ')
                          return (
                            <div key={k} className={`fpc-field${errors[k] ? ' has-error' : ''}`}>
                              <label htmlFor={`${id}-${sf.name}`}>
                                {FOLIO_LABELS[sf.name] ?? labelFor(sf.name)}
                                <span className="fpc-tip" title={sfTip} aria-label={sfTip}>ⓘ</span>
                              </label>
                              {refKey || sf.enum?.length ? (
                                <select id={`${id}-${sf.name}`} className={`input${refKey ? ' fpc-id' : ''}`} value={v} onChange={(e) => {
                                  onChange(k, e.target.value)
                                  if (sf.name === 'nominee1') for (const [pk, pv] of Object.entries(onNomineePicked(e.target.value, refs))) onChange(pk, pv)
                                }}>
                                  <option value="">{refKey && !profile ? 'Pick the primary investor first' : 'Not set'}</option>
                                  {/* Keep the current id even if it isn't saved in our DB, so loading never blanks it. */}
                                  {refKey && v && !saved.some((o) => o.id === v) && <option value={v}>{v}</option>}
                                  {refKey ? saved.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)
                                    : proofOptions.map((o) => <option key={o} value={o}>{o}</option>)}
                                </select>
                              ) : (
                                <input id={`${id}-${sf.name}`} className="input" value={fixed ? '100' : v} readOnly={fixed}
                                  title={fixed ? 'One nominee for now, so the allocation is 100%' : undefined}
                                  inputMode={NUMERIC.test(sf.type) ? 'decimal' : undefined}
                                  placeholder={NUMERIC.test(sf.type) ? 'e.g. 100' : undefined} onChange={(e) => onChange(k, e.target.value)} />
                              )}
                              {errors[k] ? <span className="fpc-err" role="alert">{errors[k]}</span> : <span className="fpc-hint-text mono">{sf.name}</span>}
                              {/* The chosen record's data, to check the id is the right one. */}
                              {refKey && v && (() => {
                                const row = (refs[refKey] ?? []).find((o) => (o.id ?? o.value) === v)?.row
                                const lines = row ? folioDetails(refKey, row) : []
                                return (
                                  <div className="fpc-folio-detail">
                                    {row ? lines.map((l, i) => <div key={i}>{l}</div>) : <div className="dim">Not saved in our DB. Fetch it on its own page to see the details.</div>}
                                  </div>
                                )
                              })()}
                            </div>
                          )
                        })}
                      </div>
                    </fieldset>
                  ))}
                </div>
              ) : SUBFIELDS[fl.name] ? (
                <div className="fpc-fields">
                  {SUBFIELDS[fl.name].map((sf) => {
                    const k = `${fl.name}.${sf.key}`
                    const v = values[k]
                    return (
                      <div key={k} className={`fpc-field${errors[k] ? ' has-error' : ''}`}>
                        <label htmlFor={`${id}-${sf.key}`}>{sf.label}{sf.required && <span className="fpc-star">*</span>}</label>
                        <input id={`${id}-${sf.key}`} className="input" value={typeof v === 'string' ? v : ''}
                          placeholder={sf.key === 'isd' ? '91' : sf.key === 'country' ? 'IN' : undefined} onChange={(e) => onChange(k, e.target.value)} />
                        {errors[k] && <span className="fpc-err">{errors[k]}</span>}
                      </div>
                    )
                  })}
                </div>
              ) : taxResidency ? (
                <div className="fpc-fields">
                  <div className={`fpc-field${subErr('country') ? ' has-error' : ''}`}>
                    <label htmlFor={`${id}-country`}>Country<span className="fpc-star">*</span></label>
                    {/* "India as tax residence" = true: the first tax residency is India, so its country can't be changed. */}
                    <select id={`${id}-country`} className="input" value={taxValue('country').toUpperCase()}
                      disabled={fl.name === 'first_tax_residency' && values.use_default_tax_residences === 'true'} onChange={(e) => {
                      const country = e.target.value
                      onChange(`${fl.name}.country`, country)
                      // An ID type allowed for the old country may not be allowed for the new one.
                      if (taxValue('taxid_type') && !taxIdTypes(country).includes(taxValue('taxid_type'))) onChange(`${fl.name}.taxid_type`, '')
                    }}>
                      <option value="">Select</option>
                      {countries().map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
                    </select>
                    {subErr('country') && <span className="fpc-err">{subErr('country')}</span>}
                  </div>
                  <div className={`fpc-field${subErr('taxid_type') ? ' has-error' : ''}`}>
                    <label htmlFor={`${id}-taxid-type`}>Tax ID type<span className="fpc-star">*</span></label>
                    <select id={`${id}-taxid-type`} className="input" value={taxValue('taxid_type')} disabled={!taxValue('country')} onChange={(e) => {
                      const type = e.target.value
                      onChange(`${fl.name}.taxid_type`, type)
                      // PAN as the tax ID: the number is the PAN already on the form.
                      const pan = typeof values.pan === 'string' ? values.pan.trim() : ''
                      if (type === 'pan' && pan && !taxValue('taxid_number')) onChange(`${fl.name}.taxid_number`, pan.toUpperCase())
                    }}>
                      <option value="">{taxValue('country') ? 'Select' : 'Pick the country first'}</option>
                      {taxIdTypes(taxValue('country')).map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                    {subErr('taxid_type') && <span className="fpc-err">{subErr('taxid_type')}</span>}
                  </div>
                  <div className={`fpc-field${subErr('taxid_number') ? ' has-error' : ''}`}>
                    <label htmlFor={`${id}-taxid-number`}>Tax ID number<span className="fpc-star">*</span></label>
                    <input id={`${id}-taxid-number`} className="input" value={taxValue('taxid_number')} onChange={(e) => onChange(`${fl.name}.taxid_number`, e.target.value)} />
                    {subErr('taxid_number') && <span className="fpc-err">{subErr('taxid_number')}</span>}
                  </div>
                </div>
              ) : date ? (
                <input id={id} className="input" type="date" value={/^\d{4}-\d{2}-\d{2}$/.test(str) ? str : toIsoDate(str) ?? ''}
                  aria-invalid={Boolean(err)} onChange={(e) => onChange(fl.name, e.target.value)} />
              ) : isList(fl) ? (
                <input id={id} className="input" value={str} placeholder={placeholders[fl.name] ?? 'e.g. 3 or 3, 4'} aria-invalid={Boolean(err)} onChange={(e) => onChange(fl.name, e.target.value)} />
              ) : JSONISH.test(fl.type) ? (
                <textarea id={id} className="input mono" rows={2} value={str} placeholder={fl.type.startsWith('array') ? '[ … ]' : '{ … }'}
                  onChange={(e) => onChange(fl.name, e.target.value)} />
              ) : (
                <>
                  <input id={id} className="input" value={str} list={options.length ? `${id}-list` : undefined}
                    readOnly={sliders[fl.name] ? !sliders[fl.name].editable : undefined}
                    title={sliders[fl.name] && !sliders[fl.name].editable ? `Use the slider, or slide to ${rupees(sliders[fl.name].max)} to type a larger amount` : undefined}
                    placeholder={placeholders[fl.name] ?? (options.length ? 'Pick a saved one or type' : undefined)} aria-invalid={Boolean(err)}
                    inputMode={NUMERIC.test(fl.type) ? 'decimal' : undefined} onChange={(e) => onChange(fl.name, e.target.value)} />
                  {options.length > 0 && <datalist id={`${id}-list`}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</datalist>}
                  {sliders[fl.name] && (() => {
                    const sl = sliders[fl.name]
                    const n = Number(str)
                    return (
                      <>
                        <input type="range" className="fpc-slider" aria-label={`${labelFor(fl.name)} slider`}
                          min={sl.min} max={sl.max} step={sl.step} value={Number.isFinite(n) && n > 0 ? Math.min(Math.max(n, sl.min), sl.max) : sl.min}
                          onChange={(e) => { onChange(fl.name, e.target.value); onSlide?.(fl.name, Number(e.target.value)) }} />
                        <div className="fpc-slider-scale"><span>{rupees(sl.min)}</span><span>steps of {rupees(sl.step)}</span><span>{rupees(sl.max)}</span></div>
                        <span className="fpc-hint-text">{sl.editable
                          ? `Type the amount in the box, in multiples of ${rupees(sl.typedMultiple)}.`
                          : `More than ${rupees(sl.max)}? Slide to the end, then type the amount in the box.`}</span>
                      </>
                    )
                  })()}
                </>
              )}
              {err ? <span className="fpc-err" role="alert">{err}</span>
                : hints[fl.name] ? <span className="fpc-hint-text">{hints[fl.name]}</span>
                : date ? <span className="fpc-hint-text">Format yyyy-mm-dd, e.g. 2005-11-19</span> : null}
            </div>
          )
        })}
      </div>
      {!expandAll && (hidden > 0 || showAll) && primary.length > 0 && primary.length < fields.length && (
        <button type="button" className="fpc-more" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Show fewer fields' : `Show ${hidden} more optional field${hidden === 1 ? '' : 's'}`}
        </button>
      )}
    </>
  )
}
