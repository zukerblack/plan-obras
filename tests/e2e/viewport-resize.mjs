// A área 3D deve acompanhar o tamanho do espaço: fechar/abrir o painel de Vistas e o painel lateral.
// Uso: node tests/e2e/viewport-resize.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9350 })
const P = 'window.__po.useProjects.getState()'
const V = 'window.__po.useViewer.getState()'
const results = []
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'OK  ' : 'FALHA', name, extra))
// tamanho da área (div #viewport) x tamanho do canvas e da câmera
const sizes = () =>
  app.eval(`const vp = document.getElementById('viewport').getBoundingClientRect(); const c = document.querySelector('#viewport canvas'); const cr = c.getBoundingClientRect();
    return { area: [Math.round(vp.width), Math.round(vp.height)], canvas: [Math.round(cr.width), Math.round(cr.height)], aspect: +${V}.engine.world.camera.three.aspect?.toFixed(3), areaAspect: +(vp.width / vp.height).toFixed(3) }`)
const fits = (s) => Math.abs(s.area[0] - s.canvas[0]) <= 2 && Math.abs(s.area[1] - s.canvas[1]) <= 2 && Math.abs(s.aspect - s.areaAspect) < 0.01
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files[0]?.versions.at(-1).status === 'ready'`, { timeout: 300000, interval: 1000 })
  await app.eval(`localStorage.clear()`)
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 1`, { timeout: 120000 })
  await app.sleep(2000)
  const vistasAberto = await app.eval(`return !!document.querySelector('button[title="Mostrar painel de vistas"]')`)
  check('painel de Vistas começa FECHADO (mais tela para o modelo)', vistasAberto, '')
  const s0 = await sizes()
  check('imagem 3D ocupa a área toda ao abrir', fits(s0), JSON.stringify(s0))
  // abre o painel de vistas
  await app.eval(`document.querySelector('button[title="Mostrar painel de vistas"]').click()`)
  await app.sleep(600)
  const s1 = await sizes()
  check('abrindo Vistas, a imagem acompanha', fits(s1), JSON.stringify(s1))
  // fecha de novo
  await app.eval(`[...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Fechar painel' && !b.closest('aside'))?.click()`)
  await app.sleep(600)
  const s2 = await sizes()
  check('fechando Vistas, a imagem cresce junto (sem faixa vazia)', fits(s2) && s2.area[1] > s1.area[1], JSON.stringify(s2))
  await app.shot(join(outDir, 'resize-fechado.png'))
  // fecha o painel lateral
  await app.eval(`document.querySelector('aside button[aria-label="Fechar"]')?.click()`)
  await app.sleep(600)
  const s3 = await sizes()
  check('fechando o painel lateral, a imagem cresce junto', fits(s3), JSON.stringify(s3))
  // lembra a escolha: reabre o visualizador
  await app.eval(`document.querySelector('button[title="Mostrar painel de vistas"]').click()`)
  await app.sleep(300)
  await app.eval(`location.hash = '#/projetos/${pid}'`)
  await app.sleep(800)
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 1`, { timeout: 120000 })
  await app.sleep(1000)
  check('lembra que você deixou o painel de Vistas aberto', await app.eval(`return !document.querySelector('button[title="Mostrar painel de vistas"]')`))
  console.log('erros', JSON.stringify(app.consoleErrors.slice(0, 5)))
  if (app.consoleErrors.length) results.push(false)
} catch (e) {
  console.log('ERRO', e.message)
  results.push(false)
} finally {
  console.log(`${results.filter(Boolean).length}/${results.length} ok`)
  await app.close()
  process.exit(results.every(Boolean) ? 0 : 1)
}
