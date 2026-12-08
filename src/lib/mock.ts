import { installMockHandler, type RpcMethod, type RpcParams } from './transport'
import type {
  PluginBrief,
  PluginMetricRecord,
  PluginMetricSummary,
  PluginPanelMetricRecord,
  PluginPanelMetricSummary,
  ResourceHistoryPoint,
  ResourceProcess,
  ResourceSnapshot,
} from '../types'

let seed = 42
function random(): number {
  seed = (seed * 1664525 + 1013904223) % 4_294_967_296
  return seed / 4_294_967_296
}

const now = Date.now()

function history(): ResourceHistoryPoint[] {
  return Array.from({ length: 42 }, (_, index) => ({
    timestamp: now - (41 - index) * 2_000,
    machineCpuPercent: 0.7 + random() * 2.2,
    privateBytes: (640 + random() * 70) * 1024 * 1024,
    workingSetBytes: (930 + random() * 90) * 1024 * 1024,
    processes: 8,
  }))
}

function snapshot(): ResourceSnapshot {
  const points = history()
  const processes: ResourceProcess[] = [
    {
      pid: 4012,
      name: 'msedgewebview2.exe',
      role: 'webview-renderer',
      cpuPercent: 3.2,
      cpuTimeMs: 41_280,
      privateBytes: 312 * 1024 * 1024,
      workingSetBytes: 356 * 1024 * 1024,
      readBytes: 96 * 1024 * 1024,
      writtenBytes: 28 * 1024 * 1024,
      runTimeSecs: 1_840,
    },
    {
      pid: 2244,
      name: 'msedgewebview2.exe',
      role: 'webview-gpu',
      cpuPercent: 1.1,
      cpuTimeMs: 9_040,
      privateBytes: 238 * 1024 * 1024,
      workingSetBytes: 276 * 1024 * 1024,
      readBytes: 21 * 1024 * 1024,
      writtenBytes: 8 * 1024 * 1024,
      runTimeSecs: 1_840,
    },
    {
      pid: 7016,
      name: 'msedgewebview2.exe',
      role: 'webview-browser',
      cpuPercent: 0.9,
      cpuTimeMs: 6_220,
      privateBytes: 84 * 1024 * 1024,
      workingSetBytes: 186 * 1024 * 1024,
      readBytes: 18 * 1024 * 1024,
      writtenBytes: 6 * 1024 * 1024,
      runTimeSecs: 1_840,
    },
    {
      pid: 3310,
      name: 'yebian.exe',
      role: 'app',
      cpuPercent: 1.8,
      cpuTimeMs: 17_440,
      privateBytes: 36 * 1024 * 1024,
      workingSetBytes: 82 * 1024 * 1024,
      readBytes: 42 * 1024 * 1024,
      writtenBytes: 15 * 1024 * 1024,
      runTimeSecs: 1_840,
    },
    {
      pid: 8820,
      name: 'msedgewebview2.exe',
      role: 'webview-utility',
      cpuPercent: 0.4,
      cpuTimeMs: 1_580,
      privateBytes: 16 * 1024 * 1024,
      workingSetBytes: 48 * 1024 * 1024,
      readBytes: 2 * 1024 * 1024,
      writtenBytes: 1 * 1024 * 1024,
      runTimeSecs: 1_830,
    },
    {
      pid: 9012,
      name: 'msedgewebview2.exe',
      role: 'webview-utility',
      cpuPercent: 0,
      cpuTimeMs: 31,
      privateBytes: 12 * 1024 * 1024,
      workingSetBytes: 26 * 1024 * 1024,
      readBytes: 0,
      writtenBytes: 0,
      runTimeSecs: 1_830,
    },
    {
      pid: 7420,
      name: 'msedgewebview2.exe',
      role: 'webview-utility',
      cpuPercent: 0,
      cpuTimeMs: 46,
      privateBytes: 8 * 1024 * 1024,
      workingSetBytes: 22 * 1024 * 1024,
      readBytes: 0,
      writtenBytes: 0,
      runTimeSecs: 1_830,
    },
    {
      pid: 9980,
      name: 'msedgewebview2.exe',
      role: 'webview',
      cpuPercent: 0,
      cpuTimeMs: 31,
      privateBytes: 3 * 1024 * 1024,
      workingSetBytes: 13 * 1024 * 1024,
      readBytes: 0,
      writtenBytes: 0,
      runTimeSecs: 1_830,
    },
  ]
  const privateBytes = processes.reduce((sum, item) => sum + item.privateBytes, 0)
  const workingSetBytes = processes.reduce((sum, item) => sum + item.workingSetBytes, 0)
  return {
    sampledAt: now,
    appPid: 3310,
    uptimeSecs: 1_840,
    cpuCount: 24,
    processCpuPercent: 7.4,
    machineCpuPercent: 0.31,
    cpuTimeTotalMs: 75_662,
    privateBytes,
    workingSetBytes,
    readBytesTotal: 179 * 1024 * 1024,
    writtenBytesTotal: 58 * 1024 * 1024,
    readBytesPerSec: 18_240,
    writtenBytesPerSec: 4_120,
    systemCpuPercent: 8.4,
    systemMemoryTotal: 63.43 * 1024 * 1024 * 1024,
    systemMemoryUsed: 32.4 * 1024 * 1024 * 1024,
    processes,
    history: points,
  }
}

