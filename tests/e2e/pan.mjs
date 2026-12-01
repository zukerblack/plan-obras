// Mover (pan) estilo Trimble: o ponto agarrado fica grudado no cursor e voltar o mouse volta a vista ao início.
// Uso: node tests/e2e/pan.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9358 })
const P = 'window.__po.useProjects.getState()'
const V = 'window.__po.useViewer.getState()'
const results = []
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'OK  ' : 'FALHA', name, extra))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files[0]?.versions.at(-1).status === 'ready'`, { timeout: 300000, interval: 1000 })
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 1`, { timeout: 120000 })
  await app.sleep(2500)

  const r = await app.eval(`const b = document.getElementById('viewport').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }`)
  const findHit = async () => {
    for (const [gx, gy] of [[0.45, 0.5], [0.4, 0.55], [0.55, 0.45], [0.5, 0.6], [0.6, 0.55], [0.38, 0.45], [0.5, 0.4]]) {
      const x = Math.round(r.x + r.w * gx)
      const y = Math.round(r.y + r.h * gy)
      const h = await app.eval(`const p = await ${V}.engine.pick(${x}, ${y}); return p ? p.point.toArray() : null`)
      if (h) return { x, y, p: h }
    }
    return null
  }
  const project = (p) =>
    app.eval(`const e = ${V}.engine; const cam = e.world.camera.three; cam.updateMatrixWorld();
      const v = cam.position.clone().set(${p.join(',')}).project(cam); const b = document.getElementById('viewport').getBoundingClientRect();
      return { x: b.left + (v.x + 1) / 2 * b.width, y: b.top + (1 - v.y) / 2 * b.height }`)
  const camState = () => app.eval(`const c = ${V}.engine.world.camera.controls; return [...c.getPosition(${V}.engine.world.camera.three.position.clone(), true).toArray(), ...c.getTarget(${V}.engine.world.camera.three.position.clone(), true).toArray()]`)
  // arrasto com ida e volta, em passos, sem soltar
  const dragPath = async (button, pts, mods = 0) => {
    await app.mouse('mouseMoved', pts[0].x, pts[0].y, button === 'left' ? 'none' : 'none')
    await app.mouse('mousePressed', pts[0].x, pts[0].y, button, 1, mods)
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]
      const b = pts[i]
      for (let s = 1; s <= 12; s++) {
        await app.mouse('mouseMoved', a.x + ((b.x - a.x) * s) / 12, a.y + ((b.y - a.y) * s) / 12, button)
        await sleep(12)
      }
    }
    const last = pts[pts.length - 1]
    await app.mouse('mouseReleased', last.x, last.y, button)
    await sleep(400)
  }

  for (const button of ['middle', 'right']) {
    const hit = await findHit()
    if (!hit) {
      check(`[${button}] achou ponto de peça`, false)
      continue
    }
    const end = { x: hit.x + 170, y: hit.y - 90 }
    // 1) arrasta e solta: o ponto agarrado tem que estar sob o cursor
    await dragPath(button, [hit, end])
    const at = await project(hit.p)
    const off = Math.hypot(at.x - end.x, at.y - end.y)
    check(`[botão ${button === 'middle' ? 'do meio' : 'direito'}] ponto agarrado fica grudado no cursor`, off < 1.5, `distância ${off.toFixed(2)} px`)
    // 2) ida e volta sem soltar: a vista volta exatamente ao início
    const s0 = await camState()
    await dragPath(button, [end, { x: end.x - 220, y: end.y + 140 }, { x: end.x + 60, y: end.y - 40 }, end])
    const s1 = await camState()
    const diff = Math.max(...s0.map((v, i) => Math.abs(v - s1[i])))
    const scale = Math.max(...s0.map(Math.abs))
    check(`[botão ${button === 'middle' ? 'do meio' : 'direito'}] ida e volta: vista volta ao mesmo lugar`, diff < scale * 1e-6 + 1e-6, `diferença ${diff.toExponential(2)}`)
  }
  check('arrastar com o botão direito não abre o menu', (await app.eval(`return document.querySelectorAll('[role=menuitem]').length`)) === 0)

  // modo "mover" (mão): botão esquerdo também agarra
  await app.eval(`await ${V}.engine.setStdView('iso')`); await app.sleep(800)
  await app.eval(`${V}.setNavMode('pan')`)
  await app.sleep(200)
  const hit = await findHit()
  check('[modo mover] achou ponto', !!hit)
  if (hit) {
    const end = { x: hit.x - 140, y: hit.y + 60 }
    await dragPath('left', [hit, end])
    const at = await project(hit.p)
    check('[modo mover, botão esquerdo] ponto agarrado fica grudado no cursor', Math.hypot(at.x - end.x, at.y - end.y) < 1.5, `distância ${Math.hypot(at.x - end.x, at.y - end.y).toFixed(2)} px`)
  }
  await app.eval(`${V}.setNavMode('orbit')`)

  // girar com o esquerdo e voltar ao ponto inicial NÃO é clique (não seleciona)
  {
    await app.eval(`await ${V}.engine.setStdView('iso')`); await app.sleep(800)
    await app.eval(`${V}.clearSelection()`)
    const h = await findHit()
    if (h) {
      await dragPath('left', [h, { x: h.x + 120, y: h.y + 40 }, h])
      const n = await app.eval(`let n = 0; for (const s of ${V}.selection.values()) n += s.size; return n`)
      check('girar e voltar ao ponto inicial não seleciona a peça', n === 0, `${n} selecionado(s)`)
    }
  }

  // vista ortográfica também
  await app.eval(`${V}.setProjection('Orthographic')`)
  await app.sleep(800)
  await app.eval(`await ${V}.engine.setStdView('iso')`); await app.sleep(800)
  const hitO = await findHit()
  check('[ortográfica] achou ponto', !!hitO)
  if (hitO) {
    const end = { x: hitO.x + 120, y: hitO.y + 50 }
    await dragPath('middle', [hitO, end])
    const at = await project(hitO.p)
    check('[ortográfica] ponto agarrado fica grudado no cursor', Math.hypot(at.x - end.x, at.y - end.y) < 1.5, `distância ${Math.hypot(at.x - end.x, at.y - end.y).toFixed(2)} px`)
  }
  await app.eval(`${V}.setProjection('Perspective')`)
  await app.sleep(500)

  // clique direito sem arrastar continua abrindo o menu
  await app.eval(`await ${V}.engine.setStdView('iso')`); await app.sleep(800)
  const h2 = await findHit()
  check('[clique direito] achou ponto', !!h2)
  if (h2) {
    await app.click(h2.x, h2.y, { button: 'right' })
    await app.sleep(500)
    check('clique direito (sem arrastar) continua abrindo o menu', (await app.eval(`return document.querySelectorAll('[role=menuitem]').length`)) > 0)
    await app.key('Escape')
  }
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
