# ResourcePane

文溯的资源与插件影响监控工作台，独立于文溯主仓库。插件 id 为 `resourcepane.workbench`，通过 `context: "workbench"` 面板嵌入 `/metrics`，声明 `resource.read` / `resource.write` 两个能力，宿主只向站点暴露一组窄 RPC。

## 功能

| 区域 | 内容 |
| --- | --- |
| 总览（默认） | 6 张 KPI 卡（私有内存、进程树 CPU、磁盘吞吐、进程数、运行时长、系统内存）；左栏插件影响排名 + CPU/内存/进程树三张历史曲线；右栏是选中插件的净执行、渲染 CPU/分钟、命令分位、面板会话和最近活动 |
| 应用占用 | 同一组 KPI；进程角色汇总条 + 按私有内存排序的角色列表；完整进程明细表直接展开，不再折叠 |
| 采样记录 | 顶部四格统计（命令样本 / 面板会话 / 失败样本 / 最近写入）；命令级和面板级原始样本分栏查看 |
| 空 Worker 基线 | 扣掉 Worker 框架成本，得到净启动/净执行 |
| 基准与清空 | 对已启用命令跑 3 次；清空命令与面板样本采用两步确认 |

页面只回答三件事：哪个插件最重、应用自身占多少、原始样本长什么样。看板形态参考 Beszel/Homarr：上方一条 KPI 带、下方排名与详情分栏、历史曲线贴在左栏，避免大块灰底和等权卡片墙；所有颜色、字号、圆角取自宿主 `--shell-*` token，不引入图表库。

## 安装

```powershell
cd D:\Develop\resourcepane
npm install
npm run verify
npm run install:local
```

`install:local` 会构建 `site/`，并复制到：

```text
%APPDATA%\com.yebian.notes\plugins\resourcepane.workbench\
```

然后重启或刷新文溯，在 `/plugins` 启用 ResourcePane，并授予：

| 权限 | 用途 |
| --- | --- |
| `resources:read` | 读取进程快照、命令/面板汇总、最近样本和插件列表 |
| `resources:write` | 运行空 Worker 基线、运行插件基准、清空样本 |

打开左侧「资源」（`Ctrl+7`）即可。未安装、禁用、缺权限或缺少声明 `resource.read` 能力的 `workbench` 面板时，文溯只显示工作区状态卡，不会回退到内置资源页。

从 GitHub Release 安装时，下载 `resourcepane.workbench-<version>.zip`，解压到：

```powershell
Expand-Archive .\resourcepane.workbench-0.3.0.zip "$env:APPDATA\com.yebian.notes\plugins"
```

ZIP 顶层就是 `resourcepane.workbench/`，不要多套一层目录；目录名必须与插件 id 一致。

## 架构

```text
文溯 /metrics
  └─ PluginPanelHost (workbench + resource.read/write)
       └─ iframe: resourcepane.workbench/site
            ├─ 读: snapshot / metricsSummary / metricsRecent
            ├─ 读: panelSummary / panelRecent / plugins
            └─ 写: baseline / benchmark / clear
                 │ postMessage
                 ▼
          文溯宿主窄 RPC
            ├─ resource_snapshot
            ├─ plugin_metrics_*
            ├─ plugin_panel_metrics_*
            └─ 插件命令基准
```

站点没有 Tauri IPC、Node、文件系统或网络权限。宿主按能力校验：`resource.read` 需要 `resources:read`，`resource.write` 需要 `resources:write`。

### 消息契约

| 方向 | 消息 | 说明 |
| --- | --- | --- |
| iframe → 宿主 | `pane:ready` | 请求主题和 active 状态 |
| iframe → 宿主 | `pane:painted` | 首帧已绘制 |
| iframe → 宿主 | `pane:rpc` | `{ id, capability, method, params }` |
| 宿主 → iframe | `pane:rpc-result` | `{ id, ok, result }` 或 `{ id, ok:false, error }` |
| 宿主 → iframe | `pane:theme` | 主题名、明暗和宿主 CSS token |
| 宿主 → iframe | `pane:active` | 面板是否可见 |

### RPC 方法

