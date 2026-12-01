// Teste E2E: projeto -> upload IFC -> conversão -> visualizador 3D
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
rmSync(join(tmp, 'data'), { recursive: true, force: true })
rmSync(join(tmp, 'ud'), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud') })
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
try {
  await app.waitFor(`window.__po && window.__po.useProjects.getState().loaded`, { label: 'app carregado' })
  log('app carregado')
  const pid = await app.eval(`const s = window.__po.useProjects.getState(); return s.projects[0].id`)
  log('projeto seed', pid)
  const t0 = Date.now()
  await app.eval(`await window.__po.useProjects.getState().importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`(() => { const f = window.__po.useProjects.getState().files[0]; const v = f && f.versions[f.versions.length-1]; if (v && v.status === 'error') throw new Error(v.error); return v && v.status === 'ready' })()`, { timeout: 600000, interval: 1000, label: 'conversão' })
  const ver = await app.eval(`const f = window.__po.useProjects.getState().files[0]; return f.versions[0]`)
  log('convertido em', (Date.now() - t0) / 1000, 's', JSON.stringify(ver))
  await app.eval(`location.hash = '#/projetos/${pid}'`)
  await app.sleep(800)
  await app.shot(join(outDir, 'p1-projeto.png'))
  log('print do projeto ok')
  const t1 = Date.now()
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`(() => { const s = window.__po.useViewer.getState(); const err = s.loading.find(l => l.error); if (err) throw new Error(err.error); return s.models.size === 1 })()`, { timeout: 300000, label: 'modelo carregado' })
  log('modelo carregado no 3D em', (Date.now() - t1) / 1000, 's; elementos:', await app.eval(`return window.__po.useViewer.getState().refs.length`))
  await app.sleep(2500)
  await app.shot(join(outDir, 'p1-viewer.png'))
  const loadingErr = await app.eval(`return JSON.stringify(window.__po.useViewer.getState().loading)`)
  log('loading', loadingErr)
  log('erros console:', JSON.stringify(app.consoleErrors.slice(0, 10)))
} catch (e) {
  log('FALHA', e.message)
  await app.shot(join(outDir, 'p1-falha.png')).catch(() => {})
  log('erros console:', JSON.stringify(app.consoleErrors.slice(0, 10)))
  log('logs main:', app.logs.join('').slice(-3000))
} finally {
  await app.close()
  process.exit(0)
}
