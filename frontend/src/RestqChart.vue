<script setup lang="ts">
import { computed } from 'vue'
import { defaultHints, timingLabels, type RestqReport } from './lib/restq'

const props = defineProps<{ report: RestqReport | null; hints?: Partial<typeof defaultHints> | null }>()
const hints = computed(() => ({ ...defaultHints, ...props.hints }))
const numberOptions = { minimumFractionDigits: 2, maximumFractionDigits: 2 }
const format = new Intl.NumberFormat('ru-RU', numberOptions)
const balanceFormat = new Intl.NumberFormat('ru-RU', { ...numberOptions, signDisplay: 'exceptZero' })
</script>

<template>
  <section v-if="report" class="surface form-panel form-stack sport-restq-chart" aria-label="Результат RESTQ-Sport">
    <header><h2>Профиль RESTQ-Sport</h2><p class="muted">{{ timingLabels[report.timing] }} · средний балл шкал от 0 до 6</p></header>
    <p>{{ hints.stress }} {{ hints.recovery }}</p>
    <div class="sport-bar-axis" aria-hidden="true"><div/><div><span v-for="tick in 7" :key="tick">{{ tick - 1 }}</span></div><div/></div>
    <div v-for="block in report.blocks" :key="block.code" class="sport-chart-block" :data-kind="block.code === 'OS' || block.code === 'SS' ? 'stress' : 'recovery'">
      <h3>{{ block.name }} <span>{{ format.format(block.mean) }}</span></h3>
      <ul class="sport-bars" :aria-label="block.name">
        <li v-for="scale in report.scales.filter(row => row.block === block.code)" :key="scale.no">
          <span>{{ scale.name }}</span><div class="sport-bar" aria-hidden="true"><div :style="{ width: `${scale.mean / 6 * 100}%` }" /></div><strong>{{ format.format(scale.mean) }}</strong>
        </li>
      </ul>
    </div>
    <dl class="sport-metrics">
      <div><dt>Суммарный стресс</dt><dd>{{ format.format(report.total_stress) }}</dd></div>
      <div><dt>Суммарное восстановление</dt><dd>{{ format.format(report.total_recovery) }}</dd></div>
      <div><dt>Баланс</dt><dd>{{ balanceFormat.format(report.balance) }}</dd></div>
    </dl>
    <p class="muted">{{ hints.balance }}</p>
  </section>
</template>
