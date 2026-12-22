<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import Icon from './Icon.vue'
import Choice from './Choice.vue'
import MeasurementSummary from './MeasurementSummary.vue'
import type { ProfilePayload } from './api/client'
import { dateKey, hrvConditions, hrvMetrics, illnessFrequency, initialAnswers, needsRestq, numberIn, localDay, formatDate, questions, seasons, steps, symptoms, syncopeDetails, validateStep, visibleAnswers, type Answers, type RestqAnswers } from './lib/forms'
import { answerKey, evaluateAssessment, isElevatedPressure, kerdoReading } from './lib/scoring'
import type { Draft, PublicSettings } from './lib/session'
import { restqRequired } from './lib/restq'
import { questionLabel } from './lib/recordFields'
import content from './data/help-content.json'
import measurementGuide from './assets/measurement-guide.png'

const props = defineProps<{ profile: ProfilePayload; draft: Draft | null; settings: PublicSettings; status: string; previousDay?: string; busy: boolean; failure: string }>()
const emit = defineEmits<{ save: [answers: Partial<Answers>, step: number]; complete: [answers: Answers]; close: [] }>()
const step = ref(props.draft?.step ?? 1)
const answers = ref(initialAnswers(props.profile, props.draft?.answers))
const error = ref('')
const heading = ref<HTMLElement>()
const validationAlert = ref<HTMLElement>()
const pressureOrderAlert = ref<HTMLElement>()
const restqSection = ref<HTMLElement>()
let edited = false
let applyingDraft = false
const section = computed(() => steps[step.value - 1])
const showRestq = computed(() => restqRequired(answers.value.tolerance, props.settings.thresholds.tolerance_flag_max))
const blocked = computed(() => needsRestq(answers.value, props.settings))
const urgentQuestion = computed(() => {
  if (!evaluateAssessment(answers.value, props.settings).urgent) return null
  return answers.value.q3_3 === true && answers.value.q3_3_detail.includes('syncope') ? '3.3' : '3.5'
})
const hints: Record<string, string> = Object.fromEntries(content.signs.map(sign => [sign.number, sign.text]))
hints['3.3'] = 'При ответе «Да» отметьте каждый симптом, который был.'
hints['3.4'] = 'Учитывайте измерения в состоянии покоя.'
const formVersion = computed(() => props.draft?.context?.formVersion ?? (props.draft ? 1 : 2))
const today = computed(() => localDay(new Date(props.draft?.started_at || Date.now()), props.draft?.context?.timezone))
const periodStart = computed(() => {
  const end = new Date(today.value + 'T12:00:00Z')
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 1, 1, 12))
  const days = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, 0)).getUTCDate()
  last.setUTCDate(Math.min(end.getUTCDate(), days))
  const monthAgo = last.toISOString().slice(0, 10)
  const previous = props.draft?.context?.previousDay ?? props.previousDay
  const previousDay = previous && previous.length > 10 ? localDay(new Date(previous), props.draft?.context?.timezone) : previous
  return previousDay && previousDay > monthAgo && previousDay <= today.value ? previousDay : monthAgo
})
const pressureLimits = computed(() => ({
  sbp_max: props.settings.thresholds.sbp_max, dbp_max: props.settings.thresholds.dbp_max,
}))
const pressureOrderError = computed(() => {
  const { measured, sbp, dbp } = answers.value.bp
  return measured && numberIn(sbp, 60, 250, 1) && numberIn(dbp, 40, 150, 1) && Number(sbp) <= Number(dbp)
})
const pressure = computed(() => {
  const { measured, sbp, dbp, pulse } = answers.value.bp
  if (!measured || !numberIn(sbp, 60, 250, 1) || !numberIn(dbp, 40, 150, 1) || Number(sbp) <= Number(dbp)) return null
  return { sbp: Number(sbp), dbp: Number(dbp), pulse: numberIn(pulse, 30, 200, 1) ? Number(pulse) : null }
})
const elevatedPressure = computed(() =>
  Boolean(pressure.value && isElevatedPressure(pressure.value.sbp, pressure.value.dbp, pressureLimits.value)))
