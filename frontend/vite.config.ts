import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync, crc32 } from 'node:zlib'
import { execSync } from 'node:child_process'

/** Every build refuses a site that can't start (Architect M1, 2026-12-30: a build without its Supabase settings passed
    silently and the live app was blank for 11 hours on 29 Dec, as on 6 Dec). The settings come from frontend/.env.production
    (committed: public values only) or .env.local. Checked before anything is built, and again on the bundle itself. */
// an actual secret key, not supabase-js's own "sb_secret_" check for a key used in the browser
const SECRET = /sb_secret_[A-Za-z0-9_-]{8,}/
function settingsGuard(env: Record<string, string>): Plugin {
  const url = env.VITE_SUPABASE_URL ?? '', key = env.VITE_SUPABASE_ANON_KEY ?? ''
  return {
    name: 'planner-settings-guard',
    apply: 'build',
    buildStart() {
      if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url))
        this.error('VITE_SUPABASE_URL is missing or is not a Supabase project URL, so the site could not start. It comes from frontend/.env.production (committed) or frontend/.env.local.')
      if (!key.startsWith('sb_publishable_'))
        this.error('VITE_SUPABASE_ANON_KEY is missing or is not a publishable key (sb_publishable_…), so the site could not sign in. It comes from frontend/.env.production (committed) or frontend/.env.local.')
      if (Object.values(env).some((v) => SECRET.test(v)))
        this.error('A secret key (sb_secret_…) is in the build settings: refusing to build. Only the publishable key belongs in a browser build.')
    },
    generateBundle(_options, bundle) {
      const entry = Object.values(bundle).find((c) => c.type === 'chunk' && c.isEntry)
      if (!entry || entry.type !== 'chunk') return this.error('No entry chunk in the bundle.')
      if (!entry.code.includes(url)) this.error(`The main bundle ${entry.fileName} doesn't contain the Supabase URL: the settings didn't reach the app.`)
      if (entry.code.length < 600_000)
        this.error(`The main bundle ${entry.fileName} is ${Math.round(entry.code.length / 1024)} KB, under 600 KB: part of the app was dropped (a throw at start?).`)
      for (const c of Object.values(bundle)) if (c.type === 'chunk' && SECRET.test(c.code)) this.error(`${c.fileName} contains a secret key (sb_secret_…).`)
    },
  }
}

/** The build's stamp (Architect S1): the commit's own time and short SHA, "-dirty" when frontend/ or extension/ has changes, so the same
    commit builds byte-identical files and QA's sha1s are the ones that ship. Outside git (an archive): PLANNER_BUILD_TIME and
    PLANNER_COMMIT, else fixed placeholders, never the clock. */
function buildStamp(): { time: string; commit: string } {
  const git = (cmd: string) => { try { return execSync(cmd, { cwd: fileURLToPath(new URL('.', import.meta.url)), stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return '' } }
  const time = process.env.PLANNER_BUILD_TIME || git('git log -1 --format=%cI') || '1970-01-01T00:00:00Z'
  const sha = process.env.PLANNER_COMMIT || git('git rev-parse --short HEAD')
  const dirty = sha && !process.env.PLANNER_COMMIT && git('git status --porcelain -- . ../extension') ? '-dirty' : ''   // the site zips ../extension too (CR S1)
  return { time, commit: sha ? sha + dirty : 'unknown' }
}

/** The browser extension (repo `extension/`) published as a zip next to the
    app, so any computer can download and install it (Settings → YouTube
    tabs on Today). Files sit at the zip's root: "Extract All" on Windows
    and double-click on a Mac both give a folder ready for Load unpacked. */
function extensionZip(): Plugin {
  return {
    name: 'extension-zip',
    generateBundle() {
      const dir = fileURLToPath(new URL('../extension', import.meta.url))
      const files = readdirSync(dir).filter((f) => !f.startsWith('.') && statSync(join(dir, f)).isFile()).sort()
      this.emitFile({ type: 'asset', fileName: 'planner-now-playing.zip', source: zip(files.map((f) => [f, readFileSync(join(dir, f))])) })
    },
  }
}

/** A minimal zip (deflate), dated 1980-01-01 so the same files give the same bytes. */
function zip(entries: [string, Buffer][]): Uint8Array {
  const parts: Buffer[] = [], central: Buffer[] = []
  let offset = 0
  for (const [name, data] of entries) {
    const n = Buffer.from(name)
    const body = deflateRawSync(data)
    const crc = crc32(data)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(8, 8)
    head.writeUInt16LE(0x21, 12); head.writeUInt32LE(crc, 14); head.writeUInt32LE(body.length, 18)
    head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26)
    parts.push(head, n, body)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10)
    c.writeUInt16LE(0x21, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20)
    c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42)
    central.push(c, n)
    offset += head.length + n.length + body.length
  }
  const dirBytes = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(dirBytes.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, dirBytes, end])
}

