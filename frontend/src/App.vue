<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import Icon from './Icon.vue'
import AuthForm from './AuthForm.vue'
import ProfileForm from './ProfileForm.vue'
import Questionnaire from './Questionnaire.vue'
import TrendChart from './TrendChart.vue'
import AssessmentResult from './AssessmentResult.vue'
import { formatDate, formatDateTime, needsRestq, profileIdentity, seasons, submissionAnswers, type Answers, type Season } from './lib/forms'
import { localResult, messageFor, useSession, type Result } from './lib/session'
import type { ProfilePayload } from './api/client'
import RestqForm from './RestqForm.vue'
import RestqChart from './RestqChart.vue'
import HistoryPage from './HistoryPage.vue'
import ExportPage from './ExportPage.vue'
import HelpPage from './HelpPage.vue'
import SettingsPage from './SettingsPage.vue'
import PinGate from './PinGate.vue'
import { reportHints, resultReport, restqRequired } from './lib/restq'
import { useAppearance } from './lib/appearance'
import { usePin } from './lib/pin'

const pages = ['welcome', 'register', 'login', 'home', 'profile', 'assessment', 'result', 'history', 'export', 'help', 'settings'] as const
type Page = typeof pages[number]
const session = useSession()
const { api, user, profile, home, sports, settings, activeSettings, draft, pending, queue, lastResult, online, status, syncError, accountReady } = session
const signedIn = computed(() => Boolean(user.value))
const appearance = useAppearance()
const pin = usePin(user)
const pageFromHash = () => pages.find((value) => location.hash === `#${value}`)
const page = ref<Page>(pageFromHash() || (signedIn.value ? 'home' : 'welcome'))
const busy = ref(false)
const error = ref('')
const result = ref<Result | null>(null)
const preliminary = ref(false)
const main = ref<HTMLElement>()
const showLogout = ref(false)
const confirmDiscard = ref(false)
const exportReturn = ref<'history' | 'settings'>('history')
const viewedPending = computed(() => queue.value.find(row => row.request.client_uuid === (result.value || lastResult.value)?.client_uuid))
const mobilePages = ['home', 'history', 'profile', 'help']

const effectivePage = computed<Page>(() => {
  if (!signedIn.value && !['welcome', 'login', 'register', 'help'].includes(page.value)) return 'welcome'
  if (signedIn.value && ['welcome', 'login', 'register'].includes(page.value)) return 'home'
  if (page.value === 'assessment' && !profile.value.is_complete && accountReady.value) return 'profile'
  if (page.value === 'assessment' && !settings.value) return 'home'
  if (page.value === 'result' && !(result.value || lastResult.value)) return 'home'
  return page.value
})
const dateLabel = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date()).replace(/^./u, (letter) => letter.toLocaleUpperCase('ru-RU'))
const season = computed(() => home.value?.season_period || profile.value.season_period)
const avatarInitials = computed(() => profileIdentity(
  profile.value.first_name?.trim() || home.value?.first_name,
  profile.value.last_name,
).initials)
const assessmentLabel = computed(() => {
  if (!profile.value.is_complete) return 'Заполнить профиль'
  return draft.value ? 'Продолжить самооценку' : 'Пройти самооценку'
})
const latest = computed(() => home.value?.last_assessment)
const reasonsOpen = ref(false)
const reasonsButton = ref<HTMLButtonElement>()
const reasonsHeading = ref<HTMLElement>()
watch(() => latest.value?.id, () => { reasonsOpen.value = false })

async function toggleReasons() {
  reasonsOpen.value = !reasonsOpen.value
  if (!reasonsOpen.value) return
  await nextTick()
  const heading = reasonsHeading.value
  if (!heading) return
  heading.focus({ preventScroll: true })
  const { top, bottom } = heading.getBoundingClientRect()
  if (top < 80 || bottom > window.innerHeight - 80) heading.scrollIntoView({ block: 'start' })
}

async function closeReasons() {
  reasonsOpen.value = false
  await nextTick()
  reasonsButton.value?.focus()
}

const navItems = [
  { id: 'home', label: 'Главная', icon: 'home' },
  { id: 'assessment', label: 'Самооценка', icon: 'clipboard' },
  { id: 'history', label: 'История', icon: 'trend' },
  { id: 'export', label: 'Выгрузка', icon: 'clipboard' },
  { id: 'profile', label: 'Мой профиль', icon: 'user' },
  { id: 'help', label: 'Справка', icon: 'info' },
  { id: 'settings', label: 'Настройки', icon: 'shield' },
] as const

