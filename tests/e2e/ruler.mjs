// Régua estilo Trimble: encaixe com marcador, linha ao vivo, reta no eixo com Shift, ΔX/ΔY/ΔZ no painel.
// Uso: node tests/e2e/ruler.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9367 })
const P = 'window.__po.useProjects.getState()'
const V = 'window.__po.useViewer.getState()'
const results = []
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'OK  ' : 'FALHA', name, extra))
const SHIFT = 8
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files[0]?.versions.at(-1).status === 'ready'`, { timeout: 300000, interval: 1000 })
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 1`, { timeout: 120000 })
  await app.sleep(2500)
  await app.eval(`document.querySelector('nav [aria-label="Medições e marcações"]').click()`)
  await app.eval(`${V}.setTool('measure-length')`)
  await app.sleep(400)

  const r = await app.eval(`const b = document.getElementById('viewport').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }`)
  const pts = []
  for (const [gx, gy] of [[0.4, 0.5], [0.45, 0.55], [0.6, 0.45], [0.55, 0.6], [0.35, 0.45], [0.65, 0.55], [0.5, 0.4]]) {
    const x = Math.round(r.x + r.w * gx)
    const y = Math.round(r.y + r.h * gy)
    if (await app.eval(`return !!(await ${V}.engine.snapPick(${x}, ${y}))`)) pts.push({ x, y })
    if (pts.length === 2) break
  }
  check('achou dois pontos no modelo', pts.length === 2)
  const marker = () =>
    app.eval(`const el = document.querySelector('.po-snap'); if (!el) return null; const o = el.parentElement; return { cls: el.className, visible: o.style.display !== 'none' }`)

  // 1) passar o mouse mostra o marcador de encaixe
  await app.mouse('mouseMoved', pts[0].x, pts[0].y, 'none', 0)
  await app.sleep(400)
  const m1 = await marker()
  check('marcador de encaixe aparece ao passar o mouse', !!m1 && m1.visible && /po-snap-(vertice|meio|aresta|face)/.test(m1.cls), JSON.stringify(m1))
  const snapA = await app.eval(`const s = await ${V}.engine.snapPick(${pts[0].x}, ${pts[0].y}); return s.point.toArray()`)
  await app.click(pts[0].x, pts[0].y)
  await app.sleep(400)
  check('1º ponto marcado (régua começou)', await app.eval(`return ${V}.engine.ruler.started`))

  // 2) linha ao vivo até o cursor
  await app.mouse('mouseMoved', pts[1].x, pts[1].y, 'none', 0)
  await app.sleep(500)
  const live = await app.eval(`return document.querySelectorAll('.po-ruler-label').length`)
  check('linha ao vivo com a medida enquanto move', live >= 1, `${live} rótulo(s)`)
  await app.click(pts[1].x, pts[1].y)
  await app.sleep(500)
  let list = await app.eval(`return ${V}.engine.rulerList().map(m => ({ total: m.total, axis: m.axis, a: m.a.toArray(), b: m.b.toArray(), dx: m.dx, dy: m.dy, dz: m.dz }))`)
  check('medição criada', list.length === 1)
  const m = list[0]
  const dist = Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1], m.b[2] - m.a[2])
  check('distância bate com os pontos', Math.abs(dist - m.total) < 1e-9 && Math.abs(Math.hypot(m.dx, m.dy, m.dz) - m.total) < 1e-9, m.total.toFixed(3))
  check('1º ponto é o ponto encaixado', Math.hypot(m.a[0] - snapA[0], m.a[1] - snapA[1], m.a[2] - snapA[2]) < 1e-6)
  check('painel lista a medição com ΔX ΔY ΔZ', await app.eval(`const t = document.querySelector('[data-testid=ruler-list]').textContent; return t.includes('Distância 1') && (t.includes('ΔX') || t.includes('reta em'))`))
  await app.shot(join(outDir, 'regua-1.png'))

  // 3) Shift: linha reta no eixo
  await app.mouse('mouseMoved', pts[0].x, pts[0].y, 'none', 0)
  await app.sleep(400)
  await app.click(pts[0].x, pts[0].y)
  await app.sleep(300)
  await app.mouse('mouseMoved', pts[1].x + 37, pts[1].y + 23, 'none', 0, SHIFT)
  await app.sleep(500)
  await app.mouse('mousePressed', pts[1].x + 37, pts[1].y + 23, 'left', 1, SHIFT)
  await app.mouse('mouseReleased', pts[1].x + 37, pts[1].y + 23, 'left', 1, SHIFT)
  await app.sleep(500)
  list = await app.eval(`return ${V}.engine.rulerList().map(m => ({ total: m.total, axis: m.axis, dx: m.dx, dy: m.dy, dz: m.dz }))`)
  const s = list[1]
  const comps = s ? [Math.abs(s.dx), Math.abs(s.dy), Math.abs(s.dz)].sort((a, b) => b - a) : []
  check('Shift trava numa linha reta (só um eixo muda)', !!s && !!s.axis && comps[1] < 1e-9 && comps[2] < 1e-9, JSON.stringify(s))
  await app.shot(join(outDir, 'regua-2.png'))

  // 4) Esc cancela no meio; apagar uma; limpar
  await app.click(pts[0].x, pts[0].y)
  await app.sleep(300)
  await app.key('Escape')
  await app.sleep(200)
  check('Esc cancela a medição em andamento', !(await app.eval(`return ${V}.engine.ruler.started`)))
  await app.eval(`document.querySelector('[data-testid=ruler-list] button[aria-label="Apagar medição"]').click()`)
  await app.sleep(300)
  check('apagar uma medição', (await app.eval(`return ${V}.engine.rulerList().length`)) === 1)
  await app.eval(`${V}.engine.clearMeasures()`)
  await app.sleep(200)
  check('limpar medições remove linhas e rótulos', (await app.eval(`return ${V}.engine.rulerList().length + document.querySelectorAll('.po-ruler-label').length`)) === 0)
  await app.eval(`${V}.setTool('select')`)
  await app.sleep(200)
  check('sair da ferramenta esconde o marcador', await app.eval(`const el = document.querySelector('.po-snap'); return !el || el.parentElement.style.display === 'none'`))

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
