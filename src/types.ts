export interface ResourceProcess {
  pid: number
  name: string
  role: string
  cpuPercent: number
  cpuTimeMs: number
  privateBytes: number
  workingSetBytes: number
  readBytes: number
  writtenBytes: number
  runTimeSecs: number
}

export interface ResourceHistoryPoint {
  timestamp: number
  machineCpuPercent: number
  privateBytes: number
  workingSetBytes: number
  processes: number
}

export interface ResourceSnapshot {
  sampledAt: number
  appPid: number
  uptimeSecs: number
  cpuCount: number
  processCpuPercent: number
  machineCpuPercent: number
  cpuTimeTotalMs: number
  privateBytes: number
  workingSetBytes: number
  readBytesTotal: number
  writtenBytesTotal: number
  readBytesPerSec: number
  writtenBytesPerSec: number
  systemCpuPercent: number
  systemMemoryTotal: number
  systemMemoryUsed: number
  processes: ResourceProcess[]
  history: ResourceHistoryPoint[]
}

export interface PluginMetricSummary {
  pluginId: string
  runs: number
  okRuns: number
  failedRuns: number
  lastStartedAt: number
  lastError: string
  wallP50Ms: number
  wallP95Ms: number
  wallMaxMs: number
  bootP50Ms: number
  runP50Ms: number
  runP95Ms: number
  cpuP50Ms: number
  cpuP95Ms: number
  rendererCpuP50Ms: number
  rendererCpuP95Ms: number
  memoryDeltaP50Bytes: number
  rendererMemoryDeltaP50Bytes: number
  resultP50Bytes: number
  totalCpuMs: number
  totalReadBytes: number
  totalWriteBytes: number
}

export interface PluginMetricRecord {
  id: number
  pluginId: string
  commandId: string
  noteId: string
  startedAt: number
  ok: boolean
  wallMs: number
  sourceMs: number
  workerBootMs: number
  runMs: number
  hostMs: number
  cpuMs: number
  rendererCpuMs: number
  readBytes: number
  writeBytes: number
  memoryDeltaBytes: number
  rendererMemoryDeltaBytes: number
  workerHeapBytes: number | null
  resultBytes: number
  error: string
}

export interface PluginPanelMetricSummary {
  pluginId: string
  panelId: string
  sessions: number
  ratedSessions: number
  totalOpenMs: number
  totalCpuMs: number
  totalRendererCpuMs: number
  cpuPerMinMs: number
  rendererCpuPerMinMs: number
  loadP50Ms: number
  durationP50Ms: number
  memoryDeltaP50Bytes: number
  rendererMemoryDeltaP50Bytes: number
  lastOpenedAt: number
  lastError: string
}

export interface PluginPanelMetricRecord {
  id: number
  pluginId: string
  panelId: string
  noteId: string
  openedAt: number
  durationMs: number
  loadMs: number
  cpuMs: number
  rendererCpuMs: number
  readBytes: number
  writeBytes: number
  memoryDeltaBytes: number
  rendererMemoryDeltaBytes: number
  error: string
}

export interface PluginBrief {
  id: string
  name: string
  version: string
  enabled: boolean
  error: string
  needsPermission: boolean
}

export interface WorkerBaseline {
  bootMs: number
  runMs: number
  totalMs: number
}

export interface BenchmarkResult {
  commands: number
  rounds: number
  done: number
  noteId: string
  baseline: WorkerBaseline
}
