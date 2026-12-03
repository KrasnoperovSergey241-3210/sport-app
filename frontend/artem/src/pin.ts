import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'

interface PinRecord { salt: string; hash: string; failures: number; retryAt: number }
const prefix = 'sport-pulse:pin:'
const lockAfter = 5 * 60_000
export const pinPattern = '[0-9]{4,8}'
const validPin = new RegExp(`^${pinPattern}$`)
const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

async function derive(value: string, salt: string) {
  const encode = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', encode.encode(value), 'PBKDF2', false, ['deriveBits'])
  const bytes = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encode.encode(salt), iterations: 210_000 }, key, 256)
  return hex(new Uint8Array(bytes))
}

export function usePin(account: Ref<string | null>) {
  const record = ref<PinRecord | null>(null)
  const locked = ref(false)
  const enabled = computed(() => record.value !== null)
  const supported = Boolean(globalThis.crypto?.subtle)
  let working = false
  let idleTimer: number | undefined
  let lastActivity = Date.now()

  function load() {
    try {
      record.value = account.value ? JSON.parse(localStorage.getItem(prefix + account.value) || 'null') : null
    } catch { record.value = null }
    locked.value = enabled.value
    restartIdleTimer()
  }


  function persist(key: string, next: PinRecord | null) {
    if (account.value !== key) throw new Error('Сеанс завершён. Войдите снова.')
    try {
      if (next) localStorage.setItem(prefix + key, JSON.stringify(next))
      else localStorage.removeItem(prefix + key)
    } catch { throw new Error('Браузер не смог сохранить настройки PIN.') }
    record.value = next
  }

  async function check(key: string, current: PinRecord, value: string) {
    if (current.retryAt > Date.now()) throw new Error('Слишком много попыток. Повторите через минуту.')
    if (validPin.test(value) && await derive(value, current.salt) === current.hash) return
    const failures = current.failures + 1
    persist(key, { ...current, failures: failures >= 5 ? 0 : failures, retryAt: failures >= 5 ? Date.now() + 60_000 : 0 })
    throw new Error(failures >= 5 ? 'Слишком много попыток. Повторите через минуту.' : 'Неверный PIN.')
  }

  async function update(currentPin: string, newPin: string | null) {
    const key = account.value
    if (!key || working) return
    if (!supported) throw new Error('Для PIN откройте приложение через HTTPS или localhost.')
    if (newPin !== null && !validPin.test(newPin)) throw new Error('Введите от 4 до 8 цифр.')
    working = true
    try {
      const current = record.value
      if (current) await check(key, current, currentPin)
      if (newPin === null) persist(key, null)
      else {
        const salt = hex(crypto.getRandomValues(new Uint8Array(16)))
        persist(key, { salt, hash: await derive(newPin, salt), failures: 0, retryAt: 0 })
      }
    } finally { working = false }
  }

  async function unlock(value: string) {
    const key = account.value
    const current = record.value
    if (!key || !current || working) return
    if (!supported) throw new Error('Для ввода PIN откройте приложение через HTTPS или localhost.')
    working = true
    try {
      await check(key, current, value)
      persist(key, { ...current, failures: 0, retryAt: 0 })
      locked.value = false
      restartIdleTimer()
    } finally { working = false }
  }

  function lock() {
    window.clearTimeout(idleTimer)
    if (enabled.value) locked.value = true
  }
  function restartIdleTimer() {
    lastActivity = Date.now()
    window.clearTimeout(idleTimer)
    if (record.value && !locked.value) idleTimer = window.setTimeout(lock, lockAfter)
  }
  function visibilityChanged() {
    if (!document.hidden && Date.now() - lastActivity >= lockAfter) lock()
  }
  const activityEvents = ['pointerdown', 'keydown', 'scroll'] as const
  watch(account, load, { immediate: true, flush: 'sync' })
  watch(enabled, restartIdleTimer, { flush: 'sync' })
  for (const event of activityEvents) window.addEventListener(event, restartIdleTimer, { passive: true })
  document.addEventListener('visibilitychange', visibilityChanged)
  window.addEventListener('pageshow', visibilityChanged)
  onScopeDispose(() => {
    window.clearTimeout(idleTimer)
    for (const event of activityEvents) window.removeEventListener(event, restartIdleTimer)
    document.removeEventListener('visibilitychange', visibilityChanged)
    window.removeEventListener('pageshow', visibilityChanged)
  })
  return {
    enabled, locked, supported, lock, unlock, update,
    remove() {
      try { if (account.value) localStorage.removeItem(prefix + account.value) } catch { /* The account is already deleted. */ }
      record.value = null
    },
  }
}
export type Pin = ReturnType<typeof usePin>
