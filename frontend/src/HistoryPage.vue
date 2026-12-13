<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { ProfileChangeItem, SportApiClient } from './api/client'
import { dateKey, formatDate, formatDateTime, seasons } from './lib/forms'
import { RESTQ_SCALES } from './lib/scoring'
import { messageFor } from './lib/session'
import { changeValue, chartDay, hrvSeries, numberFormat, periods, profileChangeLabels, seasonBands, statusLabel, windowStart, type Entry, type EntryDetail, type Series } from './lib/history'
import HistoryChart from './HistoryChart.vue'
import RecordDetail from './RecordDetail.vue'

const props = defineProps<{ api: SportApiClient; assessmentLabel: string; assessmentBusy: boolean }>()
defineEmits<{ export: []; assessment: [] }>()
const entries = ref<Entry[]>([])
const changes = ref<ProfileChangeItem[]>([])
const error = ref('')
const seasonError = ref('')
const busy = ref(true)
const detail = ref<EntryDetail>()
const detailBusy = ref('')
const months = ref(6)
const metric = ref('tolerance')
const selectedHrv = ref('')
const compareIds = ref<[string, string]>(['', ''])
const compareRows = computed(() => compareIds.value.map(id => entries.value.find(row => row.id === id)))
const comparison = computed(() => {
  const [a, b] = compareRows.value
  if (!a || !b || a.id === b.id) return []
  const rows = [
    { title: 'Переносимость', first: a.tolerance, second: b.tolerance },
    { title: 'Верхнее давление', first: a.sbp, second: b.sbp },
    { title: 'Нижнее давление', first: a.dbp, second: b.dbp },
    { title: 'Пульс', first: a.pulse, second: b.pulse },
    { title: 'Индекс Кердо', first: a.kerdo_index, second: b.kerdo_index },
  ]
  if (a.restq && b.restq) {
    for (const [title, key] of [['Суммарный стресс', 'total_stress'], ['Суммарное восстановление', 'total_recovery'], ['Баланс', 'balance']] as const) {
      rows.push({ title, first: a.restq[key], second: b.restq[key] })
    }
    for (const scale of a.restq.scales) {
      rows.push({ title: scale.name, first: scale.mean, second: b.restq.scales.find(item => item.no === scale.no)?.mean ?? null })
    }
  }
  return rows
})
const display = (value: number | null) => value === null ? '—' : numberFormat.format(value)
const recordPage = ref(1)

const lastButton = ref<HTMLElement>()
const heading = ref<HTMLElement>()
const today = dateKey()
const start = computed(() => windowStart(months.value))
const endDay = chartDay(today)
const visible = computed(() => entries.value.filter((row) => chartDay(row.local_date ?? row.filled_at) <= endDay && (!start.value || chartDay(row.local_date ?? row.filled_at) >= chartDay(start.value))))
const shownEntries = computed(() => visible.value.slice(0, recordPage.value * 25))
watch(months, () => { recordPage.value = 1 })
const hrv = computed(() => hrvSeries(entries.value))
const startDay = computed(() => start.value ? chartDay(start.value) : Math.min(endDay - 1, ...entries.value.map(row => chartDay(row.local_date ?? row.filled_at)), ...hrv.value.flatMap(row => row.points.map(point => chartDay(point.date)))))
const bands = computed(() => seasonBands(entries.value, changes.value, startDay.value, endDay))
const mainSeries = computed<Series[]>(() => {
  if (metric.value === 'tolerance') return [{ key: 'tolerance', title: 'Переносимость нагрузки', points: visible.value.map(row => ({ id: row.id, date: row.local_date ?? row.filled_at, value: row.tolerance })) }]
  if (metric.value === 'restq') {
    const totals = [{ key: 'total_stress', title: 'Суммарный стресс' }, { key: 'total_recovery', title: 'Суммарное восстановление' }, { key: 'balance', title: 'Баланс' }] as const
    return totals.map(item => ({ ...item, points: visible.value.flatMap(row => row.restq ? [{ id: row.id, date: row.local_date ?? row.filled_at, value: row.restq[item.key] }] : []) }))
  }
  if (metric.value === 'pressure' || metric.value === 'pulse' || metric.value === 'kerdo') {
    return measurements[metric.value].map(item => ({ ...item, points: visible.value.flatMap(row => {
      const value = row[item.key]
      return typeof value === 'number' ? [{ id: row.id, date: row.local_date ?? row.filled_at, value }] : []
    }) }))
  }
  return [{ key: metric.value, title: RESTQ_SCALES[Number(metric.value)].name, points: visible.value.flatMap(row => {
    const scale = row.restq?.scales.find(item => item.no === Number(metric.value))
    return scale ? [{ id: row.id, date: row.local_date ?? row.filled_at, value: scale.mean }] : []
  }) }]
})
const measurements = {
  pressure: [{ key: 'sbp', title: 'САД, мм рт. ст.' }, { key: 'dbp', title: 'ДАД, мм рт. ст.' }],
  pulse: [{ key: 'pulse', title: 'Пульс, уд/мин' }],
  kerdo: [{ key: 'kerdo_index', title: 'Индекс Кердо' }],
} as const
const visibleChanges = computed(() => changes.value.filter(row => !start.value || chartDay(row.changed_at) >= chartDay(start.value))
  .slice().sort((a, b) => Date.parse(b.changed_at) - Date.parse(a.changed_at)))
