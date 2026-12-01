// Teste E2E das funções do visualizador com um IFC real.
// Uso: node tests/e2e/features.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
rmSync(join(tmp, 'data'), { recursive: true, force: true })
rmSync(join(tmp, 'ud'), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9336 })
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const results = []
const check = (name, ok, extra = '') => {
  results.push({ name, ok })
  log(ok ? 'OK    ' : 'FALHOU', name, extra)
}
const V = 'window.__po.useViewer.getState()'
const wait = (ms) => `await new Promise(r => setTimeout(r, ${ms}))`
const modelExpr = `(() => { const s = ${V}; const m = [...s.models.values()][0]; return s.engine.fragments.list.get(m.modelId) })()`

try {
  await app.waitFor(`window.__po && window.__po.useProjects.getState().loaded`)
  const pid = await app.eval(`return window.__po.useProjects.getState().projects[0].id`)
  await app.eval(`await window.__po.useProjects.getState().importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(
    `(() => { const f = window.__po.useProjects.getState().files[0]; const v = f && f.versions.at(-1); if (v?.status === 'error') throw new Error(v.error); return v?.status === 'ready' })()`,
    { timeout: 600000, interval: 1000 }
  )
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 1`, { timeout: 120000 })
  await app.sleep(2500)

  const idCheck = await app.eval(`
    const s = ${V}; const m = [...s.models.values()][0]; const model = ${modelExpr}
    const sample = m.index.elements.slice(0, 50)
    const guids = await model.getGuidsByLocalIds(sample.map(e => e.id))
    return sample.filter((e, i) => guids[i] === e.g).length + '/' + sample.length`)
  check('localId do 3D bate com o índice de propriedades', idCheck === '50/50', idCheck)

  const vp = await app.eval(`const r = document.getElementById('viewport').getBoundingClientRect(); return {x: r.left + r.width/2, y: r.top + r.height/2}`)
  let picked = 0
  for (const [dx, dy] of [[0, 0], [30, 20], [-40, 10], [60, -30], [-80, -40], [100, 40], [-120, 60]]) {
    await app.click(vp.x + dx, vp.y + dy)
    await app.sleep(500)
    picked = await app.eval(`let n = 0; for (const [,s] of ${V}.selection) n += s.size; return n`)
    if (picked) break
  }
  check('Clique seleciona elemento no 3D', picked === 1, `selecionados=${picked}`)
  await app.eval(`document.querySelector('[aria-label="Propriedades"]').click()`)
  await app.sleep(600)
  const propsText = await app.eval(`return document.querySelector('aside')?.innerText.slice(0, 400) ?? ''`)
  check('Painel de propriedades mostra dados do elemento', /GlobalId/.test(propsText) && /Categoria/.test(propsText), propsText.replace(/\n/g, ' | ').slice(0, 140))
  await app.shot(join(outDir, 'f-selecao.png'))

  const topCat = await app.eval(`const c = {}; for (const r of ${V}.refs) c[r.el.c] = (c[r.el.c]||0)+1; return Object.entries(c).sort((a,b)=>b[1]-a[1])[0]`)
  const nIso = await app.eval(`
    const s = ${V}; const map = new Map()
    for (const r of s.refs) if (r.el.c === ${JSON.stringify(topCat[0])}) { if (!map.has(r.modelId)) map.set(r.modelId, new Set()); map.get(r.modelId).add(r.el.id) }
    s.clearSelection(); s.isolate(map); ${wait(1500)}
    return (await ${modelExpr}.getItemsByVisibility(true)).length`)
  check(`Isolar por categoria (${topCat[0]})`, nIso > 0 && nIso <= topCat[1] + 5, `visíveis=${nIso} esperado≈${topCat[1]}`)
  await app.shot(join(outDir, 'f-isolar.png'))
  await app.eval(`${V}.undoStep(); ${wait(1500)}`)
  const afterUndo = await app.eval(`return (await ${modelExpr}.getItemsByVisibility(false)).length`)
  check('Desfazer restaura visibilidade', afterUndo === 0, `ocultos=${afterUndo}`)

  await app.eval(`${V}.setColorMode({kind:'param', field:'@categoria'}); ${wait(1500)}`)
  const legend = await app.eval(`return ${V}.legend?.items.length ?? 0`)
  check('Colorir por parâmetro gera legenda', legend > 0, `itens=${legend}`)
  await app.shot(join(outDir, 'f-cores.png'))
  await app.eval(`const s = ${V}; const r = s.refs[0]; s.select(new Map([[r.modelId, new Set([r.el.id])]])); ${wait(800)}; s.clearSelection(); ${wait(900)}`)
  const hl = await app.eval(`return (await ${modelExpr}.getHighlightItemIds()).length`)
  check('Cores continuam após selecionar e limpar seleção', hl > 0, `destacados=${hl}`)
  await app.eval(`${V}.setColorMode({kind:'none'}); ${wait(1000)}`)
  const hl2 = await app.eval(`return (await ${modelExpr}.getHighlightItemIds()).length`)
  check('Tirar cores limpa o destaque', hl2 === 0, `destacados=${hl2}`)

  await app.eval(`${V}.setGhost(70); ${wait(1200)}`)
  await app.shot(join(outDir, 'f-transparencia.png'))
  await app.eval(`${V}.setGhost(0); ${wait(800)}`)

  await app.eval(`${V}.engine.addAxisPlane('z'); ${wait(1200)}`)
  check('Plano de corte criado', (await app.eval(`return ${V}.engine.planes().length`)) === 1)
  await app.shot(join(outDir, 'f-corte.png'))
  await app.eval(`${V}.engine.clearPlanes(); ${wait(500)}`)

  const marked = await app.eval(`
    const s = ${V}; const gids = s.refs.slice(0, Math.floor(s.refs.length/2)).map(r => r.el.g)
    await window.__po.useWork.getState().setStatus(gids, 'construido', '2026-11-20')
    s.setColorMode({kind:'status'}); ${wait(1500)}
    return window.__po.useWork.getState().statuses.size`)
  check('Status de construído gravado', marked > 0, `com status=${marked}`)
  await app.eval(`document.querySelector('[aria-label="Construído"]').click()`)
  await app.sleep(700)
  const builtText = await app.eval(`return document.querySelector('aside')?.innerText ?? ''`)
  check('Painel Construído mostra avanço', /Avanço físico/.test(builtText), (builtText.match(/\d+[.,]?\d*%/) || [''])[0])
  await app.shot(join(outDir, 'f-construido.png'))
  const persisted = await app.eval(`return (await window.api.statuses.list(${JSON.stringify(pid)})).length`)
  check('Status persistido no SQLite', persisted === marked, `${persisted}`)

  const csv = 'codigo;nome;inicio;fim;pai\n1;Estrutura;2026-11-01;2027-02-28;\n1.1;Primeira metade;2026-11-01;2026-12-15;1\n1.2;Segunda metade;2026-12-16;2027-02-28;1\n'
  await app.eval(`document.querySelector('[aria-label="Cronograma 4D"]').click()`)
  await app.sleep(500)
  await app.eval(`
    const input = document.querySelector('aside input[type=file]')
    const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(csv)}], 'crono.csv', { type: 'text/csv' }))
    input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }))
    ${wait(1500)}`)
  const tasks = await app.eval(`return window.__po.useProjects.getState().tasks.length`)
  check('Importar cronograma CSV', tasks === 3, `tarefas=${tasks}`)
  const linked = await app.eval(`
    const s = ${V}; const t = window.__po.useProjects.getState().tasks
    const t11 = t.find(x => x.code === '1.1'), t12 = t.find(x => x.code === '1.2')
    const half = Math.floor(s.refs.length/2)
    await window.__po.useWork.getState().link(t11.id, s.refs.slice(0, half).map(r => r.el.g), 'replace')
    await window.__po.useWork.getState().link(t12.id, s.refs.slice(half).map(r => r.el.g), 'replace')
    ${wait(800)}
    const L = window.__po.useWork.getState().links
    return L.get(t11.id).size + L.get(t12.id).size`)
  const total = await app.eval(`return ${V}.refs.length`)
  check('Vincular elementos às tarefas', linked === total, `${linked}/${total}`)
  await app.eval(`${V}.setColorMode({kind:'none'}); ${V}.setSim({ active: true, date: '2026-12-20', mode: 'ghost', compare: true }); ${wait(2000)}`)
  const simLegend = await app.eval(`return JSON.stringify(${V}.legend)`)
  check('Simulação 4D calcula estados', /Em execução/.test(simLegend), simLegend.slice(0, 200))
  await app.shot(join(outDir, 'f-4d.png'))
  await app.eval(`${V}.setSim({ active: false }); ${wait(800)}`)

  await app.eval(`
    // o painel de Vistas começa fechado (mais tela para o modelo): abre como o usuário faria
    document.querySelector('button[title="Mostrar painel de vistas"]')?.click(); ${wait(400)}
    const btn = [...document.querySelectorAll('button')].find(b => b.title === 'Salvar vista atual'); btn.click()
    ${wait(400)}
    document.querySelector('[role=dialog] form').requestSubmit(); ${wait(900)}`)
  const views = await app.eval(`const v = window.__po.useProjects.getState().views; return v.length + ':' + (v[0]?.thumb?.length ?? 0)`)
  check('Salvar vista com miniatura', /^1:\d{4,}/.test(views), views)

  await app.eval(`${V}.setTool('measure-length')`)
  await app.sleep(400)
  // dois pontos que acertam peças (estrutura metálica tem muitos vãos; o enquadramento muda com o tamanho da área)
  const pts = []
  for (let dy = -80; dy <= 80 && pts.length < 2; dy += 8)
    for (let dx = -160; dx <= 160 && pts.length < 2; dx += 8) {
      const x = vp.x + dx
      const y = vp.y + dy
      if (pts.length === 1 && Math.hypot(x - pts[0].x, y - pts[0].y) < 80) continue
      if (await app.eval(`return !!(await ${V}.engine.pick(${x}, ${y}))`)) pts.push({ x, y })
    }
  // como a pessoa faz: leva o mouse até o ponto (a medição calcula o ponto ao mover) e clica
  await app.mouse('mouseMoved', pts[0].x, pts[0].y)
  await app.sleep(300)
  await app.click(pts[0].x, pts[0].y)
  await app.sleep(600)
  await app.mouse('mouseMoved', pts[1].x, pts[1].y)
  await app.sleep(300)
  await app.click(pts[1].x, pts[1].y)
  await app.sleep(900)
  const meas = await app.eval(`return ${V}.engine.measureCount()`)
  check('Medição de distância', meas >= 1, `medições=${meas}`)
  await app.shot(join(outDir, 'f-medicao.png'))
  await app.eval(`${V}.setTool('select')`)

  await app.eval(`window.__po.useTheme.getState().setMode('dark'); ${wait(900)}`)
  await app.shot(join(outDir, 'f-escuro.png'))
  check('Tema escuro aplicado', (await app.eval(`return document.documentElement.dataset.theme`)) === 'dark')
  await app.eval(`window.__po.useTheme.getState().setMode('light')`)

  check('Sem erros no console', app.consoleErrors.length === 0, JSON.stringify(app.consoleErrors.slice(0, 5)))
} catch (e) {
  log('ERRO NO TESTE', e.message)
  await app.shot(join(outDir, 'f-falha.png')).catch(() => {})
  log(JSON.stringify(app.consoleErrors.slice(0, 8)))
  results.push({ name: 'execução', ok: false })
} finally {
  const failed = results.filter((r) => !r.ok)
  log(`RESUMO: ${results.length - failed.length}/${results.length} ok`)
  await app.close()
  process.exit(failed.length ? 1 : 0)
}
