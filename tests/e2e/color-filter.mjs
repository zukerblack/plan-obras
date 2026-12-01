// Filtro de cor por parâmetro (grupo + parâmetro), troca de cor na legenda, salvar com nome e reaplicar.
// Uso: node tests/e2e/color-filter.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9355 })
const P = 'window.__po.useProjects.getState()'
const V = 'window.__po.useViewer.getState()'
const results = []
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'OK  ' : 'FALHA', name, extra))
const setSelect = (sel, value) =>
  app.eval(`const s = ${sel}; const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true }))`)
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files[0]?.versions.at(-1).status === 'ready'`, { timeout: 300000, interval: 1000 })
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 1`, { timeout: 120000 })
  await app.sleep(1500)
  await app.eval(`document.querySelector('nav [aria-label="Filtros por parâmetro"]').click()`)
  await app.sleep(600)

  // grupo -> parâmetro
  await setSelect(`document.querySelector('select[aria-label="Grupo de parâmetros"]')`, 'Tekla Common')
  await app.sleep(200)
  const opts = await app.eval(`return [...document.querySelector('select[aria-label="Parâmetro"]').options].map(o => o.value)`)
  check('ao escolher o grupo, lista só os parâmetros dele', opts.length > 2 && opts.every((o) => o.startsWith('Tekla Common.')), `${opts.length} parâmetros`)
  await setSelect(`document.querySelector('select[aria-label="Parâmetro"]')`, 'Tekla Common.Assembly mark')
  await app.sleep(200)
  await app.eval(`window.__long = []; new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long.push(e.duration) }).observe({ type: 'longtask' })`)
  await app.eval(`[...document.querySelectorAll('[data-testid=color-filters] button')].find(b => b.textContent.trim() === 'Colorir').click()`)
  await app.sleep(1500)
  const legend = await app.eval(`return ${V}.legend`)
  const distinct = await app.eval(`return new Set(${V}.refs.map(r => r.el.p['Tekla Common']?.['Assembly mark']).filter(Boolean)).size`)
  const uniqueColors = new Set(legend.items.map((i) => i.color)).size
  check('cada conjunto (Assembly mark) com uma cor própria', legend.items.length === distinct && uniqueColors === distinct, `${legend.items.length} valores, ${uniqueColors} cores`)
  const longs = await app.eval(`return window.__long`)
  check('colorir 481 valores sem travar a tela (< 0,5 s)', Math.max(0, ...longs) < 500, `maior travamento ${Math.round(Math.max(0, ...longs))} ms`)
  await app.shot(join(outDir, 'cf-colorido.png'))

  // trocar a cor de um valor pela legenda
  const label = legend.items[0].label
  await app.eval(`const i = document.querySelector('[data-testid=legend] input[aria-label="Cor de ${label}"]');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '#123456'); i.dispatchEvent(new Event('input', { bubbles: true }))`)
  const t0 = Date.now()
  try {
    await app.waitFor(`${V}.legend?.items.find(i => i.label === ${JSON.stringify(label)})?.color === '#123456'`, { timeout: 3000, interval: 50 })
  } catch {}
  const ms = Date.now() - t0
  const after = await app.eval(`return { colors: ${V}.colorMode.colors, item: ${V}.legend.items.find(i => i.label === ${JSON.stringify(label)}).color }`)
  console.log('     cor aplicada em', ms, 'ms')
  check('trocar a cor na legenda aplica no modelo e na legenda', after.colors?.[label] === '#123456' && after.item === '#123456', JSON.stringify(after))

  // salvar com nome
  await app.eval(`const i = document.querySelector('input[aria-label="Nome do filtro de cor"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Por conjunto'); i.dispatchEvent(new Event('input', { bubbles: true }))`)
  await app.sleep(100)
  await app.eval(`[...document.querySelectorAll('[data-testid=color-filters] button')].find(b => b.textContent.trim() === 'Salvar').click()`)
  await app.sleep(500)
  const savedDb = await app.eval(`return (await window.api.data.loadAll()).filters.find(f => f.name === 'Por conjunto')`)
  check('filtro de cor salvo com o nome, o parâmetro e a cor trocada', savedDb?.kind === 'color' && savedDb.color?.field === 'Tekla Common.Assembly mark' && savedDb.color?.colors?.[label] === '#123456', JSON.stringify(savedDb?.color))
  const inSavedFilters = await app.eval(`return [...document.querySelectorAll('aside section')].find(s => s.textContent.startsWith('Filtros salvos'))?.textContent.includes('Por conjunto')`)
  check('não aparece misturado nos filtros de elementos', !inSavedFilters)

  // tira as cores e reaplica pelo menu "Colorir" da barra de cima
  await app.eval(`${V}.setColorMode({ kind: 'none' })`)
  await app.sleep(300)
  await app.eval(`document.querySelector('button[title="Colorir: opções"]').click()`)
  await app.sleep(300)
  const menu = await app.eval(`return [...document.querySelectorAll('[role=menuitem]')].map(b => b.textContent.trim())`)
  check('menu Colorir da barra lista o filtro salvo', menu.includes('Por conjunto'), menu.join(' | '))
  await app.eval(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.trim() === 'Por conjunto').click()`)
  await app.sleep(800)
  const back = await app.eval(`return { mode: ${V}.colorMode, item: ${V}.legend?.items.find(i => i.label === ${JSON.stringify(label)})?.color }`)
  check('reaplicar o filtro salvo volta o mesmo parâmetro e as cores escolhidas', back.mode.field === 'Tekla Common.Assembly mark' && back.item === '#123456', JSON.stringify({ field: back.mode.field, item: back.item }))
  await app.shot(join(outDir, 'cf-salvo.png'))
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
