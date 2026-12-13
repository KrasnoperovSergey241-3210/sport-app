import { computed, ref, toRaw } from 'vue'
import { ApiError, SportApiClient, type AssessmentCompleteRequest, type ProfilePayload, type SportItem, type TokenStorage } from '../api/client'
import { evaluateAssessment, kerdoClass, kerdoIndex, nextDueDays, recommendation, type SettingsConfig } from './scoring'
import { localDay, type Answers, type Season } from './forms'
import { readOffline, readOfflineGroup, removeOffline, saveOffline } from './offlineStorage'
import { disconnectPush } from './webPush'

export interface PublicSettings extends SettingsConfig {
  drafts: { ttl_hours: number }
  texts: SettingsConfig['texts'] & {
    about: string; age_restriction: string; urgent: string; flag: string; ok: string; flag_reasons_title: string; disclaimer: string
    kerdo: Record<string, { title: string; text: string }>
    restq_hints?: { stress: string; recovery: string; balance: string }
  }
}

export interface Result {
  client_uuid?: string
  id?: string
  red_flag: boolean
  urgent: boolean
  filled_at: string
  local_date?: string | null
  result: {
    urgent_message: string | null
    summary: string
    reasons_title: string | null
    reasons: string[]
    blood_pressure: { sbp: number; dbp: number; pulse: number } | null
    blood_pressure_elevated?: boolean | null
    blood_pressure_limits?: { sbp_max: number; dbp_max: number } | null
    kerdo: { value: number; title: string; text: string } | null
    restq_hints?: PublicSettings["texts"]["restq_hints"]
    disclaimer: string
    next_due_date: string
  }
}

interface Home {
  first_name: string
  season_period?: Season
  last_assessment: { id: string; filled_at: string; red_flag: boolean; urgent: boolean; reasons: string[] } | null
  next_assessment: { date: string; days_left: number; overdue: boolean } | null
  tolerance_6m: { date: string; tolerance: number }[]
}

interface AssessmentContext {
  settings: PublicSettings
  settingsVersion: number
  rulesContext?: string
  formVersion: number
  timezone: string
  profileContext?: string
  previousDay?: string
}

export interface Draft {
  context?: AssessmentContext
  serverRevision?: string
  step: number
  client_uuid: string
  started_at: string
  answers: Partial<Answers>
  updatedAt: number
  expiresAt: number
  dirty: boolean
}

const key = 'sport-pulse:'
const offlineUserKey = key + 'offline-user'
const pendingLogoutKey = key + 'pending-logout'
function read<T>(name: string): T | null {
  try { return JSON.parse(sessionStorage.getItem(key + name) || 'null') as T | null }
  catch { return null }
}

function store(name: string, value: unknown): boolean {
  try {
    if (value === null) sessionStorage.removeItem(key + name)
    else sessionStorage.setItem(key + name, JSON.stringify(value))
    return true
  } catch { return false }
}

function snapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(toRaw(value))) as T
}

export function messageFor(error: unknown): string {
  if (error instanceof ApiError && ['policy_unavailable', 'registration_mail_unavailable', 'otp_delivery'].includes(error.code)) {
    return error.message
  }
  if (error instanceof ApiError && error.status < 500) {
    const collect = (value: unknown): string[] => {
      if (typeof value === 'string') return [value]
      if (value && typeof value === 'object') return Object.values(value).flatMap(collect)
      return []
    }
    const detail = collect(error.errors).join(' ')
    return detail || (/[а-яё]/i.test(error.message) ? error.message : 'Проверьте данные и повторите попытку.')
  }
  return 'Сервер недоступен. Проверьте подключение и попробуйте ещё раз.'
}

function transient(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof ApiError && [502, 503, 504].includes(error.status))
}

