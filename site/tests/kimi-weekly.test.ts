import test from 'node:test'
import assert from 'node:assert/strict'
import { kimiBills } from '../src/lib/kimi-weekly.ts'

test('weekly Kimi example separates Fast and FP4 and reranks by token mix', () => {
  const bills = kimiBills(100000, 8000, 500)
  assert.deepEqual(bills.map(b => b.total), [1105, 3150, 4725])
  assert.equal(bills[2].read - bills[0].read, 3324)
  assert.equal(kimiBills(100000, 100, 1000)[0].tag, 'parasail/fp4')
  assert.deepEqual(kimiBills(0, 8000, 500), [])
  assert.deepEqual(kimiBills(100, 500000, 600000), [])
  assert.deepEqual(kimiBills(100, 1, 943719), [])
})
