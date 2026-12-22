'use client'

import { useEffect, useRef, useState } from 'react'
import type { FpField } from '@/lib/fp/sections.generated'
import { labelFor } from '@/lib/fp/labels'
import { isDateField, toIsoDate, type FieldErrors } from '@/lib/fp/validate'

// The filter form on Admin → Reports (src/components/admin/ReportConsole.tsx): one input per documented field of the
// report's endpoint (src/lib/fp/sections.generated.ts), turned into the JSON body FinPrim expects by toBody.

export type Values = Record<string, string | undefined>

const NUMERIC = /^(integer|int|long|decimal|number|float|double|numeric)$/i
const JSONISH = /^(hash|array|object|json|array of .*)$/i
const isRequired = (f: FpField) => f.required === 'y' || f.required === 'm'
/** List fields like amc_order_ids: typed as "3" or "3, 4", sent as [3] / [3, 4]. Lists of objects still use JSON. */
const isList = (f: FpField) => /^array$/i.test(f.type)
const toList = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean).map((x) => (/^-?\d+(\.\d+)?$/.test(x) ? Number(x) : x))

/** Turns form strings into the JSON FinPrim expects (numbers, booleans, objects, string lists). Empty fields are left out. */
export function toBody(fields: FpField[], values: Values): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  for (const fl of fields) {
    const raw = values[fl.name]
    if (raw === undefined || raw === '') continue
    const v = raw.trim()
    if (NUMERIC.test(fl.type)) body[fl.name] = Number(v)
    else if (/^bool/i.test(fl.type)) body[fl.name] = v === 'true'
    else if (isList(fl) && !v.startsWith('[')) body[fl.name] = toList(v)
    else if (JSONISH.test(fl.type)) {
      let parsed: unknown
      try { parsed = JSON.parse(v) } catch { throw new Error(`${fl.name}: not valid JSON`) }
      body[fl.name] = isList(fl) && !Array.isArray(parsed) ? [parsed] : parsed
    }
    else if (fl.type === 'string[]') body[fl.name] = v.split(',').map((x) => x.trim()).filter(Boolean)
    else body[fl.name] = v
  }
  return body
}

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

/** One input per field; help text from FinPrim's docs is in the ⓘ tooltip. */
export function FieldForm({ fields, values, onChange, errors = {} }: {
  fields: FpField[]; values: Values; onChange: (name: string, v: string) => void; errors?: FieldErrors
}) {
  if (!fields.length) return <p className="dim small">This report takes no filters.</p>
  return (
    <div className="fpc-fields">
      {fields.map((fl) => {
        const id = `f-${fl.name}`
        const str = values[fl.name] ?? ''
        const tip = [`API field: ${fl.name}`, fl.type, fl.required === 'c' ? 'conditional' : '', fl.help].filter(Boolean).join(' · ')
        const err = errors[fl.name]
        const date = isDateField(fl) && !fl.enum?.length
        return (
          <div key={fl.name} className={`fpc-field${JSONISH.test(fl.type) && !isList(fl) ? ' wide' : ''}${err ? ' has-error' : ''}`}>
            <label htmlFor={id}>
              {labelFor(fl.name)}{isRequired(fl) && <span className="fpc-star">*</span>}
              <span className="fpc-tip" title={tip} aria-label={tip}>ⓘ</span>
            </label>
            {fl.enum?.length && fl.type.endsWith('[]') ? (
              <MultiPick id={id} options={fl.enum} value={str} onChange={(v) => onChange(fl.name, v)} />
            ) : fl.enum?.length ? (
              <select id={id} className="input" value={str} onChange={(e) => onChange(fl.name, e.target.value)}>
                <option value="">Select</option>
                {fl.enum.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : /^bool/i.test(fl.type) ? (
              <select id={id} className="input" value={str} onChange={(e) => onChange(fl.name, e.target.value)}>
                <option value="">Select</option><option value="true">true</option><option value="false">false</option>
              </select>
            ) : date ? (
              <input id={id} className="input" type="date" value={/^\d{4}-\d{2}-\d{2}$/.test(str) ? str : toIsoDate(str) ?? ''}
                aria-invalid={Boolean(err)} onChange={(e) => onChange(fl.name, e.target.value)} />
            ) : isList(fl) ? (
              <input id={id} className="input" value={str} placeholder="e.g. 3 or 3, 4" aria-invalid={Boolean(err)} onChange={(e) => onChange(fl.name, e.target.value)} />
            ) : JSONISH.test(fl.type) ? (
              <textarea id={id} className="input mono" rows={2} value={str} placeholder={fl.type.startsWith('array') ? '[ … ]' : '{ … }'}
                onChange={(e) => onChange(fl.name, e.target.value)} />
            ) : (
              <input id={id} className="input" value={str} aria-invalid={Boolean(err)}
                inputMode={NUMERIC.test(fl.type) ? 'decimal' : undefined} onChange={(e) => onChange(fl.name, e.target.value)} />
            )}
            {err ? <span className="fpc-err" role="alert">{err}</span>
              : date ? <span className="fpc-hint-text">Format yyyy-mm-dd, e.g. 2005-11-19</span> : null}
          </div>
        )
      })}
    </div>
  )
}
