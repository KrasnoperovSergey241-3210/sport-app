import { questions, steps, symptoms, syncopeDetails, type Answers } from './forms'
import { answerKey } from './scoring'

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

const oldQuestions: Record<string, string> = {
  '2.3': 'Держится ли мышечная боль дольше обычного?',
  '2.4': 'Чувствуете ли вы усталость, которая сохраняется после отдыха?',
  '5.4': 'Замечали ли вы, что стали хуже переносить жару или холод?',
}
export function questionLabel(id: string, label: string, version?: number) {
  return (version ?? 1) === 1 ? oldQuestions[id] ?? label : label
}

export function illnessPeriod(version?: number) {
  return (version ?? 1) === 1 ? 'за месяц' : 'за шесть месяцев'
}

export const extraAnswers = [
  { title: 'Обморок или головокружение', read: (a: Answers) => labelsFor(a.q3_3_detail, syncopeDetails) },
  { title: 'Симптомы заболевания', read: (a: Answers) => labelsFor(a.q4_2, symptoms) },
  { title: 'Другой симптом', read: (a: Answers) => answerText(a.q4_2_other) },
  { title: 'Заболевание, недель назад', read: (a: Answers) => a.q4_3 ?? null },
  { title: 'Утренний пульс сегодня', read: (a: Answers) => a.morning_pulse_today ?? null },
  { title: 'Обычный утренний пульс', read: (a: Answers) => a.morning_pulse_usual ?? null },
  ...[2, 3, 4, 5, 6].map((step) => ({ title: `Комментарий — ${steps[step - 1].short.toLowerCase()}`, read: (a: Answers) => a[`comment_${step}`] ?? '' })),
]