| 方法 | 能力 / 权限 | 参数 | 返回 |
| --- | --- | --- | --- |
| `snapshot` | `resource.read` / `resources:read` | `force?: boolean` | 当前进程树快照与历史 |
| `metricsSummary` | `resource.read` / `resources:read` | `since?`, `limit?` | 命令级 p50/p95 汇总 |
| `metricsRecent` | `resource.read` / `resources:read` | `limit?` | 最近命令运行 |
| `panelSummary` | `resource.read` / `resources:read` | `since?`, `limit?` | 面板会话汇总 |
| `panelRecent` | `resource.read` / `resources:read` | `limit?` | 最近面板会话 |
| `plugins` | `resource.read` / `resources:read` | 无 | 插件 id/name/version/enabled/error/needsPermission |
| `baseline` | `resource.write` / `resources:write` | `runs?: 1–20` | 空 Worker 启动/执行基线 |
| `benchmark` | `resource.write` / `resources:write` | `rounds?: 1–10`, `noteId?` | 已启用命令基准结果 |
| `clear` | `resource.write` / `resources:write` | 无 | 清空命令与面板样本 |

## 测量口径

### 命令级

一次插件命令运行从 Worker 接收 `run` 开始，到返回结果结束。记录：

| 字段 | 含义 |
| --- | --- |
| `wallMs` | 从点击/触发到结果回到宿主的总墙钟 |
| `sourceMs` | 宿主读取插件源码 |
| `workerBootMs` | 新建 Worker 到可执行 |
| `runMs` | Worker 内部执行，含插件发起的宿主 RPC 等待 |
| `hostMs` | 宿主 RPC 与结果归一化 |
| `cpuMs` | 整个文溯进程树的 CPU 时间增量 |
| `rendererCpuMs` | 最活跃 WebView2 renderer 的 CPU 时间增量 |
| `readBytes` / `writeBytes` | 进程树 IO 增量 |
| `memoryDeltaBytes` | 进程树私有内存变化 |
| `resultBytes` | 返回结果序列化后的大小 |

净启动 = `workerBootMs - baseline.bootMs`，净执行 = `runMs - baseline.runMs`。

### 面板级

面板会话从 `PluginPanelHost` 挂载且 active 开始，到隐藏/卸载结束。`cpuPerMinMs` 与 `rendererCpuPerMinMs` 只对 **≥2s** 的会话取 p50 再归一化到每分钟；短会话和开发期 HMR 截断会话仍保留在会话数、总时长和最近明细里，但不参与速率，也不做外推。

### 等级

命令影响按净执行时间：`<30ms` 低、`30–119ms` 中、`≥120ms` 高。面板影响按 renderer CPU/分钟：`<1.5s` 低、`1.5–4.99s` 中、`≥5s` 高。等级只是分诊，不是用户体验结论。

## 诚实边界

1. **插件 CPU 不是独占值**：Web Worker 和界面共享 WebView2 renderer；renderer CPU 包含同进程界面绘制。树 CPU 还包含 GPU、网络和后台服务。
2. **命令执行时间包含 RPC 等待**：插件调用 `notes.read` 等宿主能力时，等待时间计入 `runMs`；净执行只扣空 Worker 框架成本，不扣具体 RPC。
3. **内存只作方向参考**：私有内存变化受 GC、WebView2 缓存和其他面板影响，可能出现负值。
4. **面板不含宿主准备**：会话从 Host 挂载开始，插件清单加载、Boot 骨架和宿主路由等待不在 `loadMs` 内。
5. **ResourcePane 也会测到自己**：资源页作为插件面板会出现在面板会话表里；这是诚实的自监控成本，不应与其他插件的业务面板直接等同。
6. **只在 dev/debug 验收**：Vite HMR、索引和其他应用会抬高系统 CPU/磁盘；release/LTO 和干净机器需要重测。
7. **Windows 私有内存补丁**：`PrivateUsage` / `WorkingSetSize` 只在 Windows 生效，其他平台回退到 `sysinfo`。
8. **插件没有独立进程**：当前隔离是 iframe + 宿主窄 RPC，不是 sidecar，因此拿不到真正的单插件进程 CPU/IO。
9. **样本保留 90 天**：命令/面板样本写入文溯用户库，不随笔记库同步；系统资源快照只在内存中，重启清空。

## 上游调研

