import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as waitMs } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import readWorkbook from 'read-excel-file/node'

const origin = new URL(process.env.SPORT_ACCEPTANCE_URL || 'http://127.0.0.1:4173')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname), 'Use a local instance with a test database')
const email = `artem-check-${randomUUID()}@example.test`
const password = 'Test-athlete-2345!'
let token = ''
const questions = ['2.2', '2.3', '2.4', '3.1', '3.2', '3.3', '3.4', '3.5', '4.1', '5.1', '5.2', '5.3', '5.4', '6.1', '6.2', '6.3']
const basic = {
  ...Object.fromEntries(questions.map((id) => [`q${id.replace('.', '_')}`, false])),
  season_period: 'preparation', trainings_per_week: 4, hours_per_week: 6.5, tolerance: 5, q4_4: 'none',
  bp: { measured: true, sbp: 118, dbp: 74, pulse: 64 }, hrv: { has_device: false },
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
const heading = (page, name) => page.getByRole('heading', { name, exact: true })
const wait = (locator) => locator.waitFor({ state: 'visible', timeout: 10_000 })

async function api(path, method = 'GET', body, expected) {
  const response = await fetch(new URL(path, origin), {
    method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body && JSON.stringify(body),
  })
  const text = await response.text()
  if (expected !== undefined) assert.equal(response.status, expected, `${method} ${path}: ${text}`)
  else assert.ok(response.ok, `${method} ${path}: ${text}`)
  return text ? JSON.parse(text) : null
}

async function addHistory() {
  const items = [['Polar', 'rmssd'], ['Polar', 'sdnn'], ['Garmin', 'rmssd']]
  for (const [index, [device, metric]] of items.entries()) {
    const date = new Date(Date.now() - [45, 60, 70][index] * 86_400_000)
    await api('/api/assessments/', 'POST', {
      client_uuid: randomUUID(), filled_at: date.toISOString(),
      answers: { ...basic, season_period: index === 0 ? 'preparation' : 'rest', hrv: { has_device: true, value: 42 + index, device, metric, conditions: 'morning' } },
    }, 201)
  }
  await api('/api/profile/season/', 'PUT', { season_period: 'camp' })
}

async function login(page) {
  await page.goto(new URL('/#login', origin).href)
  await page.getByLabel('Почта или телефон').fill(email)
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await button(page, 'Войти').click()
  await wait(page.getByRole('heading', { name: /Привет/ }))
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
}

async function no(page, names) {
  for (const name of names) await page.locator(`input[type="radio"][name="${name}"]`).last().check()
}

async function restqAssessment(page, context) {
  await button(page, 'Самооценка').click()
  await button(page, 'Далее').click()
  await wait(heading(page, 'Переносимость нагрузки'))
  await page.locator('input[name="tolerance"][value="5"]').check()
  assert.equal(await page.locator('#restq-title').count(), 0)
  await page.locator('input[name="tolerance"][value="3"]').check()
  await wait(heading(page, 'RESTQ-Sport'))
  await no(page, questions.slice(0, 3))
  await button(page, 'Далее').click()
  await wait(page.getByRole('alert').filter({ hasText: 'Ответьте на все утверждения RESTQ-Sport' }))
  await page.getByLabel('После нагрузки', { exact: true }).check()
  await button(page, 'Открыть утверждения').click()
  assert.equal(await page.locator('.sport-rating').count(), 7)
  await button(page, 'Следующие утверждения').click()
  await wait(page.getByText('Ответьте на утверждение 1.', { exact: true }))
  await page.locator('[name="restq-1"]').nth(0).check()
  await context.setOffline(true)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await wait(heading(page, 'RESTQ-Sport'))
  await button(page, 'Продолжить RESTQ-Sport').click()
  assert.ok(await page.locator('[name="restq-1"]').nth(0).isChecked())
  const sleep = { 19: 3, 27: 2, 36: 2, 46: 6 }
  for (let screen = 0; screen < 11; screen++) {
    assert.equal(await page.locator('.sport-rating').count(), 7)
    for (let item = screen * 7 + 1; item <= (screen + 1) * 7; item++) {
      await page.locator(`[name="restq-${item}"]`).nth(sleep[item] ?? 2).check()
    }
    await button(page, screen === 10 ? 'Завершить RESTQ-Sport' : 'Следующие утверждения').click()
  }
  await wait(page.getByText('Заполнено 77 из 77', { exact: false }))
  await button(page, 'Далее').click()
  await wait(heading(page, 'Сердце и сосуды'))
  await no(page, questions.slice(3, 8))
  await button(page, 'Далее').click()
  await wait(heading(page, 'Недавние заболевания'))
  await no(page, ['4.1'])
  await page.locator('select').selectOption('none')
  await button(page, 'Далее').click()
  await wait(heading(page, 'Сон и самочувствие'))
  await no(page, questions.slice(9, 13))
  await button(page, 'Далее').click()
  await wait(heading(page, 'Настроение и мотивация'))
  await no(page, questions.slice(13))
  await button(page, 'Далее').click()
  await wait(heading(page, 'Давление и пульс'))
  await no(page, ['bp'])
  await button(page, 'Далее').click()
  await wait(heading(page, 'Вариабельность ритма сердца'))
  await no(page, ['hrv'])
  assert.equal(await page.getByLabel('ВРС, мс').count(), 0)
  await button(page, 'Завершить самооценку').click()
  await wait(heading(page, 'Профиль RESTQ-Sport'))
  await wait(page.getByText('Запись сохранена в этой вкладке', { exact: false }))
  assert.equal(await page.locator('.sport-bars li').count(), 19)
  await wait(page.locator('.sport-bars li', { hasText: /Качество сна.*2,25/ }))
  await context.setOffline(false)
  await page.waitForFunction(() => navigator.onLine)
  try { await page.getByText('Запись сохранена в этой вкладке', { exact: false }).waitFor({ state: 'hidden', timeout: 22_000 }) }
  catch (error) {
    const status = await page.locator('.status-note').allTextContents()
    throw new Error(`Не завершилась синхронизация. ${status.join(' ')}`, { cause: error })
  }
  const records = await api('/api/assessments/')
  assert.equal(records.length, 4)
  assert.equal(records[0].restq.timing, 'after')
  assert.equal(records[0].restq.scales.find(scale => scale.no === 12).sum, 9)
  assert.equal(records[0].red_flag, true)
  return records[0]
}

async function historyAndExport(page, assessment) {
  await button(page, 'История').click()
  await wait(heading(page, 'История'))
  await button(page, '1 месяц').click()
  await wait(page.locator('.sport-entry-list li'))
  assert.equal(await page.locator('.sport-entry-list li').count(), 1)
  await button(page, 'Всё время').click()
  assert.equal(await page.locator('.sport-entry-list li').count(), 4)
  await page.getByLabel('Показатель', { exact: true }).selectOption('pressure')
  assert.ok((await page.getByRole('list', { name: 'Ряды данных' }).first().innerText()).includes('ДАД'))
  assert.ok(await page.locator('.sport-history-chart rect').count() > 0)
  const hrv = page.getByLabel('Устройство и показатель')
  assert.deepEqual(await hrv.locator('option').allTextContents(), ['Garmin · RMSSD', 'Polar · RMSSD', 'Polar · SDNN'])
  await page.locator('.sport-entry-list button').first().click()
  await wait(heading(page, 'Просмотр записи'))
  assert.equal(await page.locator('main input:visible, main textarea:visible, main select:visible').count(), 0)
  await wait(heading(page, 'Профиль RESTQ-Sport'))
  await button(page, 'К списку записей').first().click()
  await button(page, 'Выгрузить в Excel').click()
  await wait(heading(page, 'Выгрузка в Excel'))
  assert.equal(await page.getByLabel('Период').locator('option:checked').innerText(), 'Всё время')
  await wait(page.getByText(/Файл содержит персональные данные и сведения о здоровье/))
  const nameToggle = page.getByLabel('Включить ФИО в файл')
  assert.equal(await nameToggle.isChecked(), false)
  for (const includeName of [false, true]) {
    if (includeName) await nameToggle.check()
    const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Скачать Excel').click()])
    assert.match(download.suggestedFilename(), /^Самооценка_[\w-]+_\d{4}-\d{2}-\d{2}\.xlsx$/)
    const sheets = await readWorkbook(await download.path())
    assert.deepEqual(sheets.map(s => s.sheet), ['Профиль', 'Самооценки', 'RESTQ-Sport', 'Изменения профиля'])
    assert.equal(sheets[0].data.some(([name, value]) => name === 'ФИО' && value === 'Тестов Артём'), includeName)
    const assessments = sheets[1].data
    assert.equal(assessments.length, 5)
    assert.deepEqual(assessments[0].slice(0, 8), ['Код записи', 'Дата и время', 'Возраст', 'Вид спорта', 'Тренировок в неделю', 'Часов в неделю', 'Период сезона', 'Балл 2.1'])
    assert.equal(assessments[1][0], assessment.id)
    assert.ok(assessments[1][1] instanceof Date)
    assert.equal(assessments[1][5], 6.5)
    const restq = sheets[2].data
    assert.equal(restq.length, 2)
    assert.equal(restq[1][restq[0].indexOf('Ответ 46')], 6)
    assert.equal(restq[1][restq[0].indexOf('12. Качество сна — среднее')], 2.25)
  }
}

async function settingsAndRemoval(page) {
  await button(page, 'Справка').click()
  await wait(heading(page, 'Как измерить давление и пульс'))
  const guide = page.getByRole('img', { name: /Рисунок 1/ })
  await guide.scrollIntoViewIfNeeded()
  assert.ok(await guide.evaluate(async img => { await img.decode(); return img.naturalWidth > 0 }))
  await button(page, 'Настройки').click()
  await page.getByLabel('Время напоминаний').fill('08:15')
  await page.getByLabel('Часовой пояс', { exact: true }).fill('Europe/Moscow')
  await button(page, 'Сохранить время').click()
  await wait(page.getByText('Время напоминаний сохранено.'))
  const settings = await api('/api/reminders/settings/')
  assert.equal(settings.notify_time, '08:15')
  assert.equal(settings.timezone, 'Europe/Moscow')
  await page.setViewportSize({ width: 320, height: 844 })
  await page.getByLabel('Тема', { exact: true }).selectOption('dark')
  await page.getByLabel('Увеличенный шрифт').check()
  await page.getByLabel('Повышенная контрастность').check()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.clock.install()
  await page.getByLabel('Новый PIN (4–8 цифр)', { exact: true }).fill('1293')
  await page.getByLabel('Повторите PIN', { exact: true }).fill('1293')
  await button(page, 'Сохранить PIN').click()
  await wait(page.getByText('PIN сохранён.'))
  await page.clock.fastForward(5 * 60_000 + 1_000)
  await wait(heading(page, 'Пульс заблокирован'))
  await page.reload()
  await wait(heading(page, 'Пульс заблокирован'))
  await page.getByLabel('PIN', { exact: true }).fill('4321')
  await button(page, 'Разблокировать').click()
  await wait(page.getByText('Неверный PIN.'))
  await page.getByLabel('PIN', { exact: true }).fill('1293')
  await button(page, 'Разблокировать').click()
  await wait(heading(page, 'Настройки'))
  assert.equal(await page.locator('html').getAttribute('data-sport-theme'), 'dark')
  assert.ok(await page.getByLabel('Увеличенный шрифт').isChecked())
  assert.ok(await page.getByLabel('Повышенная контрастность').isChecked())
  await button(page, 'Удалить аккаунт').click()
  await page.getByLabel('Пароль аккаунта').fill(password)
  await page.getByLabel('Подтверждаю удаление профиля и самооценок').check()
  await button(page, 'Удалить данные и аккаунт').click()
  await wait(page.getByRole('heading', { name: /Самоконтроль\s*спортсмена/ }))
  const rejected = await fetch(new URL('/api/assessments/', origin), { headers: { Authorization: `Bearer ${token}` } })
  assert.ok([401, 403].includes(rejected.status))
  token = ''
  const tryLogin = () => fetch(new URL('/api/auth/login/', origin), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contact: email, password }),
  })
  let login = await tryLogin()
  if (login.status === 429) {
    const retrySeconds = Number(login.headers.get('Retry-After'))
    assert.ok(retrySeconds > 0 && retrySeconds <= 60, 'Ожидался лимит на вход длительностью не более минуты')
    await waitMs(retrySeconds * 1000 + 500)
    login = await tryLogin()
  }
  assert.equal(login.status, 401, 'Вход в удалённый аккаунт должен быть отклонён')
}

