import { illnessFrequency, questions, steps, symptoms, syncopeDetails, type Answers } from '../../src/lib/forms'
import { answerKey } from '../../src/lib/scoring'

export function answerText(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет'
  if (typeof value === 'number' || typeof value === 'string') return String(value)
  return ''
}

export function labelsFor(values: string[] | undefined, labels: Record<string, string>) {
  return values?.map((value) => labels[value] ?? value).join(', ') || ''
}

export const questionsForRecord = Object.values(questions).flat().map(({ id, text }) => ({
  id, key: answerKey(id), text: text.replace(/\s*\{bp\}\s*мм рт\. ст\./, ' пороговых значений'),
}))

export const extraAnswers = [
  { title: 'Обморок или головокружение', read: (a: Answers) => labelsFor(a.q3_3_detail, syncopeDetails) },
  { title: 'Симптомы заболевания', read: (a: Answers) => labelsFor(a.q4_2, symptoms) },
  { title: 'Другой симптом', read: (a: Answers) => answerText(a.q4_2_other) },
  { title: 'Заболевание, недель назад', read: (a: Answers) => a.q4_3 ?? null },
  { title: 'Частота заболеваний', read: (a: Answers) => illnessFrequency[a.q4_4 as keyof typeof illnessFrequency] ?? '' },
  { title: 'Утренний пульс сегодня', read: (a: Answers) => a.morning_pulse_today ?? null },
  { title: 'Обычный утренний пульс', read: (a: Answers) => a.morning_pulse_usual ?? null },
  ...[2, 3, 4, 5, 6].map((step) => ({ title: `Комментарий — ${steps[step - 1].short.toLowerCase()}`, read: (a: Answers) => a[`comment_${step}`] ?? '' })),
]
