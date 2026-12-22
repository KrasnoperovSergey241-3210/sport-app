<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import Icon from './Icon.vue'
import SportPicker from './SportPicker.vue'
import type { ProfilePayload, SportItem } from './api/client'
import { dateKey, numberIn, profileIdentity, seasons, validateProfile } from './lib/forms'
import { ageOnDate, experienceYears } from './lib/scoring'
import { messageFor } from './lib/session'

const props = defineProps<{ profile: ProfilePayload; sports: SportItem[]; busy: boolean; error: string; offline: boolean; saveAvatar: (avatar: string) => Promise<void> }>()
const emit = defineEmits<{ save: [data: ProfilePayload] }>()
const data = reactive({ ...props.profile })
const identity = computed(() => profileIdentity(data.first_name, data.last_name))
const sport = ref(props.profile.sport ? String(props.profile.sport) : props.profile.sport_custom ? 'other' : '')
const validation = ref('')
const photoInput = ref<HTMLInputElement>()
const pendingAvatar = ref<string | null>(null)
const photoBusy = ref(false)
const photoError = ref('')
const photoNotice = ref('')
const displayAvatar = computed(() => pendingAvatar.value ?? props.profile.avatar ?? '')

async function choosePhoto(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  photoError.value = ''
  photoNotice.value = ''
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
    photoError.value = 'Выберите изображение JPG, PNG или WebP размером до 10 МБ.'
    return
  }
  photoBusy.value = true
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const side = Math.min(image.naturalWidth, image.naturalHeight)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 512
    const context = canvas.getContext('2d')
    if (!context || !side) throw new Error('Не удалось открыть изображение.')
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 512, 512)
    pendingAvatar.value = canvas.toDataURL('image/jpeg', .85)
  } catch {
    photoError.value = 'Не удалось открыть изображение. Попробуйте выбрать другой файл.'
  } finally {
    URL.revokeObjectURL(url)
    photoBusy.value = false
  }
}

function removePhoto() {
  pendingAvatar.value = ''
  photoError.value = ''
  photoNotice.value = ''
}

function cancelPhoto() {
  pendingAvatar.value = null
  photoError.value = ''
}

async function savePhoto() {
  if (pendingAvatar.value === null) return true
  photoBusy.value = true
  photoError.value = ''
  try {
    const removed = !pendingAvatar.value
    await props.saveAvatar(pendingAvatar.value)
    pendingAvatar.value = null
    photoNotice.value = removed ? 'Фото удалено.' : 'Фото профиля обновлено.'
    return true
  } catch (failure) {
    photoError.value = messageFor(failure)
    return false
  } finally {
    photoBusy.value = false
  }
}

const age = computed(() => data.birth_date ? ageOnDate(data.birth_date, dateKey()) : null)
const total = computed(() => age.value !== null && numberIn(data.start_age_any, 0, age.value, 1) ? experienceYears(age.value, Number(data.start_age_any)) : null)
const experience = computed(() => age.value !== null && numberIn(data.start_age_sport, 0, age.value, 1) ? experienceYears(age.value, Number(data.start_age_sport)) : null)

async function submit() {
  const payload: ProfilePayload = {
    first_name: data.first_name?.trim(), last_name: data.last_name?.trim(), middle_name: data.middle_name?.trim() ?? '',
    sex: data.sex, birth_date: data.birth_date, sport: sport.value && sport.value !== 'other' ? Number(sport.value) : null,
    sport_custom: sport.value === 'other' ? data.sport_custom?.trim() : '', season_period: data.season_period,
    start_age_any: data.start_age_any, start_age_sport: data.start_age_sport, trainings_per_week: data.trainings_per_week, hours_per_week: data.hours_per_week,
  }
  validation.value = validateProfile(payload)
  if (!validation.value && await savePhoto()) emit('save', payload)
}
</script>

