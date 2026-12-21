import type { FpField } from './sections.generated'

// Checks a form against the formats FinPrim expects, so mistakes show on the field before sending
// (FinPrim often answers only "JSON parse error" without saying which field).

type Values = Record<string, string | File | undefined>
export type FieldErrors = Record<string, string>

const NUMERIC = /^(integer|int|long|decimal|number|float|double|numeric)$/i
const JSONISH = /^(hash|array|object|json|array of .*)$/i
const TAX = /^(first|second|third|fourth)_tax_residency$/
const SUB: Record<string, [string, boolean][]> = {
  phone_number: [['isd', true], ['number', true]],
  consent: [['isd_code', false], ['mobile', false], ['email', false]],
  address: [['line1', true], ['line2', false], ['line3', false], ['city', false], ['state', false], ['postal_code', true], ['country', true]],
}
SUB.guardian_phone_number = SUB.phone_number
SUB.guardian_address = SUB.address

export const isDateField = (f: FpField) =>
  (/(^|_)date(_of_birth)?$|_date$|^valid_(from|to)$|_on$/.test(f.name)) || /yyyy-mm-dd/i.test(f.help ?? '')

/** "19/11/2005" or "19-11-2005" → "2005-11-19"; null if it isn't a day-month-year date. */
export function toIsoDate(v: string): string | null {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v.trim())
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null
}

