<script setup lang="ts">
import { onScopeDispose, ref, watch } from 'vue'
import Icon from './Icon.vue'
import type { SportApiClient } from './api/client'
import { messageFor } from './lib/session'
import type { ExportData } from './lib/workbook'
import { windowStart, periods } from './lib/history'
import { dateKey } from './lib/forms'

const props = defineProps<{ api: SportApiClient }>()
defineEmits<{ back: [] }>()
const months = ref(0)
const from = ref('')
const to = ref('')
const today = ref(dateKey())
const include = ref(false)
const busy = ref(false)
const error = ref('')
const status = ref('')
const prepared = ref<File>()
const canShare = ref(false)
let url = ''
let revision = 0

function clearExport() {
  revision++
  error.value = ''
  status.value = ''
  prepared.value = undefined
  canShare.value = false
  if (url) URL.revokeObjectURL(url)
  url = ''
}

watch([months, from, to, include], clearExport, { flush: 'sync' })
onScopeDispose(clearExport)

async function download() {
  if (busy.value) return
  clearExport()
  today.value = dateKey()
  const manual = months.value < 0
  const range = manual ? { from: from.value, to: to.value } : { from: windowStart(months.value) || '', to: months.value ? today.value : '' }
  if (manual && (!range.from || !range.to)) { error.value = 'Укажите начальную и конечную даты.'; return }
  if (manual && (range.from > today.value || range.to > today.value)) { error.value = 'Даты выгрузки не могут быть в будущем.'; return }
  if (range.from && range.to && range.from > range.to) { error.value = 'Начальная дата должна быть раньше конечной.'; return }
  busy.value = true
  const current = revision
  try {
    const includeName = include.value
    const [data, { makeWorkbook }] = await Promise.all([
      props.api.getExportData({ include_name: includeName, from: range.from || undefined, to: range.to || undefined }), import('./lib/workbook'),
    ])
    if (revision !== current) return
    const records = data as unknown as ExportData
    if ((range.from || range.to) && !records.assessments.length && !records.profile_changes.length) {
      status.value = 'За выбранный период нет завершённых самооценок и изменений профиля.'
      return
    }
    const { fileName, blob } = makeWorkbook(records, includeName)
    const file = new File([await blob], fileName, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    if (revision !== current) return
    url = URL.createObjectURL(file)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    anchor.click()
    prepared.value = file
    canShare.value = Boolean(navigator.canShare?.({ files: [file] }))
    status.value = records.assessments.length ? 'Файл Excel подготовлен.' : 'За период нет самооценок. Файл содержит данные профиля.'
  } catch (failure) { if (revision === current) error.value = messageFor(failure) }
  finally { busy.value = false }
}
async function share() {
  if (!prepared.value || !canShare.value) return
  const current = revision
  try { await navigator.share({ files: [prepared.value] }) }
  catch (failure) { if (revision === current && (failure as Error).name !== 'AbortError') error.value = 'Не удалось отправить файл. Вы можете скачать его.' }
}
</script>

<template>
  <section class="sport-page sport-export" aria-labelledby="sport-export-title">
    <button class="text-button sport-fit" @click="$emit('back')">Назад</button>
    <h1 id="sport-export-title">Выгрузка в Excel</h1>
    <form class="surface form-panel form-stack" novalidate @submit.prevent="download" @focusin="today = dateKey()">
      <label>Период<select v-model.number="months" aria-label="Период" :disabled="busy"><option v-for="period in periods" :key="period.months" :value="period.months">{{ period.title }}</option><option :value="-1">Задать даты</option></select></label>
      <div v-if="months < 0" class="field-grid sport-export-dates"><label>С даты<input v-model="from" type="date" :max="today" :disabled="busy" required /></label><label>По дату<input v-model="to" type="date" :max="today" :disabled="busy" required /></label></div>
      <div class="sport-export-options">
        <p class="inline-note sport-export-warning" id="sport-export-warning"><Icon name="info" :size="19" /><span>Файл содержит персональные данные и сведения о здоровье. Перед сохранением или отправкой убедитесь, что к нему получат доступ только выбранные вами получатели.</span></p>
        <label class="check-label sport-export-name"><input v-model="include" type="checkbox" :disabled="busy" aria-describedby="sport-export-warning" />Включить ФИО в файл</label>
        <div class="sport-options sport-export-actions"><button type="submit" class="button primary" :disabled="busy" aria-describedby="sport-export-warning"><Icon name="clipboard" :size="18" />{{ busy ? 'Готовим файл…' : 'Скачать Excel' }}</button><button v-if="canShare" type="button" class="button secondary" @click="share">Поделиться файлом</button></div>
      </div>
      <p v-if="status" role="status">{{ status }}</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </form>
  </section>
</template>