const kerdo = computed(() => kerdoReading(pressure.value, props.settings))
watch(() => answers.value.hrv.has_device, yes => {
  if (yes && !answers.value.hrv.date) answers.value.hrv.date = dateKey()
})
watch(() => answers.value.bp, () => { if (step.value === 7) error.value = '' }, { deep: true })
watch(showRestq, (show) => { if (!show) delete answers.value.restq }, { flush: 'sync' })
onMounted(() => { if (!props.draft) save() })

function save() {
  if (applyingDraft) return
  edited = true
  emit('save', visibleAnswers(answers.value, showRestq.value), step.value)
}
watch([answers, step], save, { deep: true, flush: 'sync' })
watch(() => props.draft?.client_uuid, () => {
  if (edited || !props.draft) return
  applyingDraft = true
  step.value = props.draft.step
  answers.value = initialAnswers(props.profile, props.draft.answers)
  applyingDraft = false
})

function focusAt(element: HTMLElement | undefined, block: ScrollLogicalPosition) {
  element?.focus({ preventScroll: true })
  element?.scrollIntoView({ block })
}

async function show(index: number) {
  step.value = index
  await nextTick()
  focusAt(heading.value, 'start')
}

function goBack() {
  error.value = ''
  if (step.value > 1) void show(step.value - 1)
  else { save(); emit('close') }
}

async function goNext() {
  if (step.value === 7 && pressureOrderError.value) {
    focusAt(pressureOrderAlert.value, 'nearest')
    return
  }
  error.value = validateStep(step.value, answers.value)
  if (error.value) {
    await nextTick()
    focusAt(validationAlert.value, 'nearest')
    return
  }
  if (blocked.value && (step.value === 2 || step.value === steps.length)) {
    error.value = 'Ответьте на все утверждения RESTQ-Sport, чтобы продолжить.'
    if (step.value !== 2) await show(2)
    else await nextTick()
    focusAt(restqSection.value, 'start')
    return
  }
  if (step.value < steps.length) { await show(step.value + 1); return }
  const invalid = steps.findIndex((_, index) => validateStep(index + 1, answers.value))
  if (invalid !== -1) {
    error.value = validateStep(invalid + 1, answers.value)
    await show(invalid + 1)
  } else {
    save()
    emit('complete', answers.value)
  }
}

function setRestq(value: RestqAnswers) { answers.value.restq = value }
</script>