const summaries: PluginMetricSummary[] = [
  {
    pluginId: 'jiangshan.atlas',
    runs: 3,
    okRuns: 3,
    failedRuns: 0,
    lastStartedAt: now - 12_000,
    lastError: '',
    wallP50Ms: 36,
    wallP95Ms: 43,
    wallMaxMs: 45,
    bootP50Ms: 8,
    runP50Ms: 25,
    runP95Ms: 30,
    cpuP50Ms: 79,
    cpuP95Ms: 95,
    rendererCpuP50Ms: 16,
    rendererCpuP95Ms: 32,
    memoryDeltaP50Bytes: 3 * 1024 * 1024,
    rendererMemoryDeltaP50Bytes: 1.2 * 1024 * 1024,
    resultP50Bytes: 86,
    totalCpuMs: 253,
    totalReadBytes: 1.56 * 1024 * 1024,
    totalWriteBytes: 484 * 1024,
  },
  {
    pluginId: 'gitpane.workbench',
    runs: 7,
    okRuns: 7,
    failedRuns: 0,
    lastStartedAt: now - 180_000,
    lastError: '',
    wallP50Ms: 42,
    wallP95Ms: 68,
    wallMaxMs: 72,
    bootP50Ms: 7,
    runP50Ms: 34,
    runP95Ms: 58,
    cpuP50Ms: 64,
    cpuP95Ms: 118,
    rendererCpuP50Ms: 12,
    rendererCpuP95Ms: 22,
    memoryDeltaP50Bytes: 1.8 * 1024 * 1024,
    rendererMemoryDeltaP50Bytes: 920 * 1024,
    resultP50Bytes: 1_420,
    totalCpuMs: 482,
    totalReadBytes: 3.1 * 1024 * 1024,
    totalWriteBytes: 1.2 * 1024 * 1024,
  },
]

const panelSummaries: PluginPanelMetricSummary[] = [
  {
    pluginId: 'gitpane.workbench',
    panelId: 'workbench',
    sessions: 3,
    ratedSessions: 2,
    totalOpenMs: 18_410,
    totalCpuMs: 1_480,
    totalRendererCpuMs: 322,
    cpuPerMinMs: 4_820,
    rendererCpuPerMinMs: 1_070,
    loadP50Ms: 71,
    durationP50Ms: 7_010,
    memoryDeltaP50Bytes: 43.3 * 1024 * 1024,
    rendererMemoryDeltaP50Bytes: -1.69 * 1024 * 1024,
    lastOpenedAt: now - 190_000,
    lastError: '',
  },
  {
    pluginId: 'weekpane.workbench',
    panelId: 'workbench',
    sessions: 2,
    ratedSessions: 2,
    totalOpenMs: 11_490,
    totalCpuMs: 1_198,
    totalRendererCpuMs: 262,
    cpuPerMinMs: 7_070,
    rendererCpuPerMinMs: 1_140,
    loadP50Ms: 117,
    durationP50Ms: 5_745,
    memoryDeltaP50Bytes: 92.1 * 1024 * 1024,
    rendererMemoryDeltaP50Bytes: -28.54 * 1024 * 1024,
    lastOpenedAt: now - 240_000,
    lastError: '',
  },
]