const selectedSeries = computed(() => hrv.value.filter(row => row.key === selectedHrv.value))
watch(hrv, (items) => {
  if (!items.some(item => item.key === selectedHrv.value)) selectedHrv.value = items[0]?.key ?? ''
})

async function load() {
  busy.value = true
  error.value = ''
  seasonError.value = ''
  const [history, seasons] = await Promise.allSettled([props.api.getAssessments(), props.api.getProfileHistory()])
  if (history.status === 'fulfilled') entries.value = history.value as unknown as Entry[]
  else error.value = messageFor(history.reason)
  if (seasons.status === 'fulfilled') changes.value = seasons.value
  else seasonError.value = 'Не удалось загрузить изменения периода сезона. Фон построен по сохранённым самооценкам.'
  busy.value = false
}
void load()

async function open(id: string, event?: Event) {
  if (detailBusy.value) return
  detailBusy.value = id
  error.value = ''
  lastButton.value = (event?.currentTarget || document.activeElement) as HTMLElement
  try {
    detail.value = await props.api.getAssessmentDetail(id) as unknown as EntryDetail
    await nextTick()
    heading.value?.focus()
    window.scrollTo(0, 0)
  } catch (failure) { error.value = messageFor(failure) }
  finally { detailBusy.value = '' }
}
async function close() {
  detail.value = undefined
  await nextTick()
  lastButton.value?.focus()
}
</script>

