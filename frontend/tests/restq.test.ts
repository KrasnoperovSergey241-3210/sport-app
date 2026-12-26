import assert from 'node:assert/strict'
import { test } from 'node:test'
import { scoreRestq } from '../src/lib/scoring'

test('RESTQ: одинаковые ответы 3 дают стресс 3.0, восстановление 3.0, баланс 0.0', () => {
  const answers: Record<number, number> = {}
  for (let i = 1; i <= 77; i++) answers[i] = 3
  const result = scoreRestq(answers)
  assert.equal(result.totalStress, 3.0)
  assert.equal(result.totalRecovery, 3.0)
  assert.equal(result.balance, 0.0)
  assert.equal(result.blocks.OS, 3.0)
  assert.equal(result.blocks.OV, 3.0)
  assert.equal(result.blocks.SS, 3.0)
  assert.equal(result.blocks.SV, 3.0)
})

test('RESTQ: обратные утверждения 36 и 46 дают шкалу 12 с суммой 6', () => {
  const answers: Record<number, number> = {}
  for (let i = 1; i <= 77; i++) answers[i] = 3
  answers[36] = 6
  answers[46] = 6
  const result = scoreRestq(answers)
  assert.equal(result.scales['12'].sum, 6)
  assert.equal(result.scales['12'].mean, 1.5)
})

test('RESTQ: разнообразные ответы дают стресс 2.73, восстановление 3.42, баланс 0.69', () => {
  const answers: Record<number, number> = {}
  for (let i = 1; i <= 77; i++) answers[i] = i % 7
  const result = scoreRestq(answers)
  assert.ok(Math.abs(result.totalStress - 2.73) < 0.01)
  assert.ok(Math.abs(result.totalRecovery - 3.42) < 0.01)
  assert.ok(Math.abs(result.balance - 0.69) < 0.01)
})

test('RESTQ округляет баланс после вычитания точных средних', () => {
  const answers: Record<number, number> = {}
  for (let i = 1; i <= 77; i++) answers[i] = 3
  answers[2] = 4
  answers[3] = 6
  const result = scoreRestq(answers)
  assert.deepEqual([result.totalStress, result.totalRecovery, result.balance], [3.03, 3.08, 0.06])
})
