<script setup lang="ts">
import { computed } from 'vue'
import { formatDate, seasons } from './lib/forms'
import { chartDate, chartDay, numberFormat, type SeasonBand, type Series } from './lib/history'

const props = defineProps<{ series: Series[]; season: SeasonBand[]; start: number; end: number; bounds?: [number, number]; label: string; interactive?: boolean }>()
const emit = defineEmits<{ open: [id: string] }>()
const colors = ['var(--sport-series-1)', 'var(--sport-series-2)', 'var(--sport-series-3)']
const ordered = computed(() => props.series.map((series) => ({
  ...series,
  points: series.points.filter(({ date }) => chartDay(date) >= props.start && chartDay(date) <= props.end)
    .slice().sort((a, b) => chartDay(a.date) - chartDay(b.date) || Date.parse(a.date) - Date.parse(b.date)),
})).filter(({ points }) => points.length))
const domain = computed(() => {
  if (props.bounds) return props.bounds
  const values = ordered.value.flatMap(({ points }) => points.map(({ value }) => value))
  const min = Math.min(...values)
  const max = Math.max(...values)
  const padding = Math.max(1, (max - min) * .1)
  return [Math.floor(min - padding), Math.ceil(max + padding)]
})
const width = 560, height = 172
const left = 64, right = width - 18
const x = (day: number) => left + (day - props.start) / Math.max(1, props.end - props.start) * (right - left)
const y = (value: number) => 13 + (domain.value[1] - value) / (domain.value[1] - domain.value[0]) * (height - 43)
const ticks = computed(() => Array.from({ length: 5 }, (_, i) => domain.value[0] + (domain.value[1] - domain.value[0]) * i / 4))
const days = computed(() => [...new Set([props.start, Math.round((props.start + props.end) / 2), props.end])])
</script>

<template>
  <div v-if="ordered.length" class="sport-history-chart">
    <div class="sport-history-plot">
    <svg :viewBox="`0 0 ${width} ${height}`" preserveAspectRatio="xMidYMid meet" :role="interactive ? 'group' : 'img'" :aria-label="label">
      <rect v-for="band in season" :key="band.start" :x="x(band.start)" y="13" :width="x(band.end) - x(band.start)" :height="height - 43" :class="`sport-season-${band.season}`" />
      <line v-for="tick in ticks" :key="tick" :x1="left" :x2="right" :y1="y(tick)" :y2="y(tick)" class="sport-grid-line" vector-effect="non-scaling-stroke" />
      <g v-for="(row, index) in ordered" :key="row.key" :style="{ color: colors[index % colors.length] }">
        <polyline :points="row.points.map(point => `${x(chartDay(point.date))},${y(point.value)}`).join(' ')" fill="none" stroke="currentColor" stroke-width="2.5" :stroke-dasharray="index === 1 ? '6 3' : index === 2 ? '2 3' : undefined" />
        <circle v-for="point in row.points" :key="point.id" :cx="x(chartDay(point.date))" :cy="y(point.value)" r="4" fill="currentColor" :class="{ 'history-point': interactive }"
          :role="interactive ? 'button' : undefined" :tabindex="interactive ? 0 : undefined"
          :aria-label="interactive ? `Открыть запись. ${row.title}, ${formatDate(point.date)}, ${numberFormat.format(point.value)}` : undefined"
          @click="interactive && emit('open', point.id)" @keydown.enter.prevent="interactive && emit('open', point.id)"
          @keydown.space.prevent="interactive && emit('open', point.id)"><title>{{ row.title }} · {{ formatDate(point.date, point.date.length > 10) }} · {{ numberFormat.format(point.value) }}</title></circle>
      </g>
    </svg>
    <span v-for="tick in ticks" :key="tick" class="sport-history-y" :style="{ left: `${left / width * 100}%`, top: `${y(tick) / height * 100}%` }" aria-hidden="true">{{ numberFormat.format(tick) }}</span>
    <span v-for="(day, index) in days" :key="day" class="sport-history-x" :class="{ 'axis-start': index === 0, 'axis-end': index > 0 && index === days.length - 1 }"
      :style="{ left: `${x(day) / width * 100}%` }" aria-hidden="true">{{ formatDate(chartDate(day)) }}</span>
    </div>
    <ul class="sport-legend" aria-label="Ряды данных">
      <li v-for="(row, index) in ordered" :key="row.key"><span :style="{ color: colors[index % colors.length], borderTopStyle: index === 1 ? 'dashed' : index === 2 ? 'dotted' : 'solid' }" />{{ row.title }}</li>
    </ul>
    <ul v-if="season.length" class="sport-legend" aria-label="Периоды сезона">
      <li v-for="item in [...new Set(season.map(band => band.season))]" :key="item"><span :class="`sport-season-${item}`" />{{ seasons[item] }}</li>
    </ul>
    <details class="sport-details">
      <summary>Значения графика</summary>
      <div class="sport-table-wrap">
        <table class="sport-table"><thead><tr><th scope="col">Дата</th><th scope="col">Показатель</th><th scope="col">Значение</th></tr></thead>
          <tbody><template v-for="row in ordered" :key="row.key"><tr v-for="point in row.points" :key="point.id"><td>{{ formatDate(point.date, point.date.length > 10) }}</td><td>{{ row.title }}</td><td>{{ numberFormat.format(point.value) }}</td></tr></template></tbody>
        </table>
      </div>
      <ul v-if="season.length" class="sport-season-list"><li v-for="band in season" :key="band.start">{{ formatDate(chartDate(band.start)) }} – {{ formatDate(chartDate(band.end)) }} · {{ seasons[band.season] }}</li></ul>
    </details>
  </div>
  <p v-else class="empty-chart">За выбранный период данных нет.</p>
</template>
