// Driver mínimo de testes E2E: abre o app Electron real com depuração remota (CDP)
// e permite avaliar JS na interface, esperar condições e tirar prints.
import { spawn, execSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function launch({ appDir, dataDir, userData, port = 9333, env = {} }) {
  mkdirSync(dataDir, { recursive: true })
  mkdirSync(userData, { recursive: true })
  const exe = join(appDir, 'node_modules', 'electron', 'dist', 'electron.exe')
  const proc = spawn(exe, [appDir, `--remote-debugging-port=${port}`], {
    env: { ...process.env, PLANOBRAS_DATA_DIR: dataDir, PLANOBRAS_USER_DATA: userData, ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  const logs = []
  proc.stdout.on('data', (d) => logs.push(String(d)))
  proc.stderr.on('data', (d) => logs.push(String(d)))
  let wsUrl
  for (let i = 0; i < 100 && !wsUrl; i++) {
    await sleep(300)
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
      wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl
    } catch {}
  }
  if (!wsUrl) throw new Error('App não abriu a porta de depuração.\n' + logs.join(''))
  const ws = new WebSocket(wsUrl)
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)))
  let id = 0
  const pending = new Map()
  const consoleErrors = []
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    } else if (msg.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text)
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '))
    }
  }
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const mid = ++id
      pending.set(mid, resolve)
      ws.send(JSON.stringify({ id: mid, method, params }))
    })
  await send('Runtime.enable')
  await send('Page.enable')

  const api = {
    proc,
    logs,
    consoleErrors,
    async eval(expr, timeoutMs = 600000) {
      const res = await Promise.race([
        send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true }),
        sleep(timeoutMs).then(() => ({ timeout: true }))
      ])
      if (res.timeout) throw new Error('timeout avaliando: ' + expr.slice(0, 120))
      if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description ?? res.result.exceptionDetails.text)
      return res.result?.result?.value
    },
    async waitFor(expr, { timeout = 120000, interval = 500, label = expr } = {}) {
      const start = Date.now()
      for (;;) {
        let v
        try {
          v = await api.eval(`return (${expr})`, 15000)
        } catch (e) {
          if (!String(e.message).startsWith('timeout')) throw e
        }
        if (v) return v
        if (Date.now() - start > timeout) throw new Error('Tempo esgotado esperando: ' + label)
        await sleep(interval)
      }
    },
    async shot(file) {
      const r = await send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(file, Buffer.from(r.result.data, 'base64'))
    },
    async mouse(type, x, y, button = 'left', clickCount = 1, modifiers = 0) {
      await send('Input.dispatchMouseEvent', { type, x, y, button, clickCount, modifiers })
    },
    async click(x, y, opts = {}) {
      await api.mouse('mouseMoved', x, y)
      await api.mouse('mousePressed', x, y, opts.button ?? 'left', 1, opts.modifiers ?? 0)
      await api.mouse('mouseReleased', x, y, opts.button ?? 'left', 1, opts.modifiers ?? 0)
    },
    async drag(x0, y0, x1, y1, steps = 12, button = 'left') {
      await api.mouse('mouseMoved', x0, y0)
      await api.mouse('mousePressed', x0, y0, button)
      for (let i = 1; i <= steps; i++) {
        await api.mouse('mouseMoved', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, button)
        await sleep(16)
      }
      await api.mouse('mouseReleased', x1, y1, button)
    },
    async wheel(x, y, deltaY) {
      await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY })
    },
    async key(key, code = key) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code })
    },
    async close() {
      try {
        ws.close()
      } catch {}
      try {
        execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: 'ignore' })
      } catch {}
      proc.stdout.destroy()
      proc.stderr.destroy()
      await sleep(500)
    },
    sleep
  }
  return api
}
