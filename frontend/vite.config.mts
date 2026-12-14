import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig(({ mode }) => {
  const root = fileURLToPath(new URL('.', import.meta.url))
  const env = loadEnv(mode, root, '')
  const proxy = { '/api': { target: process.env.SPORT_API_TARGET || env.SPORT_API_TARGET || 'http://127.0.0.1:8000' } }
  return {
    root,
    plugins: [vue(), {
      name: 'assessment-offline-shell',
      apply: 'build',
      generateBundle(_, bundle) {
        const source = readFileSync(new URL('./sw.js', import.meta.url), 'utf8')
        const manifest = JSON.parse(readFileSync(new URL('./public/manifest.webmanifest', import.meta.url), 'utf8')) as { icons: { src: string }[] }
        const publicFiles = ['/manifest.webmanifest', '/runner.webp', ...manifest.icons.map(icon => icon.src)]
        const files = [...new Set(['/index.html', ...publicFiles, ...Object.keys(bundle).map((name) => `/${name}`)])]
        const hash = createHash('sha256').update(files.join('\n')).update(source)
        for (const file of publicFiles) hash.update(readFileSync(new URL(`./public${file}`, import.meta.url)))
        const version = hash.digest('hex').slice(0, 16)
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: source.replace('__CACHE_VERSION__', version).replace('/* SHELL_FILES */ []', JSON.stringify(files)) })
      },
    }],
    server: { host: '127.0.0.1', port: 5173, proxy },
    preview: { host: '127.0.0.1', port: 4173, proxy },
  }
})
