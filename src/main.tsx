import { render } from 'preact'

import { App } from './App'
import { isEmbedded, onTheme, ready } from './lib/transport'
import { trace } from './lib/trace'

trace('module', { embedded: isEmbedded() })

const THEMES = ['neutral', 'warm', 'graphite', 'noblue']
const params = new URLSearchParams(window.location.search)
const embedded = isEmbedded()

function colorValue(value: unknown): string {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  if (text.length > 120) return ''
  return /^(#[0-9a-f]{3,8}|rgba?\(|hsla?\(|oklch\(|oklab\(|lab\(|lch\(|color\()/i.test(text)
    ? text
    : ''
}

function initialMode(): 'light' | 'dark' {
  const mode = params.get('mode')
  if (mode === 'light' || mode === 'dark') return mode
  if (embedded) return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function initialTheme(): string {
  const theme = params.get('theme')
  return typeof theme === 'string' && THEMES.includes(theme) ? theme : 'neutral'
}

function applyTheme(theme: unknown, mode: unknown, background?: unknown): void {
  const root = document.documentElement
  if (typeof theme === 'string' && THEMES.includes(theme)) root.dataset.theme = theme
  if (mode === 'light' || mode === 'dark') {
    root.dataset.mode = mode
    root.style.colorScheme = mode
    root.style.background =
      colorValue(background) ||
      colorValue(params.get('bg')) ||
      (mode === 'dark' ? '#0d0d0d' : '#f3f3f3')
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

let booted = false
let booting = false
let bootTimer = 0

async function boot(): Promise<void> {
  if (booted || booting) return
  booting = true
  window.clearTimeout(bootTimer)
  await stylesReady()
  trace('styles-ready')
  booted = true
  render(<App />, root as HTMLElement)
  trace('render')
}

const fixture = params.has('fixture') || !embedded
applyTheme(initialTheme(), initialMode())

if (fixture) {
  const { installFixture } = await import('./lib/mock')
  installFixture()
  void boot()
} else if (embedded) {
  onTheme((theme) => {
    trace('theme', { theme: theme.theme, mode: theme.mode })
    applyTheme(theme.theme, theme.mode, theme.tokens['--shell-surface'])
    applyTokens(theme.tokens)
    void boot()
  })
  void ready().then(() => trace('ready'))
  bootTimer = window.setTimeout(() => void boot(), 300)
}
