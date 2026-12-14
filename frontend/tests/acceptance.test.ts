import assert from 'node:assert/strict'
import { it } from 'node:test'
import content from '../src/data/restq-content.json'
import { exportSheets, makeWorkbook, sheetNames, type ExportData } from '../src/lib/workbook'
import { chartDay, hrvSeries, seasonBands, windowStart, type Entry, type EntryDetail } from '../src/lib/history'
import { restqComplete, restqLastPage, restqNumbers, restqPage, restqRequired, resultReport, validateContent } from '../src/lib/restq'
import { assessmentDay, type RestqAnswers } from '../src/lib/forms'

const allAnswers: RestqAnswers = { timing: 'after', answers: Object.fromEntries(restqNumbers.map(n => [n, 2])) }
const sport = { id: 1, name: 'Плавание', custom: false, type_esc: 'Выносливость' }
const sample: EntryDetail = {
  id: 'a1', client_uuid: 'client', filled_at: '2026-03-10T12:00:00', age: 25, sport, trainings_per_week: 4, hours_per_week: 7.5,
  season_period: 'preparation', tolerance: 3, restq_filled: true, bp_measured: true, sbp: 118, dbp: 74, pulse: 64,
  kerdo_index: -15.6, kerdo_class: 'vagotonia', restq: { ...resultReport({}, allAnswers)!, answers: allAnswers.answers },
  hrv: { has_device: false, value: null, device: '', metric: '', date: null, conditions: '' },
  red_flag: true, urgent: false, reasons: [], next_due_date: '2026-03-17', settings_version: 3,
  answers: { q2_2: false, q2_3: true, q3_3_detail: [], q4_2: [], q4_4: 'none', bp: { measured: true }, hrv: { has_device: false }, comment_2: '=literal' },
  result: { urgent_message: null, summary: 'Результат', reasons_title: null, reasons: [], blood_pressure: { sbp: 118, dbp: 74, pulse: 64 },
    kerdo: { title: 'Ваготония', text: 'Пояснение', value: -15.6 }, disclaimer: '', next_due_date: '2026-03-17' },
}
const exportData: ExportData = {
  exported_at: '2026-03-11T12:00:00', assessments: [sample],
  profile: { user_code: 'code', first_name: 'Иван', last_name: 'Иванов', sex: 'male', birth_date: '2000-01-03', sport,
    start_age_any: 7, start_age_sport: 10, total_experience: 18, sport_experience: 15, trainings_per_week: 4, hours_per_week: 7.5 },
  profile_changes: [{ field: 'trainings_per_week', old_value: '2', new_value: '4', changed_at: '2026-03-09T12:00:00' }],
}

it('Сценарии 1 и 3 — RESTQ-Sport включается при 3 баллах и ниже', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(value => restqRequired(value, 3)), [true, true, true, false, false])
  assert.ok(validateContent(content))
  assert.equal(validateContent({ ...content, statements: content.statements.slice(1) }), null)
  const pages = Array.from({ length: restqLastPage + 1 }, (_, index) => restqPage(index))
  assert.ok(pages.every(items => items.length >= 5 && items.length <= 7))
  assert.deepEqual(pages.flat(), restqNumbers)
  assert.ok(!restqComplete({ timing: 'after', answers: { 1: 0 } }))
  assert.ok(!restqComplete({ ...allAnswers, answers: { ...allAnswers.answers, 77: 7 } }))
  assert.ok(restqComplete(allAnswers))
})