<template>
  <div v-if="detail" class="form-stack">
    <h1 ref="heading" tabindex="-1">Просмотр записи</h1>
    <RecordDetail :detail="detail" @back="close" />
  </div>
  <section v-show="!detail" class="sport-page" aria-labelledby="sport-history-title">
    <header class="sport-page-heading">
      <h1 id="sport-history-title">История</h1>
      <div class="sport-options">
        <button class="button primary" :disabled="assessmentBusy" @click="$emit('assessment')">{{ assessmentLabel }}</button>
        <button class="button secondary" @click="$emit('export')">Выгрузить в Excel</button>
      </div>
    </header>
    <p v-if="busy" role="status">Загружаем записи…</p>
    <template v-else>
      <div v-if="error" class="sport-options"><p class="error" role="alert">{{ error }}</p><button class="button secondary" @click="load">Повторить</button></div>
      <p v-if="seasonError" class="muted" role="status">{{ seasonError }}</p>
      <div class="sport-options" role="group" aria-label="Период истории">
        <button v-for="period in periods" :key="period.months" type="button" class="button" :class="months === period.months ? 'primary' : 'secondary'" :aria-pressed="months === period.months" @click="months = period.months">{{ period.title }}</button>
      </div>
      <section class="surface form-panel form-stack">
        <h2>Динамика самооценки</h2>
        <label>Показатель<select v-model="metric" aria-label="Показатель"><option value="tolerance">Переносимость нагрузки</option><option value="pressure">Давление (САД и ДАД)</option><option value="pulse">Пульс</option><option value="kerdo">Индекс Кердо</option><option value="restq">Итоги RESTQ-Sport</option><optgroup label="Шкалы RESTQ-Sport"><option v-for="(scale, number) in RESTQ_SCALES" :key="number" :value="String(number)">{{ scale.name }}</option></optgroup></select></label>
        <HistoryChart :series="mainSeries" :season="bands" :start="startDay" :end="endDay" :bounds="metric === 'tolerance' ? [1, 5] : metric === 'restq' ? [-6, 6] : Number.isFinite(Number(metric)) ? [0, 6] : undefined" label="Динамика самооценки по датам" interactive @open="open" />
      </section>
      <section class="surface form-panel form-stack">
        <h2>Вариабельность ритма сердца (ВРС)</h2>
        <label v-if="hrv.length">Устройство и показатель<select v-model="selectedHrv" aria-label="Устройство и показатель"><option v-for="group in hrv" :key="group.key" :value="group.key">{{ group.title }}</option></select></label>
        <HistoryChart :series="selectedSeries" :season="bands" :start="startDay" :end="endDay" label="Измерения ВРС в миллисекундах" interactive @open="open" />
      </section>
      <section class="surface form-panel form-stack">
        <h2>Записи</h2>
        <p v-if="!visible.length" class="muted">За выбранный период записей нет.</p>
        <ul v-else class="sport-entry-list">
          <li v-for="row in shownEntries" :key="row.id">
            <button type="button" :disabled="Boolean(detailBusy)" :aria-busy="detailBusy === row.id" @click="open(row.id, $event)">
              <strong>{{ formatDateTime(row.filled_at, row.filled_timezone) }}</strong><span>Переносимость {{ row.tolerance }}/5 · {{ seasons[row.season_period] }}</span><span class="sport-record-status" :data-status="row.urgent ? 'urgent' : row.red_flag ? 'attention' : 'normal'">{{ statusLabel(row) }}</span>
            </button>
          </li>
        </ul>
        <button v-if="shownEntries.length < visible.length" class="button secondary sport-fit" @click="recordPage++">Показать ещё записи</button>
      </section>
      <details v-if="entries.length >= 2" class="surface form-panel sport-details">
        <summary>Сравнить две самооценки</summary>
        <div class="field-grid">
          <label v-for="(_, index) in compareIds" :key="index">{{ index === 0 ? 'Первая запись' : 'Вторая запись' }}
            <select v-model="compareIds[index]"><option value="">Выберите запись</option><option v-for="row in entries" :key="row.id" :value="row.id" :disabled="compareIds[1 - index] === row.id">{{ formatDateTime(row.filled_at, row.filled_timezone) }}</option></select>
          </label>
        </div>
        <div v-if="comparison.length" class="sport-table-wrap"><table class="sport-table">
          <thead><tr><th>Показатель</th><th>Первая</th><th>Вторая</th><th>Разница</th></tr></thead>
          <tbody><tr v-for="(row, index) in comparison" :key="index"><th scope="row">{{ row.title }}</th><td>{{ display(row.first) }}</td><td>{{ display(row.second) }}</td><td>{{ display(row.first === null || row.second === null ? null : row.second - row.first) }}</td></tr></tbody>
        </table></div>
      </details>
      <section class="surface form-panel form-stack">
        <h2>Изменения профиля</h2>
        <div v-if="visibleChanges.length" class="sport-table-wrap">
          <table class="sport-table"><thead><tr><th scope="col">Дата</th><th scope="col">Поле</th><th scope="col">Прежнее значение</th><th scope="col">Новое значение</th></tr></thead>
            <tbody><tr v-for="(row, index) in visibleChanges" :key="index"><td>{{ formatDate(row.changed_at, true) }}</td><td>{{ profileChangeLabels[row.field] || row.field }}</td><td>{{ changeValue(row.field, row.old_value) || '—' }}</td><td>{{ changeValue(row.field, row.new_value) || '—' }}</td></tr></tbody>
          </table>
        </div>
        <p v-else class="muted">За выбранный период изменений нет.</p>
      </section>
    </template>
  </section>
</template>
