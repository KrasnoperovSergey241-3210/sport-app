import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import baseConfig from './vite.config.mts'

const sourceDirectory = fileURLToPath(new URL('./src/', import.meta.url)).replaceAll('\\', '/')
const outDir = fileURLToPath(new URL('./artem/dist', import.meta.url))

// The current application has a RESTQ slot. Add its consumer and routes at
// compile time so the original project and its normal build stay independent.
function insert(source: string, anchor: string, replacement: string, id: string) {
  const start = source.indexOf(anchor)
  if (start < 0 || source.indexOf(anchor, start + anchor.length) >= 0) {
    throw new Error(`Проверьте точку подключения в ${id}: ${anchor}`)
  }
  return source.slice(0, start) + replacement + source.slice(start + anchor.length)
}

function artemFeatures(): Plugin {
  return {
    name: 'sport-app-artem',
    enforce: 'pre',
    transform(source, id) {
      if (!id.startsWith(sourceDirectory) || id.includes('?')) return
      const at = (anchor: string, replacement: string) => { source = insert(source, anchor, replacement, id) }
      switch (id.slice(sourceDirectory.length)) {
        case 'App.vue':
          at("import type { ProfilePayload } from './api/client'", `import type { ProfilePayload } from './api/client'
import RestqForm from '../artem/src/RestqForm.vue'
import RestqChart from '../artem/src/RestqChart.vue'
import HistoryPage from '../artem/src/HistoryPage.vue'
import ExportPage from '../artem/src/ExportPage.vue'
import HelpPage from '../artem/src/HelpPage.vue'
import SettingsPage from '../artem/src/SettingsPage.vue'
import PinGate from '../artem/src/PinGate.vue'
import { reportHints, resultReport, restqComplete, restqRequired } from '../artem/src/restq'
import { useAppearance } from '../artem/src/appearance'
import { usePin } from '../artem/src/pin'
import '../artem/src/features.css'`)
          at("type Page = 'welcome' | 'register' | 'login' | 'home' | 'profile' | 'assessment' | 'result'", "type Page = 'welcome' | 'register' | 'login' | 'home' | 'profile' | 'assessment' | 'result' | 'history' | 'export' | 'help' | 'settings'")
          at("const pages: Page[] = ['welcome', 'register', 'login', 'home', 'profile', 'assessment', 'result']", "const pages: Page[] = ['welcome', 'register', 'login', 'home', 'profile', 'assessment', 'result', 'history', 'export', 'help', 'settings']")
          at("['home', 'profile', 'assessment', 'result'].includes", "['home', 'profile', 'assessment', 'result', 'history', 'export', 'settings'].includes")
          break
        case 'Questionnaire.vue':
          at("import type { Draft, PublicSettings } from './lib/session'", "import type { Draft, PublicSettings } from './lib/session'\nimport { restqComplete, restqRequired } from '../artem/src/restq'")
          at("const blocked = computed(() => needsRestq(answers.value, props.settings))", `const showRestq = computed(() => restqRequired(answers.value.tolerance, props.settings.thresholds.tolerance_flag_max))
const blocked = computed(() => showRestq.value && !restqComplete(answers.value.restq))`)
          const slot = `<slot v-if="blocked" name="restq" :current="answers.restq" :save="setRestq">
                  <p class="inline-note">При такой оценке переносимости для завершения самооценки требуется RESTQ-Sport. Сейчас можно посмотреть предварительный результат.</p>
                </slot>`
          at(slot, '')
          at('            </div>\n          </Transition>', `              <slot v-if="step === 2 && showRestq" name="restq" :current="answers.restq" :save="setRestq" />
            </div>
          </Transition>`)
          at('  if (step.value < steps.length)', `  if (blocked.value && (step.value === 2 || step.value === steps.length)) {
    error.value = 'Ответьте на все утверждения RESTQ-Sport, чтобы продолжить.'
    if (step.value !== 2) show(2)
    return
  }
  if (step.value < steps.length)`)
          at("blocked ? 'Предварительный результат' : 'Завершить самооценку'", "'Завершить самооценку'")
          return source
        case 'AssessmentResult.vue':
          at('    <div v-if="preliminary"', '    <slot name="restq" />\n    <div v-if="preliminary"')
          at('>На главную</button>', '><slot name="home-label">На главную</slot></button>')
          return source
        case 'lib/session.ts':
          at('async function logout() {', 'async function logout(accountDeleted = false) {')
          at('if (online.value && !pending.value) await syncDraft()', 'if (!accountDeleted && online.value && !pending.value) await syncDraft()')
          at('if (online.value) await api.logout()', 'if (!accountDeleted && online.value) await api.logout()')
          return source
        default:
          return
      }
      at("const signedIn = computed(() => Boolean(user.value))", `const signedIn = computed(() => Boolean(user.value))
const appearance = useAppearance()
const pin = usePin(user)`)
      at("{ id: 'profile' as const, label: 'Мой профиль', icon: 'user' }]", `{ id: 'history' as const, label: 'История', icon: 'trend' }, { id: 'export' as const, label: 'Выгрузка', icon: 'clipboard' }, { id: 'profile' as const, label: 'Мой профиль', icon: 'user' }, { id: 'help' as const, label: 'Справка', icon: 'info' }, { id: 'settings' as const, label: 'Настройки', icon: 'shield' }]`)
      at('  if (needsRestq(answers, cfg)) {', `  const requiresRestq = restqRequired(answers.tolerance, cfg.thresholds.tolerance_flag_max)
  if (!requiresRestq) delete payload.restq
  if (requiresRestq && !restqComplete(answers.restq)) {`)
      at('async function exit() {', `async function accountDeleted() {
  pin.remove()
  await session.logout(true)
  go('welcome')
}

async function exit() {`)
      at('<div v-if="!signedIn" class="public-shell">', `<PinGate v-if="signedIn && pin.locked.value" :pin="pin" :pending="Boolean(pending)" @sign-out="session.logout()" />
  <div v-else-if="!signedIn" class="public-shell">`)
      at(`<button v-if="effectivePage === 'welcome'" class="button secondary"`, `<div class="art-options"><button v-if="effectivePage !== 'help'" class="text-button" @click="go('help')">Справка</button><button v-if="effectivePage === 'welcome'" class="button secondary"`)
      at('На главную</button></header>', 'На главную</button></div></header>')
      at('<AuthForm v-else :key="effectivePage"', `<HelpPage v-else-if="effectivePage === 'help'" key="help" :settings="settings" />
        <AuthForm v-else :key="effectivePage"`)
      at('<div class="sidebar-bottom"><button', '<div class="sidebar-bottom"><button v-if="pin.enabled.value" class="nav-item" @click="pin.lock()"><Icon name="shield" :size="19" />Заблокировать</button><button')
      at(`@complete="finish" @close="go('home')" />`, `@complete="finish" @close="go('home')">
          <template #restq="{ current, save }"><RestqForm :current="current" :busy="busy" @save="save" /></template>
        </Questionnaire>
        <HistoryPage v-else-if="effectivePage === 'history'" key="history" :api="api" @export="go('export')" />
        <ExportPage v-else-if="effectivePage === 'export'" key="export" :api="api" />
        <HelpPage v-else-if="effectivePage === 'help'" key="help" :settings="settings" />
        <SettingsPage v-else-if="effectivePage === 'settings'" key="settings" :api="api" :appearance="appearance" :pin="pin" :account-deleted="accountDeleted" />`)
      at(`@home="go('home')" @resume="openAssessment" />`, `@home="go('home')" @resume="openAssessment">
          <template #restq><RestqChart :report="resultReport((result || lastResult)!, pending?.answers.restq)" :hints="reportHints((result || lastResult)!)" /></template>
        </AssessmentResult>`)
      return source
    },
  }
}

export default defineConfig(async (env) => {
  const config = await baseConfig(env)
  return {
    ...config,
    plugins: [artemFeatures(), ...(config.plugins ?? [])],
    build: { outDir, emptyOutDir: true },
  }
})
