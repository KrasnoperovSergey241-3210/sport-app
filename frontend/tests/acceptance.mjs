import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as waitMs } from 'node:timers/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import readWorkbook from 'read-excel-file/node'

const origin = new URL(process.env.SPORT_ACCEPTANCE_URL || 'http://127.0.0.1:4173')
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname), 'Use a local instance with a test database')
const email = `artem-check-${randomUUID()}@example.test`
let password = 'Test-athlete-2345!'
let token = ''
const historicalDates = new Map()
const zone = 'Europe/Moscow'
const dayStamp = value => new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(value)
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
  const devices = [['Polar', 'rmssd'], ['Polar', 'sdnn'], ['Garmin', 'rmssd']]
  const now = new Date()
  const today = new Date(dayStamp(now) + 'T09:00:00Z')
  const dates = [new Date(+now - 1000), new Date(+today - 86_400_000)]
  for (const months of [1, 3, 6, 12]) {
    const boundary = periodStart(months, today)
    dates.push(new Date(boundary + 'T09:00:00Z'), new Date(Date.parse(boundary + 'T09:00:00Z') - 86_400_000))
  }
  for (const months of [2, 5, 13]) dates.push(new Date(periodStart(months, today) + 'T09:00:00Z'))
  for (const [index, date] of dates.entries()) {
    const device = devices[index % (devices.length + 1)]
    const restq = index < 3 ? { timing: 'before', answers: Object.fromEntries(Array.from({ length: 77 }, (_, i) => [i + 1, (i + index) % 7])) } : undefined
    const storedDate = +now - +date < 89 * 86_400_000 ? date : new Date(+today - (10 + 3 * index) * 86_400_000)
    const saved = await api('/api/assessments/', 'POST', {
      client_uuid: randomUUID(), filled_at: storedDate.toISOString(), timezone: zone,
      answers: { ...basic, tolerance: restq ? 3 : 5, restq, season_period: index === 0 ? 'preparation' : 'rest',
        hrv: device ? { has_device: true, value: 42 + index, device: device[0], metric: device[1], date: dayStamp(date), conditions: 'morning' } : { has_device: false } },
    }, 201)
    historicalDates.set(saved.id, date)
  }
  await api('/api/profile/season/', 'PUT', { season_period: 'camp' })
}

function periodStart(months, today = new Date(dayStamp(new Date()) + 'T09:00:00Z')) {
  const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - months, 1, 9))
  const lastDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate()
  start.setUTCDate(Math.min(today.getUTCDate(), lastDay))
  return dayStamp(start)
}

async function welcome(page) {
  await page.goto(new URL('/#welcome', origin).href)
  const about = page.getByRole('region', { name: 'О приложении', exact: true })
  await wait(about)
  const paragraphs = await about.locator('p').allTextContents()
  assert.equal(paragraphs.length, 4)
  await button(page, 'Справка').click()
  await wait(heading(page, 'Справка'))
  assert.deepEqual(await about.locator('p').allTextContents(), paragraphs)
  const manifest = await (await page.request.get(new URL('/manifest.webmanifest', origin).href)).json()
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.lang, 'ru')
  for (const purpose of ['any', 'maskable']) {
    const icons = manifest.icons.filter(item => item.purpose === purpose)
    assert.deepEqual(icons.map(item => item.sizes), ['192x192', '512x512'])
    for (const icon of icons) {
      const bytes = await (await page.request.get(new URL(icon.src, origin).href)).body()
      assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], icon.sizes.split('x').map(Number))
    }
  }
  await page.locator('link[rel="icon"][href="/app-icon-192.png"]').waitFor({ state: 'attached' })
}

async function checkSportPicker(page) {
  await wait(heading(page, 'Первая самооценка'))
  assert.equal(await page.locator('.metric-grid, .chart-card').count(), 0)
  await button(page, 'Пройти самооценку').waitFor({ state: 'visible' })
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'Мой профиль' }).click()
  const picker = page.getByRole('combobox', { name: 'Вид спорта' })
  await wait(picker)
  await button(page, 'Очистить вид спорта').click()
  await picker.fill('  ЛЁГКАЯ    АТЛЕТИКА  ')
  await wait(page.getByRole('option', { name: /спортивная ходьба/ }))
  await picker.fill('ходьба')
  const matches = page.getByRole('option', { name: /ходьба/ })
  assert.equal(await matches.count(), 2)
  const picked = await matches.first().innerText()
  await picker.press('ArrowDown')
  await picker.press('Enter')
  assert.equal(await picker.inputValue(), picked)
  await picker.fill('несуществующий вид спорта')
  await wait(page.getByText('Совпадений нет.'))
  assert.equal(await page.getByLabel('Название вида спорта').count(), 0)
  await picker.press('Escape')
  assert.equal(await picker.inputValue(), picked)
  const startAge = page.getByLabel('Возраст начала занятий этим видом спорта', { exact: true })
  await startAge.fill('5')
  await button(page, 'Сохранить профиль').click()
  await wait(page.getByText(/Проверьте возраст начала занятий/))
  await startAge.fill('10')
  const hours = page.getByLabel('Часов в неделю', { exact: true })
  await hours.fill('6.2')
  assert.equal(await hours.evaluate(field => field.validity.stepMismatch), true)
  await hours.fill('6.5')
  await button(page, 'Сохранить профиль').click()
  await wait(heading(page, 'Первая самооценка'))
  await page.goto(new URL('/#profile', origin).href)
  await page.reload()
  await wait(picker)
  assert.equal(await picker.inputValue(), picked)
}