export function localResult(payload: AssessmentCompleteRequest, cfg: PublicSettings): Result {
  const evaluation = evaluateAssessment(payload.answers, cfg)
  const bp = payload.answers.bp as { measured?: boolean; sbp: number; dbp: number; pulse: number } | undefined
  const pressure = bp?.measured ? { sbp: bp.sbp, dbp: bp.dbp, pulse: bp.pulse } : null
  const kerdo = pressure ? kerdoIndex(pressure.dbp, pressure.pulse) : null
  const classification = kerdo === null ? null : kerdoClass(kerdo, cfg.thresholds.kerdo_low, cfg.thresholds.kerdo_high)
  const day = localDay(new Date(payload.filled_at || Date.now()), payload.timezone)
  const date = new Date(day + 'T12:00:00Z')
  const days = nextDueDays(evaluation.redFlag, evaluation.urgent, cfg)
  date.setUTCDate(date.getUTCDate() + days)
  return {
    red_flag: evaluation.redFlag, urgent: evaluation.urgent, local_date: day, filled_at: payload.filled_at || new Date().toISOString(),
    result: {
      urgent_message: evaluation.urgent ? cfg.texts.urgent : null,
      summary: recommendation(evaluation.redFlag ? cfg.texts.flag : cfg.texts.ok, days),
      reasons_title: evaluation.reasons.length ? cfg.texts.flag_reasons_title : null,
      reasons: evaluation.reasons.map(({ text }) => text),
      blood_pressure: pressure,
      blood_pressure_elevated: pressure ? evaluation.reasons.some(reason => reason.code === 'bp') : null,
      blood_pressure_limits: pressure ? { sbp_max: cfg.thresholds.sbp_max, dbp_max: cfg.thresholds.dbp_max } : null,
      kerdo: kerdo !== null && classification ? { value: kerdo, ...cfg.texts.kerdo[classification] } : null,
      restq_hints: payload.answers.restq ? cfg.texts.restq_hints : undefined,
      disclaimer: cfg.texts.disclaimer, next_due_date: date.toISOString().slice(0, 10),
    },
  }
}

interface QueuedAssessment {
  request: AssessmentCompleteRequest
  context?: AssessmentContext
  result: Result
}

interface AccountCache {
  profile: ProfilePayload
  home: Home | null
  sports: SportItem[]
}

