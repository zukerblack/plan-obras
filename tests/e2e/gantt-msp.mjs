// Gantt estilo MS Project: grade editável, dependências (coluna Predecessoras, Ctrl+F2, arrastar entre barras),
// reagendamento em cadeia, subtarefas (Alt+Shift+→), arrastar barra, caminho crítico, bloqueio de ciclo.
// Uso: node tests/e2e/gantt-msp.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9369 })
const P = 'window.__po.useProjects.getState()'
const V = 'window.__po.useViewer.getState()'
const results = []
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'OK  ' : 'FALHA', name, extra))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const tasks = () => app.eval(`return ${P}.tasks.map(t => ({ id: t.id, name: t.name, start: t.start, end: t.end, parentId: t.parentId ?? null, preds: t.predecessors ?? [] }))`)
const byName = async (n) => (await tasks()).find((t) => t.name === n)
const key = (k, mods = {}) =>
  app.eval(`const el = document.activeElement?.closest?.('[data-testid=gantt-dock]') ? document.activeElement : document.querySelector('[data-testid=gantt-dock]'); el.focus();
    (document.activeElement).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, ctrlKey: ${!!mods.ctrl}, shiftKey: ${!!mods.shift}, altKey: ${!!mods.alt} }))`)
const typeInto = async (label, value) => {
  await app.eval(`const i = document.querySelector('[data-testid=gantt-dock] input[aria-label="${label}"]'); if (!i) throw new Error('sem campo ${label}');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event('input', { bubbles: true }));
    i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`)
  await sleep(250)
}
const clickRow = (id, mods = {}) => app.eval(`document.querySelector('[data-gantt-task="${id}"]').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: ${!!mods.ctrl}, shiftKey: ${!!mods.shift} }))`)
const clickCell = (id, label) => app.eval(`document.querySelector('[data-gantt-task="${id}"] [data-cell="${label}"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`)
const addDays = (iso, n) => {
  const d = new Date(iso + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files[0]?.versions.at(-1).status === 'ready'`, { timeout: 300000, interval: 1000 })
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 1`, { timeout: 120000 })
  await app.sleep(1500)
  await app.eval(`window.confirm = () => true; localStorage.setItem('gantt-zoom-v2', '"dia"'); window.__po.useScheduleUi.getState().setGanttOpen(true)`)
  await app.sleep(500)

  // 1) + Tarefa já abre o nome para digitar
  await app.eval(`[...document.querySelectorAll('[data-testid=gantt-dock] button')].find(b => b.textContent.trim() === 'Tarefa').click()`)
  await sleep(300)
  check('nova tarefa já abre o nome para editar', await app.eval(`return !!document.querySelector('[data-testid=gantt-dock] input[aria-label="Nome"]')`))
  await typeInto('Nome', 'Fundação')
  let a = await byName('Fundação')
  check('nome editado na grade', !!a)
  await clickCell(a.id, 'Duração')
  await sleep(200)
  await typeInto('Duração', '5')
  a = await byName('Fundação')
  check('duração editada (5 dias)', addDays(a.start, 4) === a.end, `${a.start} → ${a.end}`)

  // 2) Insert cria abaixo; coluna Predecessoras = "1"
  await key('Insert')
  await sleep(300)
  await typeInto('Nome', 'Estrutura')
  let b = await byName('Estrutura')
  await clickCell(b.id, 'Predecessoras')
  await sleep(200)
  await typeInto('Predecessoras', '1')
  b = await byName('Estrutura')
  check('predecessora término-início: começa no dia seguinte', b.start === addDays(a.end, 1) && b.preds[0]?.type === 'FS', `${b.start}`)
  check('seta de dependência desenhada', (await app.eval(`return document.querySelectorAll('[data-testid=gantt-arrows] [data-link]').length`)) === 1)

  // 3) mudar a duração da 1ª empurra a 2ª (em cadeia)
  await clickRow(a.id)
  await sleep(150)
  await clickCell(a.id, 'Duração')
  await sleep(150)
  await typeInto('Duração', '8')
  a = await byName('Fundação')
  b = await byName('Estrutura')
  check('reagendamento em cadeia', b.start === addDays(a.end, 1), `${a.end} → ${b.start}`)

  // 4) Ctrl+clique e Ctrl+F2 vinculam
  await clickRow(b.id)
  await key('Insert')
  await sleep(300)
  await typeInto('Nome', 'Cobertura')
  let c = await byName('Cobertura')
  await clickRow(b.id)
  await clickRow(c.id, { ctrl: true })
  await key('F2', { ctrl: true })
  await sleep(300)
  c = await byName('Cobertura')
  check('Ctrl+F2 vincula as selecionadas (TI)', c.preds.length === 1 && c.preds[0].id === b.id && c.start === addDays(b.end, 1))

  // 5) início-início com defasagem
  await clickRow(c.id)
  await clickCell(c.id, 'Predecessoras')
  await sleep(150)
  await typeInto('Predecessoras', '2II+2d')
  c = await byName('Cobertura')
  check('"2II+2d": início-início com 2 dias', c.preds[0]?.type === 'SS' && c.preds[0]?.lag === 2 && c.start === addDays(b.start, 2), `${b.start} → ${c.start}`)

  // 6) ciclo é bloqueado
  await clickRow(a.id)
  await clickCell(a.id, 'Predecessoras')
  await sleep(150)
  await typeInto('Predecessoras', '3')
  const alert = await app.eval(`return document.querySelector('[data-testid=gantt-dock] [role=alert]')?.textContent ?? ''`)
  check('dependência em ciclo é recusada com aviso', /ciclo/.test(alert) && (await byName('Fundação')).preds.length === 0, alert)
  await app.key('Escape')
  await sleep(150)

  // 7) subtarefa: Alt+Shift+→
  await clickRow(c.id)
  await key('Insert')
  await sleep(300)
  await typeInto('Nome', 'Telhas')
  let d = await byName('Telhas')
  await clickRow(d.id)
  await key('ArrowRight', { alt: true, shift: true })
  await sleep(300)
  d = await byName('Telhas')
  c = await byName('Cobertura')
  check('Alt+Shift+→ vira subtarefa da tarefa de cima', d.parentId === c.id)
  check('tarefa-resumo vai do início ao término das filhas', c.start <= d.start && c.end >= d.end)

  // 8) arrastar a barra da 1ª tarefa 3 dias para a direita (zoom em dias: 26 px/dia)
  const before = await byName('Fundação')
  const bar = await app.eval(`const r = document.querySelector('[data-bar="${a.id}"]').getBoundingClientRect(); return { x: r.left + 10, y: r.top + r.height / 2 }`)
  await app.mouse('mouseMoved', bar.x, bar.y, 'none', 0)
  await app.mouse('mousePressed', bar.x, bar.y, 'left', 1)
  for (let i = 1; i <= 6; i++) {
    await app.mouse('mouseMoved', bar.x + (78 * i) / 6, bar.y, 'left', 0)
    await sleep(20)
  }
  await app.mouse('mouseReleased', bar.x + 78, bar.y, 'left', 1)
  await sleep(400)
  a = await byName('Fundação')
  b = await byName('Estrutura')
  check('arrastar a barra muda as datas', a.start === addDays(before.start, 3) && a.end === addDays(before.end, 3), `${before.start} → ${a.start}`)
  check('as dependentes acompanham', b.start === addDays(a.end, 1))

  // 9) arrastar de uma barra até outra (para baixo) cria dependência
  const fb = await app.eval(`const r = document.querySelector('[data-bar="${a.id}"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }`)
  const tb = await app.eval(`const r = document.querySelector('[data-gantt-task="${d.id}"]').getBoundingClientRect(); return { y: r.top + r.height / 2 }`)
  await app.mouse('mouseMoved', fb.x, fb.y, 'none', 0)
  await app.mouse('mousePressed', fb.x, fb.y, 'left', 1)
  for (let i = 1; i <= 8; i++) {
    await app.mouse('mouseMoved', fb.x, fb.y + ((tb.y - fb.y) * i) / 8, 'left', 0)
    await sleep(20)
  }
  await app.mouse('mouseReleased', fb.x, tb.y, 'left', 1)
  await sleep(400)
  d = await byName('Telhas')
  check('arrastar até outra barra cria dependência', d.preds.some((p) => p.id === a.id))

  // 10) caminho crítico
  await app.eval(`document.querySelector('[data-testid=gantt-dock] button[aria-label="Caminho crítico"]').click()`)
  await sleep(300)
  const crit = await app.eval(`return [...document.querySelectorAll('[data-testid=gantt-dock] [data-bar]')].filter(b => (b.style.borderColor + b.style.background).includes('danger')).length`)
  check('caminho crítico destaca barras em vermelho', crit >= 2, `${crit} barra(s)`)
  await app.shot(join(outDir, 'gantt-msp.png'))

  // 10b) digitar direto nas células (como planilha): clicar marca a célula, digitar já edita
  await clickRow(d.id)
  await key('Insert')
  await sleep(300)
  await typeInto('Nome', 'Pintura')
  let e = await byName('Pintura')
  // 1 clique marca a célula de Início
  await app.eval(`document.querySelector('[data-gantt-task="${e.id}"] [data-cell="Início"]').dispatchEvent(new MouseEvent('click', { bubbles: true }))`)
  await sleep(150)
  check('1 clique marca a célula', await app.eval(`return document.querySelector('[data-gantt-task="${e.id}"] [data-cell="Início"]').className.includes('outline-accent')`))
  // digitar "1" já abre a edição com o "1"
  await key('1')
  await sleep(200)
  const started = await app.eval(`return document.querySelector('[data-testid=gantt-dock] input[aria-label="Início"]')?.value ?? null`)
  check('digitar já começa a editar a célula', started === '1', String(started))
  await typeInto('Início', '15/01/27')
  e = await byName('Pintura')
  check('data digitada no formato 15/01/27', e.start === '2027-01-15', e.start)
  // Tab vai para a direita: edita Término digitando
  await app.eval(`document.querySelector('[data-gantt-task="${e.id}"] [data-cell="Término"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`)
  await sleep(150)
  await app.eval(`const i = document.querySelector('[data-testid=gantt-dock] input[aria-label="Término"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '22/1'); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))`)
  await sleep(250)
  e = await byName('Pintura')
  check('término digitado só com dia/mês (ano da tarefa)', e.end === '2027-01-22', e.end)
  check('Tab leva para a célula da direita', await app.eval(`return document.querySelector('[data-gantt-task="${e.id}"] [data-cell="Predecessoras"]').className.includes('outline-accent')`))
  // duração em semanas
  await clickCell(e.id, 'Duração')
  await sleep(150)
  await typeInto('Duração', '2s')
  e = await byName('Pintura')
  check('duração "2s" = 14 dias', e.end === addDays(e.start, 13), `${e.start} → ${e.end}`)
  // % concluído digitado (tarefa sem objetos)
  await clickCell(e.id, '% concluído')
  await sleep(150)
  await typeInto('% concluído', '40')
  const pe = await app.eval(`return ${P}.tasks.find(t => t.name === 'Pintura').percent`)
  check('% concluído digitado', pe === 40, String(pe))
  // data inválida avisa e não grava
  await clickCell(e.id, 'Início')
  await sleep(150)
  await typeInto('Início', '31/02/27')
  const warn = await app.eval(`return document.querySelector('[data-testid=gantt-dock] [role=alert]')?.textContent ?? ''`)
  check('data inválida mostra aviso', /Data inválida/.test(warn) && (await byName('Pintura')).start === '2027-01-15', warn)
  await app.key('Escape')
  await sleep(150)

  // 11) Delete exclui e as dependências para ela somem
  await clickRow(a.id)
  await key('Delete')
  await sleep(600)
  const rest = await tasks()
  check('Delete exclui a tarefa e as ligações para ela', !rest.some((t) => t.name === 'Fundação') && rest.every((t) => t.preds.every((p) => p.id !== a.id)))

  // 12) persistência: recarrega e confere as dependências
  await app.eval(`location.reload()`)
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  await app.sleep(800)
  c = (await tasks()).find((t) => t.name === 'Cobertura')
  check('dependências ficam salvas', c?.preds[0]?.type === 'SS' && c?.preds[0]?.lag === 2)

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