// Dev proxy: the browser talks to the Vite origin, Vite forwards to ServiceNow.
// This sidesteps CORS entirely during development. For production hosting,
// configure CORS rules on the instance (see servicenow/README.md §7).
const SN_INSTANCE = 'https://dev405150.service-now.com'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), 'VITE_')
  const stamp = buildStamp()
  return {
  define: {
    __APP_BUILD__: JSON.stringify(stamp.time),
    __APP_COMMIT__: JSON.stringify(stamp.commit),
  },
  // GitHub Pages serves the app at /Personal-Planning/ — set by the deploy
  // workflow. Local dev and other hosts stay at /.
  base: process.env.GH_PAGES ? '/Personal-Planning/' : '/',
  plugins: [
    settingsGuard(env),
    react(),
    extensionZip(),
    VitePWA({
      // The service worker takes over as soon as a new version downloads
      // (skipWaiting/clientsClaim below — as before, so devices on older
      // versions pick it up on their next launch). lib/pwaUpdate.ts
      // registers it and decides when the page reloads into the new
      // version: on going to the background or coming back, never mid-edit.
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Personal Planning System',
        short_name: 'Planner',
        description: 'Vision → Year → Quarter → Month → Week → Day planning',
        // Lumen's ink page — the splash screen and the window bar before the
        // app draws; lib/theme.ts follows the theme after
        theme_color: '#05080F',
        background_color: '#05080F',
        display: 'standalone',
        // PNGs for the home screen: Android's launchers want a maskable one
        // (else the icon sits in a white circle), iPhones use
        // apple-touch-icon.png (index.html). Made from icon.svg.
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // long-press the app icon (Android) / right-click it (Windows, Mac)
        shortcuts: [
          { name: 'New task', short_name: 'New task', url: './#/?add=1', icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'Plan', url: './#/plan', icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'Sketches', url: './#/sketches', icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }] },
        ],
      },
      workbox: {
        // App shell is precached; API calls are network-first and the app
        // falls back to the Dexie store when offline (sync/engine.ts).
        // .mjs: the pdf.js worker (attachment viewer), so PDFs open offline.
        globPatterns: ['**/*.{js,mjs,css,html,svg,woff2}'],
        // set by vite-plugin-pwa itself only when it injects the register
        // script, which lib/pwaUpdate.ts replaces
        skipWaiting: true,
        clientsClaim: true,
        // reloads pages from versions that can't update themselves; shows
        // reminder pushes and handles taps on notifications
        importScripts: ['sw-handoff.js', 'sw-notify.js'],
        // .zip: the extension download must reach the file, not the app shell
        navigateFallbackDenylist: [/^\/api\//, /^\/oauth_token\.do/, /\.zip$/],
      },
    }),
  ],
  server: {
    proxy: {
      '/api': { target: SN_INSTANCE, changeOrigin: true },
      '/oauth_token.do': { target: SN_INSTANCE, changeOrigin: true },
    },
  },
  }
})
