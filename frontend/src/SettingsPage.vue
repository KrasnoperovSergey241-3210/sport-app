<script setup lang="ts">
import { ref } from 'vue'
import type { SportApiClient } from './api/client'
import { messageFor } from './lib/session'
import type { Appearance } from './lib/appearance'
import { pinPattern, type Pin } from './lib/pin'
import { connectPush, disconnectPush, getPushSubscription, pushSupported } from './lib/webPush'
import PrivacyInfo from './PrivacyInfo.vue'

const props = defineProps<{ api: SportApiClient; appearance: Appearance; pin: Pin; accountDeleted: () => Promise<void>; pending: number }>()
const emit = defineEmits<{ export: [] }>()
const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
const pushKey = ref('')
const pushOn = ref(false)
const pushBusy = ref(false)
const pushError = ref('')
const supportsPush = pushSupported()
void getPushSubscription().then(subscription => { pushOn.value = Boolean(subscription) }).catch(() => {})

async function togglePush() {
  pushBusy.value = true
  pushError.value = ''
  try {
    if (pushOn.value) await disconnectPush(props.api)
    else await connectPush(props.api, pushKey.value)
  } catch (error) { pushError.value = (error as Error).message }
  finally {
    pushOn.value = Boolean(await getPushSubscription().catch(() => null))
    pushBusy.value = false
  }
}

const time = ref('09:00')
const zone = ref(browserZone)
const ready = ref(false)
const loading = ref(false)
const saving = ref(false)
const reminderStatus = ref('')
const reminderError = ref('')
const pinStatus = ref('')
const pinError = ref('')
const pinBusy = ref(false)
const currentPin = ref('')
const newPin = ref('')
const repeatPin = ref('')
const password = ref('')
const deleteError = ref('')
const deleting = ref(false)
const confirmed = ref(false)
const confirmingDeletion = ref(false)
const policyVersion = ref<string | null>(null)

async function loadReminder() {
  loading.value = true
  reminderError.value = ''
  try {
    const reminder = await props.api.getReminderSettings()
    pushKey.value = reminder.web_push_key ?? ''
    time.value = reminder.notify_time
    zone.value = reminder.timezone
    ready.value = true
  } catch (failure) { reminderError.value = messageFor(failure) }
  finally { loading.value = false }
}
void loadReminder()
void props.api.getAccountInfo().then((account) => { policyVersion.value = account.policy_version }).catch(() => {})

async function saveReminder() {
  saving.value = true
  reminderError.value = ''
  reminderStatus.value = ''
  try {
    const reminder = await props.api.updateReminderSettings({ notify_time: time.value, timezone: zone.value.trim() })
    zone.value = reminder.timezone
    time.value = reminder.notify_time
    reminderStatus.value = 'Время напоминаний сохранено.'
  } catch (failure) { reminderError.value = messageFor(failure) }
  finally { saving.value = false }
}

async function savePin(remove = false) {
  pinError.value = ''
  pinStatus.value = ''
  if (!remove && newPin.value !== repeatPin.value) { pinError.value = 'PIN и подтверждение не совпадают.'; return }
  pinBusy.value = true
  try {
    await props.pin.update(currentPin.value, remove ? null : newPin.value)
    currentPin.value = newPin.value = repeatPin.value = ''
    pinStatus.value = remove ? 'Блокировка по PIN отключена.' : 'PIN сохранён.'
  } catch (failure) { pinError.value = (failure as Error).message }
  finally { pinBusy.value = false }
}

function setDeletionConfirmation(open: boolean) {
  confirmingDeletion.value = open
  password.value = ''
  confirmed.value = false
  deleteError.value = ''
}

async function deleteAccount() {
  if (!confirmed.value || !confirmingDeletion.value || deleting.value) return
  deleting.value = true
  deleteError.value = ''
  try {
    await props.api.revokeConsent(password.value)
    await props.accountDeleted()
  } catch (failure) { deleteError.value = messageFor(failure) }
  finally { deleting.value = false; password.value = '' }
}
</script>

