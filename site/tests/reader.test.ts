import assert from 'node:assert/strict'
import test from 'node:test'
import { examples, isMeteredExample, meteredTotal, readQuantity } from '../src/lib/worked-examples.ts'
import { findProfiles, profiles, tasks } from '../src/lib/field-guide.ts'
import { marketNotes, frontPageStories } from '../src/lib/market-notes.ts'

test('each reader task leads to a sourced model even without hosted price data', () => {
  for (const task of tasks) assert.ok(findProfiles(task.id, '').length, task.label)
  for (const p of profiles) {
    assert.ok(p.source.startsWith('https://'))
    if (p.note)
      assert.ok(
        marketNotes.some((n) => n.slug === p.note),
        p.note,
      )
  }
  for (const [label, id, example] of [
    ['Coding', 'coding', 'flint'],
    ['Agentic automation', 'agentic-automation', 'deepseek-v41-flash'],
  ]) {
    assert.ok(findProfiles(id, '').some((p) => p.id === example && p.note))
    assert.ok(findProfiles('', label).some((p) => p.id === example))
  }
  assert.equal(findProfiles('diarization', 'gated')[0]?.id, 'community-1')
  assert.equal(findProfiles('speech', 'not-a-model').length, 0)
})

test('Opus 5.6 prices rulebook writes, hits, documents and output separately', () => {
  const example = examples['claude-opus-56']
  assert.ok(isMeteredExample('claude-opus-56'))
  const values = example.meters.map((meter) => String(meter.quantity))
  assert.equal(meteredTotal(example.meters, values), 20.8)
  assert.equal(meteredTotal(example.meters, ['0', '0', '11000000', '500000']), 54)
  assert.equal(meteredTotal(example.meters, ['1000000', '9000000', '1000000', '0']), 10.8)
  assert.ok(marketNotes.some((n) => example.source === '/notes/' + n.slug + '/'))
})

test('Helium PDF pricing keeps the extracted text layer optional', () => {
  const example = examples['gemini-helium']
  const values = example.meters.map((meter) => String(meter.quantity))
  assert.equal(meteredTotal(example.meters, values), 25.5)
  values[1] = '0'
  assert.equal(meteredTotal(example.meters, values), 22.5)
  assert.ok(marketNotes.some((n) => example.source === '/notes/' + n.slug + '/'))
  for (const key of ['gemini-helium', 'nano-banana-3', 'nano-banana-3-batch']) {
    assert.ok(isMeteredExample(key))
  }
})

test('voice and image tariffs use the documented meters with no rounding before summation', () => {
  assert.equal(meteredTotal(examples.voice.meters, ['600', '300']), 0.6)
  assert.equal(meteredTotal(examples.voice.meters, ['1', '0']), 0.05 / 60)
  assert.equal(meteredTotal(examples.voice.meters, ['0', '0']), 0)
  assert.ok(
    Math.abs(meteredTotal(examples.images.meters, ['100', '4000', '8000'])! - 0.03663) < 1e-12,
  )
  for (const invalid of ['', '  ', '-1', '4.5', 'NaN', 'Infinity'])
    assert.equal(readQuantity(invalid), null)
  assert.equal(meteredTotal(examples.voice.meters, ['3']), null)
})

test('editorial selection expires and future stories cannot lead', () => {
  const note = { ...marketNotes.find((n) => n.featureUntil)!, date: '2026-11-24', featureUntil: '2026-11-25' }
  const weekly = { ...marketNotes.find((n) => n.kind === 'weekly')!, date: '2026-11-23', periodEnd: '2026-11-22' }
  assert.equal(
    frontPageStories([weekly, note], new Date(note.date + 'T12:00:00Z')).lead?.slug,
    note.slug,
  )
  assert.equal(
    frontPageStories([weekly, note], new Date('2026-11-23T12:00:00Z')).lead?.slug,
    weekly.slug,
  )
  assert.equal(frontPageStories([weekly, note], new Date('2026-11-26T12:00:00Z')).lead?.slug, weekly.slug)
})
