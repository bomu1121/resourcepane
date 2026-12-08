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

type Pending = {
  resolve: (value: unknown) => void
  reject: (reason: Error) => void
  timer: number
}

const pending = new Map<string, Pending>()
const activeHandlers = new Set<(active: boolean) => void>()
let sequence = 0
let mockHandler: ((method: RpcMethod, params: RpcParams) => unknown) | null = null

function embedded(): boolean {
  try {
    return window.parent !== window
  } catch {
    return false
  }
}

function endpoint(): Window {
  return embedded() ? window.parent : window
}

function onMessage(event: MessageEvent): void {
  if (event.source !== endpoint()) return
  const data = event.data as
    | { type?: string; id?: string; ok?: boolean; result?: unknown; error?: string; active?: unknown }
    | undefined
  if (!data || typeof data.type !== 'string') return
  if (data.type === 'resourcepane:active') {
    for (const handler of activeHandlers) handler(data.active !== false)
    return
  }
  if (data.type !== 'resourcepane:rpc-result' || typeof data.id !== 'string') return
  const entry = pending.get(data.id)
  if (!entry) return
  pending.delete(data.id)
  window.clearTimeout(entry.timer)
  if (data.ok) entry.resolve(data.result)
  else entry.reject(new Error(data.error || 'ResourcePane 操作失败'))
}

window.addEventListener('message', onMessage)

export function isEmbedded(): boolean {
  return embedded()
}

export function installMockHandler(handler: (method: RpcMethod, params: RpcParams) => unknown): void {
  mockHandler = handler
}

export function onActive(handler: (active: boolean) => void): () => void {
  activeHandlers.add(handler)
  return () => {
    activeHandlers.delete(handler)
  }
}

export function rpc<T>(method: RpcMethod, params: RpcParams = {}, timeoutMs = 60_000): Promise<T> {
  if (mockHandler) return Promise.resolve(mockHandler(method, params) as T)
  if (!embedded()) {
    return Promise.reject(new Error('ResourcePane 需要从文溯插件面板打开；当前是独立预览。'))
  }
  const id = `resourcepane-${Date.now().toString(36)}-${++sequence}`
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id)
      reject(new Error('ResourcePane 请求超时，请检查宿主是否在运行。'))
    }, timeoutMs)
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
    endpoint().postMessage({ type: 'resourcepane:rpc', id, method, params }, '*')
  })
}

export function closePanel(): void {
  endpoint().postMessage({ type: 'resourcepane:close' }, '*')
}
