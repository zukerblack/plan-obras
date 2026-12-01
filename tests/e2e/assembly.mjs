// Modo de seleção de conjunto: clique numa peça seleciona o conjunto inteiro; configuração por IFC.
// Uso: node tests/e2e/assembly.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9341 })
const P = 'window.__po.useProjects.getState()'
const V = 'window.__po.useViewer.getState()'
const results = []
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'OK  ' : 'FALHA', name, extra))
const selSize = () => app.eval(`let n = 0; for (const s of ${V}.selection.values()) n += s.size; return n`)
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files[0]?.versions.at(-1).status === 'ready'`, { timeout: 300000, interval: 1000 })
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 1`, { timeout: 120000 })
  await app.sleep(2500)

  // acha um ponto da tela que acerta uma peça que pertence a um conjunto com várias peças
  const r = await app.eval(`const b = document.getElementById('viewport').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }`)
  let pt = null
  for (let gy = 0.3; gy <= 0.7 && !pt; gy += 0.05) {
    for (let gx = 0.3; gx <= 0.7 && !pt; gx += 0.05) {
      const x = Math.round(r.x + r.w * gx)
      const y = Math.round(r.y + r.h * gy)
      await app.click(x, y)
      await app.sleep(150)
      if ((await selSize()) === 1) {
        await app.eval(`window.__po.useViewer.getState().setAssemblyMode(true)`)
        await app.click(x, y)
        await app.sleep(200)
        const n = await selSize()
        await app.eval(`window.__po.useViewer.getState().setAssemblyMode(false)`)
        if (n > 1) pt = { x, y, n }
      }
    }
  }
  check('achou peça de conjunto na tela', !!pt, JSON.stringify(pt))
  if (pt) {
    // modo desligado: só a peça
    await app.click(pt.x, pt.y)
    await app.sleep(200)
    check('modo desligado seleciona 1 peça', (await selSize()) === 1)

    // liga pelo botão da toolbar
    await app.eval(`document.querySelector('button[aria-label^="Seleção de conjunto"]').click()`)
    await app.sleep(100)
    check('botão liga o modo', await app.eval(`return ${V}.assemblyMode`))
    await app.click(pt.x, pt.y)
    await app.sleep(300)
    const nIfc = await selSize()
    check('clique seleciona o conjunto (agregação IFC)', nIfc > 1, `${nIfc} peças`)
    const sameGroup = await app.eval(`
      const st = ${V}; const [mid, ids] = [...st.selection][0]; const m = st.models.get(mid);
      const arr = [...ids].map(id => m.byId.get(id)); return arr.some(e => e.c === 'IfcElementAssembly')`)
    check('seleção inclui o IfcElementAssembly do conjunto', sameGroup)
    await app.shot(join(outDir, 'asm-ifc.png'))

    // Ctrl no mesmo conjunto tira o conjunto
    await app.click(pt.x, pt.y, { modifiers: 2 })
    await app.sleep(300)
    check('Ctrl+clique tira o conjunto', (await selSize()) === 0)

    // configuração por parâmetro (Assembly mark) — salva no arquivo
    await app.eval(`const f = ${P}.files[0]; ${P}.updateFile(f.id, { assembly: { mode: 'param', field: 'Tekla Common.Assembly mark' } })`)
    await app.sleep(500)
    await app.click(pt.x, pt.y)
    await app.sleep(400)
    const nParam = await selSize()
    check('por Assembly mark seleciona todas as peças com a mesma marca', nParam >= nIfc - 1, `${nParam} peças (agregação: ${nIfc})`)
    const marks = await app.eval(`
      const st = ${V}; const [mid, ids] = [...st.selection][0]; const m = st.models.get(mid);
      return [...new Set([...ids].map(id => m.byId.get(id).p['Tekla Common']?.['Assembly mark']))]`)
    check('todas com a mesma marca', marks.length === 1, JSON.stringify(marks))

    // desligado no IFC = só a peça mesmo com o modo ligado
    await app.eval(`const f = ${P}.files[0]; ${P}.updateFile(f.id, { assembly: { mode: 'off' } })`)
    await app.sleep(500)
    await app.click(pt.x, pt.y)
    await app.sleep(300)
    check('regra "desligado" seleciona só a peça', (await selSize()) === 1)

    // persistiu no banco
    const saved = await app.eval(`return (await window.api.data.loadAll()).files[0].assembly`)
    check('regra salva no banco', saved?.mode === 'off', JSON.stringify(saved))
    await app.eval(`const f = ${P}.files[0]; ${P}.updateFile(f.id, { assembly: { mode: 'auto' } })`)

    // tela de configuração
    await app.eval(`document.querySelector('button[aria-label="Seleção de conjunto: LIGADA (clique seleciona o conjunto inteiro): opções"], button[title$=": opções"][title^="Seleção de conjunto"]').click()`)
    await app.sleep(300)
    await app.eval(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.includes('Configurar conjuntos e peças'))?.click()`)
    await app.sleep(600)
    const dlg = await app.eval(`return document.querySelector('[role=dialog]')?.textContent ?? ''`)
    check('tela de configuração abre', dlg.includes('Conjuntos e peças por IFC') && dlg.includes('Em uso'), dlg.slice(0, 200))
    await app.shot(join(outDir, 'asm-config.png'))
    await app.key('Escape')
    await app.sleep(300)

    // ---- painel Construído: lista de conjuntos ----
    await app.eval(`window.__po.useViewer.getState().clearSelection()`)
    await app.eval(`document.querySelector('nav [aria-label="Construído"]').click()`)
    await app.sleep(1200)
    const listText = await app.eval(`return document.querySelector('aside')?.textContent ?? ''`)
    const m = listText.match(/([\d.]+)\s*de\s*([\d.]+)\s*montados/)
    check('lista mostra os conjuntos do IFC', !!m && Number(m[2].replace(/\./g, '')) > 100, m?.[0])
    await app.shot(join(outDir, 'asm-lista.png'))

    // abre o primeiro grupo com vários conjuntos e marca UM deles como construído
    const before = await app.eval(`return window.__po.useWork.getState().statuses.size`)
    await app.eval(`document.querySelector('[data-testid=assembly-list] button[aria-label=Expandir]').click()`)
    await app.sleep(300)
    const rowInfo = await app.eval(`
      const sub = document.querySelector('[data-testid=assembly-list] .pl-6');
      const n = Number([...sub.querySelectorAll('span')].find(x => /pç$/.test(x.textContent))?.textContent.match(/\\d+/)?.[0] ?? 0);
      sub.querySelector('button[aria-label="Marcar como Construído"]').click();
      return { label: sub.textContent.slice(0, 40), n }`)
    await app.sleep(600)
    const after = await app.eval(`return window.__po.useWork.getState().statuses.size`)
    check('marcar um conjunto da lista grava o status das peças dele', after - before === rowInfo.n && rowInfo.n > 0, `${JSON.stringify(rowInfo)} → +${after - before} status`)
    const text2 = await app.eval(`return document.querySelector('aside')?.textContent ?? ''`)
    check('contador sobe para 1 montado', /(?<![\d.])1\s*de\s*[\d.]+\s*montados/.test(text2))
    const groupDone = await app.eval(`return document.querySelector('[data-testid=assembly-list] .pl-6').parentElement.querySelector('span[title="Prontos (100%) / conjuntos"]')?.textContent`)
    check('grupo mostra 1 construído e não os outros de mesmo nome', /^1\//.test(groupDone ?? ''), groupDone)

    // clique na peça (modo conjunto) + botão Construído do "Marcar seleção"
    await app.eval(`window.__po.useViewer.getState().setAssemblyMode(true)`)
    await app.click(pt.x, pt.y)
    await app.sleep(400)
    const head = await app.eval(`return [...document.querySelectorAll('aside h3')].map(h => h.textContent).find(t => t.includes('Marcar seleção'))`)
    check('cabeçalho mostra 1 conjunto selecionado', /1 conjunto/.test(head ?? ''), head)
    await app.eval(`[...document.querySelectorAll('aside section button')].find(b => b.textContent.trim() === 'Construído').click()`)
    await app.sleep(600)
    const text3 = await app.eval(`return document.querySelector('aside')?.textContent ?? ''`)
    check('clique na peça + Construído marca o conjunto (2 montados)', /(?<![\d.])2\s*de\s*[\d.]+\s*montados/.test(text3), text3.match(/[\d.]+\s*de\s*[\d.]+\s*montados/)?.[0])
    await app.eval(`window.__po.useViewer.getState().setColorMode({ kind: 'status' })`)
    await app.sleep(800)
    await app.shot(join(outDir, 'asm-montado.png'))
  }
  console.log('erros', JSON.stringify(app.consoleErrors.slice(0, 5)))
} catch (e) {
  console.log('ERRO', e.message)
  results.push(false)
} finally {
  console.log(`${results.filter(Boolean).length}/${results.length} ok`)
  await app.close()
  process.exit(results.every(Boolean) ? 0 : 1)
}
