// Compartilhar configurações: exporta num "computador" e importa em outro (pastas de dados separadas).
// Uso: node tests/e2e/config-share.mjs <arquivo.ifc> <pasta-prints> <pasta-temp>
import { launch } from './driver.mjs'
import { join, basename } from 'node:path'
import { existsSync, readFileSync, rmSync } from 'node:fs'

const [, , ifc, outDir, tmp] = process.argv
for (const d of ['dataA', 'udA', 'dataB', 'udB']) rmSync(join(tmp, d), { recursive: true, force: true })
const cfg = join(tmp, 'teste.planobras-config.json')
rmSync(cfg, { force: true })
const P = 'window.__po.useProjects.getState()'
const results = []
const check = (name, ok, extra = '') => (results.push(ok), console.log(ok ? 'OK  ' : 'FALHA', name, extra))
const clickText = (app, text) => app.eval(`[...document.querySelectorAll('[data-testid=config-share] button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}).click()`)
const openSettings = async (app) => {
  await app.eval(`document.querySelector('button[aria-label="Configurações"]').click()`)
  await app.sleep(500)
}
const ifcName = basename(ifc)

// ---------- computador A: configura e exporta ----------
let app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'dataA'), userData: join(tmp, 'udA'), port: 9371, env: { PLANOBRAS_TEST_CONFIG_SAVE: cfg } })
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files.length === 1`)
  await app.eval(`const s = ${P}; const f = s.files[0];
    s.updateFile(f.id, { discipline: 'Estrutura', offset: [2, 0, 1], assembly: { mode: 'param', field: 'Tekla Common.Assembly mark' },
      built: { sumField: 'Tekla Quantity.Weight', statuses: [{ key: 'liberado', label: 'Liberado p/ montagem', color: '#8844ff', progress: 30 }] } });
    s.saveFilter({ id: 'c1', projectId: ${JSON.stringify(pid)}, name: 'Liberação', kind: 'color', color: { field: 'Liberação 441.Status', colors: { OK: '#00aa00' } }, group: { mode: 'and', rules: [] }, createdAt: '2026-12-01' });
    s.saveFilter({ id: 'f1', projectId: ${JSON.stringify(pid)}, name: 'Vigas', group: { mode: 'and', rules: [{ field: 'Categoria', op: 'eq', value: 'IfcBeam' }] }, createdAt: '2026-12-01' });
    localStorage.setItem('tree-levels', JSON.stringify(['Liberação 441.Status'])); localStorage.setItem('gantt-critical', 'true');
    window.__po.useTheme.getState().setMode('dark'); await window.__po.useSettings.getState().update({ quality: 'baixa', navSpeed: 1.7 })`)
  await app.eval(`await window.api.statuses.set(${JSON.stringify(pid)}, [
    { gid: '0aaaaaaaaaaaaaaaaaaaaa', status: 'construido', date: '2026-11-30', note: 'montado', updatedAt: '2026-11-30T10:00:00Z' },
    { gid: '0bbbbbbbbbbbbbbbbbbbbb', status: 'em-execucao', updatedAt: '2026-11-30T10:00:00Z' }])`)
  await app.eval(`location.hash = '#/projetos/${pid}'`)
  await app.sleep(800)
  await openSettings(app)
  check('seção "Compartilhar configurações" na tela de Configurações', await app.eval(`return !!document.querySelector('[data-testid=config-share]')`))
  check('projeto aberto já vem escolhido', (await app.eval(`return document.querySelector('select[aria-label="Projeto das configurações"]').value`)) === pid)
  await clickText(app, 'Exportar configurações…')
  await app.sleep(800)
  check('arquivo exportado', existsSync(cfg))
  const j = JSON.parse(readFileSync(cfg, 'utf8'))
  check(
    'arquivo leva filtros, filtro de cor, IFC e telas',
    j.format === 'planobras-config' &&
      j.project.filters.length === 2 &&
      j.project.files[0].name === ifcName &&
      j.ui['tree-levels'] &&
      j.theme === 'dark' &&
      j.project.statuses?.length === 2
  )
  check('arquivo não leva pasta de dados nem usuário', !JSON.stringify(j).includes('dataA') && !('userName' in j.app))
  await app.shot(join(outDir, 'config-export.png'))
} catch (e) {
  console.log('ERRO A', e.message)
  results.push(false)
} finally {
  await app.close()
}

// ---------- computador B: importa ----------
app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'dataB'), userData: join(tmp, 'udB'), port: 9372, env: { PLANOBRAS_TEST_CONFIG_OPEN: cfg } })
try {
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  const pid = await app.eval(`return ${P}.projects[0].id`)
  await app.eval(`await ${P}.importFiles(${JSON.stringify(pid)}, null, [${JSON.stringify(ifc)}])`)
  await app.waitFor(`${P}.files.length === 1`)
  await app.eval(`location.hash = '#/projetos/${pid}'`)
  await app.sleep(800)
  await openSettings(app)
  await clickText(app, 'Importar configurações…')
  await app.sleep(500)
  const preview = await app.eval(`return document.querySelector('[data-testid=config-preview]')?.textContent ?? ''`)
  check('mostra o que vem no arquivo antes de aplicar', /1 filtro\(s\) e 1 filtro\(s\) de cor/.test(preview), preview.slice(0, 120))
  await app.shot(join(outDir, 'config-import.png'))
  await app.eval(`[...document.querySelectorAll('[data-testid=config-preview] button')].find(b => b.textContent.trim() === 'Aplicar configurações').click()`)
  await app.sleep(800)
  check('confirma a importação', /importadas/.test(await app.eval(`return document.querySelector('[data-testid=config-share] [role=status]')?.textContent ?? ''`)))
  await app.sleep(3000) // recarrega a tela
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  await app.sleep(500)
  const r = await app.eval(`const s = ${P}; const f = s.files[0]; return {
    filters: s.filters.map(x => x.name + ':' + (x.kind ?? 'filter') + ':' + (x.projectId === ${JSON.stringify(pid)})).sort(),
    f: { d: f.discipline, o: f.offset, a: f.assembly, b: f.built },
    tree: localStorage.getItem('tree-levels'), crit: localStorage.getItem('gantt-critical'),
    theme: window.__po.useTheme.getState().mode, html: document.documentElement.dataset.theme,
    q: window.__po.useSettings.getState().settings.quality, nav: window.__po.useSettings.getState().settings.navSpeed,
    dataDir: window.__po.useSettings.getState().settings.dataDir, st: await window.api.statuses.list(${JSON.stringify(pid)}) }`)
  check('filtros e filtro de cor no projeto', JSON.stringify(r.filters) === JSON.stringify(['Liberação:color:true', 'Vigas:filter:true']), JSON.stringify(r.filters))
  check(
    'IFC reconhecido pelo nome recebe conjuntos, status, somador, disciplina e deslocamento',
    r.f.d === 'Estrutura' &&
      r.f.o?.[0] === 2 &&
      r.f.a?.field === 'Tekla Common.Assembly mark' &&
      r.f.b?.sumField === 'Tekla Quantity.Weight' &&
      r.f.b?.statuses?.[0]?.label === 'Liberado p/ montagem'
  )
  check('preferências de tela (árvore, Gantt)', r.tree === JSON.stringify(['Liberação 441.Status']) && r.crit === 'true')
  const st = Object.fromEntries(r.st.map((x) => [x.gid, x]))
  check(
    'status de cada peça importado (com data e observação)',
    st['0aaaaaaaaaaaaaaaaaaaaa']?.status === 'construido' && st['0aaaaaaaaaaaaaaaaaaaaa']?.note === 'montado' && st['0bbbbbbbbbbbbbbbbbbbbb']?.status === 'em-execucao',
    JSON.stringify(r.st)
  )
  check('tema escuro aplicado', r.theme === 'dark' && r.html === 'dark')
  check('preferências do app (qualidade, navegação)', r.q === 'baixa' && r.nav === 1.7)
  check('pasta de dados deste computador mantida', r.dataDir.includes('dataB'))
  // importar de novo não duplica (substitui pelo nome)
  await openSettings(app)
  await clickText(app, 'Importar configurações…')
  await app.sleep(400)
  await app.eval(`[...document.querySelectorAll('[data-testid=config-preview] button')].find(b => b.textContent.trim() === 'Aplicar configurações').click()`)
  await app.sleep(3500)
  await app.waitFor(`window.__po?.useProjects.getState().loaded`)
  check('importar de novo não duplica filtros', (await app.eval(`return ${P}.filters.length`)) === 2)
  console.log('erros', JSON.stringify(app.consoleErrors.slice(0, 5)))
  if (app.consoleErrors.length) results.push(false)
} catch (e) {
  console.log('ERRO B', e.message)
  results.push(false)
} finally {
  console.log(`${results.filter(Boolean).length}/${results.length} ok`)
  await app.close()
  process.exit(results.every(Boolean) ? 0 : 1)
}