function go(next: Page) {
  page.value = next
  const hash = `#${next}`
  if (location.hash !== hash) history.pushState(null, '', hash)
  error.value = ''
  confirmDiscard.value = false
}

window.addEventListener('popstate', () => { page.value = pageFromHash() || (signedIn.value ? 'home' : 'welcome'); error.value = '' })
watch(user, (account, previous) => {
  if (!previous || account === previous) return
  result.value = null
  preliminary.value = false
  showLogout.value = false
  go(account ? 'home' : 'login')
})
watch(effectivePage, async () => {
  await nextTick()
  main.value?.focus({ preventScroll: true })
  window.scrollTo({ top: 0 })
})
watch(lastResult, current => {
  if (current && !preliminary.value && (!result.value || result.value.client_uuid === current.client_uuid)) result.value = current
})

async function setSeason(event: Event) {
  try {
    await api.setSeasonPeriod((event.target as HTMLSelectElement).value as Season)
    await session.refreshHome()
  } catch (failure) { error.value = messageFor(failure) }
}

function openExport(from: typeof exportReturn.value) {
  exportReturn.value = from
  go('export')
}

function recoverPending() {
  const value = viewedPending.value
  if (value && session.copyPending(value.request.client_uuid)) go('assessment')
}

async function discardViewedPending() {
  if (!viewedPending.value) return
  try {
    await session.discardPending(viewedPending.value.request.client_uuid)
    confirmDiscard.value = false
    result.value = null
    go('home')
  } catch (failure) { error.value = messageFor(failure) }
}

