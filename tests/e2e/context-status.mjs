// Botão direito numa peça -> "Marcar com status ▸" -> lista de status (padrão + criados) -> marca.
// Uso: node tests/e2e/context-status.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9347 })
const P = 'window.__po.useProjects.getState()'
const V = 'window.__po.useViewer.getState()'
const results = []
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'OK  ' : 'FALHA', name, extra))
const selSize = () => app.eval(`let n = 0; for (const s of ${V}.selection.values()) n += s.size; return n`)
const menuItems = () => app.eval(`return [...document.querySelectorAll('[role=menuitem]')].map(b => b.textContent.trim())`)
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files[0]?.versions.at(-1).status === 'ready'`, { timeout: 300000, interval: 1000 })
  // status criado neste IFC
  await app.eval(`const f = ${P}.files[0]; ${P}.updateFile(f.id, { built: { statuses: [
    { key: 'nao-iniciado', label: '', color: '', progress: 0 }, { key: 'st-fab', label: 'Fabricado', color: '#2f6fd6', progress: 30 },
    { key: 'st-pint', label: 'Pintado', color: '#8e44ad', progress: 60 }, { key: 'em-execucao', label: '', color: '', progress: 50 }, { key: 'construido', label: '', color: '', progress: 100 } ] } })`)
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 1`, { timeout: 120000 })
  await app.sleep(2500)

  // acha um ponto com peça
  const r = await app.eval(`const b = document.getElementById('viewport').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }`)
  let pt = null
  for (let gy = 0.35; gy <= 0.7 && !pt; gy += 0.05)
    for (let gx = 0.35; gx <= 0.7 && !pt; gx += 0.05) {
      const x = Math.round(r.x + r.w * gx)
      const y = Math.round(r.y + r.h * gy)
      await app.click(x, y)
      await app.sleep(120)
      // precisa ser peça de um conjunto (não um parafuso solto), para o teste da seleção de conjunto
      const inAssembly = await app.eval(`const st = ${V}; const e = [...st.selection][0]; if (!e) return false; const m = st.models.get(e[0]); const id = [...e[1]][0];
        const walk = (n, inAsm) => { if (n.id === id) return inAsm; for (const c of n.ch ?? []) { const r = walk(c, inAsm || n.c === 'IfcElementAssembly'); if (r !== null) return r } return null };
        return !!walk(m.index.tree[0], false)`)
      if ((await selSize()) === 1 && inAssembly) pt = { x, y }
    }
  check('achou uma peça', !!pt)
  await app.eval(`${V}.clearSelection()`)
  await app.sleep(200)

  // botão direito na peça
  await app.click(pt.x, pt.y, { button: 'right' })
  await app.sleep(600)
  const first = await menuItems()
  check('menu tem "Marcar com status ▸" (e não mais "Marcar status de construído…")', first.some((t) => t.startsWith('Marcar com status')) && !first.some((t) => t.includes('Marcar status de construído')), first.join(' | '))
  await app.eval(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.trim().startsWith('Marcar com status')).click()`)
  await app.sleep(400)
  const sub = await menuItems()
  check('submenu lista os status do IFC (padrão + criados, na ordem)', ['Não iniciado', 'Fabricado', 'Pintado', 'Em execução', 'Construído'].every((l, i) => sub[i] === l), sub.join(' | '))
  await app.shot(join(outDir, 'ctx-status.png'))

  const gid = await app.eval(`const st = ${V}; const [mid, ids] = [...st.selection][0]; return st.models.get(mid).byId.get([...ids][0]).g`)
  await app.eval(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.trim() === 'Pintado').click()`)
  await app.sleep(600)
  const s = await app.eval(`return window.__po.useWork.getState().statuses.get(${JSON.stringify(gid)})`)
  check('peça marcada como "Pintado" com a data de hoje', s?.status === 'st-pint' && !!s?.date, JSON.stringify(s))
  check('menu fechou depois de marcar', (await menuItems()).length === 0)

  // com seleção de conjunto: marca o conjunto inteiro
  await app.eval(`${V}.clearSelection(); ${V}.setAssemblyMode(true)`)
  await app.click(pt.x, pt.y, { button: 'right' })
  await app.sleep(500)
  const nSel = await selSize()
  await app.eval(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.trim().startsWith('Marcar com status')).click()`)
  await app.sleep(300)
  await app.eval(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.trim() === 'Construído').click()`)
  await app.sleep(600)
  const allDone = await app.eval(`const st = ${V}; const w = window.__po.useWork.getState().statuses; let ok = 0, n = 0; for (const [mid, ids] of st.selection) for (const id of ids) { n++; if (w.get(st.models.get(mid).byId.get(id).g)?.status === 'construido') ok++ } return { ok, n }`)
  check('com seleção de conjunto, o botão direito marca o conjunto inteiro', nSel > 1 && allDone.ok === allDone.n && allDone.n === nSel, JSON.stringify({ nSel, ...allDone }))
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
