// Status criados por IFC + somador de parâmetro por status (por IFC).
// Uso: node tests/e2e/built-status.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { copyFileSync, mkdirSync, rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
mkdirSync(join(tmp, 'src'), { recursive: true })
const a = join(tmp, 'src', 'ESTRUTURA-A.ifc')
const b = join(tmp, 'src', 'ESTRUTURA-B.ifc')
copyFileSync(ifc, a)
copyFileSync(ifc, b)
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9346 })
const P = 'window.__po.useProjects.getState()'
const V = 'window.__po.useViewer.getState()'
const results = []
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'OK  ' : 'FALHA', name, extra))
const setSelect = (sel, value) =>
  app.eval(`const s = ${sel}; const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true }))`)
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(a)}, ${JSON.stringify(b)}])`)
  await app.waitFor(`${P}.files.length === 2 && ${P}.files.every(f => f.versions.at(-1).status === 'ready')`, { timeout: 600000, interval: 1000 })
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 2`, { timeout: 180000 })
  await app.sleep(1500)
  const M = await app.eval(`const ms = [...${V}.models.values()].sort((x, y) => x.fileName.localeCompare(y.fileName)); return { A: ms[0].modelId, B: ms[1].modelId, fA: ms[0].fileId, fB: ms[1].fileId }`)

  await app.eval(`document.querySelector('nav [aria-label="Construído"]').click()`)
  await app.sleep(800)
  check('seletor de IFC no topo do Construído', await app.eval(`return !!document.querySelector('select[aria-label="IFC do painel Construído"]')`))

  // ---- criar status "Fabricado" só no IFC A ----
  await app.eval(`[...document.querySelectorAll('aside button')].find(b => b.textContent.trim() === 'Status').click()`)
  await app.sleep(500)
  await app.eval(`
    const blk = [...document.querySelectorAll('[data-testid=status-model]')].find(el => el.textContent.includes('-A'));
    const inp = blk.querySelector('input[aria-label="Nome do novo status"]');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(inp, 'Fabricado'); inp.dispatchEvent(new Event('input', { bubbles: true }));`)
  await app.sleep(100)
  await app.eval(`[...document.querySelectorAll('[data-testid=status-model]')].find(el => el.textContent.includes('-A')).querySelector('form').requestSubmit()`)
  await app.sleep(500)
  const rows = await app.eval(`return [...document.querySelectorAll('[data-testid=status-model]')].map(el => el.querySelectorAll('tbody tr').length)`)
  check('IFC A ganhou o status (4), IFC B continua com 3', rows[0] === 4 && rows[1] === 3, JSON.stringify(rows))
  await app.shot(join(outDir, 'st-dialog.png'))
  await app.key('Escape')
  await app.sleep(300)

  // ---- botões de status por IFC ----
  const nButtons = async () => app.eval(`return document.querySelectorAll('[data-testid=status-buttons] button').length`)
  await app.eval(`${V}.select(new Map([[${JSON.stringify(M.A)}, new Set([${await app.eval(`return ${V}.models.get(${JSON.stringify(M.A)}).index.elements.find(e => e.c === 'IfcBeam').id`)}])]]))`)
  await app.sleep(300)
  await setSelect(`document.querySelector('select[aria-label="IFC do painel Construído"]')`, M.A)
  await app.sleep(400)
  const nA = await nButtons()
  await setSelect(`document.querySelector('select[aria-label="IFC do painel Construído"]')`, M.B)
  await app.sleep(400)
  const nB = await nButtons()
  check('botões: IFC A mostra 4 status, IFC B mostra 3', nA === 4 && nB === 3, `${nA} / ${nB}`)
  await setSelect(`document.querySelector('select[aria-label="IFC do painel Construído"]')`, M.A)
  await app.sleep(400)

  // ---- marcar um conjunto inteiro como Fabricado ----
  const asm = await app.eval(`
    const st = ${V}; const m = st.models.get(${JSON.stringify(M.A)});
    const head = m.index.elements.find(e => e.c === 'IfcElementAssembly' && m.index.elements.length);
    // pega um conjunto com várias peças pela árvore
    const walk = (n) => { if (n.c === 'IfcElementAssembly' && n.ch?.length > 3) return n; for (const c of n.ch ?? []) { const r = walk(c); if (r) return r } };
    const node = walk(m.index.tree[0]);
    const ids = []; const col = (n) => { ids.push(n.id); (n.ch ?? []).forEach(col) }; col(node);
    st.select(new Map([[m.modelId, new Set(ids)]]));
    const w = ids.map(id => m.byId.get(id)).filter(e => e.c !== 'IfcElementAssembly').reduce((s, e) => s + (Number(e.p['Tekla Quantity']?.['Net weight']) || 0), 0);
    return { n: ids.length, gids: ids.map(id => m.byId.get(id).g), w }`)
  await app.sleep(400)
  await app.eval(`[...document.querySelectorAll('[data-testid=status-buttons] button')].find(b => b.textContent.includes('Fabricado')).click()`)
  await app.sleep(700)
  const marked = await app.eval(`const s = window.__po.useWork.getState().statuses; const g = ${JSON.stringify(asm.gids)}; const k = s.get(g[0])?.status; return { k, all: g.every(x => s.get(x)?.status === k), label: k }`)
  check('conjunto marcado com o status criado', marked.all && marked.k?.startsWith('st-'), JSON.stringify(marked))

  // ---- somador ----
  const sumBlocks = await app.eval(`return [...document.querySelectorAll('[data-testid=sum-model]')].map(el => ({ name: el.querySelector('.font-medium').textContent, field: el.querySelector('select').value }))`)
  check('somador mostra só o IFC A (filtro de IFC)', sumBlocks.length === 1 && sumBlocks[0].name.includes('-A'), JSON.stringify(sumBlocks))
  check('somador sugere o peso automaticamente', /weight/i.test(sumBlocks[0]?.field ?? ''), sumBlocks[0]?.field)
  const fabSum = await app.eval(`
    const key = window.__po.useWork.getState().statuses.get(${JSON.stringify(asm.gids[1])}).status;
    return document.querySelector('[data-testid=sum-model] td[data-status="' + key + '"]')?.textContent`)
  const expected = asm.w.toLocaleString('pt-BR', { maximumFractionDigits: Math.abs(asm.w) >= 1000 ? 1 : Math.abs(asm.w) >= 1 ? 2 : 4 })
  check('soma do peso no status Fabricado = peso das peças do conjunto', fabSum === expected, `${fabSum} (esperado ${expected})`)
  await app.shot(join(outDir, 'st-soma.png'))

  // parâmetro do somador é por IFC
  await setSelect(`document.querySelector('[data-testid=sum-model] select')`, 'Tekla Quantity.Length')
  await app.sleep(500)
  const saved = await app.eval(`const f = (await window.api.data.loadAll()).files; return Object.fromEntries(f.map(x => [x.name, x.built ?? null]))`)
  const sA = Object.entries(saved).find(([k]) => k.includes('-A'))[1]
  const sB = Object.entries(saved).find(([k]) => k.includes('-B'))[1]
  check('parâmetro do somador e status salvos por arquivo (B intacto)', sA?.sumField === 'Tekla Quantity.Length' && sA?.statuses?.some((s) => s.label === 'Fabricado') && !sB, JSON.stringify({ A: sA?.sumField, B: sB }))

  // ---- legenda do 3D por status ----
  await app.eval(`${V}.setColorMode({ kind: 'status' })`)
  await app.sleep(800)
  const legend = await app.eval(`return ${V}.legend`)
  const fabItem = legend?.items.find((i) => i.label === 'Fabricado')
  // o IFC B é cópia do A (mesmos GlobalIds) e o status é por GlobalId: conta nos dois modelos
  const expectedCount = await app.eval(`const g = new Set(${JSON.stringify(asm.gids)}); return ${V}.refs.filter(r => g.has(r.el.g)).length`)
  check('legenda do 3D inclui o status criado com contagem', !!fabItem && fabItem.count === expectedCount, `${JSON.stringify(fabItem)} esperado ${expectedCount}`)
  await app.shot(join(outDir, 'st-legenda.png'))

  // ---- apagar o status: elementos voltam a "Não iniciado" ----
  await app.eval(`window.confirm = () => true`)
  await app.eval(`[...document.querySelectorAll('aside button')].find(b => b.textContent.trim() === 'Status').click()`)
  await app.sleep(500)
  await app.eval(`[...document.querySelectorAll('[data-testid=status-model]')][0].querySelector('button[title="Apagar status"]').click()`)
  await app.sleep(800)
  const after = await app.eval(`const s = window.__po.useWork.getState().statuses; return ${JSON.stringify(asm.gids)}.filter(g => s.get(g)).length`)
  check('apagar o status volta as peças para "Não iniciado"', after === 0, `${after} ainda com status`)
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
