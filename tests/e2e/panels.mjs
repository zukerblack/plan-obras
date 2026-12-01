// Tira prints de cada painel do visualizador (revisão visual).
// Uso: node tests/e2e/panels.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9339 })
const P = 'window.__po.useProjects.getState()'
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, ${P}.folders[1].id, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files[0]?.versions.at(-1).status === 'ready'`, { timeout: 300000, interval: 1000 })
  await app.eval(`location.hash = '#/projetos/${pid}'`)
  await app.sleep(900)
  await app.shot(join(outDir, 'pn-projeto.png'))
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`window.__po.useViewer.getState().models.size === 1`, { timeout: 120000 })
  await app.sleep(2000)
  const open = async (label, file, extra = '') => {
    await app.eval(`document.querySelector('nav [aria-label="${label}"]').click(); ${extra}`)
    await app.sleep(900)
    await app.shot(join(outDir, file))
  }
  await open('Árvore de objetos', 'pn-arvore.png')
  await open('Filtros por parâmetro', 'pn-filtros.png')
  await open('Cortes', 'pn-cortes.png', `await new Promise(r => setTimeout(r, 300)); [...document.querySelectorAll('aside button')].find(b => b.textContent.includes('Criar caixa'))?.click()`)
  await app.eval(`[...document.querySelectorAll('aside input[type=range]')].forEach((el, i) => { if (i === 4) { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, (Number(el.min) + Number(el.max)) / 2); el.dispatchEvent(new Event('input', { bubbles: true })) } })`)
  await app.sleep(1200)
  await app.shot(join(outDir, 'pn-caixa.png'))
  await app.eval(`window.__po.useViewer.getState().engine.clearPlanes()`)
  await open('Construído', 'pn-construido.png')
  await open('Medições e marcações', 'pn-medicoes.png')
  await open('Configurações do visualizador', 'pn-config.png')
  console.log('erros', JSON.stringify(app.consoleErrors.slice(0, 5)))
} catch (e) {
  console.log('ERRO', e.message)
} finally {
  await app.close()
  process.exit(0)
}
