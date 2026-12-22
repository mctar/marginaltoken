import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SHORTLIST_COLUMNS,
  SHORTLIST_SLOT_COUNT,
  logPricePosition,
  selectShortlist,
} from '../src/lib/shortlist.ts'
import type { PriceModel } from '../src/lib/types.ts'

function model(key: string): PriceModel {
  return {
    key,
    display: key,
    provider: key.split('/')[0],
    input_mtok: 1,
    output_mtok: 10,
    context: 128_000,
    source: 'firstparty',
    releaseStage: 'stable',
  }
}

test('keeps the enterprise shelf bounded at fifteen unique slots', () => {
  const slots = SHORTLIST_COLUMNS.flatMap((column) => column.slots)
  assert.equal(SHORTLIST_SLOT_COUNT, 15)
  assert.equal(new Set(slots.map((slot) => slot.id)).size, 15)
  assert.equal(SHORTLIST_COLUMNS.length, 4)
})

test('selects the first available reviewed successor and falls back safely', () => {
  const columns = selectShortlist([
    model('anthropic/claude-fable-5'),
    model('anthropic/claude-fable-5.1'),
    model('anthropic/claude-opus-5'),
    model('anthropic/claude-opus-5.5'),
    model('anthropic/claude-haiku-4.5'),
    model('anthropic/claude-haiku-5.5'),
    model('openai/gpt-5.6-sol'),
    model('openai/gpt-6.1-sol'),
    model('openai/gpt-6-astra'),
    model('google/gemini-3.6-flash'),
    model('google/gemini-3.8-flash'),
    model('google/gemini-2.5-pro'),
    model('google/gemini-3.1-pro-preview'),
    model('qwen/qwen3-max'),
    model('x-ai/grok-4.7'),
    model('deepseek/deepseek-v4.1-flash'),
    model('mistralai/mistral-medium-3.5'),
    model('mistralai/mistral-large-4'),
  ])
  const selections = columns.flatMap((column) => column.selections)
  assert.equal(selections.find((slot) => slot.id === 'anthropic-fable')?.model?.key, 'anthropic/claude-fable-5.1')
  assert.equal(selections.find((slot) => slot.id === 'anthropic-haiku')?.model?.key, 'anthropic/claude-haiku-5.5')
    assert.equal(selections.find((slot) => slot.id === 'openai-frontier')?.model?.key, 'openai/gpt-6-astra')
    assert.equal(selections.find((slot) => slot.id === 'openai-sol')?.model?.key, 'openai/gpt-6.1-sol')
  assert.equal(selections.find((slot) => slot.id === 'google-flash')?.model?.key, 'google/gemini-3.8-flash')
  assert.equal(selections.find((slot) => slot.id === 'google-argon')?.model?.key, 'google/gemini-3.1-pro-preview')
    assert.equal(selections.find((slot) => slot.id === 'qwen-frontier')?.model?.key, 'qwen/qwen3-max')
    assert.equal(selections.find((slot) => slot.id === 'anthropic-opus')?.model?.key, 'anthropic/claude-opus-5.5')
    assert.equal(selections.find((slot) => slot.id === 'xai-frontier')?.model?.key, 'x-ai/grok-4.7')
    assert.equal(selections.find((slot) => slot.id === 'deepseek-frontier')?.model?.key, 'deepseek/deepseek-v4.1-flash')
  assert.equal(selections.find((slot) => slot.id === 'mistral-frontier')?.model?.key, 'mistralai/mistral-large-4')
})

test('maps prices consistently onto a base-ten logarithmic axis', () => {
  assert.equal(logPricePosition(0.1), 0)
  assert.ok(Math.abs(logPricePosition(1) - 100 / 3) < 0.000001)
  assert.ok(Math.abs(logPricePosition(10) - 200 / 3) < 0.000001)
  assert.equal(logPricePosition(100), 100)
  assert.equal(logPricePosition(0), 0)
  assert.equal(logPricePosition(1_000), 100)
})

test('retains a previously selected successor while its quote verification recovers', () => {
  const baseline={...model('openai/gpt-6.1-sol'),family:'openai-sol',selectionOrder:100,promotionVerified:true}
  const successor={...model('openai/future-sol'),family:'openai-sol',selectionOrder:200,promotionVerified:false,selectedSlots:['openai-sol']}
  const selected=selectShortlist([baseline,successor]).flatMap((column) => column.selections).find((slot) => slot.id==='openai-sol')
  assert.equal(selected?.model?.key,successor.key)
})

test('Claude 5.6 succeeds 5.5 separately in each verified slot', () => {
  for (const family of ['opus', 'sonnet']) {
    const id = 'anthropic-' + family
    const fallback = model('anthropic/claude-' + family + '-5.5')
    const next = { ...model('anthropic/claude-' + family + '-5.6'), family: id, selectionOrder: 200 }
    const selected = (models: PriceModel[]) => selectShortlist(models)
      .flatMap((column) => column.selections).find((s) => s.id === id)?.model?.key
    assert.equal(selected([fallback, next]), fallback.key)
    assert.equal(selected([fallback, { ...next, promotionVerified: true }]), next.key)
    assert.equal(selected([fallback, { ...next, selectedSlots: [id] }]), next.key)
    assert.equal(selected([fallback]), fallback.key)
  }
})
