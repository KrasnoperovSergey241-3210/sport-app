import writeXlsxFile, { type Cell, type Row, type Sheet } from 'write-excel-file/universal'
import type { ProfileChangeItem } from '../api/client'
import { dateKey, hrvConditions, hrvMetrics, illnessFrequency, seasons, symptoms, syncopeDetails } from './forms'
import { RESTQ_SCALES } from './scoring'
import { changeValue, profileChangeLabels, type EntryDetail, type SportSnapshot } from './history'
import { illnessPeriod, labelsFor, questionsForRecord } from './recordFields'
import { blockLabels, restqNumbers, timingLabels } from './restq'

interface ExportProfile {
  user_code: string
  first_name?: string
  last_name?: string
  middle_name?: string
  sex: 'male' | 'female' | ''
  birth_date: string | null
  sport: SportSnapshot
  start_age_any: number | null
  start_age_sport: number | null
  total_experience: number | null
  sport_experience: number | null
  trainings_per_week: number | null
  hours_per_week: number | null
}

export interface ExportData {
  exported_at: string
  profile: ExportProfile
  profile_changes: ProfileChangeItem[]
  assessments: EntryDetail[]
}

export const sheetNames = ['Профиль', 'Самооценки', 'RESTQ-Sport', 'Изменения профиля'] as const
const yesNo = (value: unknown) => value === true ? 'да' : value === false ? 'нет' : null
const decimal = (value: number | null | undefined, digits = 2): Cell => value == null ? null : { value, type: Number, format: digits === 1 ? '0.0' : '0.00' }
function date(value: string | null | undefined, withTime = false, timezone?: string): Cell {
  if (!value) return null
  const actual = new Date(value.length === 10 ? `${value}T00:00:00Z` : value)
  if (!Number.isFinite(actual.valueOf())) return null
  let local = actual
  if (value.length > 10) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || undefined, hourCycle: 'h23', year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(actual)
    const get = (name: string) => Number(parts.find(part => part.type === name)?.value)
    local = new Date(Date.UTC(get('year'), get('month') - 1, get('day'), withTime ? get('hour') : 0, withTime ? get('minute') : 0))
  }
  return { value: local, type: Date, format: withTime ? 'dd.mm.yyyy hh:mm' : 'dd.mm.yyyy' }
}

function table(name: string, columns: string[], rows: Row[]): Sheet<Blob> {
  const widths: Record<string, number> = { 'Код записи': 39, 'Дата и время': 24, 'Период сезона': 27 }
  return {
    sheet: name, stickyRowsCount: 1,
    columns: columns.map((title) => ({ width: widths[title] ?? Math.min(42, Math.max(12, title.length + 2)) })),
    data: [columns.map((value) => ({ value, type: String, fontWeight: 'bold', height: 28, wrap: true, backgroundColor: '#EDE7FB' })), ...rows],
  }
}

const questionNames = new Map(questionsForRecord.map(({ id, text }) => [id, text]))
questionNames.set('2.3', 'Мышечная боль')
questionNames.set('2.4', 'Усталость')
questionNames.set('5.4', 'Терморегуляция')
const questionKey = new Map(questionsForRecord.map(({ id, key }) => [id, key]))
type AssessmentColumn = { title: string; read: (row: EntryDetail) => Cell }
function yesNoQuestions(ids: string[]): AssessmentColumn[] {
  return ids.map((id) => ({ title: `${id}. ${questionNames.get(id)}`, read: (row) => yesNo(row.answers[questionKey.get(id)!]) }))
}

const assessmentColumns: AssessmentColumn[] = [
  { title: 'Код записи', read: (r) => r.id },
  { title: 'Дата и время', read: (r) => date(r.filled_at, true, r.filled_timezone) },
  { title: 'Возраст', read: (r) => r.age },
  { title: 'Вид спорта', read: (r) => r.sport.name },
  { title: 'Тренировок в неделю', read: (r) => r.trainings_per_week },
  { title: 'Часов в неделю', read: (r) => decimal(r.hours_per_week, 1) },
  { title: 'Период сезона', read: (r) => seasons[r.season_period] },
  { title: 'Балл 2.1', read: (r) => r.tolerance },
  ...yesNoQuestions(['2.2', '2.3', '2.4']),
  { title: 'RESTQ-Sport заполнен', read: (r) => yesNo(r.restq_filled) },
  ...yesNoQuestions(['3.1', '3.2', '3.3', '3.4', '3.5']),
  { title: 'Уточнение к 3.3', read: (r) => labelsFor(r.answers.q3_3_detail, syncopeDetails) || null },
  ...yesNoQuestions(['4.1']),
  { title: '4.2. Симптомы', read: (r) => labelsFor(r.answers.q4_2, symptoms) || null },
  { title: '4.2. Другой симптом', read: (r) => r.answers.q4_2_other || null },
  { title: '4.3. Недель с заболевания', read: (r) => r.answers.q4_3 ?? null },
  { title: '4.4. Частота заболеваний', read: (r) => illnessFrequency[r.answers.q4_4 as keyof typeof illnessFrequency] ?? null },
  ...yesNoQuestions(['5.1', '5.2', '5.3', '5.4']),
  { title: 'Утренний пульс сегодня', read: (r) => r.answers.morning_pulse_today ?? null },
  { title: 'Обычный утренний пульс', read: (r) => r.answers.morning_pulse_usual ?? null },
  ...yesNoQuestions(['6.1', '6.2', '6.3']),
  { title: 'САД, мм рт. ст.', read: (r) => r.sbp },
  { title: 'ДАД, мм рт. ст.', read: (r) => r.dbp },
  { title: 'Пульс, уд/мин', read: (r) => r.pulse },
  { title: 'Индекс Кердо', read: (r) => decimal(r.kerdo_index, 1) },
  { title: 'Интерпретация индекса', read: (r) => r.result.kerdo?.title },
  { title: 'Наличие устройства ВРС', read: (r) => yesNo(r.hrv.has_device) },
  { title: 'ВРС, мс', read: (r) => decimal(r.hrv.value) },
  { title: 'Показатель ВРС', read: (r) => r.hrv.metric ? hrvMetrics[r.hrv.metric] : null },
  { title: 'Устройство ВРС', read: (r) => r.hrv.device || null },
  { title: 'Дата измерения ВРС', read: (r) => date(r.hrv.date) },
  { title: 'Условия измерения ВРС', read: (r) => r.hrv.conditions ? hrvConditions[r.hrv.conditions] : null },
  ...[2, 3, 4, 5, 6].map((n): AssessmentColumn => ({ title: `Комментарий к разделу ${n}`, read: (r) => r.answers[`comment_${n}`] || null })),
  { title: 'Красные флаги', read: (r) => yesNo(r.red_flag) },
  { title: 'Срочная помощь', read: (r) => yesNo(r.urgent) },
  { title: 'Причины', read: (r) => r.result.reasons.join('\n') || null },
  { title: 'Дата следующей самооценки', read: (r) => date(r.next_due_date) },
  { title: 'Версия настроек', read: (r) => r.settings_version },
  { title: 'Версия анкеты', read: (r) => r.form_version ?? 1 },
  { title: 'Период вопроса 4.4', read: (r) => illnessPeriod(r.form_version) },
]