<template>
  <section class="profile-view">
    <header class="profile-banner">
      <div class="profile-banner-content">
        <button type="button" class="profile-emblem" :class="{ 'profile-emblem-named': identity.initials }" :aria-label="displayAvatar ? 'Изменить фото профиля' : 'Добавить фото профиля'" :disabled="busy || offline || photoBusy" @click="photoInput?.click()">
          <img v-if="displayAvatar" :src="displayAvatar" alt="Фото профиля" />
          <span v-else-if="identity.initials">{{ identity.initials }}</span>
          <Icon v-else name="user" :size="27" />
          <span class="profile-photo-camera" aria-hidden="true"><Icon name="camera" :size="15" /></span>
        </button>
        <div class="profile-banner-copy">
          <Transition name="profile-name" mode="out-in">
            <h1 :key="identity.name ? 'named' : 'empty'">{{ identity.name || 'Заполните профиль' }}</h1>
          </Transition>
          <p>Личные данные, спортивный стаж и тренировочный режим</p>
        </div>
      </div>
      <div class="profile-photo-actions">
        <input ref="photoInput" class="sr-only" type="file" accept="image/jpeg,image/png,image/webp" tabindex="-1" aria-label="Выберите фото профиля" :disabled="busy || offline || photoBusy" @change="choosePhoto" />
        <div class="profile-photo-buttons">
          <button type="button" class="button profile-photo-button" :disabled="busy || offline || photoBusy" @click="photoInput?.click()"><Icon name="camera" :size="17" />{{ displayAvatar ? 'Изменить фото' : 'Добавить фото' }}</button>
          <button v-if="displayAvatar" type="button" class="button profile-photo-button" :disabled="busy || offline || photoBusy" @click="removePhoto">Удалить фото</button>
        </div>
        <div v-if="pendingAvatar !== null" class="profile-photo-buttons">
          <button type="button" class="button light" :disabled="busy || offline || photoBusy" @click="savePhoto">{{ photoBusy ? 'Сохраняем…' : 'Сохранить фото' }}</button>
          <button type="button" class="button profile-photo-button" :disabled="photoBusy" @click="cancelPhoto">Отмена</button>
        </div>
        <p v-if="photoError" class="profile-photo-feedback" role="alert">{{ photoError }}</p>
        <p v-else-if="photoNotice" class="profile-photo-feedback" role="status"><Icon name="check" :size="16" />{{ photoNotice }}</p>
      </div>
    </header>
    <form class="surface form-panel form-stack" @submit.prevent="submit">
      <h2>Личные данные</h2>
      <div class="field-grid three">
        <label>Фамилия<input v-model.trim="data.last_name" autocomplete="family-name" maxlength="100" required /></label>
        <label>Имя<input v-model.trim="data.first_name" autocomplete="given-name" maxlength="100" required /></label>
        <label>
          <span class="field-label">Отчество <span class="optional">необязательно</span></span>
          <input v-model.trim="data.middle_name" autocomplete="additional-name" maxlength="100" />
        </label>
      </div>
      <div class="field-grid">
        <label>Дата рождения<input v-model="data.birth_date" type="date" min="1900-01-01" :max="dateKey()" autocomplete="bday" required /></label>
        <label>Пол<select v-model="data.sex" required><option disabled value="">Выберите пол</option><option value="female">Женский</option><option value="male">Мужской</option></select></label>
      </div>
      <hr />
      <h2>Тренировки</h2>
      <div class="field-grid">
        <SportPicker v-model="sport" :sports="sports" :saved-name="data.sport_name" :disabled="busy" />
        <label>Период сезона<select v-model="data.season_period" required><option disabled value="">Выберите период</option><option v-for="(label, value) in seasons" :key="value" :value="value">{{ label }}</option></select></label>
      </div>
      <label v-if="sport === 'other'">Название вида спорта<input v-model.trim="data.sport_custom" maxlength="200" required /></label>
      <div class="field-grid">
        <label>Возраст начала занятий спортом<input v-model.number="data.start_age_any" type="number" min="0" :max="Math.min(age ?? 100, 100)" required /></label>
        <label>Возраст начала занятий этим видом спорта<input v-model.number="data.start_age_sport" type="number" min="0" :max="Math.min(age ?? 100, 100)" required /></label>
        <label>Тренировок в неделю<input v-model.number="data.trainings_per_week" type="number" min="0" max="21" required /></label>
        <label>Часов в неделю<input v-model.number="data.hours_per_week" type="number" min="0" max="60" step="0.5" required /></label>
      </div>
      <div v-if="age !== null && age >= 18" class="profile-facts"><span>Возраст <strong>{{ age }}</strong></span><span>Общий стаж, лет <strong>{{ total !== null && total >= 0 ? total : '—' }}</strong></span><span>Стаж в этом виде спорта, лет <strong>{{ experience !== null && experience >= 0 ? experience : '—' }}</strong></span></div>
      <p v-if="offline" class="inline-note">Для сохранения профиля понадобится подключение к сети.</p>
      <p v-if="validation || error" class="error" role="alert">{{ validation || error }}</p>
      <div class="form-actions"><button class="button primary" :disabled="busy || offline || photoBusy">{{ busy ? 'Сохраняем…' : 'Сохранить профиль' }}</button></div>
    </form>
  </section>
</template>