2026-12-08 调研后采用 [GuillaumeGomez/sysinfo](https://github.com/GuillaumeGomez/sysinfo)（Rust，MIT）直接嵌入文溯 Rust 核心，Windows 再用 `GetProcessMemoryInfo` 的 `PrivateUsage` 补齐私有内存。

| 项目 | 结论 |
| --- | --- |
| `sysinfo` | 采用；直接拿进程树、CPU、内存、磁盘 IO |
| `systeminformation` | 不采用；需要 Node sidecar，sidecar 自身进入测量口径 |
| `tauri-plugin-system-info` | 不采用；只是 sysinfo 封装，增加 IPC 不增加能力 |
| `winproc-tui` | 不采用；独立 TUI，不是可嵌入库 |
| Prometheus / Grafana / OpenTelemetry | 不采用；面向服务端多实例聚合，桌面单机过重 |

完整对比和文溯宿主实现见 `D:\Develop\yebian\docs\RESOURCE_MONITOR.md`。

## 开发

```powershell
npm run dev
# 夹具预览：http://127.0.0.1:3934/?fixture=1&mode=light
npm run typecheck
npm run build
npm run verify
```

`npm run verify` 会启动静态站和无头 Edge，依次检查总览、应用占用、采样记录三视图：6 个 KPI 卡、插件排名行、选中插件面板行、3 张 `.rp-chart` 曲线、进程角色行、原始样本行、1480/600 无横向溢出、基准按钮和两步清空；输出 `shots/light.png`、`dark.png`、`narrow.png`、`app.png`、`records.png`。

### 首屏加载

首屏只等 `snapshot` / `metricsSummary` / `panelSummary` / `plugins` 四个 RPC；命令与面板原始样本（最多 200 + 100 行）在首帧之后由 `requestIdleCallback` 拉取，或用户切到「记录」时立刻拉取。首帧只等一个 `requestAnimationFrame` 就向宿主报 `pane:painted`，宿主骨架用 160ms 淡出而不是硬切。首次 `snapshot` 走宿主短缓存（`force: false`），后续 2s 轮询再刷新。

插件暴露 `window.__rpTrace()` 记录启动时间线（模块、主题、首帧、各 RPC 用时）。在文溯 dev 实例（`npm run dev:quiet`）上可以量化：

```powershell
cd D:\Develop\yebian
node tools/measure-first-paint.mjs          # 路由切入的暖启动
node tools/measure-first-paint.mjs --cold   # 整页重载的冷启动
```

## 安装目标

`npm run install:local` 默认写入文溯的应用数据插件目录；也可以显式指定目标：

```powershell
npm run build
node tools/install-local.mjs --target "D:\some\plugins\resourcepane.workbench"
```

安装脚本只替换名为 `resourcepane.workbench` 的目标目录，不改写文溯的 `state.json`。启用和授权仍由用户在 `/plugins` 完成。

## 仓库与发布

这是一个独立插件仓库，不放进文溯主仓库。一个插件一个仓库，版本、权限、License 和发布节奏都独立。

| 项 | 约定 |
| --- | --- |
| 仓库名 | `resourcepane` |
| 默认分支 | `main` |
| 版本源 | `package.json` 与 `plugin/plugin.json` 必须同为 `x.y.z` |
| 发布标签 | `v<version>`，例如 `v0.3.0` |
| 发布产物 | `resourcepane.workbench-<version>.zip` + `.sha256` |
| CI | PR/push 跑 `npm run verify`；tag 跑 `.github/workflows/release.yml` |

```powershell
npm run package
```

`package` 会检查版本、清单、权限、面板和资源路径，生成：

```text
dist/
  resourcepane.workbench/                  # 可直接拷进插件目录
  resourcepane.workbench-0.3.0.zip        # 发布包，顶层目录同上
  resourcepane.workbench-0.3.0.zip.sha256
  registry.json                           # 宿主更新检查元数据
```

发布流程见 [`docs/RELEASING.md`](docs/RELEASING.md)。GitHub Actions 在 release 时会把实际仓库地址注入 `plugin.json` 的 `repository` 字段；本地开发想显示仓库链接时，手动填 HTTPS 地址即可。

文溯目前没有远程市场，也不能从 URL 直接安装；Release ZIP 仍是分发方式。插件清单声明稳定 registry 地址，打包脚本生成 `registry.json`，插件页「检查更新」读取它并显示版本差，不会自动下载或安装。

## License

MIT
