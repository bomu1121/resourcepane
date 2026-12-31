import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

const root = path.resolve(import.meta.dirname, '..')
const site = path.join(root, 'site')
const shots = path.join(root, 'shots')
const port = 3935
const debugPort = 9333
const viewport = { width: 1480, height: 940 }

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForHttp(url, timeout = 20_000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    try {
      const response = await fetch(url)
      if (response.ok) return response
    } catch {
      // The server is still starting.
    }
    await delay(120)
  }
  throw new Error(`Timed out waiting for ${url}`)
}

function edgePath() {
  const candidates = [
    process.env.EDGE_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean)
  const found = candidates.find((candidate) => fs.existsSync(candidate))
  if (!found) throw new Error('Edge/Chrome not found; set EDGE_PATH.')
  return found
}

function startServer() {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url || '/', `http://127.0.0.1:${port}`)
    const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)
    const file = path.normalize(path.join(site, relative))
    if (!file.startsWith(site)) {
      response.writeHead(403).end('forbidden')
      return
    }
    fs.readFile(file, (error, data) => {
      if (error) {
        response.writeHead(404).end('not found')
        return
      }
      response.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' })
      response.end(data)
    })
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve(server))
  })
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url)
    const pending = new Map()
    let sequence = 0
    socket.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          const id = ++sequence
          return new Promise((res, rej) => {
            const timer = setTimeout(() => {
              pending.delete(id)
              rej(new Error(`CDP timeout: ${method}`))
            }, 20_000)
            pending.set(id, { res, rej, timer })
            socket.send(JSON.stringify({ id, method, params }))
          })
        },
        close() {
          socket.close()
        },
      })
    })
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data))
      if (!message.id) return
      const entry = pending.get(message.id)
      if (!entry) return
      pending.delete(message.id)
      clearTimeout(entry.timer)
      if (message.error) entry.rej(new Error(message.error.message))
      else entry.res(message.result)
    })
    socket.addEventListener('error', () => reject(new Error('CDP socket failed')))
  })
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: false,
  })
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'evaluate failed')
  }
  return result.result.value
}

async function screenshot(cdp, name) {
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  fs.writeFileSync(path.join(shots, name), Buffer.from(shot.data, 'base64'))
}

function assert(condition, message, details) {
  if (condition) return
  const suffix = details === undefined ? '' : `\n${JSON.stringify(details, null, 2)}`
  throw new Error(`${message}${suffix}`)
}

const server = await startServer()
fs.mkdirSync(shots, { recursive: true })
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'resourcepane-verify-'))
const edge = spawn(
  edgePath(),
  [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    `--window-size=${viewport.width},${viewport.height}`,
    'about:blank',
  ],
  { windowsHide: true, stdio: 'ignore' },
)

