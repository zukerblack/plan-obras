// Árvore de objetos: recolhida por padrão, opção "ao abrir" no menu, organizar por parâmetro, expandir tudo leve.
// Uso: node tests/e2e/tree.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9361 })
const P = 'window.__po.useProjects.getState()'
const V = 'window.__po.useViewer.getState()'
const results = []
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'OK  ' : 'FALHA', name, extra))
const rowsInfo = () =>
  app.eval(`const rows = [...document.querySelectorAll('[data-tree-key]')];
    return { n: rows.length, deep: rows.filter(r => parseFloat(r.style.paddingLeft) > 6).length, h: document.querySelector('[data-testid=tree-scroll] > div').offsetHeight }`)
const menuClick = async (text) => {
  await app.eval(`document.querySelector('[data-testid=tree-panel] button[aria-label="Opções da árvore"]').click()`)
  await app.sleep(200)
  await app.eval(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.includes(${JSON.stringify(text)})).click()`)
  await app.sleep(300)
}
const openTree = async () => {
  await app.eval(`document.querySelector('nav [aria-label="Configurações do visualizador"]').click()`)
  await app.sleep(200)
  await app.eval(`document.querySelector('nav [aria-label="Árvore de objetos"]').click()`)
  await app.sleep(500)
}
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files[0]?.versions.at(-1).status === 'ready'`, { timeout: 300000, interval: 1000 })
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 1`, { timeout: 120000 })
  await app.sleep(1500)
  await openTree()

  // 1) padrão: tudo recolhido (só o 1º nível aparece, nenhum filho)
  let r = await rowsInfo()
  check('por padrão tudo recolhido', r.n > 0 && r.deep === 0, JSON.stringify(r))

  // 2) expandir um nó mostra os filhos
  await app.eval(`document.querySelector('[data-tree-key] button[aria-label="Expandir"]').click()`)
  await app.sleep(200)
  r = await rowsInfo()
  check('expandir um nó mostra os filhos', r.deep > 0, JSON.stringify(r))

  // 3) modo Categoria + Expandir tudo: rápido e virtualizado
  await app.eval(`[...document.querySelectorAll('[data-testid=tree-panel] button')].find(b => b.textContent === 'Categoria').click()`)
  await app.sleep(300)
  const t0 = Date.now()
  await menuClick('Expandir tudo')
  const dt = Date.now() - t0 - 500
  r = await rowsInfo()
  const total = await app.eval(`let n = 0; for (const m of ${V}.models.values()) n += m.index.elements.length; return n`)
  check('expandir tudo lista todas as peças (altura total)', r.h >= total * 28, `${r.h / 28} linhas para ${total} elementos`)
  check('expandir tudo é virtualizado (poucas linhas no DOM)', r.n < 120, `${r.n} linhas desenhadas`)
  check('expandir tudo é rápido', dt < 700, `${dt} ms`)
  await app.eval(`const s = document.querySelector('[data-testid=tree-scroll]'); s.scrollTop = s.scrollHeight / 2; s.dispatchEvent(new Event('scroll'))`)
  await app.sleep(200)
  check('rolar no meio da lista continua mostrando linhas', (await rowsInfo()).n > 5)
  await menuClick('Recolher tudo')
  r = await rowsInfo()
  check('recolher tudo', r.deep === 0, JSON.stringify(r))

  // 4) opção "ao abrir" no menu, lembrada ao reabrir o painel
  await menuClick('Ao abrir: 1º nível aberto')
  await openTree()
  r = await rowsInfo()
  const deep2 = await app.eval(`return [...document.querySelectorAll('[data-tree-key]')].filter(r => parseFloat(r.style.paddingLeft) > 6 + 14).length`)
  check('"ao abrir: 1º nível aberto" é lembrado', r.deep > 0 && deep2 === 0, JSON.stringify(r))
  await menuClick('Ao abrir: tudo recolhido')
  await openTree()
  check('volta para "tudo recolhido"', (await rowsInfo()).deep === 0)

  // 5) organizar por parâmetro
  await app.eval(`[...document.querySelectorAll('[data-testid=tree-panel] button')].find(b => b.textContent === 'Parâmetro').click()`)
  await app.sleep(300)
  const field = await app.eval(`const opts = [...document.querySelectorAll('[data-testid=tree-levels] select option')].map(o => o.value);
    return opts.find(v => /assembly.?mark|assembly.?pos/i.test(v)) ?? '@pavimento'`)
  await app.eval(`const s = document.querySelector('[data-testid=tree-levels] select'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, ${JSON.stringify(field)}); s.dispatchEvent(new Event('change', { bubbles: true }))`)
  await app.sleep(500)
  const firstRow = () =>
    app.eval(`const row = document.querySelector('[data-tree-key]'); const t = row.lastElementChild.textContent;
      return { label: row.querySelector('span[title]').title, text: t, count: Number((t.match(/([\\d.]+)\\s*pç/) ?? t.match(/([\\d.]+)/))[1].replace(/\\D/g, '')) }`)
  const first = await firstRow()
  check(`agrupa por ${field}`, first.count > 0, JSON.stringify(first))
  // quantidade do grupo em conjuntos: conjunto definido por um parâmetro (aqui o tipo) no IFC
  const fid = await app.eval(`return ${P}.files[0].id`)
  await app.eval(`${P}.updateFile(${JSON.stringify(fid)}, { assembly: { mode: 'param', field: '@tipo' } })`)
  await app.sleep(600)
  const asm = await firstRow()
  const conj = Number((asm.text.match(/([\d.]+)\s*conj/) ?? [, '0'])[1].replace(/\D/g, ''))
  check('grupo mostra a quantidade de conjuntos', conj > 0 && conj <= asm.count && /conj\..*pç/.test(asm.text), asm.text)
  await app.eval(`${P}.updateFile(${JSON.stringify(fid)}, { assembly: { mode: 'off' } })`)
  await app.sleep(600)
  check('sem regra de conjunto mostra só peças', !/conj/.test((await firstRow()).text))
  await app.eval(`document.querySelector('[data-tree-key]').click()`)
  await app.sleep(300)
  const sel = await app.eval(`let n = 0; for (const s of ${V}.selection.values()) n += s.size; return n`)
  check('clicar no grupo seleciona as peças dele', sel === first.count, `${sel} selecionadas, grupo com ${first.count}`)
  // segundo nível
  await app.eval(`[...document.querySelectorAll('[data-testid=tree-levels] button')].find(b => b.textContent.includes('Adicionar nível')).click()`)
  await app.sleep(500)
  check('dois níveis', (await app.eval(`return document.querySelectorAll('[data-testid=tree-levels] select').length`)) === 2)
  await app.eval(`document.querySelector('[data-tree-key] button[aria-label="Expandir"]').click()`)
  await app.sleep(200)
  const lvl2 = await app.eval(`const rows = [...document.querySelectorAll('[data-tree-key]')]; const k = rows[1]?.dataset.treeKey ?? ''; return k.includes('/1:')`)
  check('segundo nível aparece dentro do primeiro', lvl2)
  // menu de contexto do nó: Isolar
  await app.eval(`document.querySelector('[data-tree-key]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 300 }))`)
  await app.sleep(200)
  await app.eval(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent === 'Isolar').click()`)
  await app.sleep(500)
  const hiddenN = await app.eval(`let n = 0; for (const s of ${V}.hidden.values()) n += s.size; return n`)
  check('menu do nó: isolar oculta o resto', hiddenN > 0, `${hiddenN} ocultos`)
  await app.eval(`${V}.showAll()`)
  await app.sleep(300)
  // colorir e salvar filtro de cor pelo botão direito do grupo
  const ctx = () => app.eval(`document.querySelector('[data-tree-key]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 300 }))`)
  await ctx()
  await app.sleep(200)
  await app.eval(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.startsWith('Colorir por')).click()`)
  await app.sleep(800)
  const cm = await app.eval(`return ${V}.colorMode`)
  check('botão direito → Colorir por este parâmetro', cm.kind === 'param' && cm.field === field, JSON.stringify(cm))
  await ctx()
  await app.sleep(200)
  await app.eval(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.startsWith('Salvar filtro de cor')).click()`)
  await app.sleep(300)
  await app.eval(`const i = document.querySelector('[aria-label="Nome do filtro de cor"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Por conjunto (árvore)'); i.dispatchEvent(new Event('input', { bubbles: true }))`)
  await app.sleep(100)
  await app.eval(`[...document.querySelectorAll('[role=dialog] button')].find(b => b.textContent.trim() === 'Salvar').click()`)
  await app.sleep(500)
  const saved = await app.eval(`return ${P}.filters.filter(f => f.kind === 'color').map(f => ({ name: f.name, field: f.color?.field }))`)
  check('salvar filtro de cor pela árvore', saved.some((f) => f.name === 'Por conjunto (árvore)' && f.field === field), JSON.stringify(saved))
  // botão de cor no próprio nível
  await app.eval(`${V}.setColorMode({ kind: 'none' })`)
  await app.sleep(300)
  await app.eval(`document.querySelector('[data-testid=tree-levels] button[aria-label="Colorir por este parâmetro"]').click()`)
  await app.sleep(800)
  check('botão de cor no nível colore', (await app.eval(`return ${V}.colorMode.field`)) === field)
  await app.shot(join(outDir, 'arvore-parametro.png'))
  // lembra a organização ao reabrir
  await openTree()
  check('organização por parâmetro é lembrada', (await app.eval(`return document.querySelectorAll('[data-testid=tree-levels] select').length`)) === 2)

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
