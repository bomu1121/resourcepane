import { render } from 'preact'

import { App } from './App'

const THEMES = ['neutral', 'warm', 'graphite', 'noblue']
const params = new URLSearchParams(window.location.search)

function applyTheme(theme: unknown, mode: unknown): void {
  const root = document.documentElement
  if (typeof theme === 'string' && THEMES.includes(theme)) root.dataset.theme = theme
  if (mode === 'light' || mode === 'dark') {
    root.dataset.mode = mode
    root.style.colorScheme = mode
  }
}

const TOKEN_NAME = /^--[a-z0-9-]+$/

function applyTokens(tokens: unknown): void {
  if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)) return
  const root = document.documentElement
  let applied = 0
  for (const [name, value] of Object.entries(tokens as Record<string, unknown>)) {
    if (applied >= 80) break
    if (!TOKEN_NAME.test(name) || typeof value !== 'string' || !value) continue
    if (value.length > 240) continue
    root.style.setProperty(name, value)
    applied += 1
  }
}

function stylesReady(): Promise<void> {
  const links = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))
  return Promise.all(
    links.map(
      (link) =>
        new Promise<void>((resolve) => {
          if (link.sheet) {
            resolve()
            return
          }
          link.addEventListener('load', () => resolve(), { once: true })
          link.addEventListener('error', () => resolve(), { once: true })
        }),
    ),
  ).then(() => undefined)
}

const root = document.getElementById('app')
if (!root) throw new Error('ResourcePane root element is missing')

const embedded = window.parent !== window
let booted = false
let booting = false
let bootTimer = 0

async function boot(): Promise<void> {
  if (booted || booting) return
  booting = true
  window.clearTimeout(bootTimer)
  await stylesReady()
  booted = true
  render(<App />, root as HTMLElement)
  if (!embedded) return
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      window.parent.postMessage({ type: 'resourcepane:painted' }, '*')
    })
  })
}

window.addEventListener('message', (event) => {
  if (event.source !== window.parent) return
  const data = event.data as
    | { type?: string; theme?: unknown; mode?: unknown; tokens?: unknown }
    | undefined
  if (!data || data.type !== 'resourcepane:theme') return
  applyTheme(data.theme, data.mode)
  applyTokens(data.tokens)
  void boot()
})

const fixture = params.has('fixture') || !embedded
const mode = params.get('mode')
if (mode === 'dark' || mode === 'light') applyTheme('neutral', mode)

if (fixture) {
  const { installFixture } = await import('./lib/mock')
  installFixture()
  void boot()
} else if (embedded) {
  window.parent.postMessage({ type: 'resourcepane:ready' }, '*')
  bootTimer = window.setTimeout(() => void boot(), 150)
}