export function useSession() {
  const baseUrl = new URL(import.meta.env.VITE_API_BASE_URL || location.origin, location.origin)
  const browserMode = baseUrl.origin === location.origin
  const auth: { access: string; refresh?: string } = (!browserMode && read<typeof auth>('auth')) || { access: '' }
  if (browserMode) store('auth', null)
  const user = ref(browserMode && navigator.onLine ? null : read<string>('user'))
  if (!navigator.onLine && !user.value) {
    const last = localStorage.getItem(offlineUserKey)
    if (last && localStorage.getItem('sport-pulse:pin:' + last)) user.value = last
  }
  const authenticated = ref(Boolean(auth.access))
  const starting = ref(browserMode && navigator.onLine)
  const profile = ref<ProfilePayload>({})
  const home = ref<Home | null>(null)
  const sports = ref<SportItem[]>([])
  const settings = ref<PublicSettings | null>(null)
  const draft = ref<Draft | null>(null)
  const otherDrafts = ref<Draft[]>([])
  const queue = ref<QueuedAssessment[]>([])
  const queueErrors = ref<Record<string, string>>({})
  const pending = computed(() => queue.value[0]?.request ?? null)
  const lastResult = ref<Result | null>(null)
  const online = ref(navigator.onLine)
  const status = ref('')
  const syncError = ref('')
  const accountReady = ref(false)
  const activeSettings = computed(() => draft.value?.context?.settings ?? settings.value)
  let settingsVersion = 0
  let rulesContext: string | undefined
  let formVersion = 2
  let draftTimer: number | undefined
  let draftRequest: Promise<void> | undefined
  let completion: Promise<void> | undefined
  let draftWrites = Promise.resolve()
  let restoreTask: Promise<void> | undefined
  let localRestored = false
  let sessionVersion = 0
  let browserCheck: Promise<void> | undefined

  const storage: TokenStorage = {
    getAccessToken: () => auth.access || null,
    getRefreshToken: () => auth.refresh || null,
    setTokens(next) {
      auth.access = next.access
      if (next.refresh) auth.refresh = next.refresh
      authenticated.value = true
      store('auth', auth)
    },
    clearTokens() {
      auth.access = ''
      delete auth.refresh
      authenticated.value = false
      store('auth', null)
    },
  }
  const api = new SportApiClient({
    baseUrl: baseUrl.href,
    storage,
    browserAccount: browserMode ? () => user.value : undefined,
    onUnauthorized: () => {
      if (browserMode) void checkBrowserSession()
      else clearIdentity()
    },
  })

  function resetAccountState() {
    localRestored = false
    clearTimeout(draftTimer)
    accountReady.value = false
    profile.value = {}
    home.value = null
    sports.value = []
    draft.value = null
    queue.value = []
    otherDrafts.value = []
    queueErrors.value = {}
    lastResult.value = null
    status.value = ''
    syncError.value = ''
  }

  async function restore(account: string) {
    resetAccountState()
    try {
      await draftWrites
      const [cache, savedDraft, drafts, savedQueue, config] = await Promise.all([
        readOffline<AccountCache>(`${account}:cache`),
        readOffline<Draft>(`${account}:draft`),
        readOfflineGroup<Draft>(`${account}:draft:`),
        readOfflineGroup<QueuedAssessment>(`${account}:queue:`),
        readOffline<{ settings: PublicSettings; settingsVersion: number; formVersion: number; rulesContext?: string }>(`${account}:config`),
      ])
      if (user.value !== account) return
      const oldDraft = read<Draft>(`${account}:draft`)
      const oldPending = read<AssessmentCompleteRequest>(`${account}:pending`)
      const oldResult = read<Result>(`${account}:result`)
      const recovered = savedDraft ?? oldDraft
      if (oldPending && oldResult && !savedQueue.some(row => row.request.client_uuid === oldPending.client_uuid)) {
        const entry = { request: oldPending, result: oldResult }
        await persistQueue(account, entry)
        savedQueue.push(entry)
      }
      if (recovered && !drafts.some(row => row.client_uuid === recovered.client_uuid)) {
        await saveOffline(`${account}:draft:${recovered.client_uuid}`, snapshot(recovered))
        drafts.push(recovered)
      }
      if (savedDraft) await removeOffline(`${account}:draft`)
      queue.value = savedQueue.sort((a, b) => String(a.request.filled_at).localeCompare(String(b.request.filled_at)))
      const queuedIds = new Set(queue.value.map(row => row.request.client_uuid))
      const live: Draft[] = []
      for (const candidate of drafts.sort((a, b) => b.updatedAt - a.updatedAt)) {
        if (candidate.expiresAt <= Date.now() || queuedIds.has(candidate.client_uuid)) {
          await removeOffline(`${account}:draft:${candidate.client_uuid}`)
        } else live.push(candidate)
      }
      draft.value = live.shift() ?? null
      otherDrafts.value = live
      lastResult.value = queue.value.at(-1)?.result ?? null
      if (cache) {
        profile.value = cache.profile
        home.value = cache.home
        sports.value = cache.sports
        accountReady.value = Boolean(cache.profile.birth_date)
      }
      if (config) {
        settings.value = config.settings
        settingsVersion = config.settingsVersion
        rulesContext = config.rulesContext
        formVersion = config.formVersion
      }
      if (draft.value) status.value = 'Черновик сохранён на устройстве'
      for (const name of ['profile', 'home', 'sports', 'draft', 'pending', 'result']) store(`${account}:${name}`, null)
      localRestored = true
    } catch {
      syncError.value = 'Локальные данные не удалось открыть. Проверьте настройки хранилища браузера.'
    }
  }

  async function cacheAccount(account: string) {
    await saveOffline(`${account}:cache`, snapshot({ profile: profile.value, home: home.value, sports: sports.value }))
  }

  async function refreshHome() {
    const account = user.value
    if (!account || !online.value || !authenticated.value) return
    const [profileData, homeData] = await Promise.all([api.getProfile(), api.getHome()])
    if (user.value !== account) return
    profile.value = profileData
    home.value = homeData as unknown as Home
    accountReady.value = true
    await cacheAccount(account).catch(() => {})
  }

  async function refreshSettings() {
    if (!online.value) return
    const response = await api.getPublicSettings()
    settings.value = response.data as unknown as PublicSettings
    settingsVersion = response.version
    rulesContext = response.rules_context
    formVersion = response.form_version
    if (user.value) await saveOffline(`${user.value}:config`, snapshot({
      settings: settings.value, settingsVersion, formVersion, rulesContext,
    })).catch(() => {})
  }

  async function loadAccount() {
    const account = user.value
    if (!account || !online.value || !authenticated.value) return
    await Promise.allSettled([refreshSettings(), refreshHome(), api.getSports().then(async items => {
      if (user.value !== account) return
      sports.value = items
      if (accountReady.value) await cacheAccount(account)
    })])
    if (user.value !== account) return
    await synchronize()
    if (draft.value?.dirty) return
    try {
      const remote = await api.getDraft()
      if (user.value !== account || draft.value?.dirty) return
      const { step, client_uuid, started_at, context, ...answers } = remote.data
      const updatedAt = Date.parse(remote.updated_at)
      if (client_uuid && !queue.value.some(row => row.request.client_uuid === client_uuid) &&
          updatedAt >= (draft.value?.updatedAt ?? 0)) {
        if (draft.value && draft.value.client_uuid !== client_uuid) otherDrafts.value.push(draft.value)
        draft.value = {
          step: Math.max(1, Math.min(8, Number(step) || 1)), client_uuid: String(client_uuid),
          started_at: String(started_at || remote.updated_at), answers: answers as Partial<Answers>,
          context: context as AssessmentContext | undefined,
          updatedAt, expiresAt: Date.parse(remote.expires_at), dirty: false, serverRevision: remote.updated_at,
        }
        persistDraft(account, draft.value)
      }
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) syncError.value ||= messageFor(error)
    }
  }

  async function enterAccount(code: string) {
    sessionVersion++
    if (browserMode) {
      authenticated.value = true
      if (localStorage.getItem(pendingLogoutKey) === code) localStorage.removeItem(pendingLogoutKey)
    }
    user.value = code
    store('user', code)
    if (localStorage.getItem(offlineUserKey) !== code) localStorage.setItem(offlineUserKey, code)
    restoreTask = restore(code)
    await restoreTask
    await loadAccount()
  }

  async function saveProfile(data: ProfilePayload) {
    profile.value = await api.updateProfile(data, 'PUT')
    await refreshHome().catch(() => {})
  }

  function persistDraft(account: string, current: Draft) {
    const copy = snapshot(current)
    const write = draftWrites.then(() => saveOffline(`${account}:draft:${copy.client_uuid}`, copy))
    draftWrites = write.catch(() => {})
    void write.then(() => {
      if (draft.value === current) status.value = 'Черновик сохранён на устройстве'
    }, () => {
      if (draft.value === current) status.value = 'Браузер не сохранил черновик. Оставьте страницу открытой.'
    })
  }

  function saveDraft(answers: Answers, step: number): Draft {
    const current = draft.value && draft.value.expiresAt > Date.now() ? draft.value : null
    const cfg = settings.value ?? current?.context?.settings
    const context = current?.context ?? (cfg && {
      settings: snapshot(cfg), settingsVersion: current ? 0 : settingsVersion, rulesContext: current ? undefined : rulesContext,
      formVersion: current ? 1 : formVersion,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      profileContext: profile.value.assessment_context, previousDay: home.value?.last_assessment?.filled_at,
    }) ?? undefined
    const value: Draft = {
      context, serverRevision: current?.serverRevision,
      answers: snapshot(answers), step, client_uuid: current?.client_uuid ?? crypto.randomUUID(),
      started_at: current?.started_at ?? new Date().toISOString(), updatedAt: Date.now(),
      expiresAt: Date.now() + (context?.settings.drafts.ttl_hours ?? 72) * 3600000, dirty: true,
    }
    draft.value = value
    const account = user.value
    status.value = 'Сохраняем черновик…'
    if (account) persistDraft(account, draft.value)
    clearTimeout(draftTimer)
    if (online.value) draftTimer = window.setTimeout(() => { void syncDraft() }, 650)
    return value
  }

  async function syncDraft() {
    if (draftRequest) return draftRequest
    const current = draft.value
    const account = user.value
    if (!current?.dirty || !account || !online.value || !authenticated.value || current.expiresAt <= Date.now()) return
    const { answers, step, client_uuid, started_at, context } = current
    draftRequest = (async () => {
      try {
        const saved = await api.saveDraft({ ...answers, step, client_uuid, started_at, context }, current.serverRevision)
        const latest = draft.value
        if (user.value === account && latest?.client_uuid === client_uuid) {
          latest.serverRevision = saved.updated_at
          if (latest === current) {
            latest.dirty = false
            latest.expiresAt = Date.parse(saved.expires_at)
          }
          persistDraft(account, latest)
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) syncError.value = messageFor(error)
      }
    })()
    try { await draftRequest } finally { draftRequest = undefined }
    if (draft.value?.dirty && draft.value !== current) await syncDraft()
  }

  function forgetDraft() {
    clearTimeout(draftTimer)
    const account = user.value
    const uid = draft.value?.client_uuid
    draft.value = null
    status.value = ''
    if (account && uid) {
      draftWrites = draftWrites.then(() => removeOffline(`${account}:draft:${uid}`)).catch(() => {})
    }
  }

  function selectDraft(uid: string) {
    const next = otherDrafts.value.find(item => item.client_uuid === uid)
    if (!next || next.expiresAt <= Date.now()) return
    if (draft.value) otherDrafts.value.push(draft.value)
    otherDrafts.value = otherDrafts.value.filter(item => item.client_uuid !== uid)
    draft.value = next
    status.value = 'Черновик сохранён на устройстве'
  }

  function copyPending(uid: string) {
    const entry = queue.value.find(row => row.request.client_uuid === uid)
    if (!entry || !settings.value) return false
    const answers = snapshot(entry.request.answers) as unknown as Answers
    if ((entry.request.form_version ?? 1) !== formVersion) {
      for (const key of ['q2_3', 'q2_4', 'q4_4', 'q5_4']) delete answers[key]
    }
    if (draft.value) otherDrafts.value.push(draft.value)
    draft.value = null
    saveDraft(answers, 1)
    return true
  }

  async function discardPending(uid: string) {
    const account = user.value
    if (!account || completion) return
    await removeOffline(`${account}:queue:${uid}`)
    queue.value = queue.value.filter(row => row.request.client_uuid !== uid)
    delete queueErrors.value[uid]
    if (lastResult.value?.client_uuid === uid) lastResult.value = null
    syncError.value = Object.values(queueErrors.value)[0] ?? ''
  }

  function persistQueue(account: string, entry: QueuedAssessment) {
    return saveOffline(`${account}:queue:${entry.request.client_uuid}`, snapshot(entry))
  }

  async function synchronize() {
    if (completion) return completion
    const account = user.value
    if (!account || !online.value || !authenticated.value) return
    completion = (async () => {
      await draftRequest
      let sent = false
      let failure = ''
      for (const entry of [...queue.value]) {
        if (user.value !== account || !authenticated.value) break
        const uid = entry.request.client_uuid
        try {
          const result = await api.createAssessment(entry.request) as unknown as Result
          await removeOffline(`${account}:queue:${uid}`)
          if (user.value !== account) break
          queue.value = queue.value.filter(row => row.request.client_uuid !== uid)
          delete queueErrors.value[uid]
          lastResult.value = { ...result, client_uuid: uid }
          sent = true
        } catch (error) {
          queueErrors.value[uid] = messageFor(error)
          failure ||= queueErrors.value[uid]
          if (transient(error) || !authenticated.value) break
        }
      }
      if (user.value !== account) return
      syncError.value = failure
      if (sent) await refreshHome().catch(() => {})
      await syncDraft()
    })()
    try { await completion } finally { completion = undefined }
  }

  async function complete(answers: Record<string, unknown>): Promise<{ result: Result; queued: boolean }> {
    clearTimeout(draftTimer)
    while (draftRequest) await draftRequest
    const current = draft.value
    const account = user.value
    const cfg = activeSettings.value
    if (!current || !account || !cfg) throw new Error('Нет черновика или настроек')
    const context = current.context
    const request: AssessmentCompleteRequest = {
      client_uuid: current.client_uuid, filled_at: new Date().toISOString(), answers: snapshot(answers),
      settings_version: context?.settingsVersion || undefined, rules_context: context?.rulesContext, form_version: context?.formVersion ?? 1,
      timezone: context?.timezone, profile_context: context?.profileContext, draft_revision: current.serverRevision,
    }
    const calculated = { ...localResult(request, cfg), client_uuid: request.client_uuid }
    const entry = { request, result: calculated, context }
    try { await persistQueue(account, entry) } catch {
      // При недоступном хранилище отправляем напрямую только при рабочем сеансе.
      if (!online.value || !authenticated.value) throw new ApiError({
        status: 400, code: 'storage', detail: 'Браузер не сохранил ответы. Оставьте анкету открытой до восстановления связи.',
      })
      const result = await api.createAssessment(request) as unknown as Result
      forgetDraft()
      lastResult.value = { ...result, client_uuid: request.client_uuid }
      await refreshHome().catch(() => {})
      return { result: lastResult.value, queued: false }
    }
    queue.value.push(entry)
    lastResult.value = calculated
    forgetDraft()
    await synchronize()
    const saved = !queue.value.some(row => row.request.client_uuid === request.client_uuid)
    return { result: saved && lastResult.value?.client_uuid === request.client_uuid ? lastResult.value : calculated, queued: !saved }
  }

  function clearIdentity() {
    const account = user.value
    sessionVersion++
    storage.clearTokens()
    user.value = null
    resetAccountState()
    store('user', null)
    if (account && localStorage.getItem(offlineUserKey) === account) localStorage.removeItem(offlineUserKey)
  }

  function checkBrowserSession(checkAgain = false): Promise<void> {
    if (!browserMode || !online.value) return Promise.resolve()
    if (browserCheck) return checkAgain ? browserCheck.then(() => checkBrowserSession()) : browserCheck
    const version = sessionVersion
    browserCheck = (async () => {
      try {
        let { user_code: code } = await api.getBrowserSession()
        if (version !== sessionVersion) return
        const pending = localStorage.getItem(pendingLogoutKey)
        if (pending) {
          if (code === pending) {
            await api.leaveBrowserSession(pending)
            code = null
          }
          if (localStorage.getItem(pendingLogoutKey) === pending) localStorage.removeItem(pendingLogoutKey)
        }
        if (version !== sessionVersion) return
        if (!code) clearIdentity()
        else if (code !== user.value || !authenticated.value) await enterAccount(code)
      } catch {
        // A failed network request cannot establish that the server session ended.
      } finally {
        browserCheck = undefined
      }
    })()
    return browserCheck
  }

  async function logout({ accountDeleted = false } = {}) {
    const account = user.value
    clearTimeout(draftTimer)
    await completion
    await draftRequest
    if (!accountDeleted && browserMode && account) {
      localStorage.setItem(pendingLogoutKey, account)
      if (online.value) {
        await disconnectPush(api).catch(() => {})
        try {
          await api.leaveBrowserSession(account)
          if (localStorage.getItem(pendingLogoutKey) === account) localStorage.removeItem(pendingLogoutKey)
        } catch { /* Retry when the browser reconnects. */ }
      } else await disconnectPush().catch(() => {})
    } else if (!accountDeleted && online.value && authenticated.value) {
      await disconnectPush(api).catch(() => {})
      await api.logout().catch(() => {})
    } else await disconnectPush().catch(() => {})
    clearIdentity()
    await draftWrites
    if (accountDeleted && account) await removeOffline(`${account}:`, true)
  }

  async function start() {
    if (browserMode && online.value) {
      try { await checkBrowserSession() }
      finally { starting.value = false }
      return
    }
    if (!user.value) return
    restoreTask = restore(user.value)
    await restoreTask
    await loadAccount()
  }

  async function trySync() {
    if (browserMode) await checkBrowserSession()
    if (!localRestored) await restoreTask
    await loadAccount()
  }

  window.addEventListener('offline', () => { online.value = false })
  window.addEventListener('online', () => { online.value = true; void trySync() })
  if (browserMode) {
    window.addEventListener('storage', event => {
      if (event.key === offlineUserKey) {
        if (user.value && event.oldValue === user.value && event.newValue !== user.value) clearIdentity()
        if (online.value) void checkBrowserSession(true)
      }
    })
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void checkBrowserSession() })
  }
  const retryTimer = window.setInterval(() => { if (!document.hidden && queue.value.length) void synchronize() }, 30_000)
  window.addEventListener('pagehide', event => { if (!event.persisted) clearInterval(retryTimer) })
  void start()
  return {
    api, user, profile, home, sports, settings, activeSettings, draft, pending, queue, lastResult, online, authenticated, starting,
    status, syncError, queueErrors, otherDrafts, accountReady, enterAccount, refreshHome, refreshSettings, saveProfile, saveDraft,
    selectDraft, copyPending, discardPending,
    expireDraft: forgetDraft, complete, synchronize, logout,
  }
}
