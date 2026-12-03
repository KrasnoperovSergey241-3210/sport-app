<script setup lang="ts">
import { onScopeDispose, ref } from 'vue'
import type { SportApiClient } from '../../src/api/client'
import { messageFor } from '../../src/lib/session'
import type { ExportData } from '../workbook'
import { windowStart, periods } from './history'
import { dateKey } from '../../src/lib/forms'

const props = defineProps<{ api: SportApiClient }>()
const months = ref(0)
const from = ref('')
const to = ref('')
const include = ref(false)
const busy = ref(false)
const error = ref('')
const status = ref('')
const prepared = ref<File>()
const canShare = ref(false)
let url = ''
let disposed = false

onScopeDispose(() => { disposed = true; if (url) URL.revokeObjectURL(url) })

async function download() {
  error.value = ''
  status.value = ''
  prepared.value = undefined
  canShare.value = false
  const range = months.value < 0 ? { from: from.value, to: to.value } : { from: windowStart(months.value) || '', to: months.value ? dateKey() : '' }
  if (range.from && range.to && range.from > range.to) { error.value = 'Начальная дата должна быть раньше конечной.'; return }
  busy.value = true
  try {
    const includeName = include.value
    // The API filters by server dates. Apply the range to local dates when creating the file.
    const [data, { makeWorkbook }] = await Promise.all([
      props.api.getExportData({ include_name: includeName }), import('../workbook'),
    ])
    const { fileName, blob } = makeWorkbook(data as unknown as ExportData, includeName, range)
    const file = new File([await blob], fileName, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    if (disposed) return
    if (url) URL.revokeObjectURL(url)
    url = URL.createObjectURL(file)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    anchor.click()
    prepared.value = file
    canShare.value = Boolean(navigator.canShare?.({ files: [file] }))
    status.value = 'Файл Excel подготовлен.'
  } catch (failure) { error.value = messageFor(failure) }
  finally { busy.value = false }
}
async function share() {
  if (!prepared.value || !canShare.value) return
  try { await navigator.share({ files: [prepared.value] }) }
  catch (failure) { if ((failure as Error).name !== 'AbortError') error.value = 'Не удалось отправить файл. Вы можете скачать его.' }
}
</script>

<template>
  <section class="art-page" aria-labelledby="art-export-title">
    <h1 id="art-export-title">Выгрузка в Excel</h1>
    <form class="surface form-panel form-stack" @submit.prevent="download" @change="prepared = undefined; canShare = false; status = ''">
      <label>Период<select v-model.number="months" aria-label="Период" :disabled="busy"><option v-for="period in periods" :key="period.months" :value="period.months">{{ period.title }}</option><option :value="-1">Задать даты</option></select></label>
      <div v-if="months < 0" class="field-grid"><label>С даты<input v-model="from" type="date" :disabled="busy" /></label><label>По дату<input v-model="to" type="date" :disabled="busy" /></label></div>
      <p class="inline-note" id="art-export-warning">Файл содержит персональные данные и сведения о здоровье. Перед сохранением или отправкой убедитесь, что к нему получат доступ только выбранные вами получатели.</p>
      <label class="check-label"><input v-model="include" type="checkbox" :disabled="busy" aria-describedby="art-export-warning" />Включить ФИО в файл</label>
      <div class="art-options"><button type="submit" class="button primary" :disabled="busy" aria-describedby="art-export-warning">{{ busy ? 'Готовим файл…' : 'Скачать Excel' }}</button><button v-if="canShare" type="button" class="button secondary" @click="share">Поделиться файлом</button></div>
      <p v-if="status" role="status">{{ status }}</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </form>
  </section>
</template>
