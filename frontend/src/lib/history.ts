import type { ProfileChangeItem } from '../api/client'
import { assessmentDay, dateKey, hrvConditions, hrvMetrics, seasons, type Answers, type Season } from './forms'
import type { Result } from './session'
import type { RestqReport } from './restq'

export interface SportSnapshot {
  id: number | null
  name: string
  custom: boolean
  type_esc?: string
  intensity_esc?: string
  static_mitchell?: string
  dynamic_mitchell?: string
}

export interface Entry {
  id: string
  client_uuid: string
  filled_at: string
  local_date?: string | null
  filled_timezone?: string
  form_version?: number
  age: number
  sport: SportSnapshot
  trainings_per_week: number
  hours_per_week: number
  season_period: Season
  tolerance: number
  restq_filled: boolean
  bp_measured: boolean
  sbp: number | null
  dbp: number | null
  pulse: number | null
  kerdo_index: number | null
  kerdo_class: string
  hrv: {
    has_device: boolean
    value: number | null
    metric: keyof typeof hrvMetrics | ''
    device: string
    date: string | null
    conditions: keyof typeof hrvConditions | ''
  }
  red_flag: boolean
  urgent: boolean
  reasons: { text: string }[]
  next_due_date: string
  settings_version: number
  restq: RestqReport | null
}

export type EntryDetail = Entry & Pick<Result, 'result'> & { answers: Answers }
export const periods = [
  { months: 1, title: '1 месяц' }, { months: 3, title: '3 месяца' }, { months: 6, title: '6 месяцев' },
  { months: 12, title: '12 месяцев' }, { months: 0, title: 'Всё время' },
]
export const numberFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
export const isSeason = (value: string): value is Season => Object.hasOwn(seasons, value)
export const statusLabel = (record: Entry) => record.urgent ? 'Срочная помощь' : record.red_flag ? 'Требует внимания' : 'Без тревожных признаков'
const dayMillis = 86_400_000

export function windowStart(months: number, today = new Date()): string | undefined {
  if (!months) return
  const month = new Date(today.getFullYear(), today.getMonth() - months, 1)
  const end = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  month.setDate(Math.min(today.getDate(), end))
  return dateKey(month)
}

export function chartDay(value: string) {
  const day = value.length > 10 ? dateKey(new Date(value)) : value
  return Date.parse(`${day}T00:00:00Z`) / dayMillis
}

export function chartDate(day: number) { return new Date(day * dayMillis).toISOString().slice(0, 10) }
export interface Point { id: string; date: string; value: number }
export interface Series { key: string; title: string; points: Point[] }
export interface SeasonBand { start: number; end: number; season: Season }

export function seasonBands(records: Entry[], changes: ProfileChangeItem[], start: number, end: number): SeasonBand[] {
  const snapshots = records.filter((row) => isSeason(row.season_period))
    .map((row) => ({ at: row.filled_at, day: assessmentDay(row), season: row.season_period }))
  const transitions = changes.filter((change) => change.field === 'season_period' && isSeason(change.new_value))
    .sort((a, b) => Date.parse(a.changed_at) - Date.parse(b.changed_at))
  const first = transitions[0]
  const events = [
    ...snapshots.filter((row) => !first || Date.parse(row.at) < Date.parse(first.changed_at)),
    ...transitions.map((row) => ({ at: row.changed_at, day: dateKey(new Date(row.changed_at)), season: row.new_value as Season })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  let season: Season | undefined = first && isSeason(first.old_value) && !events.some((event) => Date.parse(event.at) < Date.parse(first.changed_at))
    ? first.old_value : undefined
  const output: SeasonBand[] = []
  let cursor = start
  for (const event of events) {
    const day = chartDay(event.day)
    if (day > end) continue
    if (event.season === season) continue
    if (day > cursor && season) output.push({ start: cursor, end: day, season })
    cursor = Math.max(cursor, day)
    season = event.season
  }
  if (season && cursor < end) output.push({ start: cursor, end, season })
  return output
}

export function hrvSeries(records: Entry[]): Series[] {
  const groups = new Map<string, Series>()
  for (const record of records) {
    const { hrv } = record
    if (!hrv.has_device || typeof hrv.value !== 'number' || !Number.isFinite(hrv.value)) continue
    const device = hrv.device.trim()
    const metric = hrv.metric || 'unknown'
    const key = JSON.stringify([device, metric])
    const group = groups.get(key) ?? { key, title: `${device || 'Устройство не указано'} · ${hrvMetrics[metric] || metric}`, points: [] }
    group.points.push({ id: record.id, date: hrv.date || assessmentDay(record), value: hrv.value })
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) => a.title.localeCompare(b.title, 'ru'))
}

export const profileChangeLabels: Record<string, string> = {
  sport: 'Вид спорта', trainings_per_week: 'Тренировок в неделю', hours_per_week: 'Часов в неделю', season_period: 'Период сезона',
}
export function changeValue(field: string, value: string): string {
  if (field === 'season_period') return seasons[value as keyof typeof seasons] ?? value
  if ((field === 'trainings_per_week' || field === 'hours_per_week') && value !== '' && Number.isFinite(Number(value))) return numberFormat.format(Number(value))
  return value
}
