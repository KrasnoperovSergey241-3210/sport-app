<script setup lang="ts">
import { ref } from 'vue'
import type { SportApiClient } from './api/client'
import { messageFor } from './lib/session'
import type { Appearance } from './lib/appearance'
import { pinPattern, type Pin } from './lib/pin'
import PrivacyInfo from './PrivacyInfo.vue'

const props = defineProps<{ api: SportApiClient; appearance: Appearance; pin: Pin; accountDeleted: () => Promise<void> }>()
const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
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
const changingAccount = ref<'delete' | 'revoke' | ''>('')
const policyVersion = ref<string | null>(null)

async function loadReminder() {
  loading.value = true
  reminderError.value = ''
  try {
    const reminder = await props.api.getReminderSettings()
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

function setAccountAction(action: typeof changingAccount.value) {
  changingAccount.value = action
  password.value = ''
  confirmed.value = false
  deleteError.value = ''
}

async function deleteAccount() {
  if (!confirmed.value || !changingAccount.value) return
  deleting.value = true
  deleteError.value = ''
  try {
    if (changingAccount.value === 'revoke') await props.api.revokeConsent(password.value)
    else await props.api.deleteAccount(password.value)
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
      <PrivacyInfo />
      <p v-if="policyVersion" class="muted">Версия политики при согласии — {{ policyVersion }}.</p>
    </section>
    <section class="surface form-panel form-stack">
      <h2>Удаление аккаунта</h2>
      <p>При удалении аккаунта или отзыве согласия профиль и история самооценок будут удалены с сервера. Восстановить их будет нельзя.</p>
      <div v-if="!changingAccount" class="sport-options"><button type="button" class="button sport-danger" @click="setAccountAction('delete')">Удалить аккаунт</button><button type="button" class="button secondary" @click="setAccountAction('revoke')">Отозвать согласие</button></div>
      <form v-else class="form-stack" @submit.prevent="deleteAccount">
        <label>Пароль аккаунта<input v-model="password" type="password" autocomplete="current-password" required :disabled="deleting" /></label>
        <label class="check-label"><input v-model="confirmed" type="checkbox" required :disabled="deleting" />Подтверждаю удаление профиля и самооценок</label>
        <p v-if="deleteError" class="error" role="alert">{{ deleteError }}</p>
        <div class="sport-options"><button type="submit" class="button sport-danger" :disabled="deleting || !confirmed">{{ changingAccount === 'revoke' ? 'Отозвать согласие и удалить аккаунт' : 'Удалить данные и аккаунт' }}</button><button type="button" class="button secondary" :disabled="deleting" @click="setAccountAction('')">Отмена</button></div>
      </form>
    </section>
  </section>
</template>
