// Configuração antiga (contornos ligados, sem renderV) deve passar a contornos desligados uma única vez.
// Uso: node tests/e2e/edges-migration.mjs <pasta-temp>
import { launch } from './driver.mjs'
import { join } from 'node:path'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

const [, , tmp] = process.argv
const ud = join(tmp, 'ud-mig')
rmSync(ud, { recursive: true, force: true })
mkdirSync(ud, { recursive: true })
writeFileSync(join(ud, 'config.json'), JSON.stringify({ userName: 'teste', dataDir: join(tmp, 'data-mig'), quality: 'alta', navSpeed: 1, showEdges: true }))
let ok = false
const app = await launch({ appDir: process.cwd(), dataDir: join(tmp, 'data-mig'), userData: ud, port: 9343 })
try {
  await app.waitFor(`window.__po?.useSettings.getState().settings`)
  const s = await app.eval(`return window.__po.useSettings.getState().settings`)
  const saved = JSON.parse(readFileSync(join(ud, 'config.json'), 'utf8'))
  ok = s.showEdges === false && saved.showEdges === false && saved.renderV === 2 && saved.userName === 'teste'
  console.log(ok ? 'OK' : 'FALHA', 'migração', JSON.stringify({ app: s.showEdges, arquivo: saved }))
} finally {
  await app.close()
  process.exit(ok ? 0 : 1)
}