async function login(page) {
  await page.goto(new URL('/#login', origin).href)
  await page.getByLabel('Почта или телефон').fill(email)
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await submitLogin(page)
  await wait(page.getByRole('heading', { name: /Привет/ }))
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
}

async function submitLogin(page) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const [response] = await Promise.all([
      page.waitForResponse(item => item.url().endsWith('/api/auth/login/')),
      button(page, 'Войти').click(),
    ])
    if (response.ok()) return
    const retry = Number(response.headers()['retry-after'])
    if (response.status() === 429 && attempt === 0 && retry > 0 && retry <= 60) await waitMs(retry * 1000 + 500)
    else assert.fail(`Вход завершился ответом ${response.status()}: ${await response.text()}`)
  }
}

async function recoverPasswordAfterRegistration(page) {
  await button(page, 'Выйти').click()
  await wait(page.getByRole('heading', { name: /Самоконтроль\s*спортсмена/ }))
  await page.goto(new URL('/#login', origin).href)
  await button(page, 'Забыли пароль?').click()
  await page.getByLabel('Почта или телефон').fill(email)
  const [issued] = await Promise.all([
    page.waitForResponse(item => item.url().endsWith('/api/auth/password-reset/start/')),
    button(page, 'Получить код').click(),
  ])
  const { debug_code: code } = await issued.json()
  assert.ok(code)
  const next = 'Test-athlete-reset-4567!'
  await page.getByLabel('Одноразовый код', { exact: true }).fill(code)
  await page.getByLabel('Новый пароль', { exact: true }).fill(next)
  await button(page, 'Сохранить пароль').click()
  await wait(heading(page, 'Вход в аккаунт'))
  await api('/api/auth/login/', 'POST', { contact: email, password }, 401)
  password = next
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await submitLogin(page)
  await wait(heading(page, 'Заполните профиль'))
}

