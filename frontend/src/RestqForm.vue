<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { RestqAnswers } from './lib/forms'
import { frequencyLabels, restqComplete, restqContent, restqItemCount, restqLastPage, restqNumbers, restqPage, restqPageSize, timingLabels, validAnswer } from './lib/restq'

const props = defineProps<{
  current?: RestqAnswers | null
  busy: boolean
}>()
const emit = defineEmits<{
  save: [value: RestqAnswers]
}>()

function firstIncompletePage() {
  const index = restqNumbers.findIndex((number) => !validAnswer(props.current?.answers[number]))
  return index < 0 ? 0 : Math.floor(index / restqPageSize)
}

const page = ref(
  props.current?.timing && Object.keys(props.current.answers).length && !restqComplete(props.current)
    ? firstIncompletePage()
    : -1
)
const heading = ref<HTMLElement>()
const batchHeading = ref<HTMLElement>()
const root = ref<HTMLElement>()
const error = ref('')
const showingComplete = ref(restqComplete(props.current))
const timing = computed(() => props.current?.timing)
const items = computed(() => restqPage(page.value))
const complete = computed(() => restqComplete(props.current))
const answered = computed(
  () => restqNumbers.filter((number) => validAnswer(props.current?.answers[number])).length
)

watch(complete, (value) => {
  if (value && page.value < 0) showingComplete.value = true
})

async function show(next: number) {
  error.value = ''
  page.value = next
  await nextTick()
  const anchor = next < 0 ? heading.value : batchHeading.value
  anchor?.focus({ preventScroll: true })
  anchor?.scrollIntoView({ block: 'start' })
}

function setTiming(value: RestqAnswers['timing']) {
  emit('save', { timing: value, answers: { ...props.current?.answers } })
  error.value = ''
}

function setAnswer(number: number, value: number) {
  if (timing.value) {
    emit('save', {
      timing: timing.value,
      answers: { ...props.current?.answers, [number]: value },
    })
  }
  error.value = ''
}

function advance() {
  if (page.value < 0) {
    if (!timing.value) {
      error.value = 'Укажите, когда вы заполняете опросник.'
      return
    }
    void show(firstIncompletePage())
    return
  }
  const missing = items.value.find((number) => !validAnswer(props.current?.answers[number]))
  if (missing !== undefined) {
    error.value = `Ответьте на утверждение ${missing}.`
    const input = root.value?.querySelector<HTMLElement>(`[name="restq-${missing}"]`)
    input?.focus({ preventScroll: true })
    input?.closest('fieldset')?.scrollIntoView({ block: 'nearest' })
    return
  }
  if (page.value < restqLastPage) {
    void show(page.value + 1)
    return
  }
  if (!complete.value) {
    void show(firstIncompletePage())
    return
  }
  showingComplete.value = true
  void show(-1)
}
</script>

<template>
  <section ref="root" class="sport-restq form-stack" aria-labelledby="restq-title">
    <h3 id="restq-title" ref="heading" tabindex="-1">RESTQ-Sport</h3>

    <template v-if="showingComplete && complete">
      <p role="status">Заполнено {{ restqItemCount }} из {{ restqItemCount }} · {{ timingLabels[timing!] }}</p>
      <button
        v-if="restqContent"
        type="button"
        class="text-button"
        :disabled="busy"
        @click="showingComplete = false; show(-1)"
      >
        Вернуться к ответам RESTQ-Sport
      </button>
    </template>

    <p v-else-if="!restqContent" class="inline-note" role="status">
      Тексты RESTQ-Sport пока не загружены. Сохраните черновик и вернитесь к анкете позже.
    </p>

    <template v-else>
      <template v-if="page < 0">
        <p class="sport-instruction">{{ restqContent.instruction }}</p>

        <fieldset class="restq-timing">
          <legend>Вы заполняете опросник до или после нагрузки?</legend>
          <div class="restq-timing-options">
            <label v-for="(text, value) in timingLabels" :key="value" class="check-label">
              <input
                type="radio"
                name="restq-timing"
                :checked="timing === value"
                :disabled="busy"
                @change="setTiming(value)"
              />{{ text }}
            </label>
          </div>
        </fieldset>
      </template>

      <template v-else>
        <div>
          <h4 ref="batchHeading" tabindex="-1" class="restq-batch">
            Утверждения {{ items[0] }}–{{ items[items.length - 1] }} из {{ restqItemCount }}
          </h4>
          <p class="muted">За последние 3 дня и ночи</p>
          <progress
            :value="answered"
            :max="restqItemCount"
            aria-label="Заполнено утверждений RESTQ-Sport"
          />
        </div>

        <ol class="sport-frequency" start="0">
          <li v-for="(label, value) in frequencyLabels" :key="value">
            {{ value }} · {{ label }}
          </li>
        </ol>

        <fieldset v-for="number in items" :key="number" class="rating sport-rating">
          <legend>{{ number }}. {{ restqContent.statements[number - 1] }}</legend>
          <div class="rating-row">
            <label v-for="(label, value) in frequencyLabels" :key="value" class="option">
              <input
                type="radio"
                :name="`restq-${number}`"
                :aria-label="`${value} — ${label}`"
                :checked="current?.answers[number] === value"
                :disabled="busy"
                @change="setAnswer(number, value)"
              />
              <span aria-hidden="true">{{ value }}</span>
            </label>
          </div>
        </fieldset>
      </template>

      <p v-if="error" class="error" role="alert">{{ error }}</p>

      <div class="sport-options">
        <button
          v-if="page >= 0"
          type="button"
          class="button secondary"
          :disabled="busy"
          @click="show(page - 1)"
        >
          Назад в RESTQ-Sport
        </button>
        <button
          type="button"
          class="button primary"
          :disabled="busy"
          @click="advance"
        >
          {{
            page < 0
              ? (answered && !complete ? 'Продолжить RESTQ-Sport' : 'Открыть утверждения')
              : page === restqLastPage
                ? 'Завершить RESTQ-Sport'
                : 'Следующие утверждения'
          }}
        </button>
      </div>
    </template>
  </section>
</template>