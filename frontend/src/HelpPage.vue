<script setup lang="ts">
import { computed, reactive } from 'vue'
import type { SportApiClient } from './api/client'
import type { PublicSettings } from './lib/session'
import { frequencyLabels, restqContent } from './lib/restq'
import content from './data/help-content.json'
import guide from './assets/measurement-guide.png'
import PrivacyInfo from './PrivacyInfo.vue'
import AboutApplication from './AboutApplication.vue'

defineProps<{ settings: PublicSettings | null; api?: SportApiClient }>()

const openMap = reactive<Record<string, boolean>>({})
const heights = reactive<Record<string, number>>({})
const animating = reactive<Record<string, boolean>>({})
const signRefs = reactive<Record<string, HTMLElement>>({})

const frequencyLine = computed(() =>
  Object.entries(frequencyLabels)
    .map(([value, label]) => `${value} · ${label}`)
    .join('   ')
)

function setSignRef(key: string, el: unknown) {
  if (el instanceof HTMLElement) signRefs[key] = el
}

function toggle(key: string, bodyEl: HTMLElement | null) {
  if (!bodyEl || animating[key]) return
  const isOpen = !!openMap[key]
  animating[key] = true

  if (isOpen) {
    const start = bodyEl.scrollHeight
    heights[key] = start
    requestAnimationFrame(() => {
      heights[key] = 0
    })
    bodyEl.addEventListener('transitionend', () => {
      openMap[key] = false
      animating[key] = false
    }, { once: true })
  } else {
    openMap[key] = true
    heights[key] = 0
    const target = bodyEl.scrollHeight
    requestAnimationFrame(() => {
      heights[key] = target
    })
    bodyEl.addEventListener('transitionend', () => {
      heights[key] = target
      animating[key] = false
    }, { once: true })
  }
}

function bodyStyle(key: string) {
  const open = !!openMap[key]
  const h = heights[key]
  return {
    height: h !== undefined ? `${h}px` : (open ? 'auto' : '0px'),
    opacity: open ? '1' : '0',
  }
}
</script>

<template>
  <section class="sport-page" aria-labelledby="sport-help-title">
    <h1 id="sport-help-title">Справка</h1>
    <AboutApplication :about="settings?.texts.about" />
    <section class="surface form-panel form-stack" id="measurement-guide">
      <h2>Как измерить давление и пульс</h2>

      <div class="sport-details" :class="{ 'is-open': openMap['guide'] }">
        <button type="button" class="sport-details-summary" @click="toggle('guide', $refs.guideBody as HTMLElement)">
          <span class="sport-details-arrow" aria-hidden="true"></span>
          <span>Рисунок с правилами измерения</span>
        </button>
        <div ref="guideBody" class="sport-details-body" :style="bodyStyle('guide')">
          <a :href="guide" target="_blank" rel="noopener noreferrer" class="sport-guide"><img :src="guide" width="2000" height="2886" alt="Рисунок 1. Как измерить артериальное давление и пульс в покое" /></a>
          <a class="text-button sport-link" :href="guide" target="_blank" rel="noopener noreferrer">Открыть рисунок в полном размере</a>
        </div>
      </div>

      <div class="sport-details" :class="{ 'is-open': openMap['instruction'] }">
        <button type="button" class="sport-details-summary" @click="toggle('instruction', $refs.instructionBody as HTMLElement)">
          <span class="sport-details-arrow" aria-hidden="true"></span>
          <span>Текст инструкции</span>
        </button>
        <div ref="instructionBody" class="sport-details-body" :style="bodyStyle('instruction')">
          <h3>Артериальное давление</h3>
          <ol>
            <li>Измеряйте утром в одинаковых условиях. Перед измерением отдохните сидя 5 минут. За 30 минут до него воздержитесь от курения, кофе, крепкого чая и тренировок.</li>
            <li>Опритесь на спинку стула, поставьте стопы на пол, положите руку на стол. Держите ноги нескрещёнными.</li>
            <li>Наденьте манжету на обнажённое плечо на уровне сердца, на 2–3 см выше сгиба локтя. Под манжетой должен проходить палец.</li>
            <li>Во время измерения оставайтесь неподвижно и молчите. Сделайте два измерения с интервалом 1–2 минуты и введите средние значения давления и пульса с тонометра.</li>
          </ol>
          <h3>Пульс в покое</h3>
          <p>Положите расслабленную руку ладонью вверх. Указательным и средним пальцами нащупайте пульс в углублении на запястье со стороны большого пальца. Слегка прижмите пальцы и считайте удары 60 секунд. Для утреннего пульса сделайте это сразу после пробуждения. Для расчёта индекса Кердо введите пульс, измеренный тонометром вместе с давлением.</p>
        </div>
      </div>
    </section>

    <section class="surface form-panel form-stack"><h2>Признаки перетренированности</h2>
      <div class="form-stack">
        <div v-for="sign in content.signs" :key="sign.number" class="sport-details" :class="{ 'is-open': openMap['sign-' + sign.number] }">
          <button type="button" class="sport-details-summary" @click="toggle('sign-' + sign.number, signRefs['sign-' + sign.number])">
            <span class="sport-details-arrow" aria-hidden="true"></span>
            <span>{{ sign.title }}</span>
          </button>
          <div :ref="(el) => setSignRef('sign-' + sign.number, el)" class="sport-details-body" :style="bodyStyle('sign-' + sign.number)">
            <p>{{ sign.text }}</p>
          </div>
        </div>
      </div>
    </section>

    <section v-if="restqContent" class="surface form-panel form-stack"><h2>Инструкция к RESTQ-Sport</h2>
      <div class="sport-details" :class="{ 'is-open': openMap['restq'] }">
        <button type="button" class="sport-details-summary" @click="toggle('restq', $refs.restqBody as HTMLElement)">
          <span class="sport-details-arrow" aria-hidden="true"></span>
          <span>Как отвечать на утверждения</span>
        </button>
        <div ref="restqBody" class="sport-details-body" :style="bodyStyle('restq')">
          <p class="sport-instruction">{{ restqContent.instruction }}</p>
          <p class="sport-frequency-line">{{ frequencyLine }}</p>
        </div>
      </div>
    </section>

    <section class="surface form-panel form-stack"><h2>Политика конфиденциальности</h2><PrivacyInfo :api="api" /></section>
  </section>
</template>