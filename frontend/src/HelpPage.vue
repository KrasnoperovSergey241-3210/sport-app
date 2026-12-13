<script setup lang="ts">
import type { SportApiClient } from './api/client'
import type { PublicSettings } from './lib/session'
import { frequencyLabels, restqContent } from './lib/restq'
import content from './data/help-content.json'
import guide from './assets/measurement-guide.png'
import PrivacyInfo from './PrivacyInfo.vue'

defineProps<{ settings: PublicSettings | null; api?: SportApiClient }>()
</script>

<template>
  <section class="sport-page" aria-labelledby="sport-help-title">
    <h1 id="sport-help-title">Справка</h1>
    <section class="surface form-panel form-stack"><h2>О приложении</h2>
      <p v-for="(line, index) in content.about" :key="index">{{ index === 0 ? settings?.texts.about || line : line }}</p>
    </section>
    <section class="surface form-panel form-stack" id="measurement-guide">
      <h2>Как измерить давление и пульс</h2>
      <details class="sport-details"><summary>Рисунок с правилами измерения</summary>
        <a :href="guide" target="_blank" rel="noopener noreferrer" class="sport-guide"><img :src="guide" loading="lazy" width="2000" height="2886" alt="Рисунок 1. Как измерить артериальное давление и пульс в покое" /></a>
        <a class="text-button sport-link" :href="guide" target="_blank" rel="noopener noreferrer">Открыть рисунок в полном размере</a>
      </details>
      <details class="sport-details"><summary>Текст инструкции</summary>
        <h3>Артериальное давление</h3>
        <ol>
          <li>Измеряйте утром в одинаковых условиях. Перед измерением отдохните сидя 5 минут. За 30 минут до него воздержитесь от курения, кофе, крепкого чая и тренировок.</li>
          <li>Опритесь на спинку стула, поставьте стопы на пол, положите руку на стол. Держите ноги нескрещёнными.</li>
          <li>Наденьте манжету на обнажённое плечо на уровне сердца, на 2–3 см выше сгиба локтя. Под манжетой должен проходить палец.</li>
          <li>Во время измерения оставайтесь неподвижно и молчите. Сделайте два измерения с интервалом 1–2 минуты и введите средние значения давления и пульса с тонометра.</li>
        </ol>
        <h3>Пульс в покое</h3>
        <p>Положите расслабленную руку ладонью вверх. Указательным и средним пальцами нащупайте пульс в углублении на запястье со стороны большого пальца. Слегка прижмите пальцы и считайте удары 60 секунд. Для утреннего пульса сделайте это сразу после пробуждения. Для расчёта индекса Кердо введите пульс, измеренный тонометром вместе с давлением.</p>
      </details>
    </section>
    <section class="surface form-panel form-stack"><h2>Признаки перетренированности</h2>
      <div class="form-stack">
        <details v-for="sign in content.signs" :key="sign.number" class="sport-details"><summary>{{ sign.title }}</summary><p>{{ sign.text }}</p></details>
      </div>
    </section>
    <section v-if="restqContent" class="surface form-panel form-stack"><h2>Инструкция к RESTQ-Sport</h2>
      <details class="sport-details"><summary>Как отвечать на утверждения</summary>
        <p class="sport-instruction">{{ restqContent.instruction }}</p>
        <ol class="sport-frequency" start="0"><li v-for="(label, value) in frequencyLabels" :key="value">{{ value }} · {{ label }}</li></ol>
      </details>
    </section>
    <section class="surface form-panel form-stack"><h2>Политика конфиденциальности</h2><PrivacyInfo :api="api" /></section>
  </section>
</template>
