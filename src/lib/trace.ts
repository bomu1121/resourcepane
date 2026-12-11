// First-paint timeline. Cheap enough to keep in production: entries are only
// written at boot, and the array is exposed for `tools/measure-first-paint.mjs`.
export interface TraceEntry {
  name: string
  at: number
  detail?: Record<string, unknown>
}

const entries: TraceEntry[] = []
const MAX_ENTRIES = 64

export function trace(name: string, detail?: Record<string, unknown>): void {
  if (entries.length >= MAX_ENTRIES) return
  entries.push({
    name,
    at: Math.round(performance.now() * 10) / 10,
    ...(detail ? { detail } : {}),
  })
}

declare global {
  interface Window {
    __rpTrace?: () => TraceEntry[]
  }
}

window.__rpTrace = () => entries.slice()