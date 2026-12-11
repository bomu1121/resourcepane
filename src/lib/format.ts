export function formatBytes(bytes: number): string {
  const value = Math.max(0, Number.isFinite(bytes) ? bytes : 0)
  if (value < 1024) return `${Math.round(value)} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MiB`
  return `${(value / 1024 / 1024 / 1024).toFixed(2)} GiB`
}

export function formatSignedBytes(bytes: number): string {
  const sign = bytes > 0 ? '+' : bytes < 0 ? '-' : ''
  return `${sign}${formatBytes(Math.abs(bytes))}`
}

export function formatMs(ms: number): string {
  const value = Math.max(0, Number.isFinite(ms) ? ms : 0)
  if (value < 1000) return `${Math.round(value)} ms`
  return `${(value / 1000).toFixed(2)} s`
}

export function formatPercent(value: number): string {
  return `${Math.max(0, Number.isFinite(value) ? value : 0).toFixed(1)}%`
}

// A formatter per call costs real milliseconds on the first paint (7+ calls).
const TIME_FORMAT = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

export function formatTime(timestamp: number): string {
  if (!timestamp) return '—'
  return TIME_FORMAT.format(timestamp)
}

export function formatDuration(seconds: number): string {
  const value = Math.max(0, Math.round(seconds))
  const hours = Math.floor(value / 3600)
  const minutes = Math.floor((value % 3600) / 60)
  if (hours > 0) return `${hours}h ${minutes}m`
  return `${minutes}m ${value % 60}s`
}

const ROLE_LABELS: Record<string, string> = {
  app: '文溯本体',
  'webview-browser': 'WebView 浏览器',
  'webview-renderer': 'WebView 渲染',
  'webview-gpu': 'WebView GPU',
  'webview-utility': 'WebView 工具',
  webview: 'WebView',
  helper: '辅助进程',
}

export function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role
}

export function sparkline(values: number[], height = 28): string {
  if (values.length < 2) return ''
  const max = Math.max(...values, 1)
  const min = Math.min(...values, 0)
  const span = Math.max(max - min, 1)
  return values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * 100
      const y = height - ((value - min) / span) * (height - 2)
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}
