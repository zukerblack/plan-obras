// Mede travamentos no painel Construído: expandir grupo, marcar status, clicar no conjunto (seleciona + zoom).
// Uso: node tests/e2e/perf-built.mjs <arquivo.ifc> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9345 })
const P = 'window.__po.useProjects.getState()'
const V = 'window.__po.useViewer.getState()'
const results = {}
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files[0]?.versions.at(-1).status === 'ready'`, { timeout: 300000, interval: 1000 })
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 1`, { timeout: 120000 })
  await app.sleep(2000)
  // coleta de tarefas longas (travamentos da interface)
  await app.eval(`window.__long = []; new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long.push(e.duration) }).observe({ type: 'longtask', buffered: false })`)
  const measure = async (name, js, settle = 1500) => {
    await app.eval(`window.__long = []; window.__gaps = []; let last = performance.now(); window.__raf = true; const tick = (t) => { window.__gaps.push(t - last); last = t; if (window.__raf) requestAnimationFrame(tick) }; requestAnimationFrame(tick)`)
    const t0 = Date.now()
    await app.eval(js)
    await app.sleep(settle)
    const long = await app.eval(`return window.__long`)
    const gaps = await app.eval(`window.__raf = false; return window.__gaps`)
    const fps = Math.round(1000 / (gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length)))
    const max = long.length ? Math.max(...long) : 0
    results[name] = { maiorTravamentoMs: Math.round(max), totalTravadoMs: Math.round(long.reduce((a, b) => a + b, 0)), tarefasLongas: long.length, quadroMaisLentoMs: Math.round(Math.max(0, ...gaps)), fpsMedio: fps }
    console.log(name.padEnd(40), JSON.stringify(results[name]))
  }
  await measure('abrir painel Construído', `document.querySelector('nav [aria-label="Construído"]').click()`)
  await measure('colorir por status', `${V}.setColorMode({ kind: 'status' })`)
  await measure('expandir um grupo', `document.querySelector('[data-testid=assembly-list] button[aria-label=Expandir]').click()`)
  await measure('marcar 1 conjunto (bolinha)', `document.querySelector('[data-testid=assembly-list] .pl-6 button[aria-label="Marcar como Construído"]').click()`)
  await measure('clicar no conjunto (seleciona + zoom)', `document.querySelector('[data-testid=assembly-list] .pl-6 button.flex-1').click()`, 2500)
  await measure('marcar grupo inteiro (bolinha)', `document.querySelector('[data-testid=assembly-list] > div button[aria-label="Marcar como Em execução"]').click()`)
  await measure('filtrar não iniciados', `const s = document.querySelector('aside select[aria-label="Filtrar por status"]'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'nao-iniciado'); s.dispatchEvent(new Event('change', { bubbles: true }))`)
  await measure('expandir outro grupo', `[...document.querySelectorAll('[data-testid=assembly-list] button[aria-label=Expandir]')][2]?.click()`)
  await measure('abrir Propriedades com conjunto', `document.querySelector('nav [aria-label="Propriedades"]').click()`)
  console.log('erros', JSON.stringify(app.consoleErrors.slice(0, 3)))
} catch (e) {
  console.log('ERRO', e.message)
} finally {
  await app.close()
  process.exit(0)
}
