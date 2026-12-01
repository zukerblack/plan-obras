// Print parado e de perto, para conferir o antisserrilhado dos contornos.
// Uso: node tests/e2e/aa.mjs <arquivo.ifc> <pasta-prints> <pasta-temp> [nome]
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp, name = 'aa'] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9342 })
const P = 'window.__po.useProjects.getState()'
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files[0]?.versions.at(-1).status === 'ready'`, { timeout: 300000, interval: 1000 })
  if (process.env.DARK) await app.eval(`window.__po.useTheme.getState().setMode('dark')`)
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`window.__po.useViewer.getState().models.size === 1`, { timeout: 120000 })
  await app.sleep(2500)
  const r = await app.eval(`const b = document.getElementById('viewport').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }`)
  for (let i = 0; i < Number(process.env.STEPS ?? 6); i++) {
    await app.wheel(r.x, r.y, -300)
    await app.sleep(60)
  }
  await app.sleep(2500)
  await app.shot(join(outDir, `${name}.png`))
} catch (e) {
  console.log('ERRO', e.message)
} finally {
  await app.close()
  process.exit(0)
}