async function sharedSession(page, context) {
  const secondWindow = await context.newPage()
  await secondWindow.goto(new URL('/#home', origin).href)
  await wait(secondWindow.getByRole('heading', { name: /Привет/ }))
  const cookieName = process.env.SPORT_SESSION_COOKIE || 'sessionid'
  const sessionCookie = (await context.cookies()).find(cookie => cookie.name === cookieName)
  assert.ok(sessionCookie?.httpOnly)
  assert.equal(sessionCookie.sameSite, 'Lax')
  assert.equal(await secondWindow.evaluate(() => sessionStorage.getItem('sport-pulse:auth')), null)
  const privateContext = await browser.newContext()
  try {
    const privateWindow = await privateContext.newPage()
    await privateWindow.goto(new URL('/#login', origin).href)
    await wait(privateWindow.getByLabel('Почта или телефон'))
  } finally { await privateContext.close() }
  const [logout] = await Promise.all([
    secondWindow.waitForResponse(response => response.url().endsWith('/api/auth/session/') && response.request().method() === 'DELETE'),
    button(secondWindow, 'Выйти').click(),
  ])
  assert.equal(logout.status(), 204)
  const signedOut = await secondWindow.request.get(new URL('/api/auth/session/', origin).href)
  assert.equal((await signedOut.json()).user_code, null)
  await wait(heading(page, 'Вход в аккаунт'))
  await secondWindow.close()
  await login(page)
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
  for (const name of ['2.2', '2.3', '2.4']) await page.locator(`input[name="${name}"]`).first().check()
  await button(page, 'Далее').click()
  await wait(page.getByRole('alert').filter({ hasText: 'Ответьте на все утверждения RESTQ-Sport' }))
  await page.getByLabel('После нагрузки', { exact: true }).check()
  await button(page, 'Открыть утверждения').click()
  assert.equal(await page.locator('.sport-rating').count(), 7)
  await button(page, 'Следующие утверждения').click()
  await wait(page.getByText('Ответьте на утверждение 1.', { exact: true }))
  await page.locator('[name="restq-1"]').nth(0).check()
  await page.setViewportSize({ width: 390, height: 720 })
  const lowerAnswer = page.locator('[name="restq-6"]').nth(2)
  await lowerAnswer.scrollIntoViewIfNeeded()
  const before = await page.evaluate(() => window.scrollY)
  assert.ok(before > 150, 'RESTQ regression must exercise an answer below the fold')
  await lowerAnswer.click()
  await wait(page.getByText('Черновик сохранён на устройстве', { exact: true }))
  const after = await page.evaluate(() => window.scrollY)
  assert.ok(Math.abs(after - before) <= 8, `RESTQ click changed scroll from ${before} to ${after}`)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  const sleep = { 19: 3, 27: 2, 36: 2, 46: 6 }
  for (let screen = 0; screen < 11; screen++) {
    assert.equal(await page.locator('.sport-rating').count(), 7)
    for (let item = screen * 7 + 1; item <= (screen + 1) * 7; item++) {
      await page.locator(`[name="restq-${item}"]`).nth(sleep[item] ?? 2).check()
    }
    await button(page, screen === 10 ? 'Завершить RESTQ-Sport' : 'Следующие утверждения').click()
    if (screen === 4) {
      await wait(page.getByText('Черновик сохранён на устройстве', { exact: true }))
      await context.setOffline(true)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await wait(page.getByRole('heading', { name: /Утверждения 36–42/ }))
      await button(page, 'Назад в RESTQ-Sport').click()
      assert.ok(await page.locator('[name="restq-35"]').nth(2).isChecked())
      await button(page, 'Следующие утверждения').click()
    }
  }
  await wait(page.getByText('Заполнено 77 из 77', { exact: false }))
  await button(page, 'Далее').click()
  await wait(heading(page, 'Сердце и сосуды'))
  await no(page, questions.slice(3, 8))
  for (const name of ['3.1', '3.2', '3.4', '3.5']) await page.locator(`input[name="${name}"]`).first().check()
  const fainting = page.locator('input[name="3.3"]').first()
  await fainting.scrollIntoViewIfNeeded()
  const symptomScroll = await page.evaluate(() => window.scrollY)
  await fainting.click()
  await wait(page.getByText('Что именно вы почувствовали?', { exact: true }))
  const shownScroll = await page.evaluate(() => window.scrollY)
  assert.ok(Math.abs(shownScroll - symptomScroll) <= 8, `Conditional answers changed scroll from ${symptomScroll} to ${shownScroll}`)
  await page.getByLabel('Обморок', { exact: true }).check()
  await wait(page.getByRole('alert').filter({ hasText: 'Срочная медицинская помощь' }))
  await no(page, ['3.3'])
  await button(page, 'Далее').click()
  await wait(heading(page, 'Недавние заболевания'))
  assert.ok(await page.getByLabel(/Как часто вы болели за последние 6 месяцев/).evaluate(
    select => select.getBoundingClientRect().top < document.querySelector('[name="4.1"]').getBoundingClientRect().top
  ))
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
  await page.locator('input[name="bp"]').first().check()
  const upper = page.getByLabel('Верхнее давление, мм рт. ст.', { exact: true })
  const lower = page.getByLabel('Нижнее давление, мм рт. ст.', { exact: true })
  await upper.fill('120')
  await lower.fill('120')
  const orderError = page.getByText('Верхнее давление должно быть выше нижнего.', { exact: true })
  await wait(orderError)
  await button(page, 'Далее').click()
  await wait(heading(page, 'Давление и пульс'))
  await upper.fill('135')
  await lower.fill('90')
  await orderError.waitFor({ state: 'hidden' })
  const pressureAlert = heading(page, 'Давление выше порога самооценки')
  assert.equal(await pressureAlert.count(), 0)
  const pulse = page.getByLabel('Пульс, уд/мин', { exact: true })
  await upper.fill('118')
  await lower.fill('74')
  await pulse.fill('64')
  await wait(heading(page, 'Индекс Кердо'))
  await wait(page.locator('.measurement-index-value', { hasText: /-15,6/ }))
  await wait(page.getByText('Ваготония', { exact: true }))
  await pulse.fill('')
  assert.equal(await heading(page, 'Индекс Кердо').count(), 0)
  await upper.fill('160')
  await lower.fill('120')
  await wait(pressureAlert)
  assert.equal(await heading(page, 'Индекс Кердо').count(), 0)
  await pulse.fill('120')
  await wait(pressureAlert)
  await wait(heading(page, 'Индекс Кердо'))
  await wait(page.locator('.measurement-index-value', { hasText: '0,0' }))
  await wait(page.getByText('Нормальный баланс регуляции организма', { exact: true }))
  if (process.env.SPORT_UI_SCREENSHOTS) await page.locator('.measurements').screenshot({ path: process.env.SPORT_UI_SCREENSHOTS + '/pressure.png' })
  await no(page, ['bp'])
  assert.equal(await page.locator('.measurements').count(), 0)
  await page.locator('input[name="bp"]').first().check()
  await wait(pressureAlert)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await button(page, 'Далее').click()
  await wait(heading(page, 'Вариабельность ритма сердца'))
  await no(page, ['hrv'])
  assert.equal(await page.getByLabel('ВРС, мс').count(), 0)
  await button(page, 'Завершить самооценку').click()
  await wait(heading(page, 'Профиль RESTQ-Sport'))
  await wait(heading(page, 'Индекс Кердо'))
  await wait(page.getByText('Вегетативное равновесие', { exact: true }))
  assert.equal(await page.locator('.sport-chart-block').count(), 4)
  assert.equal(await page.locator('.sport-bars li').count(), 19)
  await wait(heading(page, 'Давление выше порога самооценки'))
  const urgent = page.locator('.urgent-banner')
  await wait(urgent)
  assert.ok(await urgent.evaluate(el => {
    const color = getComputedStyle(el).backgroundColor.match(/[\d.]+/g).map(Number)
    return color[0] > color[1] && el.getBoundingClientRect().top < document.querySelector('.result-card').getBoundingClientRect().top
  }))
  if (process.env.SPORT_UI_SCREENSHOTS) await page.locator('.result-layout').screenshot({ path: process.env.SPORT_UI_SCREENSHOTS + '/urgent.png' })
  await wait(page.getByText('Запись сохранена на устройстве', { exact: false }))
  assert.equal(await page.locator('.sport-bars li').count(), 19)
  await wait(page.locator('.sport-bars li', { hasText: /Качество сна.*2,25/ }))
  await context.setOffline(false)
  await page.waitForFunction(() => navigator.onLine)
  try { await page.getByText('Запись сохранена на устройстве', { exact: false }).waitFor({ state: 'hidden', timeout: 22_000 }) }
  catch (error) {
    const status = await page.locator('.status-note').allTextContents()
    throw new Error(`Не завершилась синхронизация. ${status.join(' ')}`, { cause: error })
  }
  const records = await api('/api/assessments/')
  assert.equal(records.length, 14)
  assert.equal(records[0].restq.timing, 'after')
  assert.equal(records[0].restq.scales.find(scale => scale.no === 12).sum, 9)
  assert.equal(records[0].red_flag, true)
  assert.equal(records[0].urgent, true)
  assert.equal(records[0].hrv.has_device, false)
  await wait(heading(page, 'Давление выше порога самооценки'))
  await page.setViewportSize({ width: 1440, height: 900 })
  return records[0]
}

