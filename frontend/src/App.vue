<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import Icon from './Icon.vue'
import AuthForm from './AuthForm.vue'
import ProfileForm from './ProfileForm.vue'
import Questionnaire from './Questionnaire.vue'
import TrendChart from './TrendChart.vue'
import AssessmentResult from './AssessmentResult.vue'
import AboutApplication from './AboutApplication.vue'
import { assessmentDay, formatDate, formatDateTime, needsRestq, profileIdentity, seasons, steps, submissionAnswers, type Answers, type Season } from './lib/forms'
import { localResult, messageFor, useSession, type Result } from './lib/session'
import type { ProfilePayload } from './api/client'
import RestqForm from './RestqForm.vue'
import RestqChart from './RestqChart.vue'
import HistoryPage from './HistoryPage.vue'
import ExportPage from './ExportPage.vue'
import HelpPage from './HelpPage.vue'
import SettingsPage from './SettingsPage.vue'
import PinGate from './PinGate.vue'
import { reportHints, resultReport } from './lib/restq'
import { useAppearance } from './lib/appearance'
import { usePin } from './lib/pin'

const pages = ['welcome', 'register', 'login', 'home', 'profile', 'assessment', 'result', 'history', 'export', 'help', 'settings'] as const
type Page = typeof pages[number]
const session = useSession()
const { api, user, profile, home, sports, settings, activeSettings, draft, pending, queue, lastResult, lastCompleted, online, status, syncError, storageBlocked, accountReady, resumableDrafts, draftsReady } = session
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
const draftCleanup = ref<{ keep: string; drafts: { client_uuid: string; updatedAt: number }[] }>()
const draftCleanupError = ref('')
const draftCleanupNotice = ref('')
const exportReturn = ref<'history' | 'settings'>('history')
const viewedPending = computed(() => queue.value.find(row => row.request.client_uuid === (result.value || lastResult.value)?.client_uuid))
const mobilePages = ['home', 'history', 'profile', 'help']

const hasAssessmentSettings = computed(() => Boolean(activeSettings.value || resumableDrafts.value.some(item => item.context?.settings)))

const effectivePage = computed<Page>(() => {
  if (!signedIn.value && !['welcome', 'login', 'register', 'help'].includes(page.value)) return 'welcome'
  if (signedIn.value && ['welcome', 'login', 'register'].includes(page.value)) return 'home'
  if (page.value === 'assessment' && !profile.value.is_complete && accountReady.value) return 'profile'
  if (page.value === 'assessment' && !hasAssessmentSettings.value) return 'home'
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
  return resumableDrafts.value.length ? 'Продолжить самооценку' : 'Пройти самооценку'
})
const dashboardDrafts = computed(() => draftsReady.value
  ? resumableDrafts.value.slice().sort((a, b) => b.updatedAt - a.updatedAt)
  : [])
const dashboardDraft = computed(() => dashboardDrafts.value[0])
const additionalDrafts = computed(() => dashboardDrafts.value.slice(1))
const latest = computed(() => {
  const saved = home.value?.last_assessment
  const queued = queue.value.at(-1)
  const local = queued?.result ?? lastCompleted.value
  if (!local || (saved && Date.parse(local.filled_at) < Date.parse(saved.filled_at))) return saved
  return { id: local.id, client_uuid: local.client_uuid, filled_at: local.filled_at,
    local_date: local.local_date, filled_timezone: local.filled_timezone, red_flag: local.red_flag, urgent: local.urgent, reasons: local.result.reasons }
})
const previousDay = computed(() => home.value?.last_assessment ? assessmentDay(home.value.last_assessment) : undefined)
const trendEntries = computed(() => (home.value?.tolerance_6m || []).map(entry => ({
  date: entry.local_date || entry.date, tolerance: entry.tolerance,
})))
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
const dashboardLinks = [
  { id: 'history', label: 'История', description: 'Записи и динамика', icon: 'trend', tone: 'purple' },
  { id: 'export', label: 'Выгрузить в Excel', description: 'Файл за выбранный период', icon: 'download', tone: 'mint' },
  { id: 'help', label: 'Как измерить давление и пульс', description: 'Инструкция с рисунком', icon: 'pulse', tone: 'peach' },
  { id: 'settings', label: 'Настройки', description: 'Напоминания и оформление', icon: 'shield', tone: 'purple' },
] as const

