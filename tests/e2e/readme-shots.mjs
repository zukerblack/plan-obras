// Gera os prints do README (docs/img) com um IFC público de exemplo.
// Uso: node tests/e2e/readme-shots.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { mkdirSync, rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
mkdirSync(outDir, { recursive: true })
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9373 })
const P = 'window.__po.useProjects.getState()'
const V = 'window.__po.useViewer.getState()'
const shot = (f) => app.shot(join(outDir, f))
const panel = async (label) => {
  await app.eval(`document.querySelector('nav [aria-label="${label}"]').click()`)
  await app.sleep(900)
}
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await window.__po.useSettings.getState().update({ userName: "Equipe de obra" })`)
  await app.eval(`${P}.updateProject(${JSON.stringify(pid)}, { name: 'Escola - Estrutura (exemplo)', client: 'Exemplo', city: 'São Paulo', createdBy: 'Equipe de obra' });
    ${P}.createProject({ name: 'Hospital Municipal (exemplo)', client: 'Exemplo', city: 'Campinas' });
    ${P}.createProject({ name: 'Edifício Residencial (exemplo)', client: 'Exemplo', city: 'Curitiba' })`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, ${P}.folders.find(f => f.name === 'Estrutura').id, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files[0]?.versions.at(-1).status === 'ready'`, { timeout: 300000, interval: 1000 })

  // cronograma com dependências
  await app.eval(`const s = ${P}; const pid = ${JSON.stringify(pid)}; const d = (n) => { const x = new Date(Date.UTC(2026, 10, 2 + n)); return x.toISOString().slice(0, 10) };
    const T = (id, code, name, a, b, extra = {}) => ({ id, projectId: pid, code, name, start: d(a), end: d(b), order: Number(code.replace(/\\D/g, '')), ...extra });
    s.updateTasks(pid, [
      T('t1', '1', 'Fundações', 0, 9),
      T('t2', '2', 'Pilares', 10, 19, { predecessors: [{ id: 't1', type: 'FS', lag: 0 }] }),
      T('t3', '3', 'Vigas', 15, 26, { predecessors: [{ id: 't2', type: 'SS', lag: 5 }] }),
      T('t4', '4', 'Lajes', 27, 38, { predecessors: [{ id: 't3', type: 'FS', lag: 0 }] }),
      T('t5', '5', 'Cobertura', 39, 45, { predecessors: [{ id: 't4', type: 'FS', lag: 0 }] })
    ])`)
  await app.sleep(500)

  await app.eval(`location.hash = '#/projetos'`)
  await app.sleep(1000)

  await app.eval(`localStorage.setItem('tree-mode', JSON.stringify('categoria')); localStorage.setItem('tree-default-open', JSON.stringify('first'))`)
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 1`, { timeout: 120000 })
  await app.sleep(2500)
  await app.eval(`await ${V}.engine.setStdView('iso')`)
  await app.sleep(1200)

  // status de execução: pilares e vigas construídos, lajes em execução
  await app.eval(`const refs = ${V}.refs; const g = (c) => refs.filter(r => r.el.c === c).map(r => r.el.g);
    const w = window.__po.useWork.getState();
    await w.setStatus(g('IfcColumn'), 'construido', '2026-11-20'); await w.setStatus(g('IfcFooting'), 'construido', '2026-11-10');
    await w.setStatus(g('IfcBeam').slice(0, Math.ceil(g('IfcBeam').length * 0.6)), 'construido', '2026-11-28');
    await w.setStatus(g('IfcBeam').slice(Math.ceil(g('IfcBeam').length * 0.6)), 'em-execucao');
    await w.setStatus(g('IfcSlab').slice(0, Math.ceil(g('IfcSlab').length / 2)), 'em-execucao');
    await w.link('t1', g('IfcFooting'), 'replace'); await w.link('t2', g('IfcColumn'), 'replace'); await w.link('t3', g('IfcBeam'), 'replace'); await w.link('t4', g('IfcSlab'), 'replace')`)

  // árvore de objetos por categoria
  await panel('Árvore de objetos')
  await shot('visualizador.png')

  // construído: colorir por status
  await panel('Construído')
  await app.eval(`${V}.setColorMode({ kind: 'status' })`)
  await app.sleep(1500)
  await shot('construido.png')

  // filtros / colorir por parâmetro
  await app.eval(`${V}.setColorMode({ kind: 'param', field: '@categoria' })`)
  await panel('Filtros por parâmetro')
  await app.sleep(800)
  await shot('cor-por-parametro.png')
  await app.eval(`${V}.setColorMode({ kind: 'status' })`)

  // Gantt 4D estilo MS Project
  await app.eval(`localStorage.setItem('gantt-critical', 'true'); window.__po.useScheduleUi.getState().setGanttOpen(true)`)
  await panel('Cronograma 4D')
  await app.sleep(1000)
  await shot('gantt-4d.png')
  await app.eval(`window.__po.useScheduleUi.getState().setGanttOpen(false)`)
  await app.sleep(500)

  // régua com encaixe
  await panel('Medições e marcações')
  await app.eval(`${V}.setColorMode({ kind: 'none' }); ${V}.setTool('measure-length')`)
  await app.sleep(500)
  const r = await app.eval(`const b = document.getElementById('viewport').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }`)
  const pts = []
  for (const [gx, gy] of [
    [0.35, 0.55],
    [0.62, 0.5],
    [0.4, 0.5],
    [0.6, 0.6],
    [0.45, 0.45],
    [0.65, 0.45],
    [0.5, 0.6]
  ]) {
    const x = Math.round(r.x + r.w * gx)
    const y = Math.round(r.y + r.h * gy)
    if (await app.eval(`return !!(await ${V}.engine.snapPick(${x}, ${y}))`)) pts.push({ x, y })
    if (pts.length === 2) break
  }
  if (pts.length === 2) {
    await app.mouse('mouseMoved', pts[0].x, pts[0].y, 'none', 0)
    await app.sleep(300)
    await app.click(pts[0].x, pts[0].y)
    await app.sleep(300)
    await app.mouse('mouseMoved', pts[1].x, pts[1].y, 'none', 0)
    await app.sleep(300)
    await app.click(pts[1].x, pts[1].y)
    await app.sleep(800)
  }
  await shot('regua.png')
  await app.eval(`${V}.setTool('select'); ${V}.engine.clearMeasures()`)

  // tema escuro
  await app.eval(`window.__po.useTheme.getState().setMode('dark'); ${V}.setColorMode({ kind: 'status' })`)
  await panel('Árvore de objetos')
  await app.sleep(800)
  await shot('tema-escuro.png')
  await app.eval(`window.__po.useTheme.getState().setMode('light')`)

  // vista salva para aparecer na página do projeto
  await app.eval(`${V}.setColorMode({ kind: 'status' })`)
  await app.sleep(800)
  await app.eval(`if (!document.querySelector('[title="Salvar vista atual"]')) [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Vistas')?.click()`)
  await app.sleep(800)
  await app.eval(`document.querySelector('[title="Salvar vista atual"]').click()`)
  await app.sleep(600)
  await app.eval(
    `const i = document.activeElement?.tagName === "INPUT" ? document.activeElement : [...document.querySelectorAll("input")].find(x => /^Vista/.test(x.value)); if (!i) throw new Error("sem campo: " + [...document.querySelectorAll("input")].map(x => x.value).join("|")); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'Avanço da estrutura'); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`
  )
  await app.sleep(600)
  await app.eval(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Salvar' && !b.disabled)?.click()`)
  await app.sleep(1200)
  // página do projeto e configurações
  await app.eval(`location.hash = '#/projetos/${pid}'`)
  await app.sleep(1500)
  await shot('projeto.png')
  await app.eval(`document.querySelector('button[aria-label="Configurações"]').click()`)
  await app.sleep(800)
  // caminho genérico no print (a pasta real é temporária e tem o usuário do Windows)
  await app.eval(`const p = ["C:", "Users", "Usuario", "Documents", "PlanObras"].join(String.fromCharCode(92)); for (const c of document.querySelectorAll("code")) c.textContent = p`)
  await shot('configuracoes.png')
  console.log('erros', JSON.stringify(app.consoleErrors.slice(0, 5)))
} catch (e) {
  console.log('ERRO', e.message)
} finally {
  await app.close()
  process.exit(0)
}
