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
  await wait(page.getByText('Черновик сохранён на устройстве', { exact: true }))
  await context.setOffline(true)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await wait(heading(page, 'RESTQ-Sport'))
  await button(page, 'Продолжить RESTQ-Sport').click()
  assert.ok(await page.locator('[name="restq-1"]').nth(0).isChecked())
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
  }
  await wait(page.getByText('Заполнено 77 из 77', { exact: false }))
  await button(page, 'Далее').click()
  await wait(heading(page, 'Сердце и сосуды'))
  await no(page, questions.slice(3, 8))
  for (const name of ['3.1', '3.2', '3.4']) await page.locator(`input[name="${name}"]`).first().check()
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
  await upper.fill('160')
  await lower.fill('120')
  await wait(pressureAlert)
  assert.equal(await heading(page, 'Индекс Кердо').count(), 0)
  await page.getByLabel('Пульс, уд/мин', { exact: true }).fill('120')
  await wait(pressureAlert)
  if (process.env.SPORT_UI_SCREENSHOTS) await page.locator('.measurements').screenshot({ path: process.env.SPORT_UI_SCREENSHOTS + '/pressure.png' })
  assert.equal(await heading(page, 'Индекс Кердо').count(), 0)
  assert.equal(await page.getByText('Нормальный баланс регуляции организма', { exact: false }).count(), 0)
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
  assert.equal(records.length, 4)
  assert.equal(records[0].restq.timing, 'after')
  assert.equal(records[0].restq.scales.find(scale => scale.no === 12).sum, 9)
  assert.equal(records[0].red_flag, true)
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
  assert.ok(latest.width > next.width && same(next.width, season.width), 'The secondary cards have equal width')
  if (process.env.SPORT_UI_SCREENSHOTS) await grid.screenshot({ path: process.env.SPORT_UI_SCREENSHOTS + '/dashboard.png' })

  await toggle.click()
  const details = page.getByRole('region', { name: 'Что повлияло на результат' })
  await wait(details)
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  assert.ok(await details.getByRole('listitem').count() >= 7)
  const expanded = await boxes()
  assert.ok(expanded.every(box => same(box.height, latest.height)), 'The reasons panel must leave card sizes intact')
  assert.ok((await details.boundingBox()).width > 3 * next.width)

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

async function addOfflineAssessment(page) {
  await button(page, 'Самооценка').click()
  await button(page, 'Далее').click()
  await wait(heading(page, 'Переносимость нагрузки'))
  await page.locator('input[name="tolerance"][value="5"]').check()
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
  await wait(page.getByText('Запись сохранена на устройстве', { exact: false }))
}

async function reopenQueuedRecords(page, context) {
  await context.setOffline(true)
  await addOfflineAssessment(page)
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
    if (count === 6) break
    await waitMs(250)
  }
  assert.equal(count, 6)
  await reopened.getByRole('region', { name: 'Очередь самооценок' }).waitFor({ state: 'hidden' })
  assert.equal(await reopened.getByRole('region', { name: 'Очередь самооценок' }).count(), 0)
  return reopened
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

const browser = await chromium.launch()
const context = await browser.newContext({ acceptDownloads: true, colorScheme: 'dark' })
let page = await context.newPage()
page.setDefaultTimeout(10_000)
const errors = []
page.on('pageerror', error => errors.push(error.message))
try {
  await page.goto(new URL('/#register', origin).href)
  await page.getByLabel('Электронная почта', { exact: true }).fill(email)
  await page.getByLabel('Дата рождения', { exact: true }).fill('1997-01-03')
  await page.getByLabel(/Даю согласие/).check()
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
  token = (await api('/api/auth/login/', 'POST', { contact: email, password })).access
  await wait(heading(page, 'Заполните профиль'))
  await api('/api/profile/', 'PATCH', { first_name: 'Артём', last_name: 'Тестов', sex: 'male', sport_custom: 'Плавание',
    start_age_any: 7, start_age_sport: 10, trainings_per_week: 4, hours_per_week: 6.5, season_period: 'preparation' })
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
  await checkOnDemandAssessment(page)
  console.log('Главная, прокрутка RESTQ на телефоне и предупреждение для 160/120 — пройдено')
  await historyAndExport(page, record)
  console.log('История, ВРС, просмотр записи и выгрузка XLSX — пройдено')
  page = await reopenQueuedRecords(page, context)
  page.on('pageerror', error => errors.push(error.message))
  console.log('Две офлайн-записи пережили закрытие вкладки и отправились при открытии новой')
  await settingsAndRemoval(page, context)
  console.log('Справка, напоминания, PIN, оформление и удаление аккаунта — пройдено')
  assert.deepEqual(errors, [], 'Ошибки JavaScript в браузере')
} finally {
  await browser.close()
  if (token) await api('/api/account/', 'DELETE', { password }).catch(() => {})
}
