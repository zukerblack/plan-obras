import { BrowserWindow, dialog, ipcMain, shell, app } from 'electron'
import { copyFile, cp, readdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import * as db from './db'
import * as repo from './repo'
import { enqueue, resumePending } from './queue'
import { dataDir, getSettings, ifcPath, saveSettings } from './settings'
import type { AppSettings, ElementStatus, EntityKind, FolderNode, IfcFile, Project, ScheduleTask } from '../shared/types'

const pendingOpen: string[] = []

export function queueOpenIfc(paths: string[]) {
  const ifcs = paths.filter((p) => p.toLowerCase().endsWith('.ifc') && existsSync(p))
  if (!ifcs.length) return
  pendingOpen.push(...ifcs)
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('app:open-ifc')
}

const win = (e: Electron.IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender) ?? undefined

export function registerIpc() {
  ipcMain.handle('data:loadAll', () => db.loadAll())

  ipcMain.handle('data:put', (_e, kind: EntityKind, entity: { id: string; projectId?: string }) => {
    db.putEntity(kind, entity)
    if (kind !== 'project' && entity.projectId && kind !== 'file') repo.touchProject(entity.projectId)
  })

  ipcMain.handle('data:remove', async (_e, kind: EntityKind, id: string) => {
    if (kind === 'project') return repo.deleteProject(id)
    if (kind === 'folder') return repo.deleteFolder(id)
    if (kind === 'file') return repo.deleteFile(id)
    if (kind === 'task') return repo.deleteTask(id)
    db.deleteEntity(kind, id)
  })

  ipcMain.handle('files:import', (_e, projectId: string, folderId: string | null, paths: string[], targetFileId?: string) => repo.importIfcs(projectId, folderId, paths, targetFileId))
  ipcMain.handle('files:deleteVersion', (_e, fileId: string, version: number) => repo.deleteVersion(fileId, version))
  ipcMain.handle('files:retry', (_e, fileId: string, version: number) => enqueue(fileId, version))
  ipcMain.handle('files:pickIfc', async (e) => {
    const r = await dialog.showOpenDialog(win(e)!, {
      title: 'Enviar arquivos IFC',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'IFC', extensions: ['ifc'] }]
    })
    return r.canceled ? [] : r.filePaths
  })
  ipcMain.handle('files:download', async (e, fileId: string, version: number) => {
    const f = db.getEntity<IfcFile>('file', fileId)
    if (!f) return false
    const v = f.versions.find((x) => x.version === version)
    const base = f.name.replace(/\.ifc$/i, '')
    const r = await dialog.showSaveDialog(win(e)!, {
      title: 'Baixar IFC original',
      defaultPath: join(app.getPath('downloads'), f.versions.length > 1 ? `${base}_v${version}.ifc` : v?.originalName ?? f.name),
      filters: [{ name: 'IFC', extensions: ['ifc'] }]
    })
    if (r.canceled || !r.filePath) return false
    await copyFile(ifcPath(f.projectId, fileId, version), r.filePath)
    return true
  })
  ipcMain.handle('files:showInFolder', (_e, fileId: string, version: number) => {
    const f = db.getEntity<IfcFile>('file', fileId)
    if (f) shell.showItemInFolder(ifcPath(f.projectId, fileId, version))
  })

  ipcMain.handle('statuses:list', (_e, projectId: string) => db.listStatuses(projectId))
  ipcMain.handle('statuses:set', (_e, projectId: string, entries: ElementStatus[]) => db.setStatuses(projectId, entries))
  ipcMain.handle('links:list', (_e, projectId: string) => db.listLinks(projectId))
  ipcMain.handle('links:set', (_e, projectId: string, taskId: string, gids: string[], mode: 'add' | 'remove' | 'replace') =>
    db.setLinks(projectId, taskId, gids, mode)
  )
  ipcMain.handle('tasks:replaceAll', (_e, projectId: string, tasks: ScheduleTask[]) => {
    for (const t of db.listEntities<ScheduleTask>('task', projectId)) repo.deleteTask(t.id)
    db.transaction(() => tasks.forEach((t) => db.putEntity('task', t)))
  })
  ipcMain.handle('activity:list', (_e, projectId: string) => db.listActivity(projectId))
  ipcMain.handle('activity:add', (_e, projectId: string, text: string) => db.addActivity(projectId, getSettings().userName, text))

  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:set', (_e, patch: Partial<AppSettings>) => saveSettings(patch))
  ipcMain.handle('settings:openDataDir', () => shell.openPath(dataDir()))
  ipcMain.handle('settings:chooseDataDir', async (e) => {
    const r = await dialog.showOpenDialog(win(e)!, { title: 'Escolher pasta de dados do Plan Obras', properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    const target = r.filePaths[0]
    const current = dataDir()
    if (target.toLowerCase() === current.toLowerCase()) return null
    const targetHasData = existsSync(join(target, 'planobras.db'))
    if (!targetHasData && existsSync(join(current, 'planobras.db'))) {
      const answer = await dialog.showMessageBox(win(e)!, {
        type: 'question',
        buttons: ['Copiar dados atuais', 'Começar vazia', 'Cancelar'],
        defaultId: 0,
        cancelId: 2,
        title: 'Nova pasta de dados',
        message: 'A pasta escolhida está vazia. Copiar os projetos atuais para ela?'
      })
      if (answer.response === 2) return null
      if (answer.response === 0) {
        db.getDb().exec('PRAGMA wal_checkpoint(TRUNCATE)')
        for (const entry of await readdir(current)) await cp(join(current, entry), join(target, entry), { recursive: true })
      }
    }
    saveSettings({ dataDir: target })
    const data = db.loadAll()
    resumePending(data.files)
    return { settings: getSettings(), data }
  })

  ipcMain.handle('project:export', async (e, projectId: string) => {
    const r = await dialog.showOpenDialog(win(e)!, { title: 'Exportar projeto para a pasta…', properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    const out = await repo.exportProject(projectId, r.filePaths[0])
    shell.showItemInFolder(out)
    return out
  })
  ipcMain.handle('project:import', async (e) => {
    const r = await dialog.showOpenDialog(win(e)!, { title: 'Importar projeto (pasta .planobras)', properties: ['openDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    if (!(await repo.isExportFolder(r.filePaths[0]))) throw new Error('Esta pasta não é uma exportação do Plan Obras (falta planobras-export.json).')
    return repo.importProject(r.filePaths[0])
  })

  // arquivo de configurações compartilhável (.planobras-config.json)
  ipcMain.handle('config:save', async (e, text: string, suggested: string) => {
    // testes automáticos: grava direto, sem a janela do Windows
    const testPath = process.env.PLANOBRAS_TEST_CONFIG_SAVE
    if (testPath) return (await writeFile(testPath, text, 'utf8'), testPath)
    const r = await dialog.showSaveDialog(win(e)!, {
      title: 'Exportar configurações',
      defaultPath: join(app.getPath('documents'), suggested),
      filters: [{ name: 'Configurações do Plan Obras', extensions: ['json'] }]
    })
    if (r.canceled || !r.filePath) return null
    await writeFile(r.filePath, text, 'utf8')
    return r.filePath
  })
  ipcMain.handle('config:open', async (e) => {
    const testPath = process.env.PLANOBRAS_TEST_CONFIG_OPEN
    if (testPath) return { path: testPath, text: await readFile(testPath, 'utf8') }
    const r = await dialog.showOpenDialog(win(e)!, {
      title: 'Importar configurações',
      properties: ['openFile'],
      filters: [{ name: 'Configurações do Plan Obras', extensions: ['json'] }]
    })
    if (r.canceled || !r.filePaths[0]) return null
    return { path: r.filePaths[0], text: await readFile(r.filePaths[0], 'utf8') }
  })

  ipcMain.handle('app:takePendingOpen', () => pendingOpen.splice(0))
  ipcMain.handle('app:version', () => app.getVersion())
}

export function seedIfEmpty() {
  if (db.getMeta('seeded')) return
  db.setMeta('seeded', '1')
  if (db.loadAll().projects.length) return
  const now = new Date().toISOString()
  const id = crypto.randomUUID()
  const p: Project = {
    id,
    name: 'Meu primeiro projeto',
    description: 'Projeto criado automaticamente. Envie seus IFCs pelo Explorador ou crie outros projetos.',
    favorite: false,
    archived: false,
    createdAt: now,
    createdBy: getSettings().userName,
    updatedAt: now
  }
  db.putEntity('project', p)
  for (const name of ['Arquitetura', 'Estrutura', 'Instalações']) {
    const f: FolderNode = { id: crypto.randomUUID(), projectId: id, parentId: null, name }
    db.putEntity('folder', f)
  }
}
