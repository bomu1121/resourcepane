import { useEffect, useMemo, useRef, useState } from 'preact/hooks'

import {
  formatBytes,
  formatDuration,
  formatMs,
  formatPercent,
  formatSignedBytes,
  formatTime,
  roleLabel,
  sparkline,
} from './lib/format'
import { isEmbedded, markPainted, onActive, rpc } from './lib/transport'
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

export function App() {
  const [snapshot, setSnapshot] = useState<ResourceSnapshot | null>(null)
  const [summary, setSummary] = useState<PluginMetricSummary[]>([])
  const [recent, setRecent] = useState<PluginMetricRecord[]>([])
  const [panelSummary, setPanelSummary] = useState<PluginPanelMetricSummary[]>([])
  const [panelRecent, setPanelRecent] = useState<PluginPanelMetricRecord[]>([])
  const [plugins, setPlugins] = useState<PluginBrief[]>([])
  const [baseline, setBaseline] = useState<WorkerBaseline | null>(null)
  const [loading, setLoading] = useState(true)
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

  async function refreshAll(): Promise<void> {
    setLoading(true)
    setError('')
    try {
      const [snap, runs, records, panels, sessions, list] = await Promise.all([
        rpc<ResourceSnapshot>('snapshot', { force: true }),
        rpc<PluginMetricSummary[]>('metricsSummary'),
        rpc<PluginMetricRecord[]>('metricsRecent', { limit: 200 }),
        rpc<PluginPanelMetricSummary[]>('panelSummary'),
        rpc<PluginPanelMetricRecord[]>('panelRecent', { limit: 100 }),
        rpc<PluginBrief[]>('plugins'),
      ])
      setSnapshot(snap)
      setSummary(runs)
      setRecent(records)
      setPanelSummary(panels)
      setPanelRecent(sessions)
      setPlugins(list)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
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
      flash('已清空插件性能样本')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  function closeMenu(event: MouseEvent): void {
    ;(event.currentTarget as HTMLElement).closest('details')?.removeAttribute('open')
  }

  useEffect(() => {
    void refreshAll()
    return onActive((next) => {
      setActive(next)
      if (next) void refreshSnapshot(true)
    })
  }, [])

  // Keep the host skeleton until the first real snapshot is in place. The
  // initial render otherwise paints a full page of zeros and then swaps every
  // card, which reads as a second loading state.
  useEffect(() => {
    if (paintedOnce.current || loading) return
    paintedOnce.current = true
    requestAnimationFrame(() => {
      requestAnimationFrame(() => markPainted())
    })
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
    <div class="rp-page">
      <div class="rp-shell">
        <header class="rp-head">
          <div class="rp-heading">
            <p class="rp-eyebrow">
              资源 · 本机实测
              {fixture && <span class="rp-fixture">夹具预览</span>}
            </p>
            <h1>资源与插件影响</h1>
            <p class="rp-lede">
              先判断哪个插件在消耗资源，再把应用自身开销和原始样本留在后面。
            </p>
          </div>
          <div class="rp-actions">
            <button
              type="button"
              class={`rp-icon-btn${loading ? ' is-loading' : ''}`}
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
              class="rp-primary"
              data-testid="benchmark"
              onClick={() => void runBenchmark()}
              disabled={benchmarkRunning}
            >
              <Icon name="zap" size={14} />
              {benchmarkRunning ? '基准运行中' : '运行基准'}
            </button>
            <details class="rp-more">
              <summary title="更多操作" aria-label="更多操作">
                <Icon name="more" size={16} />
              </summary>
              <div class="rp-menu">
                <p class="rp-menu-label">
                  {baseline
                    ? `空 Worker 基线 ${formatMs(baseline.bootMs)} / ${formatMs(baseline.runMs)}`
                    : '尚未采样空 Worker 基线'}
                </p>
                <button
                  type="button"
                  onClick={(event) => {
                    closeMenu(event)
                    void runBaseline()
                  }}
                  disabled={baselineRunning}
                >
                  {baselineRunning ? '采样中…' : '采样空 Worker 基线'}
                </button>
                <button
                  type="button"
                  class={confirmClear ? 'is-confirm' : 'is-danger'}
                  data-testid="clear"
                  onClick={(event) => {
                    closeMenu(event)
                    void clearMetrics()
                  }}
                >
                  {confirmClear ? '确认清空样本' : '清空样本'}
                </button>
              </div>
            </details>
          </div>
        </header>

        {notice && <p class="rp-notice">{notice}</p>}
        {error && <p class="rp-error">{error}</p>}
        {fixture && (
          <p class="rp-notice is-muted">
            当前是夹具预览，数字用于检查布局和口径，不代表真实机器。
          </p>
        )}

        <section class="rp-verdict" aria-label="当前结论">
          <div class="rp-verdict-copy">
            <span>当前判断</span>
            <b>{verdictTitle}</b>
            <p>{verdictDetail}</p>
            {verdictNote && <p class="rp-verdict-note">{verdictNote}</p>}
          </div>
          <dl class="rp-verdict-facts">
            <div>
              <dt>应用私有内存</dt>
              <dd>{formatBytes(snapshot?.privateBytes ?? 0)}</dd>
            </div>
            <div>
              <dt>进程树 CPU</dt>
              <dd>{formatPercent(snapshot?.processCpuPercent ?? 0)}</dd>
            </div>
            <div>
              <dt>累计样本（命令 / 会话）</dt>
              <dd>{totalRuns} / {totalSessions}</dd>
            </div>
          </dl>
        </section>

        <div class="rp-tabs" role="tablist" aria-label="资源视图">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'plugins'}
            class={tab === 'plugins' ? 'is-active' : ''}
            data-testid="tab-plugins"
            onClick={() => setTab('plugins')}
          >
            插件影响<span>{pluginRows.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'app'}
            class={tab === 'app' ? 'is-active' : ''}
            data-testid="tab-app"
            onClick={() => setTab('app')}
          >
            应用占用
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'records'}
            class={tab === 'records' ? 'is-active' : ''}
            data-testid="tab-records"
            onClick={() => setTab('records')}
          >
            采样记录<span>{recent.length + panelRecent.length}</span>
          </button>
        </div>

        {tab === 'plugins' && (
          <section class="rp-plugin-layout" aria-label="插件影响">
            <aside class="rp-plugin-list">
              <header>
                <span>按影响排序</span>
                <small>命令与面板取较高一档</small>
              </header>
              {pluginRows.map((row, index) => (
                <button
                  type="button"
                  class={`rp-plugin-row${selected?.id === row.id ? ' is-active' : ''}`}
                  key={row.id}
                  data-testid="command-row"
                  onClick={() => setSelectedPluginId(row.id)}
                >
                  <span class="rp-rank">{String(index + 1).padStart(2, '0')}</span>
                  <span class="rp-plugin-main">
                    <b>{row.name}</b>
                    <small>
                      {row.id}
                      {!row.installed ? ' · 已移除，仅历史样本' : !row.enabled && ' · 未启用'}
                    </small>
                  </span>
                  <span class="rp-plugin-metrics">
                    <span>执行 <b>{row.command ? formatMs(row.netRun) : '—'}</b></span>
                    <span>面板 <b>{row.rendererPerMin ? `${formatMs(row.rendererPerMin)}/min` : '—'}</b></span>
                  </span>
                  <span class={`rp-severity is-${row.tone}`}>{toneLabel(row.tone)}</span>
                </button>
              ))}
              {!pluginRows.length && (
                <div class="rp-empty-state">
                  <b>还没有插件样本</b>
                  <span>点「运行基准」，或在笔记里打开插件面板后再回来。</span>
                </div>
              )}
            </aside>

            {selected ? (
              <article class="rp-inspect">
                <header class="rp-inspect-head">
                  <div>
                    <h2>{selected.name}</h2>
                    <p>
                      {selected.id}
                      {!selected.installed ? ' · 已移除，仅历史样本' : !selected.enabled && ' · 未启用'}
                    </p>
                  </div>
                  <span class={`rp-severity is-${selected.tone}`}>{toneLabel(selected.tone)}</span>
                </header>
                <p class="rp-inspect-note">
                  命令净执行扣除了空 Worker 基线；面板看渲染 CPU/分钟，不把整棵进程树的共享成本算成插件独占。
                </p>

                <div class="rp-meters">
                  <div class="rp-meter">
                    <div class="rp-meter-head">
                      <span>命令净执行 p50</span>
                      <b>{selected.command ? formatMs(selected.netRun) : '—'}</b>
                    </div>
                    <div class="rp-meter-track">
                      <span class="rp-meter-fill" style={{ width: meterWidth(selected.netRun, maxCommand) }} />
                    </div>
                    <p>
                      {selected.command
                        ? `${selected.command.runs} 次运行${selected.command.failedRuns ? ` · ${selected.command.failedRuns} 次失败` : ''}；阈值 30 / 120 ms`
                        : '还没有命令运行样本'}
                    </p>
                  </div>
                  <div class="rp-meter">
                    <div class="rp-meter-head">
                      <span>面板渲染 CPU/分钟</span>
                      <b>{selected.rendererPerMin ? `${formatMs(selected.rendererPerMin)}/min` : '—'}</b>
                    </div>
                    <div class="rp-meter-track">
                      <span class="rp-meter-fill" style={{ width: meterWidth(selected.rendererPerMin, maxPanel) }} />
                    </div>
                    <p>
                      {selected.panels.length
                        ? `${selected.panels.reduce((sum, panel) => sum + panel.sessions, 0)} 次会话；阈值 1.5 / 5 s/min`
                        : '还没有面板会话样本'}
                    </p>
                  </div>
                </div>

                <section class="rp-block">
                  <header>
                    <h3>命令运行</h3>
                    <small>{selected.command ? 'p50 / p95' : '无样本'}</small>
                  </header>
                  {selected.command ? (
                    <dl class="rp-facts">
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
                    <p class="rp-inline-empty">没有可用的命令样本。</p>
                  )}
                </section>

                <section class="rp-block">
                  <header>
                    <h3>面板</h3>
                    <small>{selected.panels.length} 个</small>
                  </header>
                  {selected.panels.map((panel) => (
                    <div class="rp-panel-item" key={`${panel.pluginId}:${panel.panelId}`} data-testid="panel-row">
                      <div>
                        <b>{panel.panelId}</b>
                        <small>{panel.sessions} 次会话 · 累计打开 {formatDuration(panel.totalOpenMs / 1000)}</small>
                      </div>
                      <div class="rp-panel-metrics">
                        <span>加载 {formatMs(panel.loadP50Ms)}</span>
                        <span>{panel.ratedSessions ? `渲染 ${formatMs(panel.rendererCpuPerMinMs)}/min` : '样本不足'}</span>
                        <span class={`rp-severity is-${panelTone(panel)}`}>{panelImpact(panel)}</span>
                      </div>
                    </div>
                  ))}
                  {!selected.panels.length && <p class="rp-inline-empty">打开 GitPane、WeekPane 或其他插件面板后会出现会话。</p>}
                </section>

                <section class="rp-block">
                  <header>
                    <h3>最近活动</h3>
                    <small>{selectedActivity.length ? '最新在前' : '无记录'}</small>
                  </header>
                  {selectedActivity.length ? (
                    <ul class="rp-activity">
                      {selectedActivity.map((item) => (
                        <li key={item.key}>
                          <time>{formatTime(item.at)}</time>
                          <span>
                            <b>{item.title}</b>
                            <small>{item.kind} · {item.meta}</small>
                          </span>
                          <em class={`is-${item.tone}`}>{item.value}</em>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p class="rp-inline-empty">没有最近记录。</p>
                  )}
                </section>

                {selected.lastError && (
                  <p class="rp-inspect-error" title={selected.lastError}>{selected.lastError}</p>
                )}
              </article>
            ) : (
              <div class="rp-inspect is-empty">
                <b>选一个插件看细节</b>
                <span>左侧列表会按影响从高到低排列。</span>
              </div>
            )}
          </section>
        )}

        {tab === 'records' && (
          <section class="rp-records" aria-label="采样记录">
            <header class="rp-records-head">
              <div class="rp-seg" role="tablist" aria-label="记录类型">
                <button
                  type="button"
                  role="tab"
                  aria-selected={recordFilter === 'commands'}
                  class={recordFilter === 'commands' ? 'is-active' : ''}
                  onClick={() => setRecordFilter('commands')}
                >
                  命令 {recent.length}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={recordFilter === 'panels'}
                  class={recordFilter === 'panels' ? 'is-active' : ''}
                  onClick={() => setRecordFilter('panels')}
                >
                  面板 {panelRecent.length}
                </button>
              </div>
              <span>最近样本 · 最新在前</span>
            </header>

            {recordFilter === 'commands' ? (
              <div class="rp-table-wrap rp-record-table">
                <table class="rp-table">
                  <thead>
                    <tr>
                      <th>时间</th><th>插件 / 命令</th><th>状态</th><th>墙钟</th><th>启动</th>
                      <th>执行</th><th>宿主</th><th>渲染 CPU</th><th>树 CPU</th><th>读 / 写</th><th>内存树 / 渲染</th><th>结果</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recent.map((run) => (
                      <tr key={run.id}>
                        <td class="is-mono">{formatTime(run.startedAt)}</td>
                        <td class="is-name"><b>{pluginName(run.pluginId)}</b><small>{run.commandId}{run.noteId && ` · ${run.noteId}`}</small></td>
                        <td><span class={`rp-severity is-${run.ok ? 'low' : 'high'}`}>{run.ok ? '成功' : '失败'}</span></td>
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
                    {!recent.length && <tr><td colspan={12} class="rp-empty">暂无运行记录。运行基准或执行插件命令后会出现。</td></tr>}
                  </tbody>
                </table>
              </div>
            ) : (
              <div class="rp-table-wrap rp-record-table">
                <table class="rp-table">
                  <thead>
                    <tr>
                      <th>打开时间</th><th>插件 / 面板</th><th>时长</th><th>加载</th>
                      <th>渲染 CPU</th><th>树 CPU</th><th>读 / 写</th><th>内存树 / 渲染</th><th>备注</th>
                    </tr>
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
                        <td class="is-error" title={session.error}><span class="rp-error-text">{session.error || '—'}</span></td>
                      </tr>
                    ))}
                    {!panelRecent.length && <tr><td colspan={9} class="rp-empty">暂无面板会话记录。</td></tr>}
                  </tbody>
                </table>
              </div>
            )}

            <details class="rp-disclosure">
              <summary>
                <span>测量口径</span>
                <small>命令、面板与影响等级</small>
                <Icon name="chevron" size={12} />
              </summary>
              <div class="rp-method">
                <p>
                  命令影响按净执行时间划分：&lt;30ms 低、30–119ms 中、≥120ms 高；净启动/净执行扣除空 Worker 基线。
                  执行时间包含插件发起的宿主 RPC 等待。
                </p>
                <p>
                  面板影响按渲染 CPU/分钟划分：&lt;1.5s 低、1.5–4.99s 中、≥5s 高；只对 ≥2s 会话取 p50。
                  Worker 与界面共享 WebView2 renderer，树 CPU 还含 GPU、网络和后台服务，都只作共享成本参考。
                </p>
              </div>
            </details>
          </section>
        )}

        {tab === 'app' && (
          <section class="rp-app-layout" aria-label="应用占用">
            <article class="rp-app-hero">
              <header>
                <span>应用自身</span>
                <small>每 2 秒采样</small>
              </header>
              <div class="rp-app-value">
                <b>{formatBytes(snapshot?.privateBytes ?? 0)}</b>
                <span>私有内存</span>
              </div>
              <svg class="rp-spark is-memory" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
                <polyline points={sparkline(memoryHistory)} />
              </svg>
              <dl class="rp-stat-grid">
                <div data-testid="resource-card">
                  <dt>CPU 整机占比</dt>
                  <dd>{formatPercent(snapshot?.machineCpuPercent ?? 0)}</dd>
                  <small>进程树 {formatPercent(snapshot?.processCpuPercent ?? 0)} 单核 / {snapshot?.cpuCount ?? 0} 核</small>
                </div>
                <div data-testid="resource-card">
                  <dt>私有内存</dt>
                  <dd>{formatBytes(snapshot?.privateBytes ?? 0)}</dd>
                  <small>工作集 {formatBytes(snapshot?.workingSetBytes ?? 0)}</small>
                </div>
                <div data-testid="resource-card">
                  <dt>磁盘吞吐</dt>
                  <dd>{formatBytes((snapshot?.readBytesPerSec ?? 0) + (snapshot?.writtenBytesPerSec ?? 0))}/s</dd>
                  <small>读 {formatBytes(snapshot?.readBytesPerSec ?? 0)}/s · 写 {formatBytes(snapshot?.writtenBytesPerSec ?? 0)}/s</small>
                </div>
                <div data-testid="resource-card">
                  <dt>进程数</dt>
                  <dd>{snapshot?.processes.length ?? 0}</dd>
                  <small>应用 PID {snapshot?.appPid ?? '—'}</small>
                </div>
                <div data-testid="resource-card">
                  <dt>应用运行</dt>
                  <dd>{formatDuration(snapshot?.uptimeSecs ?? 0)}</dd>
                  <small>系统 CPU {formatPercent(snapshot?.systemCpuPercent ?? 0)}</small>
                </div>
                <div data-testid="resource-card">
                  <dt>系统内存</dt>
                  <dd>{formatPercent(systemMemoryPercent)}</dd>
                  <small>{formatBytes(snapshot?.systemMemoryUsed ?? 0)} / {formatBytes(snapshot?.systemMemoryTotal ?? 0)}</small>
                </div>
              </dl>
            </article>

            <aside class="rp-app-side">
              <header>
                <h3>进程角色</h3>
                <small>{appRoles.reduce((sum, role) => sum + role.count, 0)} 个进程</small>
              </header>
              <div class="rp-role-list">
                {appRoles.map((role) => (
                  <div class="rp-role-row" key={role.role}>
                    <span>{roleLabel(role.role)}</span>
                    <small>{role.count} 个 · {formatPercent(role.cpuPercent)}</small>
                    <b>{formatBytes(role.privateBytes)}</b>
                  </div>
                ))}
              </div>
              <p class="rp-side-note">
                文溯本体和 WebView2 共享一棵进程树；这里的数字是方向参考，不是单插件独占。
              </p>
            </aside>

            <section class="rp-charts" aria-label="历史曲线">
              <article class="rp-chart">
                <header><span>CPU</span><b>{formatPercent(snapshot?.machineCpuPercent ?? 0)}</b></header>
                <svg viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
                  <polyline points={sparkline(cpuHistory)} />
                </svg>
                <p>最近 {cpuHistory.length} 次采样 · 整机占比</p>
              </article>
              <article class="rp-chart">
                <header><span>私有内存</span><b>{formatBytes(snapshot?.privateBytes ?? 0)}</b></header>
                <svg class="is-memory" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
                  <polyline points={sparkline(memoryHistory)} />
                </svg>
                <p>Windows PrivateUsage 求和</p>
              </article>
              <article class="rp-chart">
                <header><span>进程树</span><b>{processHistory.at(-1) ?? 0}</b></header>
                <svg class="is-process" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
                  <polyline points={sparkline(processHistory)} />
                </svg>
                <p>本体 + WebView2 浏览器/渲染/GPU/工具</p>
              </article>
            </section>

            <details class="rp-disclosure">
              <summary>
                <span>进程明细</span>
                <small>{snapshot?.processes.length ?? 0} 个 · 按私有内存排序</small>
                <Icon name="chevron" size={12} />
              </summary>
              <div class="rp-table-wrap">
                <table class="rp-table">
                  <thead>
                    <tr>
                      <th>PID</th><th>进程</th><th>角色</th><th>CPU</th><th>CPU 时间</th>
                      <th>私有内存</th><th>工作集</th><th>读 / 写</th><th>运行</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(snapshot?.processes ?? []).map((process) => (
                      <tr key={process.pid}>
                        <td class="is-mono">{process.pid}</td>
                        <td class="is-name" title={process.name}>{process.name}</td>
                        <td><span class={`rp-role is-${process.role}`}>{roleLabel(process.role)}</span></td>
                        <td class="is-mono">{formatPercent(process.cpuPercent)}</td>
                        <td class="is-mono">{formatMs(process.cpuTimeMs)}</td>
                        <td class="is-mono">{formatBytes(process.privateBytes)}</td>
                        <td class="is-mono">{formatBytes(process.workingSetBytes)}</td>
                        <td class="is-mono">{formatBytes(process.readBytes)} / {formatBytes(process.writtenBytes)}</td>
                        <td class="is-mono">{formatDuration(process.runTimeSecs)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </section>
        )}

      </div>
    </div>
  )
}
