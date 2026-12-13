import type { SportApiClient } from '../api/client'

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export async function connectPush(api: SportApiClient, key: string) {
  if (!pushSupported()) throw new Error('В этом браузере нет поддержки Web Push.')
  if (!key) throw new Error('На сервере не настроен Web Push.')
  if (await Notification.requestPermission() !== 'granted') throw new Error('Разрешите уведомления в настройках браузера.')
  const registration = await navigator.serviceWorker.getRegistration()
  if (!registration?.active) throw new Error('Сайт ещё готовится к работе с уведомлениями. Обновите страницу.')
  const subscription = await registration.pushManager.getSubscription() ?? await registration.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey: key,
  })
  const { endpoint, keys } = subscription.toJSON()
  if (!endpoint || !keys?.p256dh || !keys.auth) {
    await subscription.unsubscribe()
    throw new Error('Браузер вернул неполную подписку.')
  }
  try {
    await api.registerWebPush({ endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } })
  } catch (error) {
    await subscription.unsubscribe()
    throw error
  }
}

export async function getPushSubscription() {
  if (!pushSupported()) return null
  return (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() ?? null
}

export async function disconnectPush(api?: SportApiClient) {
  const subscription = await getPushSubscription()
  if (!subscription) return
  try {
    if (api) await api.removeDevice(subscription.endpoint)
  } finally {
    await subscription.unsubscribe()
  }
}
