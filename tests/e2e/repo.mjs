// Teste E2E de dados: pastas, versões, federado (2 IFCs juntos) e persistência após reiniciar.
// Uso: node tests/e2e/repo.mjs <ifc-a> <ifc-b> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { rmSync, existsSync, readdirSync } from 'node:fs'

const [, , ifcA, ifcB, outDir, tmp] = process.argv
for (const d of ['data', 'ud']) rmSync(join(tmp, d), { recursive: true, force: true })
const opts = { appDir: process.cwd(), dataDir: join(tmp, 'data'), userData: join(tmp, 'ud'), port: 9337 }
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const results = []
const check = (name, ok, extra = '') => {
  results.push({ name, ok })
  log(ok ? 'OK    ' : 'FALHOU', name, extra)
}
const P = 'window.__po.useProjects.getState()'
const J = JSON.stringify
const ready = (n) =>
  `(() => { const fs = ${P}.files; if (fs.some(f => f.versions.some(v => v.status === 'error'))) throw new Error('erro de conversão'); return fs.length >= ${n} && fs.every(f => f.versions.every(v => v.status === 'ready')) })()`

let app = await launch(opts)
let pid
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  check('Projeto inicial criado com pastas', (await app.eval(`return ${P}.folders.length`)) === 3)
  pid = await app.eval(`return ${P}.createProject({ name: 'Teste E2E', client: 'Cliente', city: 'Curitiba - PR', startDate: '2026-12-01', endDate: '2027-06-30' })`)
  await app.eval(`${P}.createFolder(${J(pid)}, 'Estrutura', null); ${P}.createFolder(${J(pid)}, 'Arquitetura', null)`)
  await app.sleep(300)
  const est = await app.eval(`return ${P}.folders.find(f => f.projectId === ${J(pid)} && f.name === 'Estrutura').id`)
  await app.eval(`await ${P}.importFiles(${J(pid)}, ${J(est)}, [${J(ifcA)}, ${J(ifcB)}])`)
  await app.waitFor(ready(2), { timeout: 900000, interval: 2000, label: 'conversão de 2 IFCs' })
  check('Dois IFCs enviados e convertidos na pasta', (await app.eval(`return ${P}.files.filter(f => f.folderId === ${J(est)}).length`)) === 2)
  const fileA = await app.eval(`return ${P}.files[0].id`)
  await app.eval(`await ${P}.importFiles(${J(pid)}, ${J(est)}, [${J(ifcB)}], ${J(fileA)})`)
  await app.waitFor(ready(2), { timeout: 900000, interval: 2000 })
  check('Nova versão cria v2', (await app.eval(`return ${P}.files.find(f => f.id === ${J(fileA)}).versions.length`)) === 2)
  await app.eval(`await ${P}.deleteVersion(${J(fileA)}, 2)`)
  check('Excluir versão volta para v1', (await app.eval(`return ${P}.files.find(f => f.id === ${J(fileA)}).versions.length`)) === 1)
  const arq = await app.eval(`return ${P}.folders.find(f => f.projectId === ${J(pid)} && f.name === 'Arquitetura').id`)
  await app.eval(`${P}.updateFile(${J(fileA)}, { folderId: ${J(arq)} })`)
  const fileIds = await app.eval(`return ${P}.files.filter(f => f.projectId === ${J(pid)}).map(f => f.id)`)
  await app.eval(
    `${P}.saveFedModel({ id: 'fed1', projectId: ${J(pid)}, name: 'Coordenação', items: ${J(fileIds)}.map(fileId => ({ fileId, version: null })), createdAt: new Date().toISOString() })`
  )
  await app.eval(`location.hash = '#/projetos/${pid}'`)
  await app.sleep(1000)
  await app.shot(join(outDir, 'r-projeto.png'))
  await app.eval(`location.hash = '#/projetos/${pid}/visualizador?modelo=fed1'`)
  await app.waitFor(`window.__po.useViewer.getState().models.size === 2`, { timeout: 300000, label: 'federado com 2 modelos' })
  await app.sleep(3500)
  const boxes = await app.eval(`
    const s = window.__po.useViewer.getState(); const out = []
    for (const [, m] of s.engine.fragments.list) { const b = m.box; out.push([b.min.toArray().map(v => Math.round(v)), b.max.toArray().map(v => Math.round(v))]) }
    return out`)
  log('caixas dos modelos', J(boxes))
  const overlap = boxes.length === 2 && [0, 1, 2].every((i) => boxes[0][0][i] <= boxes[1][1][i] + 5 && boxes[1][0][i] <= boxes[0][1][i] + 5)
  check('Federado: 2 IFCs abertos juntos e alinhados', overlap)
  await app.shot(join(outDir, 'r-federado.png'))
  await app.eval(`window.__po.useViewer.getState().toggleFile(${J(fileIds[1])}); await new Promise(r => setTimeout(r, 1500))`)
  await app.shot(join(outDir, 'r-federado-um-oculto.png'))
  const vis = await app.eval(
    `const s = window.__po.useViewer.getState(); const m = [...s.models.values()].find(x => x.fileId === ${J(fileIds[1])}); return (await s.engine.fragments.list.get(m.modelId).getItemsByVisibility(true)).length`
  )
  check('Ocultar um IFC do federado', vis === 0, `visíveis=${vis}`)
  await app.eval(`await window.__po.useWork.getState().setStatus(['GID-TESTE'], 'construido', '2026-12-01')`)
  await app.eval(`location.hash = '#/'`)
  await app.sleep(500)
} catch (e) {
  log('ERRO', e.message)
  await app.shot(join(outDir, 'r-falha.png')).catch(() => {})
  results.push({ name: 'execução 1', ok: false })
}
await app.close()

app = await launch(opts)
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const n = await app.eval(`const s = ${P}; return [s.projects.length, s.files.length, s.fedmodels.length, s.folders.length]`)
  check('Dados persistem após reiniciar', n[0] === 2 && n[1] === 2 && n[2] === 1 && n[3] === 5, J(n))
  check('Status de construído persiste', (await app.eval(`return (await window.api.statuses.list(${J(pid)})).length`)) === 1)
  const acts = await app.eval(`return (await window.api.activity.list(${J(pid)})).length`)
  check('Atividade registrada', acts >= 4, `${acts} eventos`)
  const files = readdirSync(join(tmp, 'data', 'projetos', pid, 'cache'))
  check('Arquivos convertidos e banco em disco', files.length === 2 && existsSync(join(tmp, 'data', 'planobras.db')))
  await app.eval(`window.__po.useTheme.getState().setMode('dark'); location.hash = '#/projetos/${pid}'`)
  await app.sleep(1200)
  await app.shot(join(outDir, 'r-projeto-escuro.png'))
  await app.eval(`location.hash = '#/'`)
  await app.sleep(800)
  await app.shot(join(outDir, 'r-projetos-escuro.png'))
  await app.eval(`window.__po.useTheme.getState().setMode('light')`)
} catch (e) {
  log('ERRO', e.message)
  results.push({ name: 'execução 2', ok: false })
}
const failed = results.filter((r) => !r.ok)
log(`RESUMO: ${results.length - failed.length}/${results.length} ok`)
await app.close()
process.exit(failed.length ? 1 : 0)
