// Teste E2E de carga: IFC grande (100 MB+), tempo de conversão, carregamento e FPS
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
rmSync(join(tmp, 'data'), { recursive: true, force: true })
rmSync(join(tmp, 'ud'), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9335 })
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
try {
  await app.waitFor(`window.__po && window.__po.useProjects.getState().loaded`)
  const pid = await app.eval(`return window.__po.useProjects.getState().projects[0].id`)
  const t0 = Date.now()
  await app.eval(`await window.__po.useProjects.getState().importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  let last = ''
  await app.waitFor(`(() => { const f = window.__po.useProjects.getState().files[0]; const v = f && f.versions[f.versions.length-1]; if (v && v.status === 'error') throw new Error(v.error); return v && v.status === 'ready' })()`, { timeout: 900000, interval: 2000, label: 'conversão' })
  const ver = await app.eval(`const f = window.__po.useProjects.getState().files[0]; return f.versions[0]`)
  log('convertido em', (Date.now() - t0) / 1000, 's · elementos', ver.elements, '· schema', ver.schema, '·', ver.meta?.application)
  const t1 = Date.now()
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`(() => { const s = window.__po.useViewer.getState(); const err = s.loading.find(l => l.error); if (err) throw new Error(err.error); return s.models.size === 1 })()`, { timeout: 300000, label: 'modelo carregado' })
  log('aberto no 3D em', (Date.now() - t1) / 1000, 's')
  await app.sleep(4000)
  await app.shot(join(outDir, 'big-viewer.png'))
  const fps = await app.eval(`return window.__po.useViewer.getState().engine.measureFps(3000)`)
  log('FPS renderização contínua:', Math.round(fps))
  // órbita arrastando o mouse no centro do viewport
  const t2 = Date.now()
  await app.drag(700, 450, 1000, 380, 40)
  log('órbita de 40 passos em', Date.now() - t2, 'ms')
  await app.sleep(1500)
  await app.shot(join(outDir, 'big-orbit.png'))
  const mem = await app.eval(`return Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1e6)`)
  log('heap JS da interface (MB):', mem)
  log('erros console:', JSON.stringify(app.consoleErrors.slice(0, 10)))
} catch (e) {
  log('FALHA', e.message)
  await app.shot(join(outDir, 'big-falha.png')).catch(() => {})
  log('erros console:', JSON.stringify(app.consoleErrors.slice(0, 10)))
  log(app.logs.join('').slice(-2000))
} finally {
  await app.close()
  process.exit(0)
}
