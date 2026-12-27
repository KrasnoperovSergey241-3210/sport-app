import { assessmentId } from './assessmentId'
import { computed, ref, toRaw } from 'vue'
import { ApiError, SportApiClient, type AssessmentCompleteRequest, type ProfilePayload, type SportItem, type TokenStorage } from '../api/client'
import { evaluateAssessment, kerdoReading, nextDueDays, recommendation, type SettingsConfig } from './scoring'
import { assessmentDay, dateKey, localDay, type Answers, type Season } from './forms'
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
  filled_timezone?: string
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
  last_assessment: { id: string; client_uuid?: string; filled_at: string; local_date?: string | null; filled_timezone?: string; red_flag: boolean; urgent: boolean; reasons: string[] } | null
  next_assessment: { date: string; days_left: number; overdue: boolean } | null
  tolerance_6m: { date: string; local_date?: string; tolerance: number }[]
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

interface StoredConfig {
  settings: PublicSettings
  settingsVersion: number
  formVersion: number
  rulesContext?: string
}

const key = 'sport-pulse:'
const offlineUserKey = key + 'offline-user'
const pendingLogoutKey = key + 'pending-logout'
const requestTimeoutMs = 15_000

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

async function withTimeout<T>(promise: Promise<T>, ms = requestTimeoutMs): Promise<T> {
  let timer: number | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      reject(new ApiError({ status: 504, code: 'timeout', detail: 'Время ожидания ответа истекло.' }))
    }, ms)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

