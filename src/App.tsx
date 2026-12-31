import { useEffect, useMemo, useRef, useState } from 'preact/hooks'

import {
  formatBytes,
  formatDuration,
  formatMs,
  formatPercent,
  formatSignedBytes,
  formatTime,
  roleLabel,
} from './lib/format'
import { QuietLoad } from './lib/quiet-load'
import { isEmbedded, markHydrated, markPainted, onActive, rpc } from './lib/transport'
import { trace } from './lib/trace'
import type {
  BenchmarkResult,
  PluginBrief,
  PluginMetricRecord,
  PluginMetricSummary,
  PluginPanelMetricRecord,
  PluginPanelMetricSummary,
  ResourceSnapshot,
  WorkerBaseline,
} from './types'

const ICONS: Record<string, string[]> = {
  cpu: ['M4 4h16v16H4z', 'M9 9h6v6H9z', 'M9 1v3M15 1v3M9 20v3M15 20v3M1 9h3M1 15h3M20 9h3M20 15h3'],
  memory: ['M6 4h12v16H6z', 'M9 8h6M9 12h6M9 16h4', 'M3 8v8M21 8v8'],
  disk: ['M3 6h18v12H3z', 'M7 10h2M7 14h2M15 10h2M15 14h2'],
  boxes: ['M3 7l9-4 9 4-9 4-9-4z', 'M3 7v10l9 4 9-4V7', 'M12 11v10'],
  clock: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5l3 2'],
  activity: ['M3 12h4l3-7 4 14 3-7h4'],
  refresh: ['M20 12a8 8 0 1 1-2.3-5.7', 'M20 4v5h-5'],
  zap: ['M13 2L4 14h6l-1 8 9-12h-6l1-8z'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 14h10l1-14', 'M10 11v6M14 11v6'],
  more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  chevron: ['M6 9l6 6 6-6'],
  overview: ['M4 4h7v7H4z', 'M13 4h7v4h-7z', 'M13 10h7v10h-7z', 'M4 13h7v7H4z'],
  app: ['M4 5h16v14H4z', 'M4 9h16', 'M8 7h.01M11 7h.01'],
  records: ['M5 6h14M5 12h14M5 18h9', 'M3 6h.01M3 12h.01M3 18h.01'],
}

function Icon({ name, size = 14 }: { name: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {(ICONS[name] ?? ICONS.activity).map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}

type Tone = 'low' | 'mid' | 'high' | 'none'
type PageTab = 'plugins' | 'app' | 'records'
type RecordFilter = 'commands' | 'panels'
const PAGE_TITLES: Record<PageTab, string> = {
  plugins: '总览',
  app: '应用',
  records: '记录',
}

interface PluginRow {
  id: string
  name: string
  installed: boolean
  enabled: boolean
  command: PluginMetricSummary | null
  panels: PluginPanelMetricSummary[]
  commandTone: Tone
  panelTone: Tone
  tone: Tone
  netRun: number
  rendererPerMin: number
  lastError: string
}

const TONE_RANK: Record<Tone, number> = { none: 0, low: 1, mid: 2, high: 3 }

function netRun(item: PluginMetricSummary, baseline: WorkerBaseline | null): number {
  if (!baseline) return item.runP50Ms
  return Math.max(0, item.runP50Ms - baseline.runMs)
}

function netBoot(item: PluginMetricSummary, baseline: WorkerBaseline | null): number {
  if (!baseline) return item.bootP50Ms
  return Math.max(0, item.bootP50Ms - baseline.bootMs)
}

function impactTone(runMs: number): Tone {
  if (runMs >= 120) return 'high'
  if (runMs >= 30) return 'mid'
  return 'low'
}

function panelTone(item: PluginPanelMetricSummary): Tone {
  if (!item.ratedSessions) return 'none'
  if (item.rendererCpuPerMinMs >= 5_000) return 'high'
  if (item.rendererCpuPerMinMs >= 1_500) return 'mid'
  return 'low'
}

function panelImpact(item: PluginPanelMetricSummary): string {
  if (!item.sessions) return '未打开'
  if (!item.ratedSessions) return '样本不足'
  return toneLabel(panelTone(item))
}

function toneLabel(tone: Tone): string {
  if (tone === 'high') return '高'
  if (tone === 'mid') return '中'
  if (tone === 'low') return '低'
  return '无样本'
}

function maxTone(tones: Tone[]): Tone {
  return tones.reduce<Tone>((current, tone) => (TONE_RANK[tone] > TONE_RANK[current] ? tone : current), 'none')
}

function meterWidth(value: number, max: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0%'
  return `${Math.max(4, Math.min(100, (value / Math.max(max, 1)) * 100)).toFixed(1)}%`
}

function areaPoints(values: number[], height = 36): string {
  if (values.length < 2) return ''
  const max = Math.max(...values)
  const min = Math.min(...values)
  const span = max - min
  return values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * 100
      // A constant series (e.g. a stable process count) has no span. Draw it as
      // a flat line in the middle instead of filling the whole plot.
      const y = span < 1e-9 ? height / 2 : height - 3 - ((value - min) / span) * (height - 6)
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}

function Area({ values, tone = 'ink' }: { values: number[]; tone?: 'ink' | 'blue' | 'gold' | 'green' }) {
  const points = areaPoints(values)
  if (!points) return <div class="rb-chart is-empty" />
  const flat = Math.max(...values) - Math.min(...values) < 1e-9
  const area = `M0,36 L${points.split(' ').join(' L')} L100,36 Z`
  return (
    <svg class={`rb-chart is-${tone}`} viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={`rb-fill-${tone}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="currentColor" stop-opacity="0.12" />
          <stop offset="100%" stop-color="currentColor" stop-opacity="0" />
        </linearGradient>
      </defs>
      {!flat && <path class="rb-chart-area" d={area} fill={`url(#rb-fill-${tone})`} />}
      <polyline class="rb-chart-line" points={points} />
    </svg>
  )
}

export function App() {
  const firstRender = useRef(false)
  if (!firstRender.current) {
    firstRender.current = true
    trace('app')
  }
  const [snapshot, setSnapshot] = useState<ResourceSnapshot | null>(null)
  const [summary, setSummary] = useState<PluginMetricSummary[]>([])
  const [recent, setRecent] = useState<PluginMetricRecord[]>([])
  const [panelSummary, setPanelSummary] = useState<PluginPanelMetricSummary[]>([])
  const [panelRecent, setPanelRecent] = useState<PluginPanelMetricRecord[]>([])
  const [plugins, setPlugins] = useState<PluginBrief[]>([])
  const [baseline, setBaseline] = useState<WorkerBaseline | null>(null)
  const [loading, setLoading] = useState(true)
  const [recordsLoading, setRecordsLoading] = useState(false)
  const [recordsLoaded, setRecordsLoaded] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [active, setActive] = useState(true)
  const [benchmarkRunning, setBenchmarkRunning] = useState(false)
  const [baselineRunning, setBaselineRunning] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [tab, setTab] = useState<PageTab>('plugins')
  const [recordFilter, setRecordFilter] = useState<RecordFilter>('commands')
  const [selectedPluginId, setSelectedPluginId] = useState('')
  const [fixture] = useState(
    () => !isEmbedded() || new URLSearchParams(window.location.search).has('fixture'),
  )
  const noticeTimer = useRef(0)
  const clearTimer = useRef(0)
  const paintedOnce = useRef(false)
  const activeRef = useRef(true)
  const recordsRequested = useRef(false)

  const cpuHistory = useMemo(
    () => snapshot?.history.map((point) => point.machineCpuPercent) ?? [],
    [snapshot],
  )
  const memoryHistory = useMemo(
    () => snapshot?.history.map((point) => point.privateBytes / 1024 / 1024) ?? [],
    [snapshot],
  )
  const processHistory = useMemo(
    () => snapshot?.history.map((point) => point.processes) ?? [],
    [snapshot],
  )
  const systemMemoryPercent = useMemo(() => {
    if (!snapshot?.systemMemoryTotal) return 0
    return Math.min(100, (snapshot.systemMemoryUsed / snapshot.systemMemoryTotal) * 100)
  }, [snapshot])

  function pluginBrief(id: string): PluginBrief | undefined {
    return plugins.find((plugin) => plugin.id === id)
  }

  function pluginName(id: string): string {
    return pluginBrief(id)?.name ?? id
  }

  const pluginRows = useMemo<PluginRow[]>(() => {
    const ids = Array.from(
      new Set([...summary.map((item) => item.pluginId), ...panelSummary.map((item) => item.pluginId)]),
    )
    return ids
      .map((id) => {
        const command = summary.find((item) => item.pluginId === id) ?? null
        const panels = panelSummary.filter((item) => item.pluginId === id)
        const commandTone = command ? impactTone(netRun(command, baseline)) : 'none'
        const panelToneValue = maxTone(panels.map(panelTone))
        const brief = pluginBrief(id)
        return {
          id,
          name: brief?.name ?? id,
          installed: Boolean(brief),
          enabled: Boolean(brief?.enabled && !brief.error && !brief.needsPermission),
          command,
          panels,
          commandTone,
          panelTone: panelToneValue,
          tone: maxTone([commandTone, panelToneValue]),
          netRun: command ? netRun(command, baseline) : 0,
          rendererPerMin: panels.reduce((max, panel) => Math.max(max, panel.rendererCpuPerMinMs), 0),
          lastError: command?.lastError || panels.find((panel) => panel.lastError)?.lastError || '',
        }
      })
      .sort((left, right) => {
        if (left.installed !== right.installed) return left.installed ? -1 : 1
        const toneDelta = TONE_RANK[right.tone] - TONE_RANK[left.tone]
        if (toneDelta) return toneDelta
        return right.netRun + right.rendererPerMin / 1000 - (left.netRun + left.rendererPerMin / 1000)
      })
  }, [summary, panelSummary, plugins, baseline])

  const selected = pluginRows.find((row) => row.id === selectedPluginId) ?? pluginRows[0] ?? null
  const liveRows = pluginRows.filter((row) => row.installed)
  const removedRows = pluginRows.filter((row) => !row.installed)
  const highRows = liveRows.filter((row) => row.tone === 'high')
  const midRows = liveRows.filter((row) => row.tone === 'mid')
  const totalRuns = summary.reduce((sum, item) => sum + item.runs, 0)
  const totalSessions = panelSummary.reduce((sum, item) => sum + item.sessions, 0)
  const failedSamples = recent.filter((run) => !run.ok).length
  const maxCommand = Math.max(1, ...pluginRows.map((row) => row.netRun))
  const maxPanel = Math.max(1, ...pluginRows.map((row) => row.rendererPerMin))
  const appRoles = useMemo(() => {
    const roles = new Map<string, { role: string; count: number; privateBytes: number; cpuPercent: number }>()
    for (const process of snapshot?.processes ?? []) {
      const current = roles.get(process.role) ?? { role: process.role, count: 0, privateBytes: 0, cpuPercent: 0 }
      current.count += 1
      current.privateBytes += process.privateBytes
      current.cpuPercent += process.cpuPercent
      roles.set(process.role, current)
    }
    return Array.from(roles.values()).sort((left, right) => right.privateBytes - left.privateBytes)
  }, [snapshot])
  const selectedActivity = useMemo(() => {
    if (!selected) return []
    const commands = recent
      .filter((run) => run.pluginId === selected.id)
      .map((run) => ({
        key: `run-${run.id}`,
        kind: '命令' as const,
        at: run.startedAt,
        title: run.commandId,
        meta: `墙钟 ${formatMs(run.wallMs)} · 宿主 ${formatMs(run.hostMs)}`,
        value: `执行 ${formatMs(run.runMs)}`,
        tone: (run.ok ? 'low' : 'high') as Tone,
      }))
    const sessions = panelRecent
      .filter((session) => session.pluginId === selected.id)
      .map((session) => ({
        key: `session-${session.id}`,
        kind: '面板' as const,
        at: session.openedAt,
        title: session.panelId,
        meta: `打开 ${formatDuration(session.durationMs / 1000)} · 加载 ${formatMs(session.loadMs)}`,
        value: `渲染 ${formatMs(session.rendererCpuMs)}`,
        tone: (session.error ? 'high' : 'low') as Tone,
      }))
    return [...commands, ...sessions].sort((left, right) => right.at - left.at).slice(0, 6)
  }, [selected, recent, panelRecent])

  const firstLoading = !snapshot && loading
  const verdictTone: Tone = highRows.length ? 'high' : midRows.length ? 'mid' : liveRows.length ? 'low' : 'none'
  const verdictTitle = highRows.length
    ? `${highRows.length} 个插件达到高影响`
    : midRows.length
      ? `${midRows.length} 个插件需要留意`
      : liveRows.length
        ? '当前没有高影响插件'
        : '还没有插件样本'
  const verdictDetail = highRows.length
    ? `优先检查 ${highRows.slice(0, 2).map((row) => row.name).join('、')}；命令看净执行，面板看渲染 CPU/分钟。`
    : midRows.length
      ? `整体仍在可控范围，${midRows.slice(0, 2).map((row) => row.name).join('、')} 的单项指标偏高。`
      : liveRows.length
        ? `已记录 ${liveRows.length} 个插件的运行样本，命令与面板都未越过高影响阈值。`
        : '运行基准、打开插件面板或执行一次插件命令后，这里会给出判断。'
  const verdictNote = removedRows.length
    ? `另有 ${removedRows.length} 个已移除插件的历史样本，仅保留在采样记录里。`
    : ''

  function flash(message: string): void {
    setNotice(message)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 3_600)
  }

  async function refreshSnapshot(force = false): Promise<void> {
    try {
      setSnapshot(await rpc<ResourceSnapshot>('snapshot', { force }))
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  // First screen only needs the snapshot and the two summaries. Raw records are
  // hundreds of rows of table data and would otherwise sit on the critical path
  // to `pane:painted`.
  async function refreshCore(force = true): Promise<void> {
    trace('core-start', { force })
    setLoading(true)
    setError('')
    const timed = <T,>(name: string, call: Promise<T>): Promise<T> => {
      const at = performance.now()
      return call.then((value) => {
        trace('rpc', { name, ms: Math.round(performance.now() - at) })
        return value
      })
    }
    try {
      const [snap, runs, panels, list] = await Promise.all([
        timed('snapshot', rpc<ResourceSnapshot>('snapshot', { force })),
        timed('metricsSummary', rpc<PluginMetricSummary[]>('metricsSummary')),
        timed('panelSummary', rpc<PluginPanelMetricSummary[]>('panelSummary')),
        timed('plugins', rpc<PluginBrief[]>('plugins')),
      ])
      trace('core-done')
      setSnapshot(snap)
      setSummary(runs)
      setPanelSummary(panels)
      setPlugins(list)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      trace('core-error', { message: cause instanceof Error ? cause.message : String(cause) })
    } finally {
      setLoading(false)
    }
  }

  async function refreshRecords(force = false): Promise<void> {
    if (!force && recordsRequested.current) return
    recordsRequested.current = true
    setRecordsLoading(true)
    trace('records-start')
    try {
      const [runs, sessions] = await Promise.all([
        rpc<PluginMetricRecord[]>('metricsRecent', { limit: 200 }),
        rpc<PluginPanelMetricRecord[]>('panelRecent', { limit: 100 }),
      ])
      setRecent(runs)
      setPanelRecent(sessions)
      setRecordsLoaded(true)
      trace('records-done')
    } catch (cause) {
      recordsRequested.current = false
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setRecordsLoading(false)
    }
  }

  async function refreshAll(): Promise<void> {
    await Promise.all([refreshCore(true), refreshRecords(true)])
  }

  async function runBaseline(): Promise<void> {
    if (baselineRunning) return
    setBaselineRunning(true)
    try {
      const result = await rpc<WorkerBaseline>('baseline')
      setBaseline(result)
      flash(`空 Worker 基线：启动 ${formatMs(result.bootMs)}，执行 ${formatMs(result.runMs)}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBaselineRunning(false)
    }
  }

  async function runBenchmark(): Promise<void> {
    if (benchmarkRunning) return
    setBenchmarkRunning(true)
    setError('')
    try {
      const result = await rpc<BenchmarkResult>('benchmark', { rounds: 3 }, 900_000)
      setBaseline(result.baseline)
      flash(`基准完成：${result.commands} 个命令 × ${result.rounds} 次，已写入插件指标`)
      await refreshAll()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBenchmarkRunning(false)
    }
  }

  async function clearMetrics(): Promise<void> {
    if (!confirmClear) {
      setConfirmClear(true)
      window.clearTimeout(clearTimer.current)
      clearTimer.current = window.setTimeout(() => setConfirmClear(false), 3_000)
      return
    }
    window.clearTimeout(clearTimer.current)
    setConfirmClear(false)
    try {
      await rpc('clear')
      setSummary([])
      setRecent([])
      setPanelSummary([])
      setPanelRecent([])
      setRecordsLoaded(true)
      flash('已清空插件性能样本')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  function closeMenu(event: MouseEvent): void {
    ;(event.currentTarget as HTMLElement).closest('details')?.removeAttribute('open')
  }

  useEffect(() => {
    void refreshCore(false)
    return onActive((next) => {
      const previous = activeRef.current
      activeRef.current = next
      setActive(next)
      // The SDK replays the current state on subscribe; only a real
      // inactive -> active transition needs a fresh snapshot.
      if (next && !previous) void refreshSnapshot(true)
    })
  }, [])

  useEffect(() => {
    if (tab !== 'records' || recordsLoaded || recordsLoading) return
    void refreshRecords()
  }, [tab, recordsLoaded, recordsLoading])

  // The page header and local QuietLoad are complete on the first commit, so
  // release the host boot overlay without waiting for the snapshot.
  useEffect(() => {
    trace('painted')
    markPainted()
  }, [])

  // The first real snapshot (or the settled error/empty state) hydrates the
  // page. Records stay deferred so they never delay the first data frame.
  useEffect(() => {
    if (paintedOnce.current || loading) return
    paintedOnce.current = true
    trace('commit', { nodes: document.querySelectorAll('*').length })
    trace('hydrated')
    markHydrated()
    const idle = window.requestIdleCallback
    if (idle) idle(() => void refreshRecords(), { timeout: 900 })
    else window.setTimeout(() => void refreshRecords(), 400)
  }, [loading])

  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => void refreshSnapshot(), 2_000)
    return () => window.clearInterval(timer)
  }, [active])

  useEffect(
    () => () => {
      window.clearTimeout(noticeTimer.current)
      window.clearTimeout(clearTimer.current)
    },
    [],
  )

  return (
    <div class="wf-workbench wf-pane rb-workbench">
      <header class="wf-commandbar rb-commandbar">
        <h1 class="wf-commandbar-title">{PAGE_TITLES[tab]}</h1>
        <div class="wf-commandbar-context rb-commandbar-context">
          {fixture && (
            <>
              <span>夹具预览</span>
              <span class="rb-context-sep">·</span>
            </>
          )}
          <span class={`rb-status is-${firstLoading ? 'none' : verdictTone}`}>
            <i />
            {firstLoading ? '正在读取本机资源与插件样本' : verdictTitle}
          </span>
        </div>
        <div class="wf-commandbar-actions">
          <button
            type="button"
            class={`wf-icon-btn${loading ? ' is-loading' : ''}`}
            title="刷新全部数据"
            aria-label="刷新全部数据"
            data-testid="refresh"
            onClick={() => void refreshAll()}
            disabled={loading}
          >
            <Icon name="refresh" size={15} />
          </button>
          <button
            type="button"
            class="wf-btn wf-btn-primary"
            data-testid="benchmark"
            onClick={() => void runBenchmark()}
            disabled={benchmarkRunning}
          >
            <Icon name="zap" size={13} />
            {benchmarkRunning ? '运行中' : '运行基准'}
          </button>
          <details class="rb-more rp-more">
            <summary class="wf-icon-btn" title="更多操作" aria-label="更多操作">
              <Icon name="more" size={16} />
            </summary>
            <div class="rb-menu rp-menu wf-menu">
              <p class="rb-menu-label">{baseline ? `空 Worker 基线 ${formatMs(baseline.bootMs)} / ${formatMs(baseline.runMs)}` : '尚未采样空 Worker 基线'}</p>
              <button type="button" onClick={(event) => { closeMenu(event); void runBaseline() }} disabled={baselineRunning}>
                {baselineRunning ? '采样中…' : '采样空 Worker 基线'}
              </button>
              <button type="button" class={confirmClear ? 'is-confirm' : 'is-danger'} data-testid="clear" onClick={(event) => { closeMenu(event); void clearMetrics() }}>
                {confirmClear ? '确认清空样本' : '清空样本'}
              </button>
            </div>
          </details>
        </div>
      </header>

      <aside class="wf-sidebar rb-sidebar" aria-label="资源视图">
        <div class="wf-sidebar-head rb-sidebar-head">
          <span>资源监视</span>
        </div>
        <div class="wf-sidebar-label">视图</div>
        <nav class="wf-sidebar-nav rb-nav" aria-label="资源视图">
          <button
            type="button"
            class={`wf-sidebar-row rb-nav-row${tab === 'plugins' ? ' is-active' : ''}`}
            aria-current={tab === 'plugins' ? 'page' : undefined}
            data-testid="tab-plugins"
            onClick={() => setTab('plugins')}
          >
            <Icon name="overview" size={15} />
            <span>总览</span>
          </button>
          <button
            type="button"
            class={`wf-sidebar-row rb-nav-row${tab === 'app' ? ' is-active' : ''}`}
            aria-current={tab === 'app' ? 'page' : undefined}
            data-testid="tab-app"
            onClick={() => setTab('app')}
          >
            <Icon name="app" size={15} />
            <span>应用</span>
          </button>
          <button
            type="button"
            class={`wf-sidebar-row rb-nav-row${tab === 'records' ? ' is-active' : ''}`}
            aria-current={tab === 'records' ? 'page' : undefined}
            data-testid="tab-records"
            onClick={() => setTab('records')}
          >
            <Icon name="records" size={15} />
            <span>记录</span>
          </button>
        </nav>
        <footer class="wf-sidebar-footer rb-sidefoot">
          <span class="rb-live"><i aria-hidden="true" />自动采样</span>
          <span>每 2 秒</span>
        </footer>
      </aside>

      <main class="wf-main rb-main">
        <div class="wf-content-toolbar rb-toolbar">
          <span
            class="wf-content-toolbar-meta rb-verdict-detail"
            title={firstLoading ? undefined : `${verdictDetail}${verdictNote ? ` ${verdictNote}` : ''}`}
          >
            {firstLoading ? '正在读取本机资源快照和插件样本…' : verdictDetail}
            {!firstLoading && verdictNote ? ` ${verdictNote}` : ''}
          </span>
        </div>

        <div class="rb-page">
          <div class="rb-frame">
        {notice && <p class="rb-notice">{notice}</p>}
        {error && <p class="rb-error rp-error">{error}</p>}
        {fixture && <p class="rb-notice is-muted">夹具预览：数字用于检查布局和口径，不代表真实机器。</p>}

        {firstLoading && <QuietLoad label="正在读取本机资源快照和插件样本…" />}

        {snapshot && tab === 'plugins' && (
          <>
            <section class="rb-kpis" aria-label="应用概览">
              <article class="rb-kpi" data-testid="resource-card">
                <header><span>私有内存</span><Icon name="memory" size={13} /></header>
                <div class="rb-kpi-value">{formatBytes(snapshot?.privateBytes ?? 0)}</div>
                <p class="rb-kpi-meta">工作集 {formatBytes(snapshot?.workingSetBytes ?? 0)}</p>
                <div class="rb-kpi-viz"><Area values={memoryHistory} tone="gold" /></div>
              </article>
              <article class="rb-kpi" data-testid="resource-card">
                <header><span>进程树 CPU</span><Icon name="cpu" size={13} /></header>
                <div class="rb-kpi-value">{formatPercent(snapshot?.processCpuPercent ?? 0)}</div>
                <p class="rb-kpi-meta">整机 {formatPercent(snapshot?.machineCpuPercent ?? 0)} · {snapshot?.cpuCount ?? 0} 线程</p>
                <div class="rb-kpi-viz"><Area values={cpuHistory} tone="blue" /></div>
              </article>
              <article class="rb-kpi" data-testid="resource-card">
                <header><span>磁盘吞吐</span><Icon name="disk" size={13} /></header>
                <div class="rb-kpi-value">{formatBytes(snapshot?.readBytesPerSec ?? 0)}<small>/s</small></div>
                <p class="rb-kpi-meta">写 {formatBytes(snapshot?.writtenBytesPerSec ?? 0)}/s · 累计 {formatBytes((snapshot?.readBytesTotal ?? 0) + (snapshot?.writtenBytesTotal ?? 0))}</p>
                <div class="rb-kpi-viz is-gauge"><i><span style={{ width: `${Math.min(100, ((snapshot?.readBytesPerSec ?? 0) / Math.max(1, (snapshot?.readBytesPerSec ?? 0) + (snapshot?.writtenBytesPerSec ?? 0))) * 100)}%` }} /></i><small>读 / 写</small></div>
              </article>
              <article class="rb-kpi" data-testid="resource-card">
                <header><span>进程数</span><Icon name="boxes" size={13} /></header>
                <div class="rb-kpi-value">{snapshot?.processes.length ?? 0}</div>
                <p class="rb-kpi-meta">应用 PID {snapshot?.appPid ?? '—'}</p>
                <div class="rb-kpi-viz"><Area values={processHistory} tone="ink" /></div>
              </article>
              <article class="rb-kpi" data-testid="resource-card">
                <header><span>应用运行</span><Icon name="clock" size={13} /></header>
                <div class="rb-kpi-value">{formatDuration(snapshot?.uptimeSecs ?? 0)}</div>
                <p class="rb-kpi-meta">采样 {formatTime(snapshot?.sampledAt ?? 0)} · 系统 CPU {formatPercent(snapshot?.systemCpuPercent ?? 0)}</p>
                <div class="rb-kpi-viz is-ticks" aria-hidden="true">
                  <span class="rb-ticks">
                    {(snapshot?.history ?? []).slice(-18).map((point, index, list) => (
                      <i key={point.timestamp} style={{ opacity: 0.22 + (index / Math.max(1, list.length - 1)) * 0.6 }} />
                    ))}
                  </span>
                  <small>采样窗口 {snapshot?.history.length ?? 0} 点</small>
                </div>
              </article>
              <article class="rb-kpi" data-testid="resource-card">
                <header><span>系统内存</span><Icon name="activity" size={13} /></header>
                <div class="rb-kpi-value">{formatPercent(systemMemoryPercent)}</div>
                <p class="rb-kpi-meta">{formatBytes(snapshot?.systemMemoryUsed ?? 0)} / {formatBytes(snapshot?.systemMemoryTotal ?? 0)}</p>
                <div class="rb-kpi-viz is-gauge"><i><span style={{ width: `${Math.min(100, systemMemoryPercent)}%` }} /></i><small>本机占用</small></div>
              </article>
            </section>

            <section class="rb-split is-plugins rp-plugin-layout" aria-label="插件影响">
              <article class="rb-tile rb-rank-tile">
                <header class="rb-tile-head">
                  <div>
                    <h2>插件影响</h2>
                    <p>{liveRows.length} 个已安装插件 · 命令与面板取较高一档</p>
                  </div>
                  <span class="rb-tile-note">{totalRuns} 次命令 / {totalSessions} 次会话</span>
                </header>
                <div class="rb-rank-head" aria-hidden="true"><span>#</span><span>插件</span><span>执行</span><span>面板</span><span>影响</span></div>
                <div class="rb-rank-list">
                  {pluginRows.map((row, index) => (
                    <button type="button" class={`rb-rank-row${selected?.id === row.id ? ' is-active' : ''}`} key={row.id} data-testid="command-row" onClick={() => setSelectedPluginId(row.id)}>
                      <span class="rb-rank-no">{String(index + 1).padStart(2, '0')}</span>
                      <span class="rb-rank-name">
                        <b>{row.name}</b>
                        <small>{row.id}{!row.installed ? ' · 已移除' : !row.enabled && ' · 未启用'}</small>
                      </span>
                      <span class="rb-rank-metric">
                        <b>{row.command ? formatMs(row.netRun) : '—'}</b>
                        <i class={`rb-bar${row.tone === 'high' ? ' is-high' : row.tone === 'mid' ? ' is-mid' : ''}`}><span style={{ width: meterWidth(row.netRun, maxCommand) }} /></i>
                      </span>
                      <span class="rb-rank-metric">
                        <b>{row.rendererPerMin ? `${formatMs(row.rendererPerMin)}/min` : '—'}</b>
                        <i class={`rb-bar${row.panelTone === 'high' ? ' is-high' : row.panelTone === 'mid' ? ' is-mid' : ''}`}><span style={{ width: meterWidth(row.rendererPerMin, maxPanel) }} /></i>
                      </span>
                      <span class={`rb-chip is-${row.tone}`}>{toneLabel(row.tone)}</span>
                    </button>
                  ))}
                  {!pluginRows.length && (
                    <div class="rb-empty">
                      <b>还没有插件样本</b>
                      <span>点「运行基准」，或在笔记里打开插件面板后再回来。</span>
                    </div>
                  )}
                </div>
                <footer class="rb-tile-foot">
                  <span>阈值 30 / 120 ms</span>
                  <span>1.5 / 5 s·min⁻¹</span>
                  <span>{removedRows.length ? `${removedRows.length} 个已移除插件保留历史` : '只统计本机实际样本'}</span>
                </footer>
              </article>

              <section class="rb-charts is-stacked" aria-label="历史曲线">
                <article class="rb-chart-tile rp-chart">
                  <header><div><span>CPU</span><small>最近 {cpuHistory.length} 次采样</small></div><b>{formatPercent(snapshot?.machineCpuPercent ?? 0)}</b></header>
                  <div class="rb-chart-wrap"><Area values={cpuHistory} tone="blue" /></div>
                  <footer><span>最低 {formatPercent(Math.min(...cpuHistory, 0))}</span><span>峰值 {formatPercent(Math.max(...cpuHistory, 0))}</span><span>整机占比</span></footer>
                </article>
                <article class="rb-chart-tile rp-chart">
                  <header><div><span>私有内存</span><small>Windows PrivateUsage</small></div><b>{formatBytes(snapshot?.privateBytes ?? 0)}</b></header>
                  <div class="rb-chart-wrap"><Area values={memoryHistory} tone="gold" /></div>
                  <footer><span>峰值 {formatBytes(Math.max(...memoryHistory, 0) * 1024 * 1024)}</span><span>当前 {formatBytes((memoryHistory.at(-1) ?? 0) * 1024 * 1024)}</span><span>{memoryHistory.length} 点</span></footer>
                </article>
                <article class="rb-chart-tile rp-chart">
                  <header><div><span>进程树</span><small>本体 + WebView2</small></div><b>{processHistory.at(-1) ?? 0}</b></header>
                  <div class="rb-chart-wrap"><Area values={processHistory} tone="green" /></div>
                  <footer><span>最多 {Math.max(...processHistory, 0)}</span><span>当前 {processHistory.at(-1) ?? 0}</span><span>含 GPU / 工具进程</span></footer>
                </article>
              </section>

              <article class="rb-tile rb-detail-tile">
                {selected ? (
                  <>
                    <header class="rb-tile-head rb-detail-head">
                      <div>
                        <h2>{selected.name}</h2>
                        <p>{selected.id}{!selected.installed ? ' · 已移除，仅历史样本' : !selected.enabled && ' · 未启用'}</p>
                      </div>
                      <span class={`rb-chip is-${selected.tone}`}>{toneLabel(selected.tone)}</span>
                    </header>

                    <div class="rb-meters">
                      <div class="rb-meter">
                        <div class="rb-meter-head"><span>命令净执行 p50</span><b>{selected.command ? formatMs(selected.netRun) : '—'}</b></div>
                        <i class={`rb-bar is-lg${selected.tone === 'high' ? ' is-high' : selected.tone === 'mid' ? ' is-mid' : ''}`}><span style={{ width: meterWidth(selected.netRun, maxCommand) }} /></i>
                        <p>{selected.command ? `${selected.command.runs} 次运行${selected.command.failedRuns ? ` · ${selected.command.failedRuns} 次失败` : ''}；已扣空 Worker 基线` : '还没有命令运行样本'}</p>
                      </div>
                      <div class="rb-meter">
                        <div class="rb-meter-head"><span>面板渲染 CPU/分钟</span><b>{selected.rendererPerMin ? `${formatMs(selected.rendererPerMin)}/min` : '—'}</b></div>
                        <i class={`rb-bar is-lg${selected.panelTone === 'high' ? ' is-high' : selected.panelTone === 'mid' ? ' is-mid' : ''}`}><span style={{ width: meterWidth(selected.rendererPerMin, maxPanel) }} /></i>
                        <p>{selected.panels.length ? `${selected.panels.reduce((sum, panel) => sum + panel.sessions, 0)} 次会话；只对 ≥2s 会话取 p50` : '还没有面板会话样本'}</p>
                      </div>
                    </div>

                    <div class="rb-detail-grid">
                      <section class="rb-block">
                        <header><h3>命令运行</h3><small>{selected.command ? 'p50 / p95' : '无样本'}</small></header>
                        {selected.command ? (
                          <dl class="rb-facts">
                            <div><dt>冷启动 p50</dt><dd>{formatMs(selected.command.bootP50Ms)}</dd></div>
                            <div><dt>净启动</dt><dd>{formatMs(netBoot(selected.command, baseline))}</dd></div>
                            <div><dt>执行 p95</dt><dd>{formatMs(selected.command.runP95Ms)}</dd></div>
                            <div><dt>墙钟 p95</dt><dd>{formatMs(selected.command.wallP95Ms)}</dd></div>
                            <div><dt>渲染 CPU p50 / p95</dt><dd>{formatMs(selected.command.rendererCpuP50Ms)} / {formatMs(selected.command.rendererCpuP95Ms)}</dd></div>
                            <div><dt>树 CPU p50 / p95</dt><dd>{formatMs(selected.command.cpuP50Ms)} / {formatMs(selected.command.cpuP95Ms)}</dd></div>
                            <div><dt>私有内存变化 p50</dt><dd>{formatSignedBytes(selected.command.memoryDeltaP50Bytes)}</dd></div>
                            <div><dt>结果 p50</dt><dd>{formatBytes(selected.command.resultP50Bytes)}</dd></div>
                          </dl>
                        ) : (
                          <p class="rb-inline-empty">没有可用的命令样本。</p>
                        )}
                      </section>

                      <section class="rb-block">
                        <header><h3>面板</h3><small>{selected.panels.length} 个</small></header>
                        {selected.panels.map((panel) => (
                          <div class="rb-panel-row" key={`${panel.pluginId}:${panel.panelId}`} data-testid="panel-row">
                            <span><b>{panel.panelId}</b><small>{panel.sessions} 次 · 累计 {formatDuration(panel.totalOpenMs / 1000)}</small></span>
                            <span>{panel.ratedSessions ? `${formatMs(panel.rendererCpuPerMinMs)}/min` : '样本不足'}</span>
                            <span class={`rb-chip is-${panelTone(panel)}`}>{panelImpact(panel)}</span>
                          </div>
                        ))}
                        {!selected.panels.length && <p class="rb-inline-empty">打开 GitPane、WeekPane 或其他插件面板后会出现会话。</p>}
                      </section>

                      <section class="rb-block is-wide">
                        <header><h3>最近活动</h3><small>{selectedActivity.length ? '最新在前' : '无记录'}</small></header>
                        {selectedActivity.length ? (
                          <ul class="rb-activity">
                            {selectedActivity.map((item) => (
                              <li key={item.key}>
                                <time>{formatTime(item.at)}</time>
                                <span><b>{item.title}</b><small>{item.kind} · {item.meta}</small></span>
                                <em class={`is-${item.tone}`}>{item.value}</em>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p class="rb-inline-empty">没有最近记录。</p>
                        )}
                      </section>
                    </div>

                    {selected.lastError && <p class="rb-error-line" title={selected.lastError}>{selected.lastError}</p>}
                  </>
                ) : (
                  <div class="rb-empty is-detail"><b>选一个插件看细节</b><span>左侧列表按影响从高到低排列。</span></div>
                )}
              </article>
            </section>

            <p class="rb-footnote">
              <span>空 Worker 基线：{baseline ? `${formatMs(baseline.bootMs)} / ${formatMs(baseline.runMs)}` : '未采样'}</span>
              <span>命令扣基线；面板看 renderer CPU/分钟</span>
              <span>资源页自身也会计入监控成本</span>
            </p>
          </>
        )}

        {snapshot && tab === 'app' && (
          <section class="rb-stack" aria-label="应用占用">
            <section class="rb-kpis">
              <article class="rb-kpi" data-testid="resource-card">
                <header><span>私有内存</span><Icon name="memory" size={13} /></header>
                <div class="rb-kpi-value">{formatBytes(snapshot?.privateBytes ?? 0)}</div>
                <p class="rb-kpi-meta">工作集 {formatBytes(snapshot?.workingSetBytes ?? 0)}</p>
                <div class="rb-kpi-viz"><Area values={memoryHistory} tone="gold" /></div>
              </article>
              <article class="rb-kpi" data-testid="resource-card">
                <header><span>进程树 CPU</span><Icon name="cpu" size={13} /></header>
                <div class="rb-kpi-value">{formatPercent(snapshot?.processCpuPercent ?? 0)}</div>
                <p class="rb-kpi-meta">整机 {formatPercent(snapshot?.machineCpuPercent ?? 0)} · {snapshot?.cpuCount ?? 0} 线程</p>
                <div class="rb-kpi-viz"><Area values={cpuHistory} tone="blue" /></div>
              </article>
              <article class="rb-kpi" data-testid="resource-card">
                <header><span>磁盘吞吐</span><Icon name="disk" size={13} /></header>
                <div class="rb-kpi-value">{formatBytes(snapshot?.readBytesPerSec ?? 0)}<small>/s</small></div>
                <p class="rb-kpi-meta">写 {formatBytes(snapshot?.writtenBytesPerSec ?? 0)}/s · 累计 {formatBytes((snapshot?.readBytesTotal ?? 0) + (snapshot?.writtenBytesTotal ?? 0))}</p>
                <div class="rb-kpi-viz is-gauge"><i><span style={{ width: `${Math.min(100, ((snapshot?.readBytesPerSec ?? 0) / Math.max(1, (snapshot?.readBytesPerSec ?? 0) + (snapshot?.writtenBytesPerSec ?? 0))) * 100)}%` }} /></i><small>读 / 写</small></div>
              </article>
              <article class="rb-kpi" data-testid="resource-card">
                <header><span>进程数</span><Icon name="boxes" size={13} /></header>
                <div class="rb-kpi-value">{snapshot?.processes.length ?? 0}</div>
                <p class="rb-kpi-meta">应用 PID {snapshot?.appPid ?? '—'}</p>
                <div class="rb-kpi-viz"><Area values={processHistory} tone="ink" /></div>
              </article>
              <article class="rb-kpi" data-testid="resource-card">
                <header><span>应用运行</span><Icon name="clock" size={13} /></header>
                <div class="rb-kpi-value">{formatDuration(snapshot?.uptimeSecs ?? 0)}</div>
                <p class="rb-kpi-meta">系统 CPU {formatPercent(snapshot?.systemCpuPercent ?? 0)}</p>
                <div class="rb-kpi-viz is-ticks" aria-hidden="true">
                  <span class="rb-ticks">
                    {(snapshot?.history ?? []).slice(-18).map((point, index, list) => (
                      <i key={point.timestamp} style={{ opacity: 0.22 + (index / Math.max(1, list.length - 1)) * 0.6 }} />
                    ))}
                  </span>
                  <small>采样窗口 {snapshot?.history.length ?? 0} 点</small>
                </div>
              </article>
              <article class="rb-kpi" data-testid="resource-card">
                <header><span>系统内存</span><Icon name="activity" size={13} /></header>
                <div class="rb-kpi-value">{formatPercent(systemMemoryPercent)}</div>
                <p class="rb-kpi-meta">{formatBytes(snapshot?.systemMemoryUsed ?? 0)} / {formatBytes(snapshot?.systemMemoryTotal ?? 0)}</p>
                <div class="rb-kpi-viz is-gauge"><i><span style={{ width: `${Math.min(100, systemMemoryPercent)}%` }} /></i><small>本机占用</small></div>
              </article>
            </section>

            <section class="rb-split is-app">
              <article class="rb-tile rb-role-tile">
                <header class="rb-tile-head">
                  <div><h2>进程角色</h2><p>{appRoles.reduce((sum, role) => sum + role.count, 0)} 个进程 · 按私有内存排序</p></div>
                </header>
                <div class="rb-stack-bar" aria-hidden="true">
                  {appRoles.map((role, index) => (
                    <span key={role.role} style={{ width: `${Math.max(2, (role.privateBytes / Math.max(1, snapshot?.privateBytes ?? 1)) * 100)}%`, opacity: `${0.62 - index * 0.1}` }} />
                  ))}
                </div>
                <div class="rb-role-list">
                  {appRoles.map((role, index) => (
                    <div class="rb-role-row" key={role.role}>
                      <i style={{ opacity: `${0.62 - index * 0.1}` }} />
                      <span>{roleLabel(role.role)}</span>
                      <small>{role.count} 个 · {formatPercent(role.cpuPercent)}</small>
                      <b>{formatBytes(role.privateBytes)}</b>
                    </div>
                  ))}
                </div>
                <p class="rb-tile-note">文溯本体和 WebView2 共享一棵进程树；这里的数字是方向参考，不是单插件独占。</p>
              </article>

              <article class="rb-tile rb-process-tile">
                <header class="rb-tile-head">
                  <div><h2>进程明细</h2><p>{snapshot?.processes.length ?? 0} 个 · 按私有内存排序</p></div>
                </header>
                <div class="rb-table-wrap">
                  <table class="rb-table">
                    <thead>
                      <tr><th>PID</th><th>进程</th><th>角色</th><th>CPU</th><th>私有内存</th><th>工作集</th><th>读 / 写</th><th>运行</th></tr>
                    </thead>
                    <tbody>
                      {(snapshot?.processes ?? []).map((process) => (
                        <tr key={process.pid}>
                          <td class="is-mono">{process.pid}</td>
                          <td class="is-name" title={process.name}>{process.name}</td>
                          <td><span class={`rb-role is-${process.role}`}>{roleLabel(process.role)}</span></td>
                          <td class="is-mono">{formatPercent(process.cpuPercent)}</td>
                          <td class="is-mono">{formatBytes(process.privateBytes)}</td>
                          <td class="is-mono">{formatBytes(process.workingSetBytes)}</td>
                          <td class="is-mono">{formatBytes(process.readBytes)} / {formatBytes(process.writtenBytes)}</td>
                          <td class="is-mono">{formatDuration(process.runTimeSecs)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
            </section>

            <section class="rb-charts" aria-label="历史曲线">
              <article class="rb-chart-tile rp-chart">
                <header><div><span>CPU</span><small>最近 {cpuHistory.length} 次采样</small></div><b>{formatPercent(snapshot?.machineCpuPercent ?? 0)}</b></header>
                <div class="rb-chart-wrap"><Area values={cpuHistory} tone="blue" /></div>
                <footer><span>最低 {formatPercent(Math.min(...cpuHistory, 0))}</span><span>峰值 {formatPercent(Math.max(...cpuHistory, 0))}</span><span>整机占比</span></footer>
              </article>
              <article class="rb-chart-tile rp-chart">
                <header><div><span>私有内存</span><small>Windows PrivateUsage</small></div><b>{formatBytes(snapshot?.privateBytes ?? 0)}</b></header>
                <div class="rb-chart-wrap"><Area values={memoryHistory} tone="gold" /></div>
                <footer><span>峰值 {formatBytes(Math.max(...memoryHistory, 0) * 1024 * 1024)}</span><span>当前 {formatBytes((memoryHistory.at(-1) ?? 0) * 1024 * 1024)}</span><span>{memoryHistory.length} 点</span></footer>
              </article>
              <article class="rb-chart-tile rp-chart">
                <header><div><span>进程树</span><small>本体 + WebView2</small></div><b>{processHistory.at(-1) ?? 0}</b></header>
                <div class="rb-chart-wrap"><Area values={processHistory} tone="green" /></div>
                <footer><span>最多 {Math.max(...processHistory, 0)}</span><span>当前 {processHistory.at(-1) ?? 0}</span><span>含 GPU / 工具进程</span></footer>
              </article>
            </section>
          </section>
        )}

        {snapshot && tab === 'records' && (
          <section class="rb-stack" aria-label="采样记录">
            <article class="rb-tile">
              <header class="rb-records-head">
                <div class="wf-seg" role="tablist" aria-label="记录类型">
                  <button type="button" role="tab" aria-selected={recordFilter === 'commands'} class={recordFilter === 'commands' ? 'is-active' : ''} onClick={() => setRecordFilter('commands')}>命令 {recordsLoaded ? recent.length : '—'}</button>
                  <button type="button" role="tab" aria-selected={recordFilter === 'panels'} class={recordFilter === 'panels' ? 'is-active' : ''} onClick={() => setRecordFilter('panels')}>面板 {recordsLoaded ? panelRecent.length : '—'}</button>
                </div>
                <span class="rb-tile-note">最近样本 · 最新在前 · 保留 90 天</span>
              </header>

              <div class="rb-record-stats">
                <div><span>命令样本</span><b>{recordsLoaded ? recent.length : '—'}</b></div>
                <div><span>面板会话</span><b>{recordsLoaded ? panelRecent.length : '—'}</b></div>
                <div><span>失败样本</span><b class={failedSamples ? 'is-high' : ''}>{recordsLoaded ? failedSamples : '—'}</b></div>
                <div><span>最近写入</span><b>{recent[0] ? formatTime(recent[0].startedAt) : recordsLoading ? '读取中…' : '—'}</b></div>
              </div>

              {recordFilter === 'commands' ? (
                <div class="rb-table-wrap rp-record-table">
                  <table class="rb-table">
                    <thead>
                      <tr><th>时间</th><th>插件 / 命令</th><th>状态</th><th>墙钟</th><th>启动</th><th>执行</th><th>宿主</th><th>渲染 CPU</th><th>树 CPU</th><th>读 / 写</th><th>内存树 / 渲染</th><th>结果</th></tr>
                    </thead>
                    <tbody>
                      {recent.map((run) => (
                        <tr key={run.id}>
                          <td class="is-mono">{formatTime(run.startedAt)}</td>
                          <td class="is-name"><b>{pluginName(run.pluginId)}</b><small>{run.commandId}{run.noteId && ` · ${run.noteId}`}</small></td>
                          <td><span class={`rb-chip is-${run.ok ? 'low' : 'high'}`}>{run.ok ? '成功' : '失败'}</span></td>
                          <td class="is-mono">{formatMs(run.wallMs)}</td>
                          <td class="is-mono">{formatMs(run.workerBootMs)}</td>
                          <td class="is-mono">{formatMs(run.runMs)}</td>
                          <td class="is-mono">{formatMs(run.hostMs)}</td>
                          <td class="is-mono">{formatMs(run.rendererCpuMs)}</td>
                          <td class="is-mono">{formatMs(run.cpuMs)}</td>
                          <td class="is-mono">{formatBytes(run.readBytes)} / {formatBytes(run.writeBytes)}</td>
                          <td class="is-mono">{formatSignedBytes(run.memoryDeltaBytes)} / {formatSignedBytes(run.rendererMemoryDeltaBytes)}</td>
                          <td class="is-mono">{formatBytes(run.resultBytes)}</td>
                        </tr>
                      ))}
                      {!recent.length && <tr><td colspan={12} class="rb-empty-cell">{recordsLoading ? '正在读取运行记录…' : '暂无运行记录。运行基准或执行插件命令后会出现。'}</td></tr>}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div class="rb-table-wrap rp-record-table">
                  <table class="rb-table">
                    <thead>
                      <tr><th>打开时间</th><th>插件 / 面板</th><th>时长</th><th>加载</th><th>渲染 CPU</th><th>树 CPU</th><th>读 / 写</th><th>内存树 / 渲染</th><th>备注</th></tr>
                    </thead>
                    <tbody>
                      {panelRecent.map((session) => (
                        <tr key={session.id}>
                          <td class="is-mono">{formatTime(session.openedAt)}</td>
                          <td class="is-name"><b>{pluginName(session.pluginId)}</b><small>{session.panelId}{session.noteId && ` · ${session.noteId}`}</small></td>
                          <td class="is-mono">{formatDuration(session.durationMs / 1000)}</td>
                          <td class="is-mono">{formatMs(session.loadMs)}</td>
                          <td class="is-mono">{formatMs(session.rendererCpuMs)}</td>
                          <td class="is-mono">{formatMs(session.cpuMs)}</td>
                          <td class="is-mono">{formatBytes(session.readBytes)} / {formatBytes(session.writeBytes)}</td>
                          <td class="is-mono">{formatSignedBytes(session.memoryDeltaBytes)} / {formatSignedBytes(session.rendererMemoryDeltaBytes)}</td>
                          <td class="is-error" title={session.error}><span class="rb-error-text">{session.error || '—'}</span></td>
                        </tr>
                      ))}
                      {!panelRecent.length && <tr><td colspan={9} class="rb-empty-cell">{recordsLoading ? '正在读取面板会话…' : '暂无面板会话记录。'}</td></tr>}
                    </tbody>
                  </table>
                </div>
              )}
            </article>

            <p class="rb-footnote">
              <span>命令影响：&lt;30ms 低 · 30–119ms 中 · ≥120ms 高</span>
              <span>面板影响：&lt;1.5s 低 · 1.5–4.99s 中 · ≥5s 高（每 ≥2s 会话取 p50）</span>
              <span>执行时间包含宿主 RPC 等待；树的共享成本只作参考</span>
            </p>
          </section>
        )}
          </div>
        </div>
      </main>
    </div>
  )
}