const recentRuns: PluginMetricRecord[] = Array.from({ length: 7 }, (_, index) => ({
  id: 700 + index,
  pluginId: index < 3 ? 'jiangshan.atlas' : 'gitpane.workbench',
  commandId: index < 3 ? 'open' : 'summary',
  noteId: 'yn-1293973bf3d8bdfba3246448',
  startedAt: now - index * 61_000,
  ok: true,
  wallMs: 34 + index * 2,
  sourceMs: 2,
  workerBootMs: 7 + (index % 3),
  runMs: 22 + index * 2,
  hostMs: 21 + index,
  cpuMs: 74 + index * 4,
  rendererCpuMs: 8 + index * 3,
  readBytes: 520 * 1024,
  writeBytes: 160 * 1024,
  memoryDeltaBytes: 2 * 1024 * 1024,
  rendererMemoryDeltaBytes: 600 * 1024,
  workerHeapBytes: null,
  resultBytes: 86 + index * 10,
  error: '',
}))

const recentPanels: PluginPanelMetricRecord[] = [
  {
    id: 900,
    pluginId: 'gitpane.workbench',
    panelId: 'workbench',
    noteId: '',
    openedAt: now - 190_000,
    durationMs: 7_010,
    loadMs: 71,
    cpuMs: 563,
    rendererCpuMs: 125,
    readBytes: 3.24 * 1024 * 1024,
    writeBytes: 1.29 * 1024 * 1024,
    memoryDeltaBytes: 43.3 * 1024 * 1024,
    rendererMemoryDeltaBytes: -1.69 * 1024 * 1024,
    error: '',
  },
  {
    id: 901,
    pluginId: 'weekpane.workbench',
    panelId: 'workbench',
    noteId: '',
    openedAt: now - 240_000,
    durationMs: 9_010,
    loadMs: 117,
    cpuMs: 1_060,
    rendererCpuMs: 125,
    readBytes: 7.93 * 1024 * 1024,
    writeBytes: 4.12 * 1024 * 1024,
    memoryDeltaBytes: 92.1 * 1024 * 1024,
    rendererMemoryDeltaBytes: -28.54 * 1024 * 1024,
    error: '',
  },
]

const plugins: PluginBrief[] = [
  { id: 'jiangshan.atlas', name: '江山时序', version: '1.0.3', enabled: true, error: '', needsPermission: false },
  { id: 'gitpane.workbench', name: 'GitPane', version: '0.1.10', enabled: true, error: '', needsPermission: false },
  { id: 'weekpane.workbench', name: 'WeekPane', version: '0.1.0', enabled: true, error: '', needsPermission: false },
]

const state = {
  snapshot: snapshot(),
  summaries: [...summaries],
  runs: [...recentRuns],
  panelSummaries: [...panelSummaries],
  panels: [...recentPanels],
}

function handle(method: RpcMethod, params: RpcParams): unknown {
  switch (method) {
    case 'snapshot':
      return state.snapshot
    case 'metricsSummary':
      return state.summaries
    case 'metricsRecent':
      return state.runs.slice(0, Number(params.limit) || 200)
    case 'panelSummary':
      return state.panelSummaries
    case 'panelRecent':
      return state.panels.slice(0, Number(params.limit) || 100)
    case 'plugins':
      return plugins
    case 'clear':
      state.summaries = []
      state.runs = []
      state.panelSummaries = []
      state.panels = []
      return { ok: true }
    case 'baseline':
      return { bootMs: 6, runMs: 0, totalMs: 6 }
    case 'benchmark': {
      const rounds = Number(params.rounds) || 3
      return {
        commands: 2,
        rounds,
        done: 2 * rounds,
        noteId: 'yn-1293973bf3d8bdfba3246448',
        baseline: { bootMs: 6, runMs: 0, totalMs: 6 },
      }
    }
    default:
      throw new Error(`不支持的夹具操作：${method}`)
  }
}

export function installFixture(): void {
  installMockHandler(handle)
}
