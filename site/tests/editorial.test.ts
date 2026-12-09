import test from 'node:test'
import assert from 'node:assert/strict'
import { frontPageStories, marketNoteCalculatorPath, marketNotes, type WeeklyReview } from '../src/lib/market-notes.ts'
import { feedItems } from '../scripts/feeds.mjs'

// Fixed dates keep time-dependent behavior independent of the newest edition.
const weekly: WeeklyReview = { ...marketNotes.find((note): note is WeeklyReview => note.kind === 'weekly')!,
  date: '2026-10-16', periodStart: '2026-10-12', periodEnd: '2026-10-18' }
const model = marketNotes.find((note) => note.kind !== 'weekly' && note.kind !== 'standalone')!

test('a current weekly edition leads ahead of daily notes without repeating a story', () => {
  const newer = { ...model, date: '2026-10-20', featureUntil: undefined }
  const { lead, recent } = frontPageStories([newer, weekly], new Date('2026-10-20T08:00:00Z'))
  assert.equal(lead?.slug, weekly.slug)
  assert.deepEqual(recent.map((note) => note.slug), [newer.slug])
})

test('old editions yield to recent reporting and future-dated notes do not lead', () => {
  const current = { ...model, date: '2026-11-02' }
  const future = { ...weekly, date: '2026-11-09', slug: 'future' }
  const { lead } = frontPageStories([future, current, weekly], new Date('2026-11-02T07:00:00Z'))
  assert.equal(lead?.slug, current.slug)
  assert.equal(frontPageStories([], new Date('2026-11-02')).lead, undefined)
})

test('weekly RSS items reach every covered canonical model with a stable edition identity', () => {
  const review = { ...weekly, modelKeys: ['lab/alias', 'lab/canonical', 'lab/other'] }
  const register = { models: { 'lab/canonical': { aliases: ['lab/alias'] } } }
  const [item] = feedItems([review], [], register)
  assert.deepEqual(item.keys, ['lab/canonical', 'lab/other'])
  const [completed] = feedItems([{ ...review, title: 'Completed week', periodEnd: '2026-10-18' }], [], register)
  assert.equal(item.guid, completed.guid)
  const [legacy] = feedItems([{ ...model, modelKey: 'lab/alias', comparisonModelKey: 'lab/other' }], [], register)
  assert.deepEqual(legacy.keys, ['lab/canonical', 'lab/other'])
})

test('standalone notes reach editorial RSS without inventing a ledger identity', () => {
  const note = marketNotes.find((note) => note.kind === 'standalone')!
  assert.ok(note)
  const [item] = feedItems([note], [], { models: {} })
  assert.equal(item.kind, 'note')
  assert.deepEqual(item.keys, [])
  assert.equal(item.link, `https://marginaltoken.com/notes/${note.slug}/`)
})

test('the Qwen4-Max note opens the direct plan and 0902 routed quote', () => {
  const note = marketNotes.find((note) => note.slug === 'qwen4-max-preview-token-plan')!
  assert.equal(note.kind, 'model')
  const url = new URL(marketNoteCalculatorPath(note), 'https://marginaltoken.com')
  assert.deepEqual(url.searchParams.getAll('model'), ['qwen/qwen4-max', 'qwen/qwen3.8-max-0902'])
  assert.deepEqual(JSON.parse(url.searchParams.get('assumptions')!), {
    'qwen/qwen4-max': { quote: 'lab:standard' },
    'qwen/qwen3.8-max-0902': { quote: 'tape' },
  })
})

test('weekly release dates stay inside the stated window and links have explicit destinations', () => {
  for (const review of marketNotes.filter((note): note is WeeklyReview => note.kind === 'weekly')) {
    assert.ok(review.periodStart <= review.periodEnd)
    assert.ok(review.periodEnd <= review.cutoff.slice(0, 10))
    for (const entry of review.releases) {
      assert.ok(entry.date >= review.periodStart && entry.date <= review.periodEnd, entry.name)
      assert.ok(entry.links.some((link) => link.href.startsWith('https://')), entry.name)
    }
    for (const item of [...review.releases, ...review.updates, ...review.watching, ...review.takeaways]) {
      for (const link of item.links) assert.match(link.href, /^(https:\/\/|\/(?!\/))/)
    }
  }
})

test('Ergo’s worked example opens both sides of the same monthly workload', () => {
  const note = marketNotes.find(n => n.slug === 'amazon-ergo-bedrock-rent-vs-run')!
  assert.equal(note.kind, 'model')
  const url = new URL(marketNoteCalculatorPath(note), 'https://marginaltoken.com')
  const p = url.searchParams
  assert.equal(url.pathname, '/infrastructure/')
  assert.equal(p.get('mode'), 'custom')
  assert.equal(p.get('model'), 'amazon/ergo-1.0')
  assert.equal(p.get('quote'), 'lab:standard')
  const input = Number(p.get('input')), output = Number(p.get('output'))
  assert.equal(input, 100_000 * 8_000 / 1e6)
  assert.equal(output, 100_000 * 2_000 / 1e6)
  assert.equal(input + output * 3, 1400)
  assert.equal(input * 1.1 + output * 3.3, 1540)
  assert.equal(Number(p.get('gpu')) * Number(p.get('count')) * 730, 17520)
  assert.equal(Number(p.get('weightsGB')), 626)
})

test('a featured pair keeps its order for one day without reordering the archive', () => {
  const today = { ...model, slug: 'today', date: '2026-12-09', featureUntil: '2026-12-10' }
  const first = { ...today, slug: 'first', date: '2026-12-08', featureUntil: '2026-12-09', featurePriority: 2 }
  const second = { ...first, slug: 'second', featurePriority: 1 }
  const notes = [today, second, first]
  const { lead, recent } = frontPageStories(notes, new Date('2026-12-09'))
  assert.equal(lead, first)
  assert.deepEqual(recent, [second, today])
  assert.equal(frontPageStories(notes, new Date('2026-12-10')).lead, today)
  assert.deepEqual(notes, [today, second, first])
})