async function checkDashboard(page) {
  await button(page, 'На главную').click()
  const grid = page.locator('.metric-grid')
  const toggle = grid.getByRole('button', { name: /^Причины/ })
  await wait(toggle)
  await grid.evaluate(async el => {
    await Promise.all(el.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {})))
  })
  const cards = grid.getByRole('article')
  const boxes = () => Promise.all([0, 1, 2].map(index => cards.nth(index).boundingBox()))
  const same = (left, right) => Math.abs(left - right) <= 1

  const [latest, next, season] = await boxes()
  assert.ok(same(latest.y, next.y) && same(next.y, season.y), 'Desktop cards share a row')
  assert.ok(same(latest.height, next.height) && same(next.height, season.height), 'Desktop cards share a height')
  assert.ok(same(latest.width, next.width) && same(next.width, season.width), 'Desktop cards have equal widths')
  if (process.env.SPORT_UI_SCREENSHOTS) await grid.screenshot({ path: process.env.SPORT_UI_SCREENSHOTS + '/dashboard.png' })

  await toggle.click()
  const details = page.getByRole('region', { name: 'Что повлияло на результат' })
  await wait(details)
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  assert.ok(await details.getByRole('listitem').count() >= 7)
  const expanded = await boxes()
  assert.ok(expanded.every(box => same(box.height, latest.height)), 'The reasons panel must leave card sizes intact')
  assert.ok((await details.boundingBox()).width >= 3 * next.width - 1)

  await page.setViewportSize({ width: 900, height: 900 })
  const [tabletLatest, tabletNext, tabletSeason] = await boxes()
  assert.ok(tabletLatest.y < tabletNext.y && same(tabletNext.y, tabletSeason.y))
  assert.ok(same(tabletNext.width, tabletSeason.width) && same(tabletNext.height, tabletSeason.height))

  await page.setViewportSize({ width: 390, height: 730 })
  const mobile = await boxes()
  assert.ok(mobile.every(box => same(box.width, mobile[0].width) && same(box.height, mobile[0].height)))
  assert.ok((await details.getByRole('list').boundingBox()).width > 255)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  await details.getByRole('button', { name: 'Свернуть причины' }).click()
  await details.waitFor({ state: 'hidden' })
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  assert.ok(await toggle.evaluate(el => document.activeElement === el))

  await page.setViewportSize({ width: 320, height: 730 })
  const mobileNav = page.getByRole('navigation', { name: 'Навигация на телефоне' })
  assert.deepEqual(await mobileNav.getByRole('button').allTextContents(), ['Главная', 'История', 'Профиль', 'Справка'])
  const iconTops = await mobileNav.locator('svg').evaluateAll(elements => elements.map(el => el.getBoundingClientRect().top))
  assert.ok(iconTops.every(top => same(top, iconTops[0])), 'Mobile navigation icons sit at the same height')
  if (process.env.SPORT_UI_SCREENSHOTS) await mobileNav.screenshot({ path: process.env.SPORT_UI_SCREENSHOTS + '/mobile-nav.png' })
  await page.setViewportSize({ width: 1440, height: 900 })
}

async function checkOnDemandAssessment(page) {
  const next = page.getByRole('article', { name: 'Следующая самооценка' })
  await wait(next.getByText('Самооценку можно пройти в любой день.', { exact: true }))
  const before = (await api('/api/reminders/settings/')).due_date
  await button(page, 'Пройти самооценку').click()
  await wait(heading(page, 'Тренировочный режим'))
  await button(page, 'Сохранить и выйти').click()
  await wait(button(page, 'Продолжить самооценку'))
  await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'История', exact: true }).click()
  await wait(heading(page, 'История'))
  await button(page, 'Продолжить самооценку').click()
  await wait(heading(page, 'Тренировочный режим'))
  assert.equal((await api('/api/reminders/settings/')).due_date, before)
  await button(page, 'Сохранить и выйти').click()
  await wait(button(page, 'Продолжить самооценку'))
}

