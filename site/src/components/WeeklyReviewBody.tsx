import KimiWeeklyCalculator from './KimiWeeklyCalculator'
import { useState } from 'react'
import { shortDate } from '../lib/format'
import type { EditorialLink, WeeklyReview } from '../lib/market-notes'

export function EditorialLinks({ links }: { links: EditorialLink[] }) {
  return <div className="editorial-links">{links.map((link) => <a key={link.href} href={link.href}>{link.label} <span aria-hidden="true">↗</span></a>)}</div>
}

function HydraSearchCost() {
  const [searches, setSearches] = useState(1000)
  const searchCost = searches * 0.0025
  const total = 2 + searchCost
  const count = searches.toLocaleString('en-US')
  const parts = [
    { label: 'Input', cost: 1.5, color: '#095a60' },
    { label: 'Output', cost: 0.5, color: '#0d7680' },
    { label: 'Search', cost: searchCost, color: 'var(--claret)' },
  ]
  return <div className="hydra-cost">
    <p className="section-kicker">Hydra 1 Flash · Cost example</p>
    <h3>Where the ${total.toFixed(2)} goes</h3>
    <div className="hydra-bar" aria-hidden="true">
      {parts.map(part => <span key={part.label} style={{ flexGrow: part.cost, background: part.color }} />)}
    </div>
    <div className="hydra-key">{parts.map(part => <span key={part.label}>
      <i aria-hidden="true" style={{ background: part.color }} />{part.label} <strong>${part.cost.toFixed(2)}</strong>
    </span>)}</div>
    <label htmlFor="hydra-searches">Standard web searches <strong>{count}</strong></label>
    <input id="hydra-searches" type="range" min={0} max={3000} step={20} value={searches}
      onChange={event => setSearches(event.currentTarget.valueAsNumber)} />
    <div className="hydra-result">
      <output htmlFor="hydra-searches" aria-live="polite">
        Search costs ${searchCost.toFixed(2)}, {Math.round(searchCost / total * 100)}% of the ${total.toFixed(2)} bill.
      </output>
      <button type="button" onClick={() => setSearches(1000)}>Reset</button>
    </div>
    <p>Each search costs $0.0025. This example holds token counts fixed. In practice, more results can add input tokens. Other tools are excluded.</p>
  </div>
}

export default function WeeklyReviewBody({ note }: { note: WeeklyReview }) {
  const cutoff = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
    timeZone: 'Europe/Zurich', timeZoneName: 'short',
  }).format(new Date(note.cutoff))
  return <>
    <p className="weekly-cutoff"><strong>{note.editionStatus === 'week-so-far' ? 'Week so far' : 'Completed week'}</strong> · Checked through {cutoff}.</p>
    <div className="market-note-body">{note.paragraphs.map((p) => <p key={p}>{p}</p>)}</div>
    {note.slug === 'ai-model-releases-2026-12-21' && <KimiWeeklyCalculator />}
    {note.chart && <figure>
      {note.chart.src === '/charts/kimi-k3-host-cost.svg' ? (
        <a href={note.chart.src}>
          <img src={note.chart.src} alt={note.chart.alt} width={860} height={424} className="h-auto max-w-full" />
        </a>
      ) : (
        <img src={note.chart.src} alt={note.chart.alt} width={820} height={280} className="h-auto max-w-full" />
      )}
      <figcaption><EditorialLinks links={note.chart.links} /></figcaption>
    </figure>}
    <section className="weekly-section" aria-labelledby="weekly-releases">
      <h2 id="weekly-releases">Available this week</h2>
      <div className="weekly-table-wrap" role="region" aria-label="Model release register" tabIndex={0}>
        <table className="weekly-table">
          <caption>USD per million input / output tokens unless stated otherwise. Quotes checked at the edition cutoff.</caption>
          <thead><tr><th scope="col">Model / date</th><th scope="col">Access &amp; terms</th><th scope="col">Why it matters</th></tr></thead>
          <tbody>{note.releases.map((entry) => <tr key={entry.name}>
            <th scope="row"><strong>{entry.name}</strong><time dateTime={entry.date}>{shortDate(entry.date)}</time></th>
            <td><span className="weekly-access">{entry.access}</span><p>{entry.terms}</p></td>
            <td><p>{entry.implication}</p><EditorialLinks links={entry.links} /></td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>
    <section className="weekly-section" aria-labelledby="weekly-takeaways">
      <p className="section-kicker">The practical reading</p>
      <h2 id="weekly-takeaways">What to revisit</h2>
      <ol className="weekly-takeaways">{note.takeaways.map((item) => <li key={item.title}>
        <h3>{item.title}</h3><p>{item.text}</p><EditorialLinks links={item.links} />
      </li>)}</ol>
      {note.slug === 'ai-model-releases-2026-12-14' && <>
        <HydraSearchCost />
        <a className="text-sm underline" href="/charts/hydra-search-cost.svg">View the chart for 1,000 searches</a>
      </>}
    </section>
    {[
      { id: 'weekly-updates', title: 'Changes to existing models', entries: note.updates },
      { id: 'weekly-watching', title: 'Announced or awaiting wider access', entries: note.watching },
    ].map((section) => section.entries.length > 0 && <section className="weekly-section" aria-labelledby={section.id} key={section.id}>
      <h2 id={section.id}>{section.title}</h2>
      <div className="weekly-briefs">{section.entries.map((item) => <article key={item.title}>
        <h3>{item.title}</h3><p>{item.text}</p><EditorialLinks links={item.links} />
      </article>)}</div>
    </section>)}
    <p className="weekly-coverage">{note.coverage}</p>
  </>
}