function checkValue(f: FpField, v: string, values: Values): string | null {
  const name = f.name
  if (isDateField(f)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) {
      const iso = toIsoDate(v)
      return `Use yyyy-mm-dd${iso ? `, e.g. ${iso}` : ''}`
    }
    if (/date_of_birth/.test(name) && Date.parse(v) > Date.now()) return 'Date of birth can’t be in the future'
    return null
  }
  if (NUMERIC.test(f.type) && !Number.isFinite(Number(v))) return 'Must be a number'
  if (/^bool/i.test(f.type) && !['true', 'false'].includes(v)) return 'Must be true or false'
  if (f.enum?.length && f.type.endsWith('[]')) {
    const bad = v.split(',').map((x) => x.trim()).filter((x) => x && !f.enum!.includes(x))
    return bad.length ? `Not a choice: ${bad.join(', ')}` : null
  }
  if (f.enum?.length && !f.enum.includes(v)) return `Must be one of: ${f.enum.slice(0, 6).join(', ')}${f.enum.length > 6 ? '…' : ''}`
  if (/^array$/i.test(f.type) && !/^(mf_purchases|mf_purchase_plans)$/.test(name) && !v.startsWith('[')) {
    return /^[\w.-]+(\s*,\s*[\w.-]+)*$/.test(v) ? null : 'Comma-separated values, e.g. 3 or 3, 4'
  }
  if (JSONISH.test(f.type) && !TAX.test(name)) { try { JSON.parse(v) } catch { return 'Not valid JSON' } }
  if (/(^|_)pan(_number)?$/.test(name) && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v)) return 'PAN looks like ABCPE1234F (capital letters)'
  if (name === 'pan' && values.type === 'individual' && /^[A-Z]{5}/.test(v) && v[3] !== 'P') return 'For an individual the 4th letter of the PAN must be P'
  if (/(^|_)aadhaar_number$/.test(name) && !/^\d{4}$/.test(v)) return 'Only the last 4 digits of the Aadhaar number'
  if (/(^|_)email(_address)?$/.test(name) && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return 'Not a valid email address'
  if (/ifsc/.test(name) && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(v)) return 'IFSC looks like HDFC0001234 (capital letters)'
  if (name === 'postal_code' && (values.country ?? 'IN') === 'IN' && !/^\d{6}$/.test(v)) return 'Pincode must be 6 digits'
  if ((name === 'number' || name === 'mobile') && !/^[0-9-]{7,20}$/.test(v)) return 'Digits only (7–20)'
  if ((name === 'isd' || name === 'isd_code') && !/^\+?\d{1,3}$/.test(v)) return 'Country code like 91'
  if (name === 'account_number' && !/^\d{9,18}$/.test(v)) return 'Account number must be 9–18 digits'
  if (/(^|_)ip(_address)?$/.test(name) && !/^(\d{1,3}\.){3}\d{1,3}$/.test(v)) return 'IPv4 address like 127.0.0.1'
  if (/(^|_)name$/.test(name) && /[%[\].=&\\/_:;?()@*+#!$^"0-9]/.test(v)) return 'No special characters or numbers in names'
  return null
}

/** Field → message for everything that's missing or in the wrong format. */
export function validate(fields: FpField[], values: Values, only?: Set<string>): FieldErrors {
  const errors: FieldErrors = {}
  for (const f of fields) {
    if (only && !only.has(f.name)) continue
    if (TAX.test(f.name)) {
      const sub = ['country', 'taxid_type', 'taxid_number'].map((k) => [k, values[`${f.name}.${k}`]] as const)
      if (sub.some(([, v]) => typeof v === 'string' && v.trim())) {
        for (const [k, v] of sub) if (!(typeof v === 'string' && v.trim())) errors[`${f.name}.${k}`] = 'Required'
      }
      continue
    }
    if (SUB[f.name]) {
      const val = (k: string) => { const x = values[`${f.name}.${k}`]; return typeof x === 'string' ? x.trim() : '' }
      // A required hash left empty (e.g. a nominee's phone number): mark its required parts.
      if ((f.required === 'y' || f.required === 'm') && !SUB[f.name].some(([k]) => val(k))) {
        for (const [k, req] of SUB[f.name]) if (req) errors[`${f.name}.${k}`] = 'Required'
      }
      if (SUB[f.name].some(([k]) => val(k))) {
        for (const [k, req] of SUB[f.name]) if (req && !val(k)) errors[`${f.name}.${k}`] = 'Required'
        if (val('postal_code') && (val('country') || 'IN').toUpperCase() === 'IN' && !/^\d{6}$/.test(val('postal_code'))) errors[`${f.name}.postal_code`] = 'Pincode must be 6 digits'
        if (val('number') && !/^\d{7,15}$/.test(val('number'))) errors[`${f.name}.number`] = 'Digits only'
        if (val('isd') && !/^\+?\d{1,3}$/.test(val('isd'))) errors[`${f.name}.isd`] = 'Country code like 91'
        if (f.name === 'consent') {
          if (val('mobile') && !val('isd_code')) errors['consent.isd_code'] = 'Needed with the mobile number'
          if (val('mobile') && !/^\d{7,15}$/.test(val('mobile'))) errors['consent.mobile'] = 'Digits only'
          if (val('email') && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val('email'))) errors['consent.email'] = 'Not a valid email address'
        }
      }
      continue
    }
    const raw = values[f.name]
    const v = typeof raw === 'string' ? raw.trim() : raw
    if (v === undefined || v === '') {
      if (f.required === 'y' || f.required === 'm') errors[f.name] = 'Required'
      continue
    }
    if (typeof v !== 'string') continue
    const msg = checkValue(f, v, values)
    if (msg) errors[f.name] = msg
  }
  return errors
}

/** FinPrim's errors → our field names: `error.errors[{field,message}]`, or "<field> is already set and cannot be modified". */
export function fromFinprim(response: unknown): FieldErrors {
  const e = (response as { error?: { errors?: { field?: string; message?: string }[] | null; message?: string } } | null)?.error
  const out: FieldErrors = {}
  for (const x of e?.errors ?? []) if (x.field) out[x.field] = x.message ?? 'Rejected by FinPrim'
  const locked = /^([a-z0-9_]+) is already set and cannot be modified/i.exec(e?.message ?? '')
  if (locked) out[locked[1]] = 'FinPrim doesn’t allow changing this once it’s set'
  return out
}