it('Сценарии 12 и 13 — расчёт результатов для офлайн-записи и серверная запись при наличии ID', () => {
  const answers = { ...allAnswers.answers, 19: 3, 27: 2, 36: 2, 46: 6 }
  const report = resultReport({}, { timing: 'before', answers })!
  const sleep = report.scales.find(scale => scale.no === 12)
  assert.equal(report.scales.length, 19)
  assert.equal(report.blocks.length, 4)
  assert.equal(sleep?.sum, 9)
  assert.equal(sleep?.mean, 2.25)
  assert.deepEqual(resultReport({}, { timing: 'before', answers: { ...answers, 1: 6 } }), report)
  const varied = { ...answers, 22: 6, 24: 6, 30: 6, 45: 6, 9: 6, 13: 6, 29: 6, 38: 6 }
  const weighted = resultReport({}, { timing: 'before', answers: varied })!
  const blocks = new Map(weighted.blocks.map(block => [block.code, block.mean]))
  assert.deepEqual(Object.fromEntries(blocks), { OS: 2.57, OV: 2.06, SS: 2, SV: 2.8 })
  assert.equal(weighted.scales.find(scale => scale.no === 10)?.block, 'SV')
  assert.deepEqual([weighted.total_stress, weighted.total_recovery, weighted.balance], [2.4, 2.47, 0.07])
  assert.equal(resultReport(sample, allAnswers), sample.restq)
  assert.equal(resultReport({ id: 'another' }, allAnswers), null)
})

it('История — граница календарного месяца, фоновый период и отдельные ряды ВРС', () => {
  assert.equal(windowStart(1, new Date(2026, 2, 31)), '2026-02-28')
  assert.equal(windowStart(12, new Date(2024, 1, 29)), '2023-02-28')
  assert.equal(windowStart(0), undefined)
  const hrvBase = { has_device: true, value: 42, metric: 'rmssd' as const, date: '2026-03-05', device: 'A', conditions: 'morning' as const }
  const records = [
    sample,
    { ...sample, id: 'a2', hrv: hrvBase },
    { ...sample, id: 'a3', hrv: { ...hrvBase, metric: 'sdnn' } },
    { ...sample, id: 'a4', hrv: { ...hrvBase, device: 'B', date: null } },
  ] satisfies Entry[]
  const grouped = hrvSeries(records)
  assert.deepEqual(grouped.map(item => item.title), ['A · RMSSD', 'A · SDNN', 'B · RMSSD'])
  assert.equal(grouped[0].points[0].date, '2026-03-05')
  assert.equal(grouped[2].points[0].date, '2026-03-10')
  assert.equal(assessmentDay({ filled_at: '2026-03-10T01:00:00Z', filled_timezone: 'America/Los_Angeles' }), '2026-03-09')
  assert.equal(assessmentDay({ filled_at: '2026-03-10T01:00:00Z', local_date: '2026-03-10', filled_timezone: 'America/Los_Angeles' }), '2026-03-10')
  const from = chartDay('2026-03-06'), transition = chartDay('2026-03-14'), to = chartDay('2026-03-21')
  assert.deepEqual(seasonBands(records, [{ field: 'season_period', old_value: 'preparation', new_value: 'camp', changed_at: '2026-03-14T12:00:00' }], from, to), [
    { start: chartDay('2026-03-10'), end: transition, season: 'preparation' }, { start: transition, end: to, season: 'camp' },
  ])
})

it('Сценарий 17 — 4 листа, полные строки, числа и даты, ФИО по выбору, фильтр периода', async () => {
  const sheets = exportSheets(exportData, false)
  assert.ok((sheets[1].columns?.[1].width ?? 0) >= 20)
  assert.deepEqual(sheets.map(sheet => sheet.sheet), sheetNames)
  assert.deepEqual(sheets[1].data.slice(1).map(row => row[0]), exportData.assessments.map(record => record.id))
  assert.equal(sheets[2].data[0].length, 3 + 77 + 2 * 19 + 4 + 3)
  assert.equal(sheets[2].data[1][3], 2)
  assert.equal(sheets[1].data[1][8], 'нет')
  assert.equal(sheets[1].data[1][9], 'да')
  assert.equal(sheets[1].data[1][37], 'нет')
  assert.equal(sheets[3].data[1][3], 4)
  assert.ok(!sheets[0].data.some(([name]) => name === 'ФИО'))
  assert.ok(exportSheets(exportData, true)[0].data.some(([name, value]) => name === 'ФИО' && value === 'Иванов Иван'))
  assert.equal(exportSheets({ ...exportData, assessments: [] }, false)[1].data.length, 1)
  const file = makeWorkbook(exportData, false)
  assert.equal(file.fileName, 'Самооценка_code_2026-03-11.xlsx')
  assert.deepEqual([...new Uint8Array(await (await file.blob).slice(0, 4).arrayBuffer())], [0x50, 0x4b, 3, 4])
})
