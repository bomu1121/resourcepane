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

function netRun(item: PluginMetricSummary, baseline: WorkerBaseline | null): number {
  if (!baseline) return item.runP50Ms
  return Math.max(0, item.runP50Ms - baseline.runMs)
}

function netBoot(item: PluginMetricSummary, baseline: WorkerBaseline | null): number {
  if (!baseline) return item.bootP50Ms
  return Math.max(0, item.bootP50Ms - baseline.bootMs)
}

function impactTone(runMs: number): string {
  if (runMs >= 120) return 'high'
  if (runMs >= 30) return 'mid'
  return 'low'
}

function impactLabel(runMs: number): string {
  if (runMs >= 120) return '高'
  if (runMs >= 30) return '中'
  return '低'
}

function panelTone(item: PluginPanelMetricSummary): string {
  if (!item.ratedSessions) return 'none'
  if (item.rendererCpuPerMinMs >= 5_000) return 'high'
  if (item.rendererCpuPerMinMs >= 1_500) return 'mid'
  return 'low'
}

function panelImpact(item: PluginPanelMetricSummary): string {
  if (!item.sessions) return '未打开'
  if (!item.ratedSessions) return '样本不足'
  if (item.rendererCpuPerMinMs >= 5_000) return '高'
  if (item.rendererCpuPerMinMs >= 1_500) return '中'
  return '低'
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

  function pluginName(id: string): string {
    return plugins.find((plugin) => plugin.id === id)?.name ?? id
  }

  function pluginEnabled(id: string): boolean {
    const plugin = plugins.find((item) => item.id === id)
    return Boolean(plugin?.enabled && !plugin.error && !plugin.needsPermission)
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
      <header class="rp-head">
        <div>
          <p class="rp-eyebrow">
            独立插件 · 本机实测
            {fixture && <span class="rp-fixture">夹具预览</span>}
          </p>
          <h1>资源与插件影响</h1>
          <p class="rp-lede">
            进程树级 CPU、私有内存、工作集与磁盘 IO；插件命令每次运行记录冷启动、执行、宿主 RPC
            和运行窗口内的资源增量。
          </p>
        </div>
        <div class="rp-actions">
          <button type="button" data-testid="refresh" onClick={() => void refreshAll()} disabled={loading}>
            <Icon name="refresh" />{loading ? '读取中' : '刷新'}
          </button>
          <button type="button" data-testid="benchmark" onClick={() => void runBenchmark()} disabled={benchmarkRunning}>
            <Icon name="zap" />{benchmarkRunning ? '基准运行中' : '运行基准'}
          </button>
          <button
            type="button"
            data-testid="clear"
            class={confirmClear ? 'is-confirm' : 'is-danger'}
            onClick={() => void clearMetrics()}
          >
            <Icon name="trash" />{confirmClear ? '确认清空' : '清空样本'}
          </button>
        </div>
      </header>

      {notice && <p class="rp-notice">{notice}</p>}
      {error && <p class="rp-error">{error}</p>}
      {fixture && (
        <p class="rp-notice is-muted">
          当前是夹具预览，数字用于检查布局和口径，不代表真实机器；在文溯插件面板中打开才会读取宿主 RPC。
        </p>
      )}

      <section class="rp-cards" aria-label="当前资源">
        <article class="rp-card" data-testid="resource-card">
          <Icon name="cpu" size={16} /><span>CPU 整机占比</span>
          <b>{formatPercent(snapshot?.machineCpuPercent ?? 0)}</b>
          <small>进程树 {formatPercent(snapshot?.processCpuPercent ?? 0)} 单核当量 / {snapshot?.cpuCount ?? 0} 核</small>
        </article>
        <article class="rp-card" data-testid="resource-card">
          <Icon name="memory" size={16} /><span>私有内存</span>
          <b>{formatBytes(snapshot?.privateBytes ?? 0)}</b>
          <small>工作集 {formatBytes(snapshot?.workingSetBytes ?? 0)}</small>
        </article>
        <article class="rp-card" data-testid="resource-card">
          <Icon name="disk" size={16} /><span>磁盘吞吐</span>
          <b>{formatBytes((snapshot?.readBytesPerSec ?? 0) + (snapshot?.writtenBytesPerSec ?? 0))}/s</b>
          <small>读 {formatBytes(snapshot?.readBytesPerSec ?? 0)}/s · 写 {formatBytes(snapshot?.writtenBytesPerSec ?? 0)}/s</small>
        </article>
        <article class="rp-card" data-testid="resource-card">
          <Icon name="boxes" size={16} /><span>进程数</span>
          <b>{snapshot?.processes.length ?? 0}</b>
          <small>应用 PID {snapshot?.appPid ?? '—'}</small>
        </article>
        <article class="rp-card" data-testid="resource-card">
          <Icon name="clock" size={16} /><span>应用运行</span>
          <b>{formatDuration(snapshot?.uptimeSecs ?? 0)}</b>
          <small>系统 CPU {formatPercent(snapshot?.systemCpuPercent ?? 0)}</small>
        </article>
        <article class="rp-card" data-testid="resource-card">
          <Icon name="activity" size={16} /><span>系统内存</span>
          <b>{formatPercent(systemMemoryPercent)}</b>
          <small>{formatBytes(snapshot?.systemMemoryUsed ?? 0)} / {formatBytes(snapshot?.systemMemoryTotal ?? 0)}</small>
        </article>
      </section>

      <section class="rp-panels">
        <article class="rp-panel">
          <header><span>CPU · 最近 {cpuHistory.length} 次采样</span><time>{formatTime(snapshot?.sampledAt ?? 0)}</time></header>
          <svg class="rp-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
            <polyline points={sparkline(cpuHistory)} />
          </svg>
          <p class="rp-panel-foot">整机占比；进程树峰值按 {snapshot?.cpuCount ?? 0} 核归一化。</p>
        </article>
        <article class="rp-panel">
          <header><span>私有内存 · MiB</span><time>{formatBytes(snapshot?.privateBytes ?? 0)}</time></header>
          <svg class="rp-spark is-memory" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
            <polyline points={sparkline(memoryHistory)} />
          </svg>
          <p class="rp-panel-foot">Windows PrivateUsage 求和；不含共享 DLL 重复计算。</p>
        </article>
        <article class="rp-panel">
          <header><span>进程树</span><time>{processHistory.at(-1) ?? 0} 个</time></header>
          <svg class="rp-spark is-process" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
            <polyline points={sparkline(processHistory)} />
          </svg>
          <p class="rp-panel-foot">文溯本体 + WebView2 浏览器/渲染/GPU/工具进程。</p>
        </article>
      </section>

      <section class="rp-panel">
        <header><span>进程明细</span><time>按私有内存排序</time></header>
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
      </section>

      <section class="rp-panel">
        <header>
          <span>插件影响 · 命令运行</span>
          {baseline ? (
            <time>空 Worker 基线 {formatMs(baseline.bootMs)} / {formatMs(baseline.runMs)}</time>
          ) : (
            <button type="button" class="rp-link" onClick={() => void runBaseline()} disabled={baselineRunning}>
              {baselineRunning ? '采样中…' : '采样空 Worker 基线'}
            </button>
          )}
        </header>
        <p class="rp-method">
          “渲染 CPU”取运行窗口内 WebView2 渲染进程中 CPU 时间增量最大的那个；Worker 与界面共享
          渲染进程，所以它包含同窗口的界面绘制。“树 CPU”是整棵进程树的累计 CPU 时间差，含 GPU、
          网络与后台服务，只作共享成本参考。执行 p50 来自 Worker 内部，已包含宿主 RPC 等待。
        </p>
        <div class="rp-table-wrap">
          <table class="rp-table">
            <thead>
              <tr>
                <th>插件</th><th>运行</th><th>冷启动 p50</th><th>净启动</th>
                <th>执行 p50 / p95</th><th>净执行</th><th>渲染 CPU p50 / p95</th>
                <th>树 CPU p50 / p95</th><th>内存变化 p50 树 / 渲染</th>
                <th>结果 p50</th><th>影响</th><th>最近错误</th>
              </tr>
            </thead>
            <tbody>
              {summary.map((item) => {
                const run = netRun(item, baseline)
                return (
                  <tr key={item.pluginId} data-testid="command-row">
                    <td class="is-name">
                      <b>{pluginName(item.pluginId)}</b>
                      <small>{item.pluginId}{!pluginEnabled(item.pluginId) && ' · 未启用'}</small>
                    </td>
                    <td class="is-mono">{item.runs}{item.failedRuns > 0 && <small> · 失败 {item.failedRuns}</small>}</td>
                    <td class="is-mono">{formatMs(item.bootP50Ms)}</td>
                    <td class="is-mono">{formatMs(netBoot(item, baseline))}</td>
                    <td class="is-mono">{formatMs(item.runP50Ms)} / {formatMs(item.runP95Ms)}</td>
                    <td class="is-mono">{formatMs(run)}</td>
                    <td class="is-mono">{formatMs(item.rendererCpuP50Ms)} / {formatMs(item.rendererCpuP95Ms)}</td>
                    <td class="is-mono">{formatMs(item.cpuP50Ms)} / {formatMs(item.cpuP95Ms)}</td>
                    <td class="is-mono">{formatSignedBytes(item.memoryDeltaP50Bytes)} / {formatSignedBytes(item.rendererMemoryDeltaP50Bytes)}</td>
                    <td class="is-mono">{formatBytes(item.resultP50Bytes)}</td>
                    <td><span class={`rp-impact is-${impactTone(run)}`}>{impactLabel(run)}</span></td>
                    <td class="is-error" title={item.lastError}>{item.lastError || '—'}</td>
                  </tr>
                )
              })}
              {!summary.length && (
                <tr><td colspan={12} class="rp-empty">还没有插件运行样本。打开一篇笔记运行插件命令，或点「运行基准」。</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <p class="rp-method">
          “净启动 / 净执行”扣除空 Worker 基线；内存变化是运行前后应用私有内存差，受 GC 与
          WebView2 缓存影响，只作方向参考。影响等级按净执行时间划分（&lt;30ms 低、30–119ms 中、
          ≥120ms 高），不按多线程 CPU 时间划分。
        </p>
      </section>

      <section class="rp-panel">
        <header><span>插件面板会话</span><time>{panelRecent.length} 条最近记录</time></header>
        <p class="rp-method">
          面板包括 GitPane / WeekPane 工作台、地图和通用沙箱 iframe。会话按可见时间记录；
          CPU/分钟取“会话内进程树 CPU 增量 ÷ 打开时长”，再对 ≥2s 会话取 p50；短会话和开发期
          热重载仍计入会话数与累计时长，但不参与速率；如果某个面板只有 &lt;2s 会话，速率显示
          “—”，影响标为“样本不足”，不外推。面板影响等级按渲染 CPU/分钟划分
          （&lt;1.5s 低、1.5–4.99s 中、≥5s 高），不按整棵进程树。
        </p>
        <div class="rp-table-wrap">
          <table class="rp-table">
            <thead>
              <tr>
                <th>插件 / 面板</th><th>会话</th><th>累计打开</th><th>加载 p50</th>
                <th>渲染 CPU/分钟</th><th>树 CPU/分钟</th><th>内存变化 p50 树 / 渲染</th>
                <th>影响</th><th>最近错误</th>
              </tr>
            </thead>
            <tbody>
              {panelSummary.map((item) => (
                <tr key={`${item.pluginId}:${item.panelId}`} data-testid="panel-row">
                  <td class="is-name"><b>{pluginName(item.pluginId)}</b><small>{item.panelId}</small></td>
                  <td class="is-mono" title={`${item.ratedSessions}/${item.sessions} 个会话达到 2s`}>{item.sessions}</td>
                  <td class="is-mono">{formatDuration(item.totalOpenMs / 1000)}</td>
                  <td class="is-mono">{formatMs(item.loadP50Ms)}</td>
                  <td class="is-mono" title={item.ratedSessions ? '' : '暂无 ≥2s 会话'}>
                    {item.ratedSessions ? `${formatMs(item.rendererCpuPerMinMs)}/min` : '—'}
                  </td>
                  <td class="is-mono" title={item.ratedSessions ? '' : '暂无 ≥2s 会话'}>
                    {item.ratedSessions ? `${formatMs(item.cpuPerMinMs)}/min` : '—'}
                  </td>
                  <td class="is-mono">{formatSignedBytes(item.memoryDeltaP50Bytes)} / {formatSignedBytes(item.rendererMemoryDeltaP50Bytes)}</td>
                  <td><span class={`rp-impact is-${panelTone(item)}`}>{panelImpact(item)}</span></td>
                  <td class="is-error" title={item.lastError}>{item.lastError || '—'}</td>
                </tr>
              ))}
              {!panelSummary.length && (
                <tr><td colspan={9} class="rp-empty">还没有面板会话样本。打开 GitPane、WeekPane 或地图面板后再回来。</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section class="rp-panel">
        <header><span>最近面板会话</span><time>{panelRecent.length} 条</time></header>
        <div class="rp-table-wrap">
          <table class="rp-table is-recent">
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
                  <td class="is-error" title={session.error}>{session.error || '—'}</td>
                </tr>
              ))}
              {!panelRecent.length && <tr><td colspan={9} class="rp-empty">暂无面板会话记录。</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section class="rp-panel">
        <header><span>最近运行</span><time>{recent.length} 条</time></header>
        <div class="rp-table-wrap">
          <table class="rp-table is-recent">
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
                  <td><span class={`rp-impact ${run.ok ? 'is-low' : 'is-high'}`}>{run.ok ? '成功' : '失败'}</span></td>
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
              {!recent.length && <tr><td colspan={12} class="rp-empty">暂无运行记录。</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