function changeCell(field: string, value: string): Cell {
  if (value === '') return null
  if (field === 'trainings_per_week' && Number.isFinite(Number(value))) return Number(value)
  if (field === 'hours_per_week' && Number.isFinite(Number(value))) return decimal(Number(value), 1)
  return changeValue(field, value)
}

export function exportSheets(data: ExportData, includeName: boolean, range: { from: string; to: string }) {
  const p = data.profile
  const profile: Row[] = [
    ['Код пользователя', p.user_code],
    ...(includeName ? [['ФИО', [p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' ') || null]] : []),
    ['Пол', p.sex === 'male' ? 'мужской' : p.sex === 'female' ? 'женский' : null], ['Дата рождения', date(p.birth_date)],
    ['Вид спорта', p.sport.name], ['Тип по ESC', p.sport.type_esc || null], ['Интенсивность по ESC', p.sport.intensity_esc || null],
    ['Статический компонент по Митчеллу', p.sport.static_mitchell || null], ['Динамический компонент по Митчеллу', p.sport.dynamic_mitchell || null],
    ['Возраст начала занятий спортом', p.start_age_any], ['Возраст начала занятий данным видом спорта', p.start_age_sport],
    ['Общий стаж', p.total_experience], ['Стаж в данном виде спорта', p.sport_experience],
    ['Тренировок в неделю', p.trainings_per_week], ['Часов в неделю', decimal(p.hours_per_week, 1)],
  ]
  const assessments = data.assessments.filter((row) => inRange(row.local_date ?? row.filled_at, range))
  const scores = Object.entries(RESTQ_SCALES)
  const blocks = Object.keys(blockLabels) as (keyof typeof blockLabels)[]
  const restqColumns = ['Код записи', 'Дата', 'До или после нагрузки', ...restqNumbers.map((n) => `Ответ ${n}`),
    ...scores.flatMap(([n, scale]) => [`${n}. ${scale.name} — сумма`, `${n}. ${scale.name} — среднее`]),
    'ОС', 'ОВ', 'СС', 'СВ', 'Суммарный стресс', 'Суммарное восстановление', 'Баланс',
  ]
  const restqRows = assessments.flatMap((record): Row[] => {
    const r = record.restq
    if (!r) return []
    return [[record.id, date(record.local_date ?? record.filled_at), timingLabels[r.timing], ...restqNumbers.map((n) => r.answers?.[n]),
      ...scores.flatMap(([n]) => {
        const scale = r.scales.find((row) => row.no === Number(n))
        return [scale?.sum, decimal(scale?.mean)]
      }), ...blocks.map((code) => decimal(r.blocks.find((block) => block.code === code)?.mean)),
      decimal(r.total_stress), decimal(r.total_recovery), decimal(r.balance),
    ]]
  })
  return [
    { ...table(sheetNames[0], ['Поле', 'Значение'], profile), columns: [{ width: 48 }, { width: 46 }] },
    table(sheetNames[1], assessmentColumns.map(({ title }) => title), assessments.map((row) => assessmentColumns.map(({ read }) => read(row)))),
    table(sheetNames[2], restqColumns, restqRows),
    table(sheetNames[3], ['Дата', 'Изменённое поле', 'Прежнее значение', 'Новое значение'], data.profile_changes
      .filter(({ changed_at }) => inRange(changed_at, range))
      .map((r) => [date(r.changed_at), profileChangeLabels[r.field] ?? r.field, changeCell(r.field, r.old_value), changeCell(r.field, r.new_value)])),
  ]
}

function inRange(value: string, { from, to }: { from: string; to: string }) {
  const day = value.length === 10 ? value : dateKey(new Date(value))
  return (!from || day >= from) && (!to || day <= to)
}

export function makeWorkbook(data: ExportData, includeName: boolean, range: { from: string; to: string }) {
  const fileName = `Самооценка_${data.profile.user_code}_${dateKey(new Date(data.exported_at))}.xlsx`
  return { fileName, blob: writeXlsxFile(exportSheets(data, includeName, range)).toBlob() }
}
