import type { RestqAnswers } from '../../src/lib/forms'
import { scoreRestq } from '../../src/lib/scoring'
import content from '../restq-content.json'

export const restqItemCount = 77
export const restqPageSize = 7
export const restqNumbers = Array.from({ length: restqItemCount }, (_, index) => index + 1)
export const restqLastPage = Math.ceil(restqItemCount / restqPageSize) - 1
export const timingLabels = { before: 'До нагрузки', after: 'После нагрузки' }
export const blockLabels = { OS: 'Общий стресс', OV: 'Общее восстановление', SS: 'Спортивный стресс', SV: 'Спортивное восстановление' }
export const defaultHints = {
  stress: 'Чем выше значение (ближе к 6), тем сильнее выражены напряжение и утомление за последние 3 дня.',
  recovery: 'Чем выше значение (ближе к 6), тем лучше восстановление.',
  balance: 'Баланс выше нуля означает преобладание восстановления, баланс ниже нуля — стресса.',
}

export interface RestqReport {
  timing: RestqAnswers['timing']
  scales: { no: number; name: string; block: keyof typeof blockLabels; kind: 'stress' | 'recovery'; sum: number; mean: number }[]
  blocks: { code: keyof typeof blockLabels; name: string; mean: number }[]
  total_stress: number
  total_recovery: number
  balance: number
  answers?: RestqAnswers['answers']
}

interface RestqContent { instruction: string; statements: string[]; options?: string[] }

export function validateContent(raw: unknown): RestqContent | null {
  if (!raw || typeof raw !== 'object') return null
  const content = raw as RestqContent
  if (typeof content.instruction !== 'string' || !content.instruction.trim() || !Array.isArray(content.statements)
    || content.statements.length !== restqItemCount || !content.statements.every((text) => typeof text === 'string' && text.trim())) return null
  if (content.options !== undefined && (!Array.isArray(content.options) || content.options.length !== 7
    || !content.options.every((text) => typeof text === 'string' && text.trim()))) return null
  return content
}

export const restqContent = validateContent(content)
export const frequencyLabels = restqContent?.options ?? ['Никогда', 'Редко', 'Иногда', 'Довольно часто', 'Часто', 'Очень часто', 'Всегда']

export function restqPage(page: number) {
  return restqNumbers.slice(page * restqPageSize, (page + 1) * restqPageSize)
}

export function validAnswer(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6
}

export function restqRequired(tolerance: number | undefined, threshold: number) {
  return tolerance !== undefined && tolerance <= threshold
}

export function restqComplete(value: unknown): value is RestqAnswers {
  if (!value || typeof value !== 'object') return false
  const { timing, answers } = value as RestqAnswers
  return (timing === 'before' || timing === 'after') && Boolean(answers)
    && Object.keys(answers).length === restqItemCount && restqNumbers.every((number) => validAnswer(answers[number]))
}

export function resultReport(assessment: object, pending?: unknown): RestqReport | null {
  const { restq, id } = assessment as { restq?: RestqReport | null; id?: string }
  if (restq || id || !restqComplete(pending)) return restq ?? null
  const result = scoreRestq(pending.answers)
  return {
    timing: pending.timing,
    scales: result.scaleList.map(({ scaleNo, ...scale }) => ({ no: scaleNo, ...scale })),
    blocks: (Object.keys(blockLabels) as (keyof typeof blockLabels)[]).map((code) => ({ code, name: blockLabels[code], mean: result.blocks[code] })),
    total_stress: result.totalStress,
    total_recovery: result.totalRecovery,
    balance: result.balance,
  }
}

export function reportHints(assessment: object): Partial<typeof defaultHints> | null | undefined {
  return (assessment as { result?: { restq_hints?: Partial<typeof defaultHints> | null } }).result?.restq_hints
}
