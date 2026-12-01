import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { userInfo } from 'node:os'
import type { AppSettings } from '../shared/types'

/** Configurações ficam em %APPDATA%/Plan Obras/config.json; os dados, na pasta escolhida (padrão Documentos\PlanObras). */

const configPath = () => join(app.getPath('userData'), 'config.json')

function defaults(): AppSettings {
  let user = 'Usuário'
  try {
    user = userInfo().username || user
  } catch {
    /* sem usuário do sistema */
  }
  return {
    userName: user,
    dataDir: process.env.PLANOBRAS_DATA_DIR || join(app.getPath('documents'), 'PlanObras'),
    quality: 'alta',
    navSpeed: 1,
    // contornos do pós-processamento serrilham: desligados por padrão (imagem igual à do movimento)
    showEdges: false,
    renderV: 2
  }
}

let cached: AppSettings | null = null

export function getSettings(): AppSettings {
  if (cached) return cached
  let stored: Partial<AppSettings> = {}
  try {
    if (existsSync(configPath())) stored = JSON.parse(readFileSync(configPath(), 'utf8'))
  } catch {
    stored = {}
  }
  cached = { ...defaults(), ...stored }
  if ((stored.renderV ?? 1) < 2) {
    // configuração antiga ligava os contornos por padrão: troca pelo novo padrão uma única vez
    cached.showEdges = false
    cached.renderV = 2
    try {
      mkdirSync(app.getPath('userData'), { recursive: true })
      writeFileSync(configPath(), JSON.stringify(cached, null, 2))
    } catch {
      /* segue com o padrão em memória */
    }
  }
  mkdirSync(cached.dataDir, { recursive: true })
  return cached
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  cached = { ...getSettings(), ...patch }
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(configPath(), JSON.stringify(cached, null, 2))
  mkdirSync(cached.dataDir, { recursive: true })
  return cached
}

export const dataDir = () => getSettings().dataDir
export const projectDir = (projectId: string) => join(dataDir(), 'projetos', projectId)
export const fileDir = (projectId: string, fileId: string) => join(projectDir(projectId), 'arquivos', fileId)
export const cacheDir = (projectId: string, fileId: string) => join(projectDir(projectId), 'cache', fileId)
export const ifcPath = (projectId: string, fileId: string, version: number) => join(fileDir(projectId, fileId), `v${version}.ifc`)
export const fragPath = (projectId: string, fileId: string, version: number) => join(cacheDir(projectId, fileId), `v${version}.frag`)
export const indexPath = (projectId: string, fileId: string, version: number) =>
  join(cacheDir(projectId, fileId), `v${version}.index.json`)
