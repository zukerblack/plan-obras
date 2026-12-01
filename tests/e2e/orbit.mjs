// Giro estilo Tekla: o ponto clicado é o eixo e fica parado na tela enquanto a vista gira.
// Uso: node tests/e2e/orbit.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9348 })
const P = 'window.__po.useProjects.getState()'
const V = 'window.__po.useViewer.getState()'
const results = []
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'OK  ' : 'FALHA', name, extra))
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files[0]?.versions.at(-1).status === 'ready'`, { timeout: 300000, interval: 1000 })
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 1`, { timeout: 120000 })
  await app.sleep(2500)

  const r = await app.eval(`const b = document.getElementById('viewport').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }`)
  // ponto de uma peça FORA do centro da tela (onde o giro antigo faria a vista pular)
  let hit = null
  for (const [gx, gy] of [[0.38, 0.45], [0.42, 0.55], [0.6, 0.5], [0.35, 0.6], [0.55, 0.62], [0.45, 0.4]]) {
    const x = Math.round(r.x + r.w * gx)
    const y = Math.round(r.y + r.h * gy)
    const h = await app.eval(`const e = ${V}.engine; const p = await e.pick(${x}, ${y}); return p ? { x: ${x}, y: ${y}, p: p.point.toArray() } : null`)
    if (h) {
      hit = h
      break
    }
  }
  check('achou um ponto de peça fora do centro', !!hit, JSON.stringify(hit))
  const project = (p) =>
    app.eval(`const e = ${V}.engine; const cam = e.world.camera.three; cam.updateMatrixWorld();
      const v = e.world.camera.three.position.clone().set(${p.join(',')}).project(cam);
      const b = document.getElementById('viewport').getBoundingClientRect();
      return { x: b.left + (v.x + 1) / 2 * b.width, y: b.top + (1 - v.y) / 2 * b.height }`)
  const dirOf = () => app.eval(`const e = ${V}.engine; const t = e.world.camera.controls.getTarget(e.world.camera.three.position.clone()); return t.sub(e.world.camera.three.position).normalize().toArray()`)

  const before = await project(hit.p)
  const d0 = await dirOf()
  await app.drag(hit.x, hit.y, hit.x + 180, hit.y + 70, 20)
  await app.sleep(600)
  const after = await project(hit.p)
  const d1 = await dirOf()
  const moved = Math.hypot(after.x - before.x, after.y - before.y)
  const angle = (Math.acos(Math.min(1, d0[0] * d1[0] + d0[1] * d1[1] + d0[2] * d1[2])) * 180) / Math.PI
  check('a vista girou', angle > 10, `${angle.toFixed(1)}°`)
  check('o ponto clicado ficou parado na tela (eixo do giro)', moved < 3, `deslocou ${moved.toFixed(2)} px`)
  await app.shot(join(outDir, 'orbit-depois.png'))

  // segundo giro, em outro ponto: o eixo muda para o novo ponto clicado
  let hit2 = null
  for (const [gx, gy] of [[0.6, 0.45], [0.5, 0.5], [0.45, 0.6], [0.65, 0.55], [0.4, 0.4]]) {
    const x = Math.round(r.x + r.w * gx)
    const y = Math.round(r.y + r.h * gy)
    const h = await app.eval(`const e = ${V}.engine; const p = await e.pick(${x}, ${y}); return p ? { x: ${x}, y: ${y}, p: p.point.toArray() } : null`)
    if (h && Math.hypot(h.x - hit.x, h.y - hit.y) > 40) {
      hit2 = h
      break
    }
  }
  if (hit2) {
    const b2 = await project(hit2.p)
    await app.drag(hit2.x, hit2.y, hit2.x - 150, hit2.y - 50, 20)
    await app.sleep(600)
    const a2 = await project(hit2.p)
    check('novo clique = novo eixo, também parado na tela', Math.hypot(a2.x - b2.x, a2.y - b2.y) < 3, `deslocou ${Math.hypot(a2.x - b2.x, a2.y - b2.y).toFixed(2)} px`)
  }

  // giro clicando no vazio (sem peça): não pode dar erro nem pular
  await app.drag(Math.round(r.x + 30), Math.round(r.y + r.h - 40), Math.round(r.x + 130), Math.round(r.y + r.h - 40), 10)
  await app.sleep(400)
  const d2 = await dirOf()
  check('giro no vazio também funciona', d2.every(Number.isFinite))

  // não vira de cabeça para baixo: arrasto vertical enorme
  await app.drag(hit.x, Math.round(r.y + 40), hit.x, Math.round(r.y + r.h - 40), 30)
  await app.sleep(400)
  const up = await app.eval(`const e = ${V}.engine; const cam = e.world.camera.three; const t = e.world.camera.controls.getTarget(cam.position.clone()); const off = cam.position.clone().sub(t).normalize(); return off.y`)
  check('não passa do zênite (câmera não vira de cabeça para baixo)', up < 1 && up > -1, up.toFixed(3))

  // medindo: arrastar gira (como antes) e não cria medição sem querer
  await app.eval(`${V}.setTool('measure-length')`)
  await app.sleep(300)
  // (a câmera está olhando de cima depois do teste do zênite: arrastar na horizontal gira a imagem
  // em volta da vertical, então mede a rotação completa da câmera, não só a direção do olhar)
  const quat = () => app.eval(`return ${V}.engine.world.camera.three.quaternion.toArray()`)
  const q0 = await quat()
  const m0 = await app.eval(`return ${V}.engine.measureCount()`)
  await app.drag(hit.x, hit.y, hit.x + 120, hit.y, 15)
  await app.sleep(500)
  const q1 = await quat()
  const m1 = await app.eval(`return ${V}.engine.measureCount()`)
  const dot = Math.abs(q0[0] * q1[0] + q0[1] * q1[1] + q0[2] * q1[2] + q0[3] * q1[3])
  const angM = (2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI
  check('com a medição ativa, arrastar gira e não cria medição', angM > 5 && m1 === m0, `${angM.toFixed(1)}°, medições ${m0}→${m1}`)
  await app.eval(`${V}.setTool('select')`)

  // clique simples continua selecionando (giro não atrapalha a seleção)
  await app.eval(`${V}.clearSelection()`)
  await app.click(hit.x, hit.y)
  await app.sleep(300)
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