function go(next: Page) {
  page.value = next
  const hash = `#${next}`
  if (location.hash !== hash) history.pushState(null, '', hash)
  error.value = ''
  confirmDiscard.value = false
  draftCleanup.value = undefined
  draftCleanupError.value = ''
  draftCleanupNotice.value = ''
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

function confirmOlderDraftDeletion() {
  const keep = dashboardDraft.value
  if (!keep || !additionalDrafts.value.length) return
  draftCleanupError.value = ''
  draftCleanupNotice.value = ''
  draftCleanup.value = {
    keep: keep.client_uuid,
    drafts: additionalDrafts.value.map(({ client_uuid, updatedAt }) => ({ client_uuid, updatedAt })),
  }
}

async function deleteOlderDrafts() {
  const cleanup = draftCleanup.value
  if (!cleanup || busy.value) return
  draftCleanup.value = undefined
  if (dashboardDraft.value?.client_uuid !== cleanup.keep) {
    draftCleanupError.value = 'Список черновиков изменился. Проверьте даты и повторите удаление.'
    return
  }
  busy.value = true
  try {
    await session.deleteOlderDrafts(cleanup.keep, cleanup.drafts)
    draftCleanupNotice.value = 'Старые черновики удалены.'
  } catch (failure) { draftCleanupError.value = messageFor(failure) }
  finally { busy.value = false }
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

async function openAssessment({ fresh = false, uid }: { fresh?: boolean; uid?: string } = {}) {
  if (!profile.value.is_complete) { go('profile'); return }
  if (!draftsReady.value) return
  error.value = ''
  const targetUid = fresh ? undefined : (uid ?? resumableDrafts.value[0]?.client_uuid)
  const targetDraft = targetUid ? resumableDrafts.value.find(item => item.client_uuid === targetUid) : undefined
  const availableSettings = targetDraft?.context?.settings ?? settings.value

  if (!availableSettings && online.value) {
    busy.value = true
    try { await session.refreshSettings() }
    catch (failure) { error.value = messageFor(failure); return }
    finally { busy.value = false }
  }

  const resolvedSettings = targetDraft?.context?.settings ?? settings.value
  if (!resolvedSettings) {
    error.value = 'Для начала анкеты нужно загрузить настройки с сервера.'
    return
  }

  if (draft.value && draft.value.expiresAt <= Date.now()) session.expireDraft()
  if (fresh) session.startNewDraft()
  else if (targetDraft) session.selectDraft(targetDraft.client_uuid)
  go('assessment')
}

async function finish(answers: Answers) {
  const cfg = activeSettings.value
  if (!cfg || busy.value) return
  error.value = ''
  const payload = submissionAnswers(answers, cfg)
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
  if (latest.value.client_uuid && queue.value.some(row => row.request.client_uuid === latest.value?.client_uuid)) {
    showQueued(latest.value.client_uuid)
    return
  }
  const id = latest.value.id
  if (!id) return
  busy.value = true
  error.value = ''
  try {
    preliminary.value = false
    if (!online.value) {
      if (!lastCompleted.value || lastCompleted.value.id !== id) { error.value = 'Для просмотра записи понадобится подключение к сети.'; return }
      result.value = lastCompleted.value
    } else {
      result.value = await api.getAssessmentDetail(id) as unknown as Result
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
        <div v-if="effectivePage === 'welcome'" key="welcome" class="public-landing">
          <section class="public-hero hero">
            <div class="hero-content"><span class="hero-tag"><Icon name="pulse" :size="17" /> Дневник спортсмена</span><h1>Самоконтроль<br />спортсмена</h1><button class="mt-20 button light" @click="go('register')">Создать аккаунт</button><p class="age-note">Для спортсменов от 18 лет</p></div>
          </section>
          <AboutApplication :about="settings?.texts.about" />
        </div>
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
          <img v-if="profile.avatar" :src="profile.avatar" alt="" />
          <span v-else-if="avatarInitials" aria-hidden="true">{{ avatarInitials }}</span>
          <Icon v-else name="user" :size="18" />
        </button>
      </header>
      <div v-if="!online" class="inline-note status-note" role="status"><Icon name="wifiOff" /> Офлайн. Сохранённые ответы будут отправлены при подключении и входе в аккаунт.</div>
      <div v-if="storageBlocked" class="inline-note status-note" role="status">Локальное хранилище браузера недоступно. Данные могут не сохраниться при закрытии вкладки или перезагрузке.</div>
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
          <section class="dashboard-hero" aria-labelledby="dashboard-assessment">
            <img class="dashboard-photo" src="/runner.webp" alt="" width="1672" height="941" fetchpriority="high" />
            <div class="dashboard-hero-content">
              <span v-if="dashboardDraft" class="dashboard-hero-status"><Icon name="clock" :size="16" /> Раздел {{ dashboardDraft.step }} из {{ steps.length }}</span>
              <h2 id="dashboard-assessment" v-if="dashboardDraft">Продолжите <span>самооценку</span></h2>
              <h2 id="dashboard-assessment" v-else-if="latest">Проверьте своё <span>самочувствие</span></h2>
              <h2 id="dashboard-assessment" v-else>Первая <span>самооценка</span></h2>
              <p v-if="dashboardDraft">Черновик от <time :datetime="dashboardDraft.started_at">{{ formatDateTime(dashboardDraft.started_at) }}</time></p>
              <p v-else-if="!profile.is_complete">Заполните профиль, чтобы пройти первую самооценку.</p>
              <p v-else-if="!latest">Пройдите первую самооценку, чтобы получить результат и увидеть динамику.</p>
              <p v-else>Ответьте на вопросы о тренировках, восстановлении и самочувствии.</p>
              <div class="dashboard-hero-actions">
                <button class="button light" :disabled="busy || !draftsReady" @click="openAssessment({ uid: dashboardDraft?.client_uuid })">
                  <Icon name="clipboard" :size="19" />{{ draftsReady ? assessmentLabel : 'Загружаем самооценки…' }}<Icon name="chevron" :size="16" />
                </button>
                <button v-if="dashboardDraft && profile.is_complete" class="button hero-secondary" :disabled="busy" @click="openAssessment({ fresh: true })">Начать новую самооценку</button>
              </div>
            </div>
          </section>
          <p v-if="error" class="error" role="alert">{{ error }}</p>
          <div v-if="latest" class="dashboard-overview">
            <div class="metric-grid">
              <article class="surface metric metric-latest" aria-labelledby="latest-assessment">
                <header class="metric-header">
                  <span class="icon-tile" :class="latest?.red_flag ? 'peach' : 'mint'"><Icon name="clipboard" :size="19" /></span>
                  <h2 class="metric-label" id="latest-assessment">Последняя самооценка</h2>
                </header>
                <div class="metric-body">
                  <p class="metric-value">{{ formatDate(assessmentDay(latest)) }}</p>
                  <p class="sport-record-status" :data-status="latest.urgent ? 'urgent' : latest.red_flag ? 'attention' : 'normal'">
                    {{ latest.urgent ? 'Требуется срочная помощь' : latest.red_flag ? 'Рекомендовано обратиться к врачу' : 'По ответам тревожных признаков не выявлено' }}
                  </p>
                </div>
                <div class="metric-actions">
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
          <div class="dashboard-tools">
            <details v-if="additionalDrafts.length" class="dashboard-drafts">
              <summary>Другие черновики ({{ additionalDrafts.length }})<Icon name="chevron" :size="16" /></summary>
              <ul>
                <li v-for="other in additionalDrafts" :key="other.client_uuid">
                  <button type="button" class="surface dashboard-tile" :disabled="busy" @click="openAssessment({ uid: other.client_uuid })">
                    <span class="icon-tile purple"><Icon name="clipboard" /></span>
                    <span>
                      <strong><time :datetime="other.started_at">{{ formatDateTime(other.started_at) }}</time></strong>
                      <small>Раздел {{ other.step }} из {{ steps.length }} · {{ steps[other.step - 1]?.title || 'Самооценка' }}</small>
                    </span>
                    <Icon name="chevron" :size="16" />
                  </button>
                </li>
              </ul>
              <div v-if="draftCleanup" class="draft-cleanup" role="group" aria-labelledby="draft-cleanup-confirmation">
                <p id="draft-cleanup-confirmation">Удалить старые черновики ({{ draftCleanup.drafts.length }})? Последний черновик останется. Удалённые ответы нельзя восстановить.</p>
                <div class="sport-options">
                  <button type="button" class="button secondary" @click="draftCleanup = undefined">Отмена</button>
                  <button type="button" class="button sport-danger" :disabled="busy || !online || !session.authenticated.value" @click="deleteOlderDrafts">Удалить черновики</button>
                </div>
              </div>
              <button v-else type="button" class="button secondary draft-cleanup-trigger" :disabled="busy || !online || !session.authenticated.value" @click="confirmOlderDraftDeletion">Удалить старые черновики</button>
              <p v-if="!online" class="muted draft-cleanup-message">Для удаления черновиков подключитесь к сети.</p>
            </details>
            <p v-if="draftCleanupError" class="error" role="alert">{{ draftCleanupError }}</p>
            <p v-if="draftCleanupNotice" class="muted" role="status">{{ draftCleanupNotice }}</p>
            <nav class="dashboard-links" aria-labelledby="dashboard-actions">
              <h2 id="dashboard-actions">Быстрые действия</h2>
              <ul>
                <li v-for="link in dashboardLinks" :key="link.id">
                  <a class="surface dashboard-tile" :href="`#${link.id}`" @click.prevent="link.id === 'export' ? openExport('history') : go(link.id)">
                    <span class="icon-tile" :class="link.tone"><Icon :name="link.icon" /></span>
                    <span><strong>{{ link.label }}</strong><small>{{ link.description }}</small></span>
                    <Icon name="chevron" :size="16" />
                  </a>
                </li>
              </ul>
            </nav>
          </div>
          <TrendChart v-if="latest" :entries="trendEntries" />
        </section>
        <ProfileForm v-else-if="effectivePage === 'profile'" key="profile" :profile="profile" :sports="sports" :busy="busy" :error="error" :offline="!online || !session.authenticated.value" :save-avatar="session.saveAvatar" @save="saveProfile" />
        <Questionnaire v-else-if="effectivePage === 'assessment' && activeSettings" key="assessment" :profile="profile" :draft="draft" :settings="activeSettings" :previous-day="previousDay" :status="status" :busy="busy" :failure="error" @save="session.saveDraft" @complete="finish" @close="go('home')">
          <template #restq="{ current, save }"><RestqForm :current="current" :busy="busy" @save="save" /></template>
        </Questionnaire>
        <HistoryPage v-else-if="effectivePage === 'history'" key="history" :api="api" :assessment-label="assessmentLabel"
          :assessment-busy="busy || !draftsReady" @assessment="openAssessment()" @export="openExport('history')" />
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