async function checkCompletedDraft(context, assessment) {
  const alternateZone = 'Pacific/Kiritimati'
  const reopened = await browser.newContext({ storageState: await context.storageState(), serviceWorkers: 'block', timezoneId: alternateZone })
  try {
    const page = await reopened.newPage()
    let uid = assessment.client_uuid
    await page.route('**/api/assessments/draft/', route => {
      const now = new Date()
      return route.fulfill({ json: {
        data: { client_uuid: uid, started_at: now.toISOString(), step: 2 },
        updated_at: now.toISOString(), expires_at: new Date(+now + 72 * 3_600_000).toISOString(),
      } })
    })
    await page.goto(new URL('/#home', origin).href)
    await wait(button(page, 'Пройти самооценку'))
    assert.equal(await button(page, 'Продолжить самооценку').count(), 0)
    const savedDay = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(assessment.local_date + 'T12:00:00Z'))
    const recorded = page.getByRole('article', { name: 'Последняя самооценка' })
    assert.equal(await recorded.locator('.metric-value').innerText(), savedDay)
    await page.getByRole('navigation', { name: 'Основная навигация' }).getByRole('button', { name: 'История', exact: true }).click()
    await wait(page.locator('.sport-entry-list li').first())
    const inRecordZone = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short', timeZone: assessment.filled_timezone }).format(new Date(assessment.filled_at))
    assert.equal(await page.locator('.sport-entry-list li strong').first().innerText(), inRecordZone)
    uid = randomUUID()
    await page.goto(new URL('/#home', origin).href)
    await page.reload()
    await wait(button(page, 'Продолжить самооценку'))
    await wait(page.getByText(/^Черновик от /))
    await wait(button(page, 'Начать новую самооценку'))
    await button(page, 'Продолжить самооценку').click()
    await wait(heading(page, 'Переносимость нагрузки'))
  } finally { await reopened.close() }
}

