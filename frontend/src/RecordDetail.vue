<script setup lang="ts">
import { computed } from 'vue'
import AssessmentResult from './AssessmentResult.vue'
import { formatDate, illnessFrequency, hrvConditions, hrvMetrics, seasons } from './lib/forms'
import { numberFormat, type EntryDetail } from './lib/history'
import { answerText, extraAnswers, illnessPeriod, questionLabel, questionsForRecord } from './lib/recordFields'
import { frequencyLabels, reportHints, restqContent, restqNumbers } from './lib/restq'
import RestqChart from './RestqChart.vue'

const props = defineProps<{ detail: EntryDetail }>()
defineEmits<{ back: [] }>()
const answers = computed(() => [
  ...questionsForRecord.map(({ id, text, key }) => ({ title: `${id}. ${questionLabel(id, text, props.detail.form_version)}`, value: answerText(props.detail.answers[key]) })),
  { title: `Частота заболеваний ${illnessPeriod(props.detail.form_version)}`,
    value: illnessFrequency[props.detail.answers.q4_4 as keyof typeof illnessFrequency] ?? '' },
  ...extraAnswers.map(({ title, read }) => ({ title, value: answerText(read(props.detail.answers)) })),
].filter(({ value }) => value !== ''))
</script>

<template>
  <div class="sport-page">
    <button class="button secondary sport-fit" @click="$emit('back')">К списку записей</button>
    <AssessmentResult :assessment="detail" :preliminary="false" :pending="false" @home="$emit('back')">
      <template #home-label>К списку записей</template>
      <template #restq><RestqChart :report="detail.restq" :hints="reportHints(detail)" /></template>
    </AssessmentResult>
    <section class="surface form-panel form-stack">
      <h2>Параметры на дату самооценки</h2>
      <dl class="sport-data-list">
        <div><dt>Вид спорта</dt><dd>{{ detail.sport.name }}</dd></div>
        <div><dt>Возраст</dt><dd>{{ detail.age }}</dd></div>
        <div><dt>Период сезона</dt><dd>{{ seasons[detail.season_period] }}</dd></div>
        <div><dt>Тренировок в неделю</dt><dd>{{ detail.trainings_per_week }}</dd></div>
        <div><dt>Часов в неделю</dt><dd>{{ numberFormat.format(detail.hours_per_week) }}</dd></div>
        <div><dt>Переносимость</dt><dd>{{ detail.tolerance }} из 5</dd></div>
        <div v-if="detail.hrv.value !== null"><dt>ВРС</dt><dd>{{ numberFormat.format(detail.hrv.value) }} мс · {{ detail.hrv.metric ? hrvMetrics[detail.hrv.metric] : 'Показатель неизвестен' }}<template v-if="detail.hrv.device"> · {{ detail.hrv.device }}</template><template v-if="detail.hrv.date"> · {{ formatDate(detail.hrv.date) }}</template><template v-if="detail.hrv.conditions"> · {{ hrvConditions[detail.hrv.conditions] }}</template></dd></div>
        <div v-else><dt>ВРС</dt><dd>Не измерялась</dd></div>
      </dl>
      <details class="sport-details"><summary>Ответы самооценки</summary>
        <dl class="sport-answer-list"><div v-for="row in answers" :key="row.title"><dt>{{ row.title }}</dt><dd>{{ row.value }}</dd></div></dl>
      </details>
      <details v-if="detail.restq?.answers" class="sport-details"><summary>Ответы RESTQ-Sport</summary>
        <dl class="sport-answer-list"><div v-for="number in restqNumbers" :key="number"><dt>{{ restqContent ? `${number}. ${restqContent.statements[number - 1]}` : `Утверждение ${number}` }}</dt><dd>{{ detail.restq.answers[number] }} · {{ frequencyLabels[detail.restq.answers[number]] }}</dd></div></dl>
      </details>
    </section>
  </div>
</template>
