// Cronograma 4D: botão direito → Adicionar ao cronograma 4D, situação puxada do status de execução,
// troca de status pelo cronograma, Gantt expandido com tarefa, subtarefa e objetos.
// Uso: node tests/e2e/schedule4d.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9363 })
const P = 'window.__po.useProjects.getState()'
const V = 'window.__po.useViewer.getState()'
const results = []
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'OK  ' : 'FALHA', name, extra))
const clickText = (sel, text) => app.eval(`const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b) throw new Error('não achei ' + ${JSON.stringify(text)}); b.click()`)
const setField = (sel, value) =>
  app.eval(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('não achei ' + ${JSON.stringify(sel)});
    const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))`)
const selGids = () => app.eval(`return window.__po.mapToGids(${V}.selection)`)
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files[0]?.versions.at(-1).status === 'ready'`, { timeout: 300000, interval: 1000 })
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 1`, { timeout: 120000 })
  await app.sleep(2500)
  await app.eval(`${V}.setAssemblyMode(true)`)

  // acha uma peça de conjunto sob o cursor
  const r = await app.eval(`const b = document.getElementById('viewport').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }`)
  let hit = null
  for (const [gx, gy] of [[0.45, 0.5], [0.4, 0.55], [0.55, 0.45], [0.5, 0.6], [0.6, 0.55], [0.38, 0.45], [0.5, 0.4], [0.62, 0.42]]) {
    const x = Math.round(r.x + r.w * gx)
    const y = Math.round(r.y + r.h * gy)
    const h = await app.eval(`const p = await ${V}.engine.pick(${x}, ${y}); return p ? { modelId: p.modelId, id: p.localId } : null`)
    if (h) {
      hit = { x, y, ...h }
      break
    }
  }
  check('achou peça no modelo', !!hit)
  await app.eval(`${V}.clearSelection()`)

  // botão direito → Adicionar ao cronograma 4D…
  await app.click(hit.x, hit.y, { button: 'right' })
  await app.sleep(600)
  const gids1 = await selGids()
  check('botão direito seleciona o conjunto', gids1?.length > 0, `${gids1?.length} elementos`)
  // marca como construído antes, para a tarefa já nascer concluída
  await app.eval(`await window.__po.useWork.getState().setStatus(${JSON.stringify(gids1)}, 'construido', '2026-11-20')`)
  await clickText('[role=menuitem]', 'Adicionar ao cronograma 4D')
  await app.sleep(400)
  check('abre o diálogo "Adicionar ao cronograma 4D"', await app.eval(`return !!document.querySelector('[data-testid=add-to-schedule]')`))
  const situation = await app.eval(`return document.querySelector('[data-testid=add-situation]').textContent`)
  check('diálogo já puxa a situação pela execução (construído → concluída)', situation === 'Concluída', situation)
  const defaults = await app.eval(`return { name: document.querySelector('[aria-label="Nome da tarefa"]').value, start: document.querySelector('[aria-label="Início"]').value, end: document.querySelector('[aria-label="Fim"]').value }`)
  check('sugere nome do conjunto e datas da execução', !!defaults.name && defaults.start === '2026-11-20' && defaults.end === '2026-11-20', JSON.stringify(defaults))
  await setField('[aria-label="Nome da tarefa"]', 'Montagem conjunto A')
  await clickText('[role=dialog] button', 'Adicionar')
  await app.sleep(600)
  const task = await app.eval(`return ${P}.tasks.find(t => t.name === 'Montagem conjunto A') ?? null`)
  check('tarefa criada', !!task)
  const linked = await app.eval(`return window.__po.useWork.getState().links.get(${JSON.stringify(task?.id)})?.size ?? 0`)
  check('objetos vinculados à tarefa', linked === gids1.length, `${linked} vinculados`)

  // Gantt expandido
  await app.waitFor(`!!document.querySelector('nav [aria-label="Cronograma 4D"]') || true`)
  await clickText('aside button', 'Expandir Gantt')
  await app.sleep(600)
  check('Gantt expandido abre embaixo do modelo', await app.eval(`return !!document.querySelector('[data-testid=gantt-dock]')`))
  const health = () => app.eval(`return document.querySelector('[data-gantt-task="${task.id}"] [data-testid=task-health]').textContent`)
  check('tarefa aparece como concluída (puxou o status)', (await health()) === 'Concluído', await health())

  // troca o status pelo cronograma
  await setField(`[aria-label="Status da tarefa ${task.code}"]`, 'em-execucao')
  await app.sleep(500)
  const st = await app.eval(`const s = window.__po.useWork.getState().statuses; return ${JSON.stringify(gids1)}.map(g => s.get(g)?.status)`)
  check('mudar status pelo cronograma muda os objetos', st.every((s) => s === 'em-execucao'), JSON.stringify([...new Set(st)]))
  check('situação da tarefa acompanha', (await health()) !== 'Concluído', await health())

  // subtarefa
  await app.eval(`document.querySelector('[data-gantt-task="${task.id}"]').click()`)
  await app.sleep(300)
  await clickText('[data-testid=gantt-dock] button', 'Subtarefa')
  await app.sleep(300)
  check('subtarefa nasce na grade com o nome para digitar', await app.eval(`return !!document.querySelector('[data-testid=gantt-dock] input[aria-label="Nome"]')`))
  await app.eval(`const i = document.querySelector('[data-testid=gantt-dock] input[aria-label="Nome"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'Solda'); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`)
  await app.sleep(500)
  const sub = await app.eval(`return ${P}.tasks.find(t => t.name === 'Solda') ?? null`)
  check('subtarefa criada dentro da tarefa', sub?.parentId === task.id, JSON.stringify(sub && { code: sub.code, parentId: sub.parentId === task.id }))

  // outra peça → subtarefa existente pelo diálogo
  const other = await app.eval(`const m = [...${V}.models.values()][0]; const taken = new Set(${JSON.stringify(gids1)});
    const el = m.index.elements.find(e => e.c === 'IfcBeam' && !taken.has(e.g)); return el.g`)
  await app.eval(`window.__po.useScheduleUi.getState().openAdd([${JSON.stringify(other)}])`)
  await app.sleep(300)
  await app.eval(`[...document.querySelectorAll('[data-testid=add-to-schedule] input[type=radio]')][0].click()`)
  await app.sleep(100)
  await setField('[aria-label="Tarefa"]', sub.id)
  await clickText('[role=dialog] button', 'Adicionar')
  await app.sleep(500)
  check('adicionar em tarefa existente (subtarefa)', await app.eval(`return window.__po.useWork.getState().links.get(${JSON.stringify(sub.id)})?.has(${JSON.stringify(other)}) ?? false`))

  // mostrar objetos da subtarefa e mudar status de um objeto
  await app.eval(`document.querySelector('[data-gantt-task="${sub.id}"] button[aria-label="Mostrar objetos"]').click()`)
  await app.sleep(400)
  const objRows = await app.eval(`return document.querySelectorAll('[data-gantt-obj^="${sub.id}|"]').length`)
  check('expandir a tarefa mostra os objetos atrelados', objRows === 1, `${objRows} objeto(s)`)
  await setField(`[data-gantt-obj^="${sub.id}|"] select`, 'construido')
  await app.sleep(400)
  check('mudar status de um objeto pelo Gantt', (await app.eval(`return window.__po.useWork.getState().statuses.get(${JSON.stringify(other)})?.status`)) === 'construido')
  // clicar no objeto seleciona no modelo
  await app.eval(`document.querySelector('[data-gantt-obj^="${sub.id}|"]').click()`)
  await app.sleep(300)
  const sel2 = await selGids()
  check('clicar no objeto do Gantt seleciona no modelo', sel2?.length === 1 && sel2[0] === other)
  // tarefa-mãe herda os objetos da subtarefa
  const parentObjs = await app.eval(`return document.querySelector('[data-gantt-task="${task.id}"]').textContent`)
  check('tarefa-mãe soma os objetos das subtarefas', parentObjs.includes(String(gids1.length + 1)), parentObjs)
  await app.shot(join(outDir, 'gantt-4d.png'))

  // a árvore de objetos também tem o item
  await app.eval(`document.querySelector('nav [aria-label="Árvore de objetos"]').click()`)
  await app.sleep(500)
  await app.eval(`document.querySelector('[data-tree-key]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 300 }))`)
  await app.sleep(200)
  check('árvore: botão direito tem "Adicionar ao cronograma 4D"', await app.eval(`return [...document.querySelectorAll('[role=menuitem]')].some(b => b.textContent.includes('Adicionar ao cronograma 4D'))`))
  await app.key('Escape')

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
