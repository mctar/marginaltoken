import { useState } from 'react'
import { kimiBills, routes } from '../lib/kimi-weekly'

const defaults = { calls: '100000', input: '8000', output: '500' }
const fields = [
  ['calls', 'Documents per month'],
  ['input', 'Input tokens per document'],
  ['output', 'Output tokens per document'],
] as const
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format

export default function KimiWeeklyCalculator() {
  const [values, setValues] = useState(defaults)
  const bills = kimiBills(Number(values.calls), Number(values.input), Number(values.output))
  const max = bills.at(-1)?.total ?? 0
  return <section aria-labelledby="kimi-title" className="kimi-week">
    <p className="section-kicker">OpenRouter · Kimi K3 · 29 Dec 2026</p>
    <h2 id="kimi-title">Monthly document extraction costs</h2>
    <div className="kimi-fields">
      {fields.map(([key, label]) => <label key={key}>{label}
        <input type="number" min="1" step="1" value={values[key]}
          onChange={event => setValues({ ...values, [key]: event.currentTarget.value })} />
      </label>)}
    </div>
    <div aria-live="polite" aria-atomic="true">
      {bills.length ? <>
        {bills.map(bill => <div className="kimi-row" key={bill.tag}>
          <div><strong>{bill.name}</strong><strong>{usd(bill.total)}</strong></div>
          <div aria-hidden="true" className="kimi-bar">
            <span style={{ width: bill.read / max * 100 + '%' }} />
            <span style={{ width: bill.write / max * 100 + '%' }} />
          </div>
          <small>{usd(bill.read)} input + {usd(bill.write)} output</small>
        </div>)}
        <strong>Monthly spread {usd(max - bills[0].total)}</strong>
      </> : <p>Use positive whole numbers with at most 1,048,576 tokens per document, including up to 943,718 output tokens.</p>}
    </div>
    <button type="button" onClick={() => setValues(defaults)}>Reset</button>
    <p>One uncached request per document, without retries. All three routes list FP4. We did not test speed or accuracy.</p>
    <details>
      <summary>Rates per million input / output tokens</summary>
      {routes.map(r => <p key={r.tag}>{r.tag} · ${r.input} / ${r.output}</p>)}
    </details>
    <a href="/model/moonshotai/kimi-k3/#cfg-35314448eac2e5b7">Compare current Kimi K3 offers</a>
  </section>
}