export function localResult(payload: AssessmentCompleteRequest, cfg: PublicSettings): Result {
  const evaluation = evaluateAssessment(payload.answers, cfg)
  const bp = payload.answers.bp as { measured?: boolean; sbp: number; dbp: number; pulse: number } | undefined
  const pressure = bp?.measured ? { sbp: bp.sbp, dbp: bp.dbp, pulse: bp.pulse } : null
  const day = localDay(new Date(payload.filled_at || Date.now()), payload.timezone)
  const date = new Date(day + 'T12:00:00Z')
  const days = nextDueDays(evaluation.redFlag, evaluation.urgent, cfg)
  date.setUTCDate(date.getUTCDate() + days)
  return {
    red_flag: evaluation.redFlag, urgent: evaluation.urgent, local_date: day, filled_timezone: payload.timezone, filled_at: payload.filled_at || new Date().toISOString(),
    result: {
      urgent_message: evaluation.urgent ? cfg.texts.urgent : null,
      summary: recommendation(evaluation.redFlag ? cfg.texts.flag : cfg.texts.ok, days),
      reasons_title: evaluation.reasons.length ? cfg.texts.flag_reasons_title : null,
      reasons: evaluation.reasons.map(({ text }) => text),
      blood_pressure: pressure,
      blood_pressure_elevated: pressure ? evaluation.reasons.some(reason => reason.code === 'bp') : null,
      blood_pressure_limits: pressure ? { sbp_max: cfg.thresholds.sbp_max, dbp_max: cfg.thresholds.dbp_max } : null,
      kerdo: kerdoReading(pressure, cfg),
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
  lastCompleted?: Result | null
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
  const lastCompleted = ref<Result | null>(null)
  const closedDraftIds = new Set<string>()
  const online = ref(navigator.onLine)
  const status = ref('')
  const syncError = ref('')
  const storageBlocked = ref(false)
  const accountReady = ref(false)
  const draftsReady = ref(false)
  const resumableDrafts = computed(() => [draft.value, ...otherDrafts.value].filter((candidate): candidate is Draft =>
    Boolean(candidate && candidate.expiresAt > Date.now() && !isClosedDraft(candidate.client_uuid)),
  ))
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

  function markStorageBlocked() {
    storageBlocked.value = true
  }

  async function safeSaveOffline(name: string, value: unknown): Promise<boolean> {
    try {
      await saveOffline(name, value)
      return true
    } catch {
      markStorageBlocked()
      return false
    }
  }

  async function safeRemoveOffline(name: string, group = false): Promise<boolean> {
    try {
      await removeOffline(name, group)
      return true
    } catch {
      markStorageBlocked()
      return false
    }
  }

  function updateOfflineReadiness() {
    if (!user.value) return
    if (!online.value || !authenticated.value) {
      if (accountReady.value || storageBlocked.value || localRestored) draftsReady.value = true
    }
  }

  function resetAccountState() {
    localRestored = false
    clearTimeout(draftTimer)
    accountReady.value = false
    draftsReady.value = false
    storageBlocked.value = false
    profile.value = {}
    home.value = null
    sports.value = []
    draft.value = null
    queue.value = []
    otherDrafts.value = []
    queueErrors.value = {}
    lastResult.value = null
    lastCompleted.value = null
    closedDraftIds.clear()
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
        readOffline<StoredConfig>(`${account}:config`),
      ])
      if (user.value !== account) return
      const oldDraft = read<Draft>(`${account}:draft`)
      const oldPending = read<AssessmentCompleteRequest>(`${account}:pending`)
      const oldResult = read<Result>(`${account}:result`)
      const recovered = savedDraft ?? oldDraft
      if (oldPending && oldResult && !savedQueue.some(row => row.request.client_uuid === oldPending.client_uuid)) {
        const entry = { request: oldPending, result: oldResult }
        const ok = await safeSaveOffline(`${account}:queue:${entry.request.client_uuid}`, snapshot(entry))
        if (ok) savedQueue.push(entry)
      }
      if (recovered && !drafts.some(row => row.client_uuid === recovered.client_uuid)) {
        const ok = await safeSaveOffline(`${account}:draft:${recovered.client_uuid}`, snapshot(recovered))
        if (ok) drafts.push(recovered)
      }
      if (savedDraft) await safeRemoveOffline(`${account}:draft`)
      queue.value = savedQueue.sort((a, b) => String(a.request.filled_at).localeCompare(String(b.request.filled_at)))
      lastCompleted.value = cache?.lastCompleted ?? null
      if (lastCompleted.value?.client_uuid) closedDraftIds.add(lastCompleted.value.client_uuid)
      if (cache?.home?.last_assessment?.client_uuid) closedDraftIds.add(cache.home.last_assessment.client_uuid)
      const live: Draft[] = []
      for (const candidate of drafts.sort((a, b) => b.updatedAt - a.updatedAt)) {
        if (candidate.expiresAt <= Date.now() || isClosedDraft(candidate.client_uuid)) {
          await safeRemoveOffline(`${account}:draft:${candidate.client_uuid}`)
        } else live.push(candidate)
      }
      draft.value = live.shift() ?? null
      otherDrafts.value = live
      lastResult.value = queue.value.at(-1)?.result ?? lastCompleted.value
      if (cache) {
        profile.value = cache.profile
        home.value = cache.home
        sports.value = cache.sports
        accountReady.value = Boolean(cache.profile.birth_date || cache.profile.is_complete)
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
      markStorageBlocked()
      syncError.value = 'Локальное хранилище браузера недоступно. Данные могут не сохраниться между перезагрузками.'
    } finally {
      if (user.value === account) {
        localRestored = true
        updateOfflineReadiness()
      }
    }
  }

  async function cacheAccount(account: string) {
    await safeSaveOffline(`${account}:cache`, snapshot({
      profile: profile.value,
      home: home.value,
      sports: sports.value,
      lastCompleted: lastCompleted.value,
    }))
  }

  async function refreshHome() {
    const account = user.value
    if (!account || !online.value || !authenticated.value) return
    const [profileData, homeData] = await Promise.all([
      withTimeout(api.getProfile()),
      withTimeout(api.getHome()),
    ])
    if (user.value !== account) return
    profile.value = profileData
    home.value = homeData as unknown as Home
    if (home.value.last_assessment?.client_uuid) retireDraft(account, home.value.last_assessment.client_uuid)
    accountReady.value = true
    await cacheAccount(account)
  }

  async function refreshSettings() {
    if (!online.value) return
    const response = await withTimeout(api.getPublicSettings())
    settings.value = response.data as unknown as PublicSettings
    settingsVersion = response.version
    rulesContext = response.rules_context
    formVersion = response.form_version
    if (user.value) {
      await safeSaveOffline(`${user.value}:config`, snapshot({
        settings: settings.value, settingsVersion, formVersion, rulesContext,
      }))
    }
  }

  async function loadAccount() {
    const account = user.value
    if (!account) return
    if (!online.value || !authenticated.value) {
      updateOfflineReadiness()
      return
    }
    draftsReady.value = false
    try {
      await Promise.allSettled([
        refreshSettings(),
        refreshHome(),
        withTimeout(api.getSports()).then(async items => {
          if (user.value !== account) return
          sports.value = items
          if (accountReady.value) await cacheAccount(account)
        }),
      ])
      if (user.value !== account) return
      await synchronize()
      await reconcileDrafts(account)
    } finally {
      if (user.value === account) draftsReady.value = true
    }
  }

  function isClosedDraft(uid: string) {
    return closedDraftIds.has(uid) || queue.value.some(row => row.request.client_uuid === uid)
  }

  function removeDraft(account: string, uid: string) {
    if (user.value === account) {
      closedDraftIds.add(uid)
      if (draft.value?.client_uuid === uid) {
        clearTimeout(draftTimer)
        draft.value = null
        status.value = ''
      }
      otherDrafts.value = otherDrafts.value.filter(item => item.client_uuid !== uid)
    }
    const removal = draftWrites.then(() => safeRemoveOffline(`${account}:draft:${uid}`))
    draftWrites = removal.then(() => undefined, () => undefined)
    return removal
  }

  function retireDraft(account: string, uid: string) {
    void removeDraft(account, uid)
  }

  async function deleteOlderDrafts(keepUid: string, confirmedDrafts: readonly { client_uuid: string; updatedAt: number }[]) {
    const account = user.value
    if (!account || !online.value || !authenticated.value) {
      throw new ApiError({ status: 400, code: 'offline', detail: 'Подключитесь к сети, чтобы удалить старые черновики.' })
    }

    await draftRequest
    for (const confirmed of confirmedDrafts) {
      if (user.value !== account) return
      const keep = resumableDrafts.value.find(item => item.client_uuid === keepUid)
      const candidate = resumableDrafts.value.find(item => item.client_uuid === confirmed.client_uuid)
      if (!candidate || candidate.client_uuid === keepUid) continue
      if (!keep || candidate.updatedAt !== confirmed.updatedAt || candidate.updatedAt > keep.updatedAt) {
        throw new ApiError({ status: 409, code: 'draft_conflict', detail: 'Список черновиков изменился. Проверьте даты и повторите удаление.' })
      }

      if (draft.value?.client_uuid === candidate.client_uuid) clearTimeout(draftTimer)
      await withTimeout(api.deleteDraft(candidate.client_uuid, candidate.serverRevision))
      const removed = await removeDraft(account, candidate.client_uuid)
      if (!removed) {
        throw new ApiError({ status: 400, code: 'storage', detail: 'Сервер удалил черновик, но браузер не смог удалить копию на устройстве.' })
      }
    }
  }

  async function reconcileDrafts(account: string) {
    const remote = await withTimeout(api.getDraft()).catch((error: unknown) => {
      if (!(error instanceof ApiError && error.status === 404) && user.value === account) syncError.value ||= messageFor(error)
      return null
    })
    if (user.value !== account) return

    const starts = resumableDrafts.value.map(item => Date.parse(item.started_at))
    if (remote?.data.client_uuid) starts.push(Date.parse(String(remote.data.started_at || remote.updated_at)))
    if (starts.length) {
      const earliest = Math.min(...starts.filter(Number.isFinite))
      const from = Number.isFinite(earliest) ? dateKey(new Date(earliest - 86_400_000)) : undefined
      const candidates = new Set([...resumableDrafts.value.map(item => item.client_uuid), String(remote?.data.client_uuid ?? '')])
      const records = await withTimeout(api.getAssessments({ from })).catch(() => [])
      if (user.value !== account) return
      for (const row of records) {
        if (typeof row.client_uuid === 'string' && candidates.has(row.client_uuid)) retireDraft(account, row.client_uuid)
      }
    }
    if (remote) {
      const { step, client_uuid, started_at, context, ...answers } = remote.data
      const updatedAt = Date.parse(remote.updated_at)
      const uid = String(client_uuid ?? '')
      const local = [draft.value, ...otherDrafts.value].find(item => item?.client_uuid === uid)
      const expiresAt = Date.parse(remote.expires_at)
      if (!uid || isClosedDraft(uid) || !(expiresAt > Date.now()) || local?.dirty || (local && updatedAt < local.updatedAt)) return
      const restored: Draft = {
        step: Math.max(1, Math.min(8, Number(step) || 1)), client_uuid: uid,
        started_at: String(started_at || remote.updated_at), answers: answers as Partial<Answers>,
        context: context as AssessmentContext | undefined,
        updatedAt, expiresAt, dirty: false, serverRevision: remote.updated_at,
      }
      if (draft.value?.client_uuid === uid) draft.value = restored
      else otherDrafts.value = [restored, ...otherDrafts.value.filter(item => item.client_uuid !== uid)]
      persistDraft(account, restored)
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
    profile.value = await withTimeout(api.updateProfile(data, 'PUT'))
    await refreshHome().catch(() => {})
  }

  async function saveAvatar(avatar: string) {
    const account = user.value
    if (!account || !online.value || !authenticated.value) throw new Error('Нет подключения к аккаунту')
    const saved = await withTimeout(api.updateAvatar(avatar))
    if (user.value !== account) return
    profile.value = { ...profile.value, avatar: saved.avatar }
    await cacheAccount(account)
  }

  function buildContext(cfg: PublicSettings, preserve?: AssessmentContext): AssessmentContext {
    if (preserve) {
      return {
        ...snapshot(preserve),
        settings: snapshot(preserve.settings),
      }
    }
    return {
      settings: snapshot(cfg),
      settingsVersion,
      rulesContext,
      formVersion,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      profileContext: profile.value.assessment_context,
      previousDay: home.value?.last_assessment ? assessmentDay(home.value.last_assessment) : undefined,
    }
  }

  function persistDraft(account: string, current: Draft) {
    if (storageBlocked.value) {
      if (draft.value === current) status.value = 'Хранилище браузера недоступно — черновик сохранён только в текущей вкладке.'
      return
    }
    const copy = snapshot(current)
    const write = draftWrites.then(() => safeSaveOffline(`${account}:draft:${copy.client_uuid}`, copy))
    draftWrites = write.then(() => undefined, () => undefined)
    void write.then(saved => {
      if (draft.value !== current) return
      status.value = saved
        ? 'Черновик сохранён на устройстве'
        : 'Хранилище браузера недоступно — черновик сохранён только в текущей вкладке.'
    })
  }

  function saveDraft(answers: Partial<Answers>, step: number): Draft {
    const current = draft.value && !isClosedDraft(draft.value.client_uuid) && draft.value.expiresAt > Date.now() ? draft.value : null
    const cfg = current?.context?.settings ?? settings.value
    const context = cfg ? buildContext(cfg, current?.context) : undefined
    const value: Draft = {
      context,
      serverRevision: current?.serverRevision,
      answers: snapshot(answers),
      step,
      client_uuid: current?.client_uuid ?? assessmentId(),
      started_at: current?.started_at ?? new Date().toISOString(),
      updatedAt: Date.now(),
      expiresAt: Date.now() + (context?.settings.drafts.ttl_hours ?? 72) * 3600000,
      dirty: true,
    }
    draft.value = value
    const account = user.value
    status.value = storageBlocked.value
      ? 'Хранилище браузера недоступно — черновик сохранён только в текущей вкладке.'
      : 'Сохраняем черновик…'
    if (account) persistDraft(account, draft.value)
    clearTimeout(draftTimer)
    if (online.value) draftTimer = window.setTimeout(() => { void syncDraft() }, 650)
    return value
  }

  async function syncDraft() {
    if (draftRequest) return draftRequest
    const current = draft.value
    const account = user.value
    if (!current?.dirty || !account || !online.value || !authenticated.value || current.expiresAt <= Date.now() || isClosedDraft(current.client_uuid)) return
    const { answers, step, client_uuid, started_at, context } = current
    draftRequest = (async () => {
      try {
        const saved = await withTimeout(api.saveDraft({ ...answers, step, client_uuid, started_at, context }, current.serverRevision))
        const latest = draft.value
        if (user.value === account && latest?.client_uuid === client_uuid) {
          latest.serverRevision = saved.updated_at
          if (latest === current) {
            if (!storageBlocked.value) latest.dirty = false
            latest.expiresAt = Date.parse(saved.expires_at)
          }
          persistDraft(account, latest)
        }
      } catch (error) {
        if (user.value === account && error instanceof ApiError) {
          if (error.code === 'draft_completed') retireDraft(account, client_uuid)
          else if (error.status === 409) syncError.value = messageFor(error)
        }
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
      const removal = draftWrites.then(() => safeRemoveOffline(`${account}:draft:${uid}`))
      draftWrites = removal.then(() => undefined, () => undefined)
    }
  }

  function selectDraft(uid: string) {
    const candidate = resumableDrafts.value.find(item => item.client_uuid === uid)
    if (!candidate) return
    clearTimeout(draftTimer)
    if (draft.value && draft.value.client_uuid !== uid && resumableDrafts.value.includes(draft.value)) {
      otherDrafts.value = [draft.value, ...otherDrafts.value.filter(item => item.client_uuid !== draft.value!.client_uuid && item.client_uuid !== uid)]
    } else {
      otherDrafts.value = otherDrafts.value.filter(item => item.client_uuid !== uid)
    }
    draft.value = candidate
    status.value = storageBlocked.value
      ? 'Хранилище браузера недоступно — черновик работает только в текущей вкладке.'
      : 'Черновик сохранён на устройстве'
  }

  function startNewDraft() {
    clearTimeout(draftTimer)
    if (draft.value && resumableDrafts.value.includes(draft.value)) {
      otherDrafts.value = [draft.value, ...otherDrafts.value.filter(item => item.client_uuid !== draft.value!.client_uuid)]
    }
    draft.value = null
    status.value = ''
  }

  function copyPending(uid: string) {
    const entry = queue.value.find(row => row.request.client_uuid === uid)
    const cfg = entry?.context?.settings ?? settings.value
    if (!entry || !cfg) return false
    const answers = snapshot(entry.request.answers) as unknown as Answers
    const targetFormVersion = entry.context?.formVersion ?? formVersion
    if ((entry.request.form_version ?? 1) !== targetFormVersion) {
      for (const field of ['q2_3', 'q2_4', 'q4_4', 'q5_4']) delete answers[field as keyof Answers]
    }
    if (draft.value && resumableDrafts.value.includes(draft.value)) {
      otherDrafts.value = [draft.value, ...otherDrafts.value.filter(item => item.client_uuid !== draft.value!.client_uuid)]
    }
    draft.value = null
    const created = saveDraft(answers, 1)
    if (entry.context) created.context = buildContext(cfg, entry.context)
    return true
  }

  async function discardPending(uid: string) {
    const account = user.value
    if (!account || completion) return
    await safeRemoveOffline(`${account}:queue:${uid}`)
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
          const result = await withTimeout(api.createAssessment(entry.request)) as unknown as Result
          await safeRemoveOffline(`${account}:queue:${uid}`)
          if (user.value !== account) break
          queue.value = queue.value.filter(row => row.request.client_uuid !== uid)
          delete queueErrors.value[uid]
          retireDraft(account, uid)
          lastResult.value = lastCompleted.value = { ...result, client_uuid: uid }
          sent = true
        } catch (error) {
          queueErrors.value[uid] = messageFor(error)
          failure ||= queueErrors.value[uid]
          if (transient(error) || !authenticated.value) break
        }
      }
      if (user.value !== account) return
      syncError.value = failure
      if (sent) await refreshHome().catch(() => cacheAccount(account))
      await syncDraft()
    })()
    try { await completion } finally { completion = undefined }
  }

  async function complete(answers: Record<string, unknown>): Promise<{ result: Result; queued: boolean }> {
    clearTimeout(draftTimer)
    while (draftRequest) await draftRequest
    const current = draft.value
    const account = user.value
    const cfg = current?.context?.settings ?? activeSettings.value
    if (!current || !account || !cfg) throw new Error('Нет черновика или настроек')
    const context = current.context
    const request: AssessmentCompleteRequest = {
      client_uuid: current.client_uuid, filled_at: new Date().toISOString(), answers: snapshot(answers),
      settings_version: context?.settingsVersion || undefined, rules_context: context?.rulesContext, form_version: context?.formVersion ?? 1,
      timezone: context?.timezone, profile_context: context?.profileContext, draft_revision: current.serverRevision,
    }
    const calculated = { ...localResult(request, cfg), client_uuid: request.client_uuid }
    const entry = { request, result: calculated, context }
    try {
      await persistQueue(account, entry)
    } catch {
      markStorageBlocked()
      if (!online.value || !authenticated.value) throw new ApiError({
        status: 400, code: 'storage', detail: 'Браузер не сохранил ответы. Оставьте анкету открытой до восстановления связи.',
      })
      const result = await withTimeout(api.createAssessment(request)) as unknown as Result
      retireDraft(account, request.client_uuid)
      lastResult.value = lastCompleted.value = { ...result, client_uuid: request.client_uuid }
      await refreshHome().catch(() => cacheAccount(account))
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
        let { user_code: code } = await withTimeout(api.getBrowserSession())
        if (version !== sessionVersion) return
        const pending = localStorage.getItem(pendingLogoutKey)
        if (pending) {
          if (code === pending) {
            await withTimeout(api.leaveBrowserSession(pending))
            code = null
          }
          if (localStorage.getItem(pendingLogoutKey) === pending) localStorage.removeItem(pendingLogoutKey)
        }
        if (version !== sessionVersion) return
        if (!code) clearIdentity()
        else if (code !== user.value || !authenticated.value) await enterAccount(code)
      } catch {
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
          await withTimeout(api.leaveBrowserSession(account))
          if (localStorage.getItem(pendingLogoutKey) === account) localStorage.removeItem(pendingLogoutKey)
        } catch {}
      } else await disconnectPush().catch(() => {})
    } else if (!accountDeleted && online.value && authenticated.value) {
      await disconnectPush(api).catch(() => {})
      await withTimeout(api.logout()).catch(() => {})
    } else await disconnectPush().catch(() => {})
    clearIdentity()
    await draftWrites
    if (accountDeleted && account) await safeRemoveOffline(`${account}:`, true)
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

  window.addEventListener('offline', () => {
    online.value = false
    updateOfflineReadiness()
  })
  window.addEventListener('online', () => {
    online.value = true
    void trySync()
  })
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
    api, user, profile, home, sports, settings, activeSettings, draft, pending, queue, lastResult, lastCompleted, online, authenticated, starting,
    status, syncError, storageBlocked, queueErrors, resumableDrafts, draftsReady, accountReady, enterAccount, refreshHome, refreshSettings, saveProfile, saveAvatar, saveDraft,
    selectDraft, startNewDraft, copyPending, discardPending, deleteOlderDrafts,
    expireDraft: forgetDraft, complete, synchronize, logout,
  }
}