async function historyAndExport(page, assessment) {
  const historyList = async route => {
    const url = new URL(route.request().url())
    if (url.pathname !== '/api/assessments/' || url.searchParams.has('from')) return route.continue()
    const response = await route.fetch()
    const records = (await response.json()).map(record => {
      const date = historicalDates.get(record.id)
      return date ? { ...record, local_date: dayStamp(date), filled_at: date.toISOString() } : record
    }).sort((a, b) => Date.parse(b.filled_at) - Date.parse(a.filled_at))
    await route.fulfill({ response, json: records })
  }
  await page.route('**/api/assessments/?*', historyList)
  await button(page, 'История').click()
  await wait(heading(page, 'История'))
  await wait(page.locator('.sport-entry-list li').first())
  const records = await api('/api/assessments/')
  for (const [label, months] of [['1 месяц', 1], ['3 месяца', 3], ['6 месяцев', 6], ['12 месяцев', 12], ['Всё время', 0]]) {
    await button(page, label).click()
    const expected = months ? records.filter(record => (historicalDates.has(record.id)
      ? dayStamp(historicalDates.get(record.id)) : record.local_date) >= periodStart(months)).length : 14
    assert.equal(await page.locator('.sport-entry-list li').count(), expected, label)
  }
  await page.getByLabel('Показатель', { exact: true }).selectOption('pressure')
  assert.ok((await page.getByRole('list', { name: 'Ряды данных' }).first().innerText()).includes('ДАД'))
  assert.ok(await page.locator('.sport-history-chart rect').count() > 0)
  const hrv = page.getByLabel('Устройство и показатель')
  assert.deepEqual(await hrv.locator('option').allTextContents(), ['Garmin · RMSSD', 'Polar · RMSSD', 'Polar · SDNN'])
  for (const title of await hrv.locator('option').allTextContents()) {
    await hrv.selectOption({ label: title })
    await wait(page.getByRole('list', { name: 'Ряды данных' }).filter({ hasText: title }))
  }
  await page.getByLabel('Показатель', { exact: true }).selectOption('restq')
  await wait(page.getByRole('list', { name: 'Ряды данных' }).getByText('Суммарное восстановление', { exact: true }))
  await page.locator('.sport-entry-list button').first().click()
  await wait(heading(page, 'Просмотр записи'))
  assert.equal(await page.locator('main input:visible, main textarea:visible, main select:visible').count(), 0)
  await wait(heading(page, 'Профиль RESTQ-Sport'))
  await button(page, 'К списку записей').first().click()
  await page.unroute('**/api/assessments/?*', historyList)
  await button(page, 'Выгрузить в Excel').click()
  await wait(heading(page, 'Выгрузка в Excel'))
  assert.equal(await page.getByLabel('Период').locator('option:checked').innerText(), 'Всё время')
  await wait(page.getByText(/Файл содержит персональные данные и сведения о здоровье/))
  const nameToggle = page.getByLabel('Включить ФИО в файл')
  assert.equal(await nameToggle.isChecked(), false)
  for (const includeName of [false, true]) {
    if (includeName) await nameToggle.check()
    const [download, response] = await Promise.all([page.waitForEvent('download'),
      page.waitForResponse(item => new URL(item.url()).pathname === '/api/export/data/'), button(page, 'Скачать Excel').click()])
    assert.match(download.suggestedFilename(), /^Самооценка_[\w-]+_\d{4}-\d{2}-\d{2}\.xlsx$/)
    const sheets = await readWorkbook(await download.path())
    assert.deepEqual(sheets.map(s => s.sheet), ['Профиль', 'Самооценки', 'RESTQ-Sport', 'Изменения профиля'])
    assert.equal(sheets[0].data.some(([name, value]) => name === 'ФИО' && value === 'Тестов Артём'), includeName)
    const assessments = sheets[1].data
    assert.equal(assessments.length, 15)
    const payload = await response.json()
    assert.deepEqual(assessments.slice(1).map(row => row[0]), payload.assessments.map(row => row.id))
    if (!includeName) {
      assert.equal(Object.hasOwn(payload.profile, 'first_name'), false)
      if (process.env.SPORT_WORKBOOK_DIR) await download.saveAs(join(process.env.SPORT_WORKBOOK_DIR, 'scenario-17.xlsx'))
    }
    assert.deepEqual(assessments[0].slice(0, 8), ['Код записи', 'Дата и время', 'Возраст', 'Вид спорта', 'Тренировок в неделю', 'Часов в неделю', 'Период сезона', 'Балл 2.1'])
    assert.equal(assessments[1][0], assessment.id)
    assert.ok(assessments[1][1] instanceof Date)
    assert.equal(assessments[1][5], 6.5)
    const restq = sheets[2].data
    assert.equal(restq.length, 5)
    assert.equal(restq[1][restq[0].indexOf('Ответ 46')], 6)
    assert.equal(restq[1][restq[0].indexOf('12. Качество сна — среднее')], 2.25)
  }
  await nameToggle.uncheck()
  await page.getByText('Файл Excel подготовлен.').waitFor({ state: 'hidden' })
  assert.equal(await button(page, 'Поделиться файлом').count(), 0)
  const period = page.getByLabel('Период', { exact: true })
  await period.selectOption('-1')
  const from = page.getByLabel('С даты')
  const to = page.getByLabel('По дату')
  const today = dayStamp(new Date())
  const tomorrow = dayStamp(new Date(Date.now() + 86_400_000))
  const yesterday = dayStamp(new Date(Date.now() - 86_400_000))
  assert.equal(await from.getAttribute('max'), today)
  assert.equal(await to.getAttribute('max'), today)
  const requests = []
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/export/data/') requests.push(request) })
  await button(page, 'Скачать Excel').click()
  await wait(page.getByRole('alert').getByText(/Укажите начальную и конечную/))
  await from.fill(tomorrow)
  await to.fill(tomorrow)
  await button(page, 'Скачать Excel').click()
  await wait(page.getByRole('alert').getByText(/не могут быть в будущем/))
  await from.fill(today)
  await to.fill(yesterday)
  await button(page, 'Скачать Excel').click()
  await wait(page.getByRole('alert').getByText(/Начальная дата должна быть раньше/))
  assert.equal(requests.length, 0)
  await to.fill(today)
  const [download, response] = await Promise.all([
    page.waitForEvent('download'), page.waitForResponse(item => new URL(item.url()).pathname === '/api/export/data/'),
    button(page, 'Скачать Excel').click(),
  ])
  const query = new URL(response.url()).searchParams
  assert.equal(query.get('from'), today)
  assert.equal(query.get('to'), today)
  assert.equal(query.get('tz'), zone)
  const daySheets = await readWorkbook(await download.path())
  const exportRows = (await response.json()).assessments
  assert.equal(exportRows.length, 2)
  assert.deepEqual(daySheets[1].data.slice(1).map(row => row[0]), exportRows.map(row => row.id))
  assert.equal(daySheets[0].data.some(([name]) => name === 'ФИО'), false)
  if (process.env.SPORT_WORKBOOK_DIR) await download.saveAs(join(process.env.SPORT_WORKBOOK_DIR, 'filtered.xlsx'))
  await button(page, 'Поделиться файлом').click()
  await page.waitForFunction(() => window.testShareCalls?.length === 1)
  assert.equal(await page.getByRole('alert').count(), 0)
  await from.fill(yesterday)
  assert.equal(await button(page, 'Поделиться файлом').count(), 0)
  await page.getByText('Файл Excel подготовлен.').waitFor({ state: 'hidden' })
}