<template>
  <section class="sport-page" aria-labelledby="sport-settings-title">
    <h1 id="sport-settings-title">Настройки</h1>
    <section class="surface form-panel form-stack">
      <h2>Напоминания</h2>
      <p v-if="!supportsPush" class="muted">Уведомления недоступны в этом браузере.</p>
      <p v-else-if="ready && !pushKey" class="muted">На стенде ещё не настроена доставка уведомлений.</p>
      <div v-else-if="ready" class="sport-options"><button class="button secondary" :disabled="pushBusy" @click="togglePush">{{ pushOn ? 'Отключить уведомления' : 'Включить уведомления' }}</button></div>
      <p v-if="pushError" class="error" role="alert">{{ pushError }}</p>
      <p v-if="loading" role="status">Загружаем настройки…</p>
      <form v-if="ready" class="form-stack" @submit.prevent="saveReminder">
        <div class="field-grid">
          <label>Время напоминаний<input v-model="time" type="time" required :disabled="saving" /></label>
          <label>Часовой пояс<input v-model="zone" list="sport-timezones" maxlength="64" required :disabled="saving" /></label>
          <datalist id="sport-timezones"><option v-for="name in [...new Set([browserZone, 'UTC', ...zones])]" :key="name" :value="name" /></datalist>
        </div>
        <div class="sport-options"><button type="submit" class="button primary" :disabled="saving">Сохранить время</button><button type="button" class="button secondary" :disabled="saving" @click="zone = browserZone">Часовой пояс устройства</button></div>
      </form>
      <p v-if="reminderStatus" role="status">{{ reminderStatus }}</p>
      <p v-if="reminderError" class="error" role="alert">{{ reminderError }}</p>
      <button v-if="!ready && !loading && reminderError" class="button secondary sport-fit" @click="loadReminder">Повторить</button>
    </section>
    <section class="surface form-panel form-stack">
      <h2>Внешний вид</h2>
      <label>Тема<select v-model="appearance.theme" aria-label="Тема"><option value="system">Как в системе</option><option value="light">Светлая</option><option value="dark">Тёмная</option></select></label>
      <label class="check-label"><input v-model="appearance.largeText" type="checkbox" />Увеличенный шрифт</label>
      <label class="check-label"><input v-model="appearance.contrast" type="checkbox" />Повышенная контрастность</label>
    </section>
    <section class="surface form-panel form-stack">
      <h2>PIN-код</h2>
      <p>PIN блокирует приложение в этом браузере после перезагрузки и пяти минут бездействия.</p>
      <p v-if="!pin.supported" class="muted">Установить PIN можно при подключении по HTTPS или через localhost.</p>
      <form v-else class="form-stack" @submit.prevent="savePin()">
        <label v-if="pin.enabled.value">Текущий PIN<input v-model="currentPin" type="password" inputmode="numeric" autocomplete="off" :pattern="pinPattern" maxlength="8" required /></label>
        <div class="field-grid">
          <label>Новый PIN (4–8 цифр)<input v-model="newPin" type="password" inputmode="numeric" autocomplete="off" :pattern="pinPattern" maxlength="8" required /></label>
          <label>Повторите PIN<input v-model="repeatPin" type="password" inputmode="numeric" autocomplete="off" :pattern="pinPattern" maxlength="8" required /></label>
        </div>
        <div class="sport-options"><button type="submit" class="button primary" :disabled="pinBusy">Сохранить PIN</button><button v-if="pin.enabled.value" type="button" class="button secondary" :disabled="pinBusy || !currentPin" @click="savePin(true)">Отключить PIN</button></div>
      </form>
      <p v-if="pinStatus" role="status">{{ pinStatus }}</p>
      <p v-if="pinError" class="error" role="alert">{{ pinError }}</p>
    </section>
    <section class="surface form-panel form-stack"><h2>Политика конфиденциальности</h2>
      <PrivacyInfo :api="api" />
      <p v-if="policyVersion" class="muted">Версия политики при согласии — {{ policyVersion }}.</p>
    </section>
    <section class="surface form-panel form-stack">
      <h2>Удаление аккаунта</h2>
      <p>Удаление аккаунта также отзывает согласие на обработку персональных данных. Профиль и история самооценок будут удалены без возможности восстановления.</p>
      <p v-if="pending" class="inline-note">Есть неотправленные самооценки. Отправьте их перед выгрузкой. При удалении аккаунта локальные записи тоже будут удалены.</p>
      <button class="text-button sport-fit" @click="emit('export')">Выгрузить данные в Excel перед удалением</button>
      <div v-if="!confirmingDeletion" class="sport-options">
        <button type="button" class="button sport-danger" @click="setDeletionConfirmation(true)">Удалить аккаунт</button>
      </div>
      <form v-else class="form-stack" @submit.prevent="deleteAccount">
        <label>Пароль аккаунта<input v-model="password" type="password" autocomplete="current-password" required :disabled="deleting" /></label>
        <label class="check-label"><input v-model="confirmed" type="checkbox" required :disabled="deleting" />Подтверждаю удаление аккаунта и отзыв согласия</label>
        <p v-if="deleteError" class="error" role="alert">{{ deleteError }}</p>
        <div class="sport-options">
          <button type="submit" class="button sport-danger" :disabled="deleting || !confirmed">{{ deleting ? 'Удаляем…' : 'Удалить данные и аккаунт' }}</button>
          <button type="button" class="button secondary" :disabled="deleting" @click="setDeletionConfirmation(false)">Отмена</button>
        </div>
      </form>
    </section>
  </section>
</template>
