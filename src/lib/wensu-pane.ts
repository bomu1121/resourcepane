// Wensu panel SDK. Copy this file into your plugin; it has no dependencies.
//
// The host loads a panel in an iframe, then speaks a small `pane:` protocol:
//   iframe -> host  pane:ready | pane:painted | pane:rpc | pane:close
//   host -> iframe  pane:theme | pane:active | pane:rpc-result
// Capability ids and the methods they allow are declared in plugin.json.

export interface PaneTheme {
  theme: string
  mode: string
  tokens: Record<string, string>
}

export class PaneError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PaneError'
  }
}

export interface PaneClientOptions {
  /** Default per-call timeout. The host also enforces its own limits. */
  timeoutMs?: number
  /** How long `ready()` waits for the host theme before falling back. */
  readyTimeoutMs?: number
}

interface PendingCall {
  resolve(value: unknown): void
  reject(error: Error): void
  timer: number
}

interface PaneMessage {
  type?: string
  id?: string
  ok?: boolean
  result?: unknown
  error?: string
  theme?: string
  mode?: string
  tokens?: Record<string, string>
  active?: boolean
}

function isEmbedded(): boolean {
  try {
    return window.parent !== window
  } catch {
    return false
  }
}

export function createPaneClient(options: PaneClientOptions = {}) {
  const callTimeout = options.timeoutMs ?? 20_000
  const readyTimeout = options.readyTimeoutMs ?? 3_000
  const pending = new Map<string, PendingCall>()
  const themeHandlers = new Set<(theme: PaneTheme) => void>()
  const activeHandlers = new Set<(active: boolean) => void>()
  let sequence = 0
  let currentTheme: PaneTheme | null = null
  let readyResolve: ((theme: PaneTheme) => void) | null = null

  function post(message: Record<string, unknown>): void {
    if (!isEmbedded()) return
    window.parent.postMessage(message, '*')
  }

  window.addEventListener('message', (event: MessageEvent) => {
    if (isEmbedded() && event.source !== window.parent) return
    const data = event.data as PaneMessage | undefined
    if (!data || typeof data.type !== 'string') return

    if (data.type === 'pane:rpc-result') {
      const id = typeof data.id === 'string' ? data.id : ''
      const call = pending.get(id)
      if (!call) return
      pending.delete(id)
      window.clearTimeout(call.timer)
      if (data.ok) call.resolve(data.result)
      else call.reject(new PaneError(data.error || '宿主拒绝了请求'))
      return
    }

    if (data.type === 'pane:theme') {
      const theme: PaneTheme = {
        theme: typeof data.theme === 'string' ? data.theme : 'neutral',
        mode: typeof data.mode === 'string' ? data.mode : 'light',
        tokens: data.tokens && typeof data.tokens === 'object' ? data.tokens : {},
      }
      currentTheme = theme
      themeHandlers.forEach((handler) => handler(theme))
      readyResolve?.(theme)
      readyResolve = null
      return
    }

    if (data.type === 'pane:active') {
      const active = data.active !== false
      activeHandlers.forEach((handler) => handler(active))
    }
  })

  /** Tell the host the panel exists and wait for its theme tokens. */
  function ready(): Promise<PaneTheme> {
    if (!isEmbedded()) {
      const local: PaneTheme = { theme: 'neutral', mode: 'light', tokens: {} }
      currentTheme = local
      return Promise.resolve(local)
    }
    post({ type: 'pane:ready' })
    if (currentTheme) return Promise.resolve(currentTheme)
    return new Promise<PaneTheme>((resolve) => {
      readyResolve = resolve
      window.setTimeout(() => {
        if (!readyResolve) return
        readyResolve = null
        resolve(currentTheme ?? { theme: 'neutral', mode: 'light', tokens: {} })
      }, readyTimeout)
    })
  }

  /** Signals that the first real frame is on screen; hides the host skeleton. */
  function markPainted(): void {
    post({ type: 'pane:painted' })
  }

  function close(): void {
    post({ type: 'pane:close' })
  }

  /** Calls one host capability. `capability` must be declared in plugin.json. */
  function call<T = unknown>(
    capability: string,
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = callTimeout,
  ): Promise<T> {
    if (!isEmbedded()) {
      return Promise.reject(new PaneError('当前不是插件面板环境'))
    }
    const id = `rpc-${++sequence}`
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pending.delete(id)
        reject(new PaneError(`宿主在 ${timeoutMs}ms 内没有响应 ${capability}.${method}`))
      }, timeoutMs)
      pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      })
      post({ type: 'pane:rpc', id, capability, method, params })
    })
  }

  function onTheme(handler: (theme: PaneTheme) => void): () => void {
    themeHandlers.add(handler)
    if (currentTheme) handler(currentTheme)
    return () => themeHandlers.delete(handler)
  }

  function onActive(handler: (active: boolean) => void): () => void {
    activeHandlers.add(handler)
    return () => activeHandlers.delete(handler)
  }

  return { ready, markPainted, close, call, onTheme, onActive }
}

export type PaneClient = ReturnType<typeof createPaneClient>

/** Copies host CSS variables onto `root` (defaults to <html>). */
export function applyThemeTokens(theme: PaneTheme, root: HTMLElement = document.documentElement): void {
  for (const [name, value] of Object.entries(theme.tokens)) {
    if (name.startsWith('--')) root.style.setProperty(name, value)
  }
  root.dataset.theme = theme.theme
  root.dataset.mode = theme.mode
  root.style.colorScheme = theme.mode === 'dark' ? 'dark' : 'light'
}