async function addOfflineAssessment(page, { dropRestq = false, storageBlocked = false, skipFirstClick = false } = {}) {
  if (!skipFirstClick) {
    await button(page, 'Самооценка').click()
    await page.getByText('Далее', { exact: true }).click()
    await wait(heading(page, 'Переносимость нагрузки'))
    await page.locator('input[name="tolerance"]').first().waitFor({ state: 'visible', timeout: 10_000 })
  }
  if (dropRestq) {
    await page.locator('input[name="tolerance"][value="3"]').check()
    await page.getByLabel('До нагрузки', { exact: true }).check()
    await button(page, 'Открыть утверждения').click()
    await page.locator('[name="restq-1"]').nth(5).check()
    await page.locator('input[name="tolerance"][value="4"]').check()
    assert.equal(await page.locator('#restq-title').count(), 0)
  } else {
    await page.locator('input[name="tolerance"][value="5"]').check()
    assert.equal(await page.locator('#restq-title').count(), 0)
  }
  await no(page, questions.slice(0, 3))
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
  await button(page, 'Завершить самооценку').click()
  if (storageBlocked) {
    await wait(page.getByText(/Браузер не сохранил ответы. Оставьте анкету открытой/))
    await wait(heading(page, 'Вариабельность ритма сердца'))
    assert.ok(await page.locator('input[name="hrv"]').last().isChecked())
  } else await wait(page.getByText('Запись сохранена на устройстве', { exact: false }))
}

async function reopenQueuedRecords(page, context) {
  await context.setOffline(true)
  await addOfflineAssessment(page, { dropRestq: true })
  await addOfflineAssessment(page)
  await wait(page.getByText('Ожидают отправки: 2'))
  await page.close()
  await context.setOffline(false)
  const reopened = await context.newPage()
  reopened.setDefaultTimeout(10_000)
  await reopened.goto(new URL('/#home', origin).href)
  await wait(reopened.getByRole('heading', { name: /Привет/ }))
  let count = 0
  for (let attempt = 0; attempt < 20; attempt++) {
    count = (await api('/api/assessments/')).length
    if (count === 16) break
    await waitMs(250)
  }
  assert.equal(count, 16)
  const records = await api('/api/assessments/')
  assert.equal(records[0].restq, null)
  assert.equal(records[1].restq, null)
  assert.equal(records[1].tolerance, 4)
  assert.equal(records[1].red_flag, false)
  await reopened.getByRole('region', { name: 'Очередь самооценок' }).waitFor({ state: 'hidden' })
  assert.equal(await reopened.getByRole('region', { name: 'Очередь самооценок' }).count(), 0)
  return reopened
}

async function checkBlockedStorage(context) {
  const page = await context.newPage()
  try {
    await page.goto(new URL('/#home', origin).href)
    await wait(page.getByRole('heading', { name: /Привет/ }))
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
    await button(page, 'Пройти самооценку').waitFor({ state: 'visible' })
    await button(page, 'Самооценка').click()
    await page.getByRole('heading', { name: /Тренировочный режим|Переносимость нагрузки/ }).waitFor({ state: 'visible', timeout: 10_000 })
    if (await page.locator('input[name="tolerance"]').count() === 0) {
      await page.getByText('Далее', { exact: true }).click()
    }
    await wait(heading(page, 'Переносимость нагрузки'))
    await page.locator('input[name="tolerance"]').first().waitFor({ state: 'visible', timeout: 10_000 })
    await page.evaluate(() => {
      const originalPut = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function (value, key) {
        if (window.__blockStorage && typeof key === 'string' && key.includes(':queue:')) {
          throw new DOMException('Storage blocked by test', 'SecurityError')
        }
        return originalPut.apply(this, arguments)
      }
      window.__blockStorage = true
    })
    await context.setOffline(true)
    await addOfflineAssessment(page, { storageBlocked: true, skipFirstClick: true })
  } finally {
    await context.setOffline(false)
    await page.close()
  }
}

async function settingsAndRemoval(page, context) {
  await button(page, 'Справка').click()
  await wait(heading(page, 'Как измерить давление и пульс'))
  await page.getByText('Рисунок с правилами измерения', { exact: true }).click()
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
  const width = await page.evaluate(() => ({
    viewport: innerWidth, document: document.documentElement.scrollWidth,
    overflow: [...document.querySelectorAll('body *')].filter(el => el.getBoundingClientRect().right > innerWidth + 1)
      .map(el => el.className).slice(0, 15),
  }))
  assert.ok(width.document <= width.viewport, JSON.stringify(width))
  await wait(page.getByRole('navigation', { name: 'Навигация на телефоне' }))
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
  assert.equal(await button(page, 'Отозвать согласие').count(), 0)
  await page.setViewportSize({ width: 1440, height: 900 })
  await context.setOffline(true)
  await button(page, 'Выйти').click()
  await page.goto(new URL('/#history', origin).href)
  await page.reload()
  await wait(page.getByRole('heading', { name: /Самоконтроль\s*спортсмена/ }))
  assert.equal(await page.locator('.sport-entry-list, .dashboard, .workspace').count(), 0)
  const cachedRequests = await page.evaluate(async () => (await Promise.all(
    (await caches.keys()).map(async name => (await (await caches.open(name)).keys()).map(request => request.url)),
  )).flat())
  assert.ok(cachedRequests.every(url => !new URL(url).pathname.startsWith('/api/')))
  await context.setOffline(false)
  await page.goto(new URL('/#login', origin).href)
  await page.getByLabel('Почта или телефон').fill(email)
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await submitLogin(page)
  await wait(heading(page, 'Пульс заблокирован'))
  await page.getByLabel('PIN', { exact: true }).fill('1293')
  await button(page, 'Разблокировать').click()
  await wait(page.getByRole('heading', { name: /Привет/ }))
  await button(page, 'Настройки').click()
  await wait(heading(page, 'Настройки'))
  const otherWindow = await context.newPage()
  await otherWindow.goto(new URL('/#home', origin).href)
  await wait(heading(otherWindow, 'Пульс заблокирован'))
  await wait(page.getByText(/Удаление аккаунта также отзывает согласие/))
  await wait(button(page, 'Выгрузить данные в Excel перед удалением'))
  await button(page, 'Удалить аккаунт').click()
  await page.getByLabel('Пароль аккаунта').fill(password)
  const confirmDeletion = button(page, 'Удалить данные и аккаунт')
  assert.ok(await confirmDeletion.isDisabled())
  await page.getByLabel('Подтверждаю удаление аккаунта и отзыв согласия').check()
  const [deletion] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/account/consent/revoke/')),
    confirmDeletion.click(),
  ])
  assert.equal(deletion.status(), 204)
  await wait(page.getByRole('heading', { name: /Самоконтроль\s*спортсмена/ }))
  await wait(heading(otherWindow, 'Вход в аккаунт'))
  await otherWindow.close()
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