function downloadPending() {
  if (!viewedPending.value) return
  const blob = new Blob([JSON.stringify(viewedPending.value.request, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'Самооценка-не-отправлена.json'
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function showQueued(uid: string) {
  const entry = queue.value.find(row => row.request.client_uuid === uid)
  if (!entry) return
  preliminary.value = false
  result.value = entry.result
  go('result')
}


async function authenticated(code: string) {
  busy.value = true
  try {
    await session.enterAccount(code)
    go(profile.value.is_complete || !accountReady.value ? 'home' : 'profile')
  } finally { busy.value = false }
}

async function saveProfile(data: ProfilePayload) {
  busy.value = true
  error.value = ''
  try { await session.saveProfile(data); go('home') }
  catch (failure) { error.value = messageFor(failure) }
  finally { busy.value = false }
}

async function openAssessment() {
  if (!profile.value.is_complete) { go('profile'); return }
  if (!settings.value && online.value) {
    busy.value = true
    try { await session.refreshSettings() }
    catch (failure) { error.value = messageFor(failure); return }
    finally { busy.value = false }
  }
  if (!settings.value) { error.value = 'Для начала анкеты нужно загрузить настройки с сервера.'; return }
  if (draft.value && draft.value.expiresAt <= Date.now()) session.expireDraft()
  go('assessment')
}

async function finish(answers: Answers) {
  const cfg = activeSettings.value
  if (!cfg || busy.value) return
  error.value = ''
  const payload = submissionAnswers(answers)
  const requiresRestq = restqRequired(answers.tolerance, cfg.thresholds.tolerance_flag_max)
  if (!requiresRestq) delete payload.restq
  if (needsRestq(answers, cfg)) {
    preliminary.value = true
    result.value = localResult({ client_uuid: draft.value!.client_uuid, answers: payload }, cfg)
    go('result')
    return
  }
  busy.value = true
  try {
    preliminary.value = false
    result.value = (await session.complete(payload)).result
    go('result')
  } catch (failure) { error.value = messageFor(failure) }
  finally { busy.value = false }
}

async function openResult() {
  if (!latest.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    preliminary.value = false
    if (!online.value) {
      if (!lastResult.value || lastResult.value.id !== latest.value.id) { error.value = 'Для просмотра записи понадобится подключение к сети.'; return }
      result.value = lastResult.value
    } else {
      result.value = await api.getAssessmentDetail(latest.value.id) as unknown as Result
    }
    go('result')
  } catch (failure) { error.value = messageFor(failure) }
  finally { busy.value = false }
}

async function accountDeleted() {
  pin.remove()
  await session.logout({ accountDeleted: true })
  go('welcome')
}

async function exit() {
  if (pending.value && !showLogout.value) { showLogout.value = true; return }
  showLogout.value = false
  busy.value = true
  try {
    await session.logout()
    result.value = null
    preliminary.value = false
    go('welcome')
  } finally { busy.value = false }
}
</script>

<template>
  <div v-if="session.starting.value" class="public-shell">
    <p class="muted" role="status">Проверяем вход…</p>
  </div>
  <PinGate v-else-if="signedIn && pin.locked.value" :pin="pin" :pending="Boolean(pending)" @sign-out="session.logout()" />
  <div v-else-if="!signedIn" class="public-shell">
    <header class="public-header">
      <a class="brand" href="#welcome" @click.prevent="go('welcome')"><span class="brand-mark"><Icon name="pulse" :size="22" /></span><span>Пульс</span></a>
      <div class="sport-options">
        <button v-if="effectivePage !== 'help'" class="text-button" @click="go('help')">Справка</button>
        <button v-if="effectivePage === 'welcome'" class="button secondary" @click="go('login')">Войти</button>
        <button v-else class="text-button" @click="go('welcome')">На главную</button>
      </div>
    </header>
    <main ref="main" tabindex="-1" class="public-main">
      <Transition name="page" mode="out-in">
        <section v-if="effectivePage === 'welcome'" key="welcome" class="public-hero hero">
          <div class="hero-content"><span class="hero-tag"><Icon name="pulse" :size="17" /> Дневник спортсмена</span><h1>Самоконтроль<br />спортсмена</h1><p>Оценивайте самочувствие, следите за переносимостью нагрузки и замечайте изменения на протяжении сезона.</p><button class="button light" @click="go('register')">Создать аккаунт</button><p class="age-note">Для спортсменов от 18 лет</p></div>
        </section>
        <HelpPage v-else-if="effectivePage === 'help'" key="help" :settings="settings" :api="api" />
        <AuthForm v-else :key="effectivePage" :api="api" :registration="effectivePage === 'register'" @authenticated="authenticated" />
      </Transition>
    </main>
  </div>
  <div v-else class="app-shell">
    <aside class="sidebar">
      <a class="brand" href="#home" @click.prevent="go('home')"><span class="brand-mark"><Icon name="pulse" :size="22" /></span><span>Пульс<small>Дневник спортсмена</small></span></a>
      <nav aria-label="Основная навигация"><button v-for="item in navItems" :key="item.id" class="nav-item" :class="{ active: effectivePage === item.id || (item.id === 'assessment' && effectivePage === 'result') }" :aria-current="effectivePage === item.id ? 'page' : undefined" :disabled="busy" @click="item.id === 'assessment' ? openAssessment() : go(item.id)"><Icon :name="item.icon" :size="19" /><span>{{ item.label }}</span></button></nav>
      <div class="sidebar-bottom">
        <button v-if="pin.enabled.value" class="nav-item" @click="pin.lock()"><Icon name="shield" :size="19" />Заблокировать</button>
        <button class="nav-item" :disabled="busy" @click="exit"><Icon name="logOut" :size="19" /><span>Выйти</span></button>
      </div>
    </aside>
    <nav class="mobile-nav" aria-label="Навигация на телефоне">
      <button v-for="item in navItems.filter(item => mobilePages.includes(item.id))" :key="item.id" class="nav-item"
        :class="{ active: effectivePage === item.id }" :aria-current="effectivePage === item.id ? 'page' : undefined"
        :disabled="busy" @click="go(item.id)">
        <Icon :name="item.icon" :size="19" /><span>{{ item.id === 'profile' ? 'Профиль' : item.label }}</span>
      </button>
    </nav>
    <main ref="main" tabindex="-1" class="workspace">
      <header class="topbar">
        <button class="text-button mobile-settings" @click="go('settings')">Настройки</button>
        <span class="top-date"><Icon name="calendar" :size="17" />{{ dateLabel }}</span>
        <button class="avatar" aria-label="Мой профиль" :disabled="busy" @click="go('profile')">
          <span v-if="avatarInitials" aria-hidden="true">{{ avatarInitials }}</span>
          <Icon v-else name="user" :size="18" />
        </button>
      </header>
      <div v-if="!online" class="inline-note status-note" role="status"><Icon name="wifiOff" /> Офлайн. Сохранённые ответы будут отправлены при подключении и входе в аккаунт.</div>
      <div v-if="online && !session.authenticated.value" class="inline-note status-note" role="status">
        Войдите в аккаунт, чтобы отправить сохранённые ответы.
        <button class="text-button" @click="session.logout()">Перейти ко входу</button>
      </div>
      <section v-if="pending" class="inline-note status-note" aria-label="Очередь самооценок">
        <div><p role="status">{{ syncError || `Ожидают отправки: ${queue.length}` }}</p>
          <button v-for="row in queue" :key="row.request.client_uuid" class="text-button" @click="showQueued(row.request.client_uuid)">
            {{ formatDateTime(row.result.filled_at) }} · {{ session.queueErrors.value[row.request.client_uuid] ? 'Ошибка отправки' : 'Ожидает отправки' }}
          </button>
          <button v-if="online && session.authenticated.value" class="text-button" @click="session.synchronize">Повторить отправку</button>
          <div v-if="viewedPending && session.queueErrors.value[viewedPending.request.client_uuid]" class="form-stack">
            <p>{{ session.queueErrors.value[viewedPending.request.client_uuid] }}</p>
            <p>Копия содержит сведения о здоровье. При переносе в черновик проверьте ответы перед отправкой.</p>
            <button class="text-button" @click="downloadPending">Скачать копию ответов</button>
            <button class="text-button" @click="recoverPending">Перенести ответы в новый черновик</button>
            <button v-if="!confirmDiscard" class="text-button" @click="confirmDiscard = true">Удалить из очереди</button>
            <div v-else class="sport-options"><button class="button secondary" @click="confirmDiscard = false">Оставить</button>
              <button class="button sport-danger" @click="discardViewedPending">Подтвердить удаление ответов с устройства</button></div>
          </div>
        </div>
      </section>
      <div v-if="!accountReady" class="surface form-panel"><p role="status">{{ syncError || 'Загружаем профиль…' }}</p><button v-if="online && session.authenticated.value" class="button secondary" @click="session.refreshHome">Повторить</button></div>
      <Transition v-else name="page" mode="out-in">
        <section v-if="effectivePage === 'home'" key="home" class="dashboard">
          <div class="dashboard-heading"><h1>{{ profile.first_name || home?.first_name ? `Привет, ${profile.first_name || home?.first_name}!` : 'Самоконтроль спортсмена' }}</h1><p>Ваше самочувствие и тренировочный сезон</p></div>
          <section class="hero dashboard-hero"><div class="hero-content"><span class="hero-tag"><Icon name="pulse" :size="17" /> Самоконтроль</span><h2>{{ draft ? 'Продолжите самооценку' : 'Проверьте своё самочувствие' }}</h2><p>Ответьте на вопросы о тренировках, восстановлении и самочувствии.</p><button class="button light" :disabled="busy" @click="openAssessment"><Icon name="clipboard" :size="18" />{{ assessmentLabel }}</button></div></section>
          <p v-if="error" class="error" role="alert">{{ error }}</p>
          <div v-if="session.otherDrafts.value.length" class="sport-options">
            <button v-for="other in session.otherDrafts.value" :key="other.client_uuid" class="button secondary"
              @click="session.selectDraft(other.client_uuid); openAssessment()">Черновик от {{ formatDateTime(other.started_at) }}</button>
          </div>
          <div class="dashboard-overview">
            <div class="metric-grid">
              <article class="surface metric metric-latest" aria-labelledby="latest-assessment">
                <header class="metric-header">
                  <span class="icon-tile" :class="latest?.red_flag ? 'peach' : 'mint'"><Icon name="clipboard" :size="19" /></span>
                  <h2 class="metric-label" id="latest-assessment">Последняя самооценка</h2>
                </header>
                <div class="metric-body">
                  <p class="metric-value">{{ latest ? formatDate(latest.filled_at) : 'Записей пока нет' }}</p>
                  <p v-if="latest" class="sport-record-status" :data-status="latest.urgent ? 'urgent' : latest.red_flag ? 'attention' : 'normal'">
                    {{ latest.urgent ? 'Требуется срочная помощь' : latest.red_flag ? 'Рекомендовано обратиться к врачу' : 'По ответам тревожных признаков не выявлено' }}
                  </p>
                </div>
                <div v-if="latest" class="metric-actions">
                  <button class="text-button metric-action" :disabled="busy" @click="openResult">Посмотреть результат</button>
                  <button v-if="latest.reasons?.length" ref="reasonsButton" class="text-button metric-action metric-toggle"
                    :aria-expanded="reasonsOpen" aria-controls="assessment-reasons" @click="toggleReasons">
                    Причины ({{ latest.reasons.length }})<Icon name="chevron" :size="15" />
                  </button>
                </div>
              </article>
              <article class="surface metric" aria-labelledby="next-assessment">
                <header class="metric-header">
                  <span class="icon-tile peach"><Icon name="calendar" :size="19" /></span>
                  <h2 class="metric-label" id="next-assessment">Следующая самооценка</h2>
                </header>
                <div class="metric-body">
                  <p class="metric-value">{{ home?.next_assessment ? formatDate(home.next_assessment.date) : 'После первой записи' }}</p>
                  <span v-if="home?.next_assessment" class="due-tag" :class="{ overdue: home.next_assessment.overdue }">
                    {{ home.next_assessment.overdue ? 'Срок прошёл' : home.next_assessment.days_left === 0 ? 'Сегодня' : `Осталось дней: ${home.next_assessment.days_left}` }}
                  </span>
                  <p v-if="home?.next_assessment && home.next_assessment.days_left > 0" class="metric-note">Самооценку можно пройти в любой день.</p>
                </div>
              </article>
              <article class="surface metric" aria-labelledby="season-label">
                <header class="metric-header">
                  <span class="icon-tile purple"><Icon name="flag" :size="19" /></span>
                  <h2 class="metric-label" id="season-label">Период сезона</h2>
                </header>
                <div class="metric-body">
                  <select aria-label="Изменить период сезона" :value="season || ''" :disabled="!online || !session.authenticated.value" @change="setSeason">
                    <option disabled value="">Выбрать период</option>
                    <option v-for="(label, value) in seasons" :key="value" :value="value">{{ label }}</option>
                  </select>
                </div>
              </article>
            </div>
            <section v-if="latest?.reasons?.length" v-show="reasonsOpen" class="surface metric-reasons"
              id="assessment-reasons" aria-labelledby="assessment-reasons-title" @keydown.esc="closeReasons">
              <header class="metric-reasons-header">
                <h2 ref="reasonsHeading" id="assessment-reasons-title" tabindex="-1">Что повлияло на результат</h2>
                <button class="button secondary metric-reasons-close" aria-label="Свернуть причины" @click="closeReasons">
                  <Icon name="x" :size="19" />
                </button>
              </header>
              <ul><li v-for="reason in latest.reasons" :key="reason">{{ reason }}</li></ul>
            </section>
          </div>
          <nav class="dashboard-links" aria-label="Быстрые действия">
            <a class="button secondary" href="#history" @click.prevent="go('history')">История</a>
            <a class="button secondary" href="#export" @click.prevent="openExport('history')">Выгрузить в Excel</a>
            <a class="button secondary" href="#help" @click.prevent="go('help')">Как измерить давление и пульс</a>
            <a class="button secondary" href="#settings" @click.prevent="go('settings')">Настройки</a>
          </nav>
          <TrendChart :entries="home?.tolerance_6m || []" />
        </section>
        <ProfileForm v-else-if="effectivePage === 'profile'" key="profile" :profile="profile" :sports="sports" :busy="busy" :error="error" :offline="!online || !session.authenticated.value" @save="saveProfile" />
        <Questionnaire v-else-if="effectivePage === 'assessment' && activeSettings" key="assessment" :profile="profile" :draft="draft" :settings="activeSettings" :previous-day="home?.last_assessment?.filled_at" :status="status" :busy="busy" :failure="error" @save="session.saveDraft" @complete="finish" @close="go('home')">
          <template #restq="{ current, save }"><RestqForm :current="current" :busy="busy" @save="save" /></template>
        </Questionnaire>
        <HistoryPage v-else-if="effectivePage === 'history'" key="history" :api="api" :assessment-label="assessmentLabel"
          :assessment-busy="busy" @assessment="openAssessment" @export="openExport('history')" />
        <ExportPage v-else-if="effectivePage === 'export'" key="export" :api="api" @back="go(exportReturn)" />
        <HelpPage v-else-if="effectivePage === 'help'" key="help" :settings="settings" :api="api" />
        <SettingsPage v-else-if="effectivePage === 'settings'" key="settings" :api="api" :appearance="appearance" :pin="pin" :account-deleted="accountDeleted" :pending="queue.length" @export="openExport('settings')" />
        <AssessmentResult v-else-if="effectivePage === 'result' && (result || lastResult)" key="result" :assessment="(result || lastResult)!" :preliminary="preliminary" :pending="Boolean(viewedPending)" @home="go('home')" @resume="openAssessment">
          <template #restq><RestqChart :report="resultReport((result || lastResult)!, viewedPending?.request.answers.restq)" :hints="reportHints((result || lastResult)!)" /></template>
        </AssessmentResult>
      </Transition>
      <div v-if="showLogout" class="overlay" @click.self="showLogout = false"><div class="surface form-panel dialog" role="alertdialog" aria-modal="true" aria-label="Выход из аккаунта" @keydown.esc="showLogout = false"><h2>Выйти из аккаунта?</h2><p>Неотправленные самооценки останутся в этом браузере. Войдите в тот же аккаунт, чтобы их отправить.</p><div class="form-actions"><button class="button secondary" @click="showLogout = false">Остаться</button><button class="button primary" @click="exit">Выйти</button></div></div></div>
    </main>
  </div>
</template>
