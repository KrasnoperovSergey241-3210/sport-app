import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assessmentId } from '../src/lib/assessmentId'

test('На HTTP у новых анкет разные UUID v4 без crypto.randomUUID', () => {
  const source = { getRandomValues: crypto.getRandomValues.bind(crypto) } as Crypto
  const id = assessmentId(source)
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.notEqual(assessmentId(source), id)
})