let cdp
try {
  await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`)
  const tabs = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
  const tab = tabs.find((entry) => entry.type === 'page')
  assert(tab, 'No page target from Edge')
  cdp = await connect(tab.webSocketDebuggerUrl)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/?fixture=1&mode=light` })
  await delay(1_300)

  const state = await evaluate(
    cdp,
    `(() => ({
      title: document.querySelector('h1')?.textContent || '',
      cards: document.querySelectorAll('[data-testid="resource-card"]').length,
      commandRows: document.querySelectorAll('[data-testid="command-row"]').length,
      panelRows: document.querySelectorAll('[data-testid="panel-row"]').length,
      activeTab: document.querySelector('.rb-nav-row.is-active')?.textContent || '',
      sidebarWidth: Math.round(document.querySelector('.rb-sidebar')?.getBoundingClientRect().width || 0),
      navIcons: document.querySelectorAll('.rb-nav-row > svg').length,
      toolbarHeight: Math.round(document.querySelector('.rb-toolbar')?.getBoundingClientRect().height || 0),
      toolbarSegments: document.querySelectorAll('.rb-toolbar .wf-seg').length,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      fixture: document.body.innerText.includes('夹具预览'),
      baseline: document.body.innerText.includes('空 Worker 基线'),
      pluginName: document.body.innerText.includes('江山时序'),
    }))()`,
  )
  assert(state.title === '总览', 'Overview should title the commandbar', state)
  assert(state.activeTab.includes('总览'), 'Overview should be the default tab', state)
  assert(state.sidebarWidth === 232, 'Resource navigation should use the 232px sidebar', state)
  assert(state.navIcons === 3, 'Every sidebar destination should carry an icon', state)
  assert(state.toolbarHeight === 36, 'Resource toolbar should use the 36px baseline', state)
  assert(state.toolbarSegments === 0, 'Top-level destinations should not remain in the toolbar', state)
  assert(state.commandRows >= 2, 'Expected plugin rows', state)
  assert(state.panelRows >= 1, 'Expected selected plugin panel rows', state)
  assert(state.fixture, 'Fixture banner is missing', state)
  assert(state.baseline || state.commandRows > 0, 'Baseline or command rows missing', state)
  assert(state.pluginName, 'Plugin display name is missing', state)
  assert(state.overflow <= 1, 'Page overflows horizontally', state)

  await screenshot(cdp, 'light.png')
  await evaluate(cdp, `document.documentElement.dataset.mode = 'dark'`)
  await delay(250)
  await screenshot(cdp, 'dark.png')

  await evaluate(cdp, `document.documentElement.dataset.mode = 'light'`)

  await evaluate(cdp, `document.querySelector('[data-testid="tab-app"]').click()`)
  await delay(200)
  const appState = await evaluate(
    cdp,
    `(() => ({
      title: document.querySelector('h1')?.textContent || '',
      cards: document.querySelectorAll('[data-testid="resource-card"]').length,
      charts: document.querySelectorAll('.rp-chart').length,
      roles: document.querySelectorAll('.rb-role-row').length,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }))()`,
  )
  assert(appState.title === '应用', 'App view should update the commandbar title', appState)
  assert(appState.cards === 6, 'Expected six application metrics', appState)
  assert(appState.charts === 3, 'Expected three history charts', appState)
  assert(appState.roles >= 2, 'Expected process roles in the app view', appState)
  assert(appState.overflow <= 1, 'Application view overflows horizontally', appState)
  await screenshot(cdp, 'app.png')

  await evaluate(cdp, `document.querySelector('[data-testid="tab-records"]').click()`)
  await delay(200)
  const recordsState = await evaluate(
    cdp,
    `(() => ({
      title: document.querySelector('h1')?.textContent || '',
      rows: document.querySelectorAll('.rp-record-table tbody tr').length,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }))()`,
  )
  assert(recordsState.title === '记录', 'Records view should update the commandbar title', recordsState)
  assert(recordsState.rows >= 2, 'Expected command samples in records', recordsState)
  assert(recordsState.overflow <= 1, 'Records view overflows horizontally', recordsState)
  await screenshot(cdp, 'records.png')

  await evaluate(cdp, `document.querySelector('[data-testid="tab-plugins"]').click()`)
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 600,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await delay(300)
  const narrow = await evaluate(
    cdp,
    `(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      pluginRows: document.querySelectorAll('[data-testid="command-row"]').length,
      columns: getComputedStyle(document.querySelector('.rp-plugin-layout')).gridTemplateColumns.split(' ').length,
    }))()`,
  )
  assert(narrow.overflow <= 1, 'Narrow layout overflows horizontally', narrow)
  assert(narrow.pluginRows >= 2, 'Narrow layout lost plugin rows', narrow)
  assert(narrow.columns === 1, 'Narrow plugin layout should stack', narrow)
  await screenshot(cdp, 'narrow.png')

  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await delay(200)
  await evaluate(cdp, `document.querySelector('[data-testid="benchmark"]').click()`)
  await delay(900)
  const benchmark = await evaluate(
    cdp,
    `(() => ({
      notice: document.body.innerText.includes('基准完成'),
      error: document.querySelector('.rp-error')?.textContent || '',
    }))()`,
  )
  assert(benchmark.notice, 'Benchmark did not complete', benchmark)
  assert(!benchmark.error, 'Benchmark surfaced an error', benchmark)

  await evaluate(cdp, `document.querySelector('.rp-more').open = true; document.querySelector('[data-testid="clear"]').click()`)
  await delay(150)
  const confirm = await evaluate(cdp, `document.querySelector('[data-testid="clear"]').textContent`)
  assert(String(confirm).includes('确认清空'), 'Clear did not enter confirmation state', { confirm })
  await evaluate(cdp, `document.querySelector('.rp-more').open = true; document.querySelector('[data-testid="clear"]').click()`)
  await delay(300)
  const cleared = await evaluate(
    cdp,
    `(() => ({
      rows: document.querySelectorAll('[data-testid="command-row"]').length,
      emptyText: document.body.innerText.includes('还没有插件样本'),
      error: document.querySelector('.rp-error')?.textContent || '',
    }))()`,
  )
  assert(cleared.rows === 0, 'Clear did not empty the plugin list', cleared)
  assert(cleared.emptyText, 'Clear did not show the empty state', cleared)
  assert(!cleared.error, 'Clear surfaced an error', cleared)

  console.log(`ResourcePane verify OK · plugins=${state.commandRows} · panels=${state.panelRows} · appCards=${appState.cards}`)
  console.log(`Shots: ${path.join(shots, 'light.png')} / dark.png / narrow.png`)
} finally {
  try {
    cdp?.close()
  } catch {
    // The socket may already be closed.
  }
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
  } else {
    edge.kill()
  }
  server.close()
  await delay(350)
  try {
    fs.rmSync(profile, { recursive: true, force: true })
  } catch {
    // Edge may still be releasing the profile; the temp directory is safe to leave.
  }
}