const browser = await chromium.launch()
const context = await browser.newContext({ acceptDownloads: true })
const page = await context.newPage()
page.setDefaultTimeout(10_000)
const errors = []
page.on('pageerror', error => errors.push(error.message))
try {
  const auth = await api('/api/auth/register/', 'POST', { email, password, birth_date: '1997-01-03', consent: true }, 201)
  token = auth.access
  await api('/api/profile/', 'PATCH', { first_name: 'Артём', last_name: 'Тестов', sex: 'male', sport_custom: 'Плавание',
    start_age_any: 7, start_age_sport: 10, trainings_per_week: 4, hours_per_week: 6.5, season_period: 'preparation' })
  await addHistory()
  await login(page)
  const record = await restqAssessment(page, context)
  console.log('RESTQ-Sport, черновик, расчёт без сети и синхронизация — пройдено')
  await historyAndExport(page, record)
  console.log('История, ВРС, просмотр записи и выгрузка XLSX — пройдено')
  await settingsAndRemoval(page)
  console.log('Справка, напоминания, PIN, оформление и удаление аккаунта — пройдено')
  assert.deepEqual(errors, [], 'Ошибки JavaScript в браузере')
} finally {
  await browser.close()
  if (token) await api('/api/account/', 'DELETE', { password }).catch(() => {})
}
