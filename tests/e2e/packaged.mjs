// Teste do app EMPACOTADO (release/win-unpacked): conversão no worker + 3D.
// Uso: node tests/e2e/packaged.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { spawn, execSync } from 'node:child_process'
import { join } from 'node:path'
import { rmSync, mkdirSync, writeFileSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
mkdirSync(join(tmp, 'data'), { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const exe = join(process.cwd(), 'release', 'win-unpacked', 'Plan Obras.exe')
const proc = spawn(exe, ['--remote-debugging-port=9338'], {
  env: { ...process.env, PLANOBRAS_DATA_DIR: join(tmp, 'data'), PLANOBRAS_USER_DATA: join(tmp, 'ud') },
  stdio: 'ignore'
})
let ws
for (let i = 0; i < 80 && !ws; i++) {
  await sleep(300)
  try {
    const l = await (await fetch('http://127.0.0.1:9338/json')).json()
    const u = l.find((t) => t.type === 'page')?.webSocketDebuggerUrl
    if (u) ws = new WebSocket(u)
  } catch {}
}
await new Promise((r) => (ws.onopen = r))
let id = 0
const pend = new Map()
ws.onmessage = (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pend.has(m.id)) (pend.get(m.id)(m), pend.delete(m.id))
}
const send = (method, params = {}) => new Promise((r) => (pend.set(++id, r), ws.send(JSON.stringify({ id, method, params }))))
const ev = async (expr) => (await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true })).result?.result?.value
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
let ok = false
try {
  for (let i = 0; i < 40 && !(await ev(`return !!window.__po?.useProjects.getState().loaded`)); i++) await sleep(300)
  const pid = await ev(`return window.__po.useProjects.getState().projects[0].id`)
  const t0 = Date.now()
  await ev(`await window.__po.useProjects.getState().importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  let v
  for (let i = 0; i < 600; i++) {
    v = await ev(`const f = window.__po.useProjects.getState().files[0]; return f && f.versions.at(-1)`)
    if (v?.status === 'ready' || v?.status === 'error') break
    await sleep(1000)
  }
  log('status', v?.status, v?.error ?? '', 'em', (Date.now() - t0) / 1000, 's · elementos', v?.elements)
  if (v?.status === 'ready') {
    await ev(`location.hash = '#/projetos/${pid}/visualizador'`)
    let n = 0
    for (let i = 0; i < 120 && n < 1; i++) {
      await sleep(500)
      n = await ev(`return window.__po.useViewer.getState().models.size`)
    }
    await sleep(3000)
    const shot = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(outDir, 'pkg-viewer.png'), Buffer.from(shot.result.data, 'base64'))
    log('modelos no 3D:', n)
    ok = n === 1
  }
} finally {
  try {
    execSync(`taskkill /PID ${proc.pid} /T /F`, { stdio: 'ignore' })
  } catch {}
  log(ok ? 'APP EMPACOTADO OK' : 'APP EMPACOTADO FALHOU')
  process.exit(ok ? 0 : 1)
}
