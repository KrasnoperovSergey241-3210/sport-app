<script setup lang="ts">
import { computed } from 'vue'
import Icon from './Icon.vue'
import type { Result } from './lib/session'

type Measurement = Result['result']

const props = defineProps<{
  pressure?: { sbp: number; dbp: number; pulse: number | null } | null
  elevated?: boolean | null
  limits?: Measurement['blood_pressure_limits']
  kerdo?: Measurement['kerdo']
  preview?: boolean
}>()
const kerdoText = computed(() => {
  const text = props.kerdo?.text
  return text === 'Нормальный баланс регуляции организма' ? '' : text
})
const indexFormat = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
</script>

<template>
  <div class="measurements" :class="{ 'measurements-preview': preview }">
    <section v-if="pressure && (!preview || elevated)" class="measurement-panel" :class="{ 'measurement-attention': elevated }">
      <header class="measurement-heading">
        <Icon :name="elevated ? 'alert' : 'pulse'" :size="21" />
        <h3>{{ elevated ? 'Давление выше порога самооценки' : 'Давление и пульс' }}</h3>
      </header>
      <dl v-if="!preview" class="measurement-values">
        <div :class="{ 'measurement-above': limits && pressure.sbp > limits.sbp_max }">
          <dt>Верхнее давление</dt><dd>{{ pressure.sbp }} <span>мм рт. ст.</span></dd>
        </div>
        <div :class="{ 'measurement-above': limits && pressure.dbp > limits.dbp_max }">
          <dt>Нижнее давление</dt><dd>{{ pressure.dbp }} <span>мм рт. ст.</span></dd>
        </div>
        <div><dt>Пульс</dt><dd>{{ pressure.pulse }} <span>уд/мин</span></dd></div>
      </dl>
      <p v-if="elevated" :role="preview ? 'status' : undefined">
        <strong v-if="preview">{{ pressure.sbp }}/{{ pressure.dbp }} мм рт. ст. </strong>
        <template v-if="preview">Сверьте значения с показаниями тонометра. </template>
        <span v-if="limits">Приложение отмечает верхнее давление выше {{ limits.sbp_max }} или нижнее выше {{ limits.dbp_max }} мм рт. ст. </span>
        Покажите результаты спортивному врачу.
      </p>
    </section>
    <p v-else-if="!pressure && !preview" class="measurement-panel muted">Давление и пульс не измерялись. Индекс Кердо не рассчитан.</p>
    <section v-if="kerdo" class="measurement-panel measurement-index">
      <header class="measurement-heading">
        <h3>Индекс Кердо</h3><span class="measurement-index-value">{{ indexFormat.format(kerdo.value) }}</span>
      </header>
      <p><strong>{{ kerdo.title }}</strong><template v-if="kerdoText"> · {{ kerdoText }}</template></p>
      <p class="muted">Индекс оценивает вегетативную регуляцию по нижнему давлению и пульсу. Уровень давления оценивается отдельно.</p>
    </section>
  </div>
</template>