<template>
  <div class="assessment-layout">
    <div class="page-heading"><span class="icon-tile purple"><Icon name="clipboard" /></span><div><h1>Самооценка</h1><p>Ответьте на вопросы о нагрузке и самочувствии.</p></div></div>
    <div class="wizard-grid">
      <aside class="surface wizard-steps" aria-label="Разделы анкеты">
        <p class="small-caption">Разделы анкеты</p>
        <ol><li v-for="(item, index) in steps" :key="item.short" :aria-current="step === index + 1 ? 'step' : undefined" :class="{ current: step === index + 1, done: step > index + 1 }"><span><Icon v-if="step > index + 1" name="check" :size="14" /><template v-else>{{ index + 1 }}</template></span>{{ item.short }}</li></ol>
      </aside>
      <section class="surface wizard-panel">
        <header class="wizard-progress">
          <div><strong>Шаг {{ step }} из {{ steps.length }}</strong><span>{{ Math.round(step / steps.length * 100) }}%</span></div>
          <progress :value="step" :max="steps.length" aria-label="Прогресс анкеты" />
        </header>
        <form class="form-stack" novalidate @submit.prevent="goNext">
          <div :key="step" class="step-content form-stack">
            <div><h2 ref="heading" tabindex="-1">{{ section.title }}</h2><p class="muted">{{ section.note }}</p></div>
            <div v-if="step === 1" class="form-stack">
              <p class="inline-note">Если в вопросе не указан другой срок, отвечайте за период с {{ formatDate(periodStart) }} по {{ formatDate(today) }}.</p>
              <label>Период сезона<select v-model="answers.season_period" required><option disabled value="">Выберите период</option><option v-for="(label, value) in seasons" :key="value" :value="value">{{ label }}</option></select></label>
              <div class="field-grid"><label>Тренировок в неделю<input v-model.number="answers.trainings_per_week" type="number" min="0" max="21" /></label><label>Часов в неделю<input v-model.number="answers.hours_per_week" type="number" min="0" max="60" step="0.5" /></label></div>
            </div>
            <fieldset v-if="step === 2" class="rating">
              <legend>Как вы оцениваете переносимость тренировочной нагрузки?</legend>
              <div class="rating-row"><label v-for="n in 5" :key="n" class="option"><input v-model="answers.tolerance" type="radio" name="tolerance" :value="n" /><span>{{ n }}</span></label></div>
              <div class="rating-scale"><span>1 – очень плохо</span><span>5 – очень хорошо</span></div>
            </fieldset>
            <label v-if="step === 4 && formVersion > 1">
              Как часто вы болели за последние 6 месяцев?
              <select v-model="answers.q4_4" aria-describedby="illness-frequency-note"><option disabled value="">Выберите вариант</option><option v-for="(label, key) in illnessFrequency" :key="key" :value="key">{{ label }}</option></select>
              <small id="illness-frequency-note" class="muted">Учитывайте и последний месяц. Ответ сохранится в истории.</small>
            </label>
            <template v-for="question in questions[step] || []" :key="question.id">
              <Choice v-model="answers[answerKey(question.id)]" :name="question.id" :question="questionLabel(question.id, question.text, formVersion).replace('{bp}', `${settings.thresholds.sbp_max}/${settings.thresholds.dbp_max}`)" :help="hints[question.id]" />
              <fieldset v-if="question.id === '3.3' && answers.q3_3" class="follow-up">
                <legend>Что именно вы почувствовали?</legend>
                <label v-for="(label, key) in syncopeDetails" :key="key" class="check-label"><input v-model="answers.q3_3_detail" type="checkbox" :value="key" />{{ label }}</label>
              </fieldset>
              <div v-if="question.id === urgentQuestion" class="urgent-banner" role="alert">
                <Icon name="alert" :size="24" />
                <div><strong>Срочная медицинская помощь</strong><p>{{ settings.texts.urgent }}</p></div>
              </div>
            </template>
            <template v-if="step === 4">
              <fieldset v-if="answers.q4_1" class="follow-up">
                <legend>Что вас беспокоило?</legend>
                <label v-for="(label, key) in symptoms" :key="key" class="check-label"><input v-model="answers.q4_2" type="checkbox" :value="key" />{{ label }}</label>
                <label v-if="answers.q4_2.includes('other')">Другой симптом<input v-model.trim="answers.q4_2_other" maxlength="200" /></label>
                <label>Сколько недель назад вы болели?<input v-model.number="answers.q4_3" type="number" min="1" max="4" /><small>Если прошло меньше недели, укажите 1.</small></label>
              </fieldset>
              <label v-if="formVersion === 1">Сколько раз вы болели за последний месяц?<select v-model="answers.q4_4"><option disabled value="">Выберите вариант</option><option v-for="(label, key) in illnessFrequency" :key="key" :value="key">{{ label }}</option></select></label>
            </template>
            <a v-if="step === 5" class="text-button sport-link" :href="measurementGuide" target="_blank" rel="noopener noreferrer">Как измерить давление и пульс</a>
            <div v-if="step === 5" class="field-grid">
              <label>Пульс этим утром, уд/мин <span class="optional">необязательно</span><input v-model.number="answers.morning_pulse_today" type="number" min="30" max="200" /></label>
              <label>Обычный утренний пульс, уд/мин <span class="optional">необязательно</span><input v-model.number="answers.morning_pulse_usual" type="number" min="30" max="200" /></label>
            </div>
            <template v-if="step === 7">
              <Choice v-model="answers.bp.measured" name="bp" question="Вы измерили давление и пульс?" no-label="Нет измерения" />
              <div v-if="answers.bp.measured" class="form-stack">
                <div class="measurement-guide">
                  <p class="muted">Отдохните сидя 5 минут. Запишите средние значения двух измерений тонометром в покое.</p>
                  <details>
                    <summary>Как измерить давление и пульс</summary>
                    <a :href="measurementGuide" target="_blank" rel="noopener noreferrer" class="sport-guide">
                      <img :src="measurementGuide" loading="lazy" width="2000" height="2886" alt="Рисунок 1. Как правильно измерить давление и пульс в покое" />
                    </a>
                  </details>
                </div>
                <div class="field-grid three measurement-fields">
                  <label>Верхнее давление, мм рт. ст.<input v-model.number="answers.bp.sbp" type="number" inputmode="numeric" min="60" max="250" :aria-invalid="pressureOrderError || undefined" :aria-describedby="pressureOrderError ? 'pressure-order-error' : undefined" /></label>
                  <label>Нижнее давление, мм рт. ст.<input v-model.number="answers.bp.dbp" type="number" inputmode="numeric" min="40" max="150" :aria-invalid="pressureOrderError || undefined" :aria-describedby="pressureOrderError ? 'pressure-order-error' : undefined" /></label>
                  <label>Пульс, уд/мин<input v-model.number="answers.bp.pulse" type="number" inputmode="numeric" min="30" max="200" /></label>
                </div>
                <p v-if="pressureOrderError" id="pressure-order-error" ref="pressureOrderAlert" class="error" role="alert" tabindex="-1">Верхнее давление должно быть выше нижнего.</p>
                <MeasurementSummary v-if="elevatedPressure || kerdo" :pressure="pressure" :elevated="elevatedPressure" :limits="pressureLimits" :kerdo="kerdo" preview />
              </div>
            </template>
            <template v-if="step === 8">
              <Choice v-model="answers.hrv.has_device" name="hrv" question="Есть ли у вас данные ВРС?" help="Вариабельность ритма сердца — изменение интервалов между ударами сердца. Если измерения нет, выберите «Нет»." />
              <div v-if="answers.hrv.has_device" class="field-grid">
                <label>ВРС, мс<input v-model.number="answers.hrv.value" type="number" min="5" max="300" step="any" /></label>
                <label>Показатель<select v-model="answers.hrv.metric"><option disabled value="">Выберите показатель</option><option v-for="(label, key) in hrvMetrics" :key="key" :value="key">{{ label }}</option></select></label>
                <label>Условия измерения<select v-model="answers.hrv.conditions"><option disabled value="">Выберите условия</option><option v-for="(label, key) in hrvConditions" :key="key" :value="key">{{ label }}</option></select></label>
                <label>Устройство <span class="optional">необязательно</span><input v-model.trim="answers.hrv.device" maxlength="100" list="hrv-devices" /></label>
                <datalist id="hrv-devices"><option v-for="name in ['Apple Watch', 'Garmin', 'Polar', 'Oura', 'WHOOP', 'Suunto']" :key="name" :value="name" /></datalist>
                <label>Дата измерения<input v-model="answers.hrv.date" type="date" :max="today" /></label>
              </div>
            </template>
            <label v-if="step >= 2 && step <= 6">Комментарий <span class="optional mb-5">необязательно</span><textarea v-model="answers[`comment_${step}`]" rows="3" maxlength="2000" placeholder="Добавьте детали, если хотите" /></label>
            <div v-if="step === 2 && showRestq" ref="restqSection" tabindex="-1" class="wizard-restq">
              <slot name="restq" :current="answers.restq" :save="setRestq" />
            </div>
          </div>
          <p v-if="error || failure" ref="validationAlert" tabindex="-1" class="error wizard-validation" role="alert">{{ error || failure }}</p>
          <div class="wizard-actions"><button type="button" class="button secondary" :disabled="busy" @click="goBack">Назад</button><button class="button primary" :disabled="busy">{{ busy ? 'Сохраняем…' : step < steps.length ? 'Далее' : 'Завершить самооценку' }}</button></div>
        </form>
        <div class="draft-status"><span aria-live="polite">{{ status || `Срок хранения черновика — ${settings.drafts.ttl_hours} ч.` }}</span><button class="text-button" :disabled="busy" @click="save(); emit('close')">Сохранить и выйти</button></div>
      </section>
    </div>
  </div>
</template>
