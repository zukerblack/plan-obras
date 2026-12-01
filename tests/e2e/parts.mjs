// Configuração de conjunto e peça POR IFC: dois IFCs abertos juntos, cada um com sua regra.
// Uso: node tests/e2e/parts.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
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
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9344 })
const P = 'window.__po.useProjects.getState()'
const V = 'window.__po.useViewer.getState()'
const results = []
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'OK  ' : 'FALHA', name, extra))
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(a)}, ${JSON.stringify(b)}])`)
  await app.waitFor(`${P}.files.length === 2 && ${P}.files.every(f => f.versions.at(-1).status === 'ready')`, { timeout: 600000, interval: 1000 })
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador'`)
  await app.waitFor(`${V}.models.size === 2`, { timeout: 180000 })
  await app.sleep(1500)

  const ids = await app.eval(`
    const ms = [...${V}.models.values()].sort((x, y) => x.fileName.localeCompare(y.fileName));
    const beam = ms[0].index.elements.find(e => e.c === 'IfcBeam' && e.p['Tekla Common']?.['Part mark'] && e.p['Tekla Common']?.['Assembly mark']);
    return { A: { modelId: ms[0].modelId, fileId: ms[0].fileId }, B: { modelId: ms[1].modelId, fileId: ms[1].fileId }, id: beam.id,
             part: beam.p['Tekla Common']['Part mark'], mark: beam.p['Tekla Common']['Assembly mark'], name: beam.n }`)

  // IFC B: conjunto por Assembly mark e SEM parâmetro de peça. IFC A fica no automático.
  await app.eval(`${P}.updateFile(${JSON.stringify(ids.B.fileId)}, { assembly: { mode: 'param', field: 'Tekla Common.Assembly mark', partField: '@none' } })`)
  await app.sleep(300)

  await app.eval(`document.querySelector('nav [aria-label="Propriedades"]').click()`)
  const propsOf = async (modelId) => {
    await app.eval(`${V}.select(new Map([[${JSON.stringify(modelId)}, new Set([${ids.id}])]]))`)
    await app.sleep(500)
    return app.eval(`return document.querySelector('aside')?.textContent ?? ''`)
  }
  const tA = await propsOf(ids.A.modelId)
  check('IFC A: peça pelo Part mark (sugerido automaticamente)', tA.includes(`Peça (Tekla Common.Part mark)${ids.part}`), `${ids.part}`)
  const mA = tA.match(/Conjunto \(Tekla Common\.Assembly mark\)([^—]+)— (\d+) peças/)
  check('IFC A: conjunto físico (agregação) com nome pelo Assembly mark', !!mA && mA[1].trim() === ids.mark && Number(mA[2]) < 60, mA?.[0])
  await app.shot(join(outDir, 'parts-props-A.png'))

  const tB = await propsOf(ids.B.modelId)
  check('IFC B: sem parâmetro de peça, mostra o nome do elemento', tB.includes(`Peça${ids.name}`), ids.name)
  const mB = tB.match(/Conjunto \(Tekla Common\.Assembly mark\)([^—]+)— (\d+) peças/)
  check('IFC B: conjunto por parâmetro junta todos com a mesma marca', !!mB && mB[1].trim() === ids.mark && Number(mB[2]) > Number(mA?.[2] ?? 0), mB?.[0])

  // seleção de um conjunto inteiro -> resumo por peça
  await app.eval(`${V}.setAssemblyMode(true)`)
  await app.eval(`${V}.select(new Map([[${JSON.stringify(ids.A.modelId)}, new Set([${ids.id}])]])); `)
  await app.eval(`document.querySelector('button[title$=": opções"][title^="Seleção de conjunto"]').click()`)
  await app.sleep(200)
  await app.eval(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.includes('Selecionar conjunto da seleção')).click()`)
  await app.sleep(500)
  const tSum = await app.eval(`return document.querySelector('aside')?.textContent ?? ''`)
  check('resumo do conjunto lista as peças pelo Part mark', tSum.includes('1 conjunto(s)') && tSum.includes('Peças (Tekla Common.Part mark)') && tSum.includes(ids.part), tSum.slice(0, 160))

  // tela de configuração com os dois IFCs, cada um com sua escolha
  await app.eval(`document.querySelector('button[title$=": opções"][title^="Seleção de conjunto"]').click()`)
  await app.sleep(200)
  await app.eval(`[...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent.includes('Configurar conjuntos e peças')).click()`)
  await app.sleep(800)
  const blocks = await app.eval(`return [...document.querySelectorAll('[data-testid=assembly-model]')].map(el => ({
      name: el.querySelector('.font-medium')?.textContent,
      part: el.querySelector('select[aria-label="Parâmetro que identifica a peça"]')?.value,
      text: el.textContent }))`)
  check('tela mostra os 2 IFCs', blocks.length === 2, blocks.map((x) => x.name).join(' | '))
  const bA = blocks.find((x) => x.name.includes('-A'))
  const bB = blocks.find((x) => x.name.includes('-B'))
  check('IFC A na tela: peça = Part mark, com exemplos', bA?.part === 'Tekla Common.Part mark' && /Exemplos: .*\w/.test(bA.text.split('Peça')[1] ?? ''), bA?.part)
  check('IFC B na tela: peça = nenhum', bB?.part === '@none', bB?.part)
  await app.shot(join(outDir, 'parts-config.png'))

  // trocar a peça do IFC A pela tela (select) e ver valer só para ele
  await app.eval(`const s = [...document.querySelectorAll('[data-testid=assembly-model]')].find(el => el.textContent.includes('-A')).querySelector('select[aria-label="Parâmetro que identifica a peça"]');
    const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'Tekla Common.Assembly mark'); s.dispatchEvent(new Event('change', { bubbles: true }))`)
  await app.sleep(500)
  const saved = await app.eval(`const all = (await window.api.data.loadAll()).files; return Object.fromEntries(all.map(f => [f.name, f.assembly ?? null]))`)
  const sA = Object.entries(saved).find(([k]) => k.includes('-A'))?.[1]
  const sB = Object.entries(saved).find(([k]) => k.includes('-B'))?.[1]
  check('salvo por arquivo: A mudou a peça, B continua como estava', sA?.partField === 'Tekla Common.Assembly mark' && sB?.partField === '@none' && sB?.mode === 'param', JSON.stringify(saved))
  console.log('erros', JSON.stringify(app.consoleErrors.slice(0, 5)))
} catch (e) {
  console.log('ERRO', e.message)
  results.push(false)
} finally {
  console.log(`${results.filter(Boolean).length}/${results.length} ok`)
  await app.close()
  process.exit(results.every(Boolean) ? 0 : 1)
}