const browser = await chromium.launch({ executablePath: process.env.SPORT_CHROMIUM_PATH })
const context = await browser.newContext({ acceptDownloads: true, colorScheme: 'dark', timezoneId: zone })
await context.addInitScript(() => {
  window.testShareCalls = []
  Object.defineProperties(navigator, {
    canShare: { value: data => data.files?.[0]?.name.endsWith('.xlsx') },
    share: { value: async data => {
      window.testShareCalls.push(data.files.map(file => file.name))
      throw new DOMException('Отправка отменена', 'AbortError')
    } },
  })
})
let page = await context.newPage()
page.setDefaultTimeout(10_000)
const errors = []
page.on('pageerror', error => errors.push(error.message))
try {
  await welcome(page)
  await page.goto(new URL('/#register', origin).href)
  await page.getByLabel('Электронная почта', { exact: true }).fill(email)
  await page.getByLabel(/Даю согласие/).check()
  await page.getByLabel('Дата рождения', { exact: true }).fill(dayStamp(new Date()))
  await button(page, 'Получить код').click()
  await wait(page.getByRole('alert').getByText(/доступно с 18 лет/))
  await page.getByLabel('Дата рождения', { exact: true }).fill('1997-01-03')
  const [issued] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/auth/register/start/')),
    button(page, 'Получить код').click(),
  ])
  const { debug_code: code } = await issued.json()
  assert.ok(code, 'Enable development OTP echo on the isolated API')
  await page.getByLabel('Одноразовый код', { exact: true }).fill(code)
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  const [verified] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/auth/register/verify/')),
    button(page, 'Создать аккаунт').click(),
  ])
  assert.equal(verified.status(), 201)
  const browserRegistration = await verified.json()
  assert.ok(browserRegistration.user_code)
  assert.equal(browserRegistration.access, undefined)
  await wait(heading(page, 'Заполните профиль'))
  await recoverPasswordAfterRegistration(page)
  token = (await api('/api/auth/login/', 'POST', { contact: email, password })).access
  await api('/api/profile/', 'PATCH', { first_name: 'Артём', last_name: 'Тестов', sex: 'male', sport_custom: 'Плавание',
    start_age_any: 7, start_age_sport: 10, trainings_per_week: 4, hours_per_week: 6.5, season_period: 'preparation' })
  await page.goto(new URL('/#home', origin).href)
  await page.reload()
  await checkSportPicker(page)
  console.log('M1 и M6 — поиск, сохранение профиля, первый запуск и первая самооценка — пройдено')
  await addHistory()
  await page.reload()
  await button(page, 'Главная').click()
  await wait(page.getByRole('heading', { name: /Привет/ }))
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined))
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
  await sharedSession(page, context)
  console.log('Общая сессия браузера, независимое окно инкогнито и выход во всех вкладках — пройдено')
  const record = await restqAssessment(page, context)
  console.log('RESTQ-Sport, черновик, расчёт без сети и синхронизация — пройдено')
  await checkDashboard(page)
  await checkCompletedDraft(context, record)
  console.log('M2 и M6 — завершённый UUID, отдельный черновик и исходная дата при смене пояса — пройдено')
  await checkOnDemandAssessment(page)
  console.log('Главная, прокрутка RESTQ на телефоне и предупреждение для 160/120 — пройдено')
  await historyAndExport(page, record)
  console.log('История, ВРС, просмотр записи и выгрузка XLSX — пройдено')
  page = await reopenQueuedRecords(page, context)
  page.on('pageerror', error => errors.push(error.message))
  console.log('Две офлайн-записи пережили закрытие вкладки и отправились при открытии новой')
  await checkBlockedStorage(context)
  console.log('Отказ хранилища оставляет ответы на открытой странице — пройдено')
  await settingsAndRemoval(page, context)
  console.log('Справка, напоминания, PIN, оформление и удаление аккаунта — пройдено')
  assert.deepEqual(errors, [], 'Ошибки JavaScript в браузере')
} finally {
  await browser.close()
  if (token) await api('/api/account/', 'DELETE', { password }).catch(() => {})
}