import { createPaneClient, type PaneTheme } from './wensu-pane'

export type RpcMethod =
  | 'snapshot'
  | 'metricsSummary'
  | 'metricsRecent'
  | 'panelSummary'
  | 'panelRecent'
  | 'plugins'
  | 'clear'
  | 'baseline'
  | 'benchmark'

export type RpcParams = Record<string, unknown>

const WRITE_METHODS = new Set<RpcMethod>(['clear', 'baseline', 'benchmark'])

const pane = createPaneClient({ timeoutMs: 60_000, readyTimeoutMs: 1_500 })
let mockHandler: ((method: RpcMethod, params: RpcParams) => unknown) | null = null

function embedded(): boolean {
  try {
    return window.parent !== window
  } catch {
    return false
  }
}

export function isEmbedded(): boolean {
  return embedded()
}

export function installMockHandler(handler: (method: RpcMethod, params: RpcParams) => unknown): void {
  mockHandler = handler
}

export function onActive(handler: (active: boolean) => void): () => void {
  return pane.onActive(handler)
}

export function onTheme(handler: (theme: PaneTheme) => void): () => void {
  return pane.onTheme(handler)
}

export function ready(): Promise<PaneTheme> {
  return pane.ready()
}

export function markPainted(): void {
  pane.markPainted()
}

export function markHydrated(): void {
  pane.markHydrated()
}

export function rpc<T>(method: RpcMethod, params: RpcParams = {}, timeoutMs = 60_000): Promise<T> {
  if (mockHandler) return Promise.resolve(mockHandler(method, params) as T)
  if (!embedded()) {
    return Promise.reject(new Error('ResourcePane 需要从文溯插件面板打开；当前是独立预览。'))
  }
  const capability = WRITE_METHODS.has(method) ? 'resource.write' : 'resource.read'
  return pane.call<T>(capability, method, params, timeoutMs)
}

export function closePanel(): void {
  pane.close()
}
