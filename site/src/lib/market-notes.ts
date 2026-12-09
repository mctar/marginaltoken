import { infrastructurePath, type InfrastructureAssumptions } from './infrastructure.ts'
import reviewedNotes from '../content/market-notes.json' with { type: 'json' }

export type EditorialLink = { label: string; href: string }

type NoteBase = {
  slug: string
  frontHeadline?: string
  frontSummary?: string
  sameDayPriority?: number
  featureUntil?: string
  featurePriority?: number
  date: string
  checked: string
  author: string
  title: string
  summary: string
  paragraphs: string[]
  sources: EditorialLink[]
}

export type ModelNote = NoteBase & {
  kind?: 'model'
  modelKey: string
  comparisonModelKey?: string
  comparisonQuote?: string
  calculatorKind?: 'infrastructure'
  calculatorScenario?: InfrastructureAssumptions
  calculatorQuote: string
  calculatorTitle: string
  calculatorGuidance: string
}

// Specialist models may merit coverage before they have a comparable ledger row.
export type StandaloneNote = NoteBase & {
  kind: 'standalone'
}

export type WeeklyEntry = {
  name: string
  date: string
  access: string
  terms: string
  implication: string
  links: EditorialLink[]
}

export type WeeklyReview = NoteBase & {
  kind: 'weekly'
  chart?: { src: string; alt: string; links: EditorialLink[] }
  periodStart: string
  periodEnd: string
  cutoff: string
  editionStatus: 'week-so-far' | 'complete'
  modelKeys: string[]
  releases: WeeklyEntry[]
  updates: Array<{ title: string; text: string; links: EditorialLink[] }>
  watching: Array<{ title: string; text: string; links: EditorialLink[] }>
  takeaways: Array<{ title: string; text: string; links: EditorialLink[] }>
  coverage: string
}

export type MarketNote = ModelNote | StandaloneNote | WeeklyReview

// Reviewed editorial content has its own dates and survives price-feed revisions.
export const marketNotes: readonly MarketNote[] = (reviewedNotes as MarketNote[]).slice().sort(
  (a, b) => b.date.localeCompare(a.date) || Number(b.kind === 'weekly') - Number(a.kind === 'weekly') || (b.sameDayPriority ?? 0) - (a.sameDayPriority ?? 0) || a.slug.localeCompare(b.slug),
)

export function noteKindLabel(note: MarketNote): string {
  return note.kind === 'weekly' ? 'Weekly review' : 'Market note'
}

// A weekly edition leads for two weeks, then yields to fresher reporting.
export function frontPageStories(notes: readonly MarketNote[], now = new Date()) {
  const published = notes.filter((note) => note.date <= now.toISOString().slice(0, 10))
  const weekly = published.find((note) => note.kind === 'weekly'
    && now.getTime() - Date.parse(`${note.periodEnd}T23:59:59Z`) <= 14 * 86_400_000)
  const today = now.toISOString().slice(0, 10)
  // Temporary homepage placement leaves the archive and RSS in publication order.
  const priority = (note: MarketNote) => note.featureUntil && note.featureUntil >= today ? note.featurePriority ?? 0 : 0
  const ordered = published.sort((a, b) => priority(b) - priority(a))
  const featured = ordered.find(note => note.featureUntil && note.featureUntil >= today)
  const lead = featured ?? weekly ?? published[0]
  return { lead, recent: ordered.filter((note) => note.slug !== lead?.slug).slice(0, 2) }
}

export function marketNotePath(note: Pick<MarketNote, 'slug'>): string {
  return `/notes/${encodeURIComponent(note.slug)}/`
}

export function marketNoteCalculatorPath(note: Pick<ModelNote, 'modelKey' | 'comparisonModelKey' | 'comparisonQuote' | 'calculatorQuote' | 'calculatorKind' | 'calculatorScenario'>): string {
  if (note.calculatorKind === 'infrastructure') {
    if (note.calculatorScenario) {
      const path = infrastructurePath(note.modelKey, 'tape', note.calculatorScenario)
      const options = new URLSearchParams({ mode: 'custom', runtime: 'custom', quote: note.calculatorQuote })
      return `${path}&${options}`
    }
    return `/infrastructure/?${new URLSearchParams({ mode: 'custom', model: note.modelKey, quote: note.calculatorQuote })}`
  }
  const params = new URLSearchParams()
  params.append('model', note.modelKey)
  if (note.comparisonModelKey) params.append('model', note.comparisonModelKey)
  params.set('assumptions', JSON.stringify({
    [note.modelKey]: { quote: note.calculatorQuote },
    ...(note.comparisonModelKey ? { [note.comparisonModelKey]: { quote: note.comparisonQuote ?? 'lab:standard' } } : {}),
  }))
  return `/compare/?${params.toString()}`
}
