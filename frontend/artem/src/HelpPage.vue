<script setup lang="ts">
import type { PublicSettings } from '../../src/lib/session'
import { frequencyLabels, restqContent } from './restq'
import content from './help-content.json'
import guide from './measurement-guide.png'
import PrivacyInfo from './PrivacyInfo.vue'

defineProps<{ settings: PublicSettings | null }>()
</script>

<template>
  <section class="art-page" aria-labelledby="art-help-title">
    <h1 id="art-help-title">Справка</h1>
    <section class="surface form-panel form-stack"><h2>О приложении</h2>
      <p v-for="(line, index) in content.about" :key="index">{{ index === 0 ? settings?.texts.about || line : line }}</p>
    </section>
    <section class="surface form-panel form-stack" id="measurement-guide">
      <h2>Как измерить давление и пульс</h2>
      <a :href="guide" target="_blank" rel="noopener noreferrer" class="art-guide"><img :src="guide" loading="lazy" width="2000" height="2886" alt="Рисунок 1. Как измерить артериальное давление и пульс в покое" /></a>
      <a class="text-button art-link" :href="guide" target="_blank" rel="noopener noreferrer">Открыть рисунок в полном размере</a>
      <details class="art-details"><summary>Текст инструкции</summary>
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
      <dl class="art-data-list"><div v-for="sign in content.signs" :key="sign.number"><dt>{{ sign.title }}</dt><dd>{{ sign.text }}</dd></div></dl>
    </section>
    <section v-if="restqContent" class="surface form-panel form-stack"><h2>Инструкция к RESTQ-Sport</h2>
      <p class="art-instruction">{{ restqContent.instruction }}</p>
      <ol class="art-frequency" start="0"><li v-for="(label, value) in frequencyLabels" :key="value">{{ value }} · {{ label }}</li></ol>
    </section>
    <section class="surface form-panel form-stack"><h2>Политика конфиденциальности</h2><PrivacyInfo /></section>
  </section>
</template>
