import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile, cp } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import * as db from './db'
import { enqueue } from './queue'
import { fileDir, cacheDir, getSettings, ifcPath, projectDir } from './settings'
import type { AllData, EntityKind, FileVersion, FolderNode, IfcFile, Project, ScheduleTask } from '../shared/types'

/** Regras de negócio que mexem em banco + disco (importar IFC, excluir, exportar/importar projeto). */

const user = () => getSettings().userName

export function touchProject(projectId: string) {
  const p = db.getEntity<Project>('project', projectId)
  if (p) db.putEntity('project', { ...p, updatedAt: new Date().toISOString() })
}

export async function importIfcs(projectId: string, folderId: string | null, paths: string[], targetFileId?: string): Promise<IfcFile[]> {
  const touched: IfcFile[] = []
  for (const src of paths) {
    if (!src.toLowerCase().endsWith('.ifc')) continue
    const name = basename(src)
    const st = await stat(src)
    const all = db.listEntities<IfcFile>('file', projectId)
    const existing = targetFileId ? all.find((f) => f.id === targetFileId) : all.find((f) => f.folderId === folderId && f.name.toLowerCase() === name.toLowerCase())
    const file: IfcFile = existing ?? { id: randomUUID(), projectId, folderId, name, versions: [] }
    const version = file.versions.length ? Math.max(...file.versions.map((v) => v.version)) + 1 : 1
    await mkdir(fileDir(projectId, file.id), { recursive: true })
    await copyFile(src, ifcPath(projectId, file.id, version))
    const v: FileVersion = {
      version,
      sizeBytes: st.size,
      uploadedAt: new Date().toISOString(),
      uploadedBy: user(),
      originalName: name,
      status: 'queued',
      progress: 0,
      stage: 'Na fila'
    }
    file.versions = [...file.versions, v]
    if (!file.discipline) file.discipline = guessDiscipline(name, folderId ? db.getEntity<FolderNode>('folder', folderId)?.name : undefined)
    db.putEntity('file', file)
    db.addActivity(projectId, user(), version > 1 ? `Nova versão v${version} de "${name}" enviada` : `IFC "${name}" enviado`)
    touched.push(file)
    enqueue(file.id, version)
  }
  if (touched.length) touchProject(projectId)
  return touched
}

function guessDiscipline(name: string, folder?: string): string | undefined {
  const s = `${folder ?? ''} ${name}`.toUpperCase()
  if (/\bARQ|ARQUIT/.test(s)) return 'Arquitetura'
  if (/\bEST|ESTRUT|METALIC|TEKLA/.test(s)) return 'Estrutura'
  if (/\bHID|HIDR|SANIT|PLUV/.test(s)) return 'Hidráulica'
  if (/\bELE|ELETR/.test(s)) return 'Elétrica'
  if (/\bMEC|HVAC|CLIMA/.test(s)) return 'Mecânica'
  return undefined
}

export async function deleteFile(fileId: string) {
  const f = db.getEntity<IfcFile>('file', fileId)
  if (!f) return
  db.deleteEntity('file', fileId)
  await rm(fileDir(f.projectId, fileId), { recursive: true, force: true })
  await rm(cacheDir(f.projectId, fileId), { recursive: true, force: true })
  db.addActivity(f.projectId, user(), `IFC "${f.name}" excluído`)
  touchProject(f.projectId)
}

export async function deleteVersion(fileId: string, version: number) {
  const f = db.getEntity<IfcFile>('file', fileId)
  if (!f) return null
  if (f.versions.length <= 1) {
    await deleteFile(fileId)
    return null
  }
  f.versions = f.versions.filter((v) => v.version !== version)
  db.putEntity('file', f)
  await rm(ifcPath(f.projectId, fileId, version), { force: true })
  await rm(join(cacheDir(f.projectId, fileId), `v${version}.frag`), { force: true })
  await rm(join(cacheDir(f.projectId, fileId), `v${version}.index.json`), { force: true })
  db.addActivity(f.projectId, user(), `Versão v${version} de "${f.name}" excluída`)
  return f
}

export async function deleteFolder(folderId: string) {
  const folder = db.getEntity<FolderNode>('folder', folderId)
  if (!folder) return
  const folders = db.listEntities<FolderNode>('folder', folder.projectId)
  const doomed = new Set([folderId])
  let grew = true
  while (grew) {
    grew = false
    for (const f of folders) {
      if (f.parentId && doomed.has(f.parentId) && !doomed.has(f.id)) {
        doomed.add(f.id)
        grew = true
      }
    }
  }
  for (const f of db.listEntities<IfcFile>('file', folder.projectId)) if (f.folderId && doomed.has(f.folderId)) await deleteFile(f.id)
  for (const id of doomed) db.deleteEntity('folder', id)
  db.addActivity(folder.projectId, user(), `Pasta "${folder.name}" excluída`)
}

export async function deleteProject(projectId: string) {
  db.deleteProjectData(projectId)
  await rm(projectDir(projectId), { recursive: true, force: true })
}

export function deleteTask(taskId: string) {
  const t = db.getEntity<ScheduleTask>('task', taskId)
  if (!t) return
  // remove também as subtarefas
  const all = db.listEntities<ScheduleTask>('task', t.projectId)
  const doomed = new Set([taskId])
  let grew = true
  while (grew) {
    grew = false
    for (const x of all) if (x.parentId && doomed.has(x.parentId) && !doomed.has(x.id)) (doomed.add(x.id), (grew = true))
  }
  for (const id of doomed) {
    db.deleteEntity('task', id)
    db.deleteTaskLinks(id)
  }
  // tira as dependências que apontavam para as tarefas excluídas
  for (const x of all) {
    if (doomed.has(x.id) || !x.predecessors?.some((p) => doomed.has(p.id))) continue
    db.putEntity('task', { ...x, predecessors: x.predecessors.filter((p) => !doomed.has(p.id)) })
  }
}

// ---------- Exportar / importar projeto (pasta autocontida) ----------

const EXPORT_MARK = 'planobras-export.json'

export async function exportProject(projectId: string, targetDir: string): Promise<string> {
  const p = db.getEntity<Project>('project', projectId)
  if (!p) throw new Error('Projeto não encontrado')
  const safe = p.name.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80)
  const out = join(targetDir, `${safe}.planobras`)
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  const kinds: EntityKind[] = ['folder', 'file', 'fedmodel', 'view', 'filter', 'task']
  const payload = {
    format: 1,
    exportedAt: new Date().toISOString(),
    project: p,
    entities: Object.fromEntries(kinds.map((k) => [k, db.listEntities(k, projectId)])),
    statuses: db.listStatuses(projectId),
    links: db.listLinks(projectId),
    activity: db.listActivity(projectId)
  }
  await writeFile(join(out, EXPORT_MARK), JSON.stringify(payload))
  if (existsSync(join(projectDir(projectId), 'arquivos'))) {
    await cp(join(projectDir(projectId), 'arquivos'), join(out, 'arquivos'), { recursive: true })
  }
  return out
}

export async function importProject(sourceDir: string): Promise<{ data: AllData; projectId: string }> {
  const raw = JSON.parse(await readFile(join(sourceDir, EXPORT_MARK), 'utf8'))
  const old: Project = raw.project
  // Sempre importa como um projeto novo (ids novos), para nunca sobrescrever um existente.
  const newId = randomUUID()
  const map = new Map<string, string>([[old.id, newId]])
  const remap = (id: string | null | undefined) => {
    if (!id) return id ?? null
    if (!map.has(id)) map.set(id, randomUUID())
    return map.get(id)!
  }
  const now = new Date().toISOString()
  db.putEntity('project', { ...old, id: newId, name: `${old.name} (importado)`, updatedAt: now, lastVisitedAt: undefined })
  const ents = raw.entities as Record<EntityKind, Record<string, unknown>[]>
  for (const f of ents.folder ?? []) db.putEntity('folder', { ...(f as unknown as FolderNode), id: remap(f.id as string)!, projectId: newId, parentId: remap(f.parentId as string | null) })
  for (const f of ents.file ?? []) {
    const file = f as unknown as IfcFile
    const nid = remap(file.id)!
    const versions = file.versions.map((v) => ({ ...v, status: 'queued' as const, progress: 0 }))
    db.putEntity('file', { ...file, id: nid, projectId: newId, folderId: remap(file.folderId), versions })
    const src = join(sourceDir, 'arquivos', file.id)
    if (existsSync(src)) await cp(src, fileDir(newId, nid), { recursive: true })
  }
  for (const m of ents.fedmodel ?? []) {
    const items = (m.items as { fileId: string; version: number | null }[]).map((i) => ({ ...i, fileId: remap(i.fileId)! }))
    db.putEntity('fedmodel', { ...m, id: remap(m.id as string)!, projectId: newId, items } as never)
  }
  for (const v of ents.view ?? []) {
    const state = v.state as { files: { fileId: string; version: number }[]; hiddenFiles: string[] }
    db.putEntity('view', {
      ...v,
      id: remap(v.id as string)!,
      projectId: newId,
      state: { ...state, files: state.files.map((x) => ({ ...x, fileId: remap(x.fileId)! })), hiddenFiles: state.hiddenFiles.map((x) => remap(x)!) }
    } as never)
  }
  for (const f of ents.filter ?? []) db.putEntity('filter', { ...f, id: remap(f.id as string)!, projectId: newId } as never)
  for (const t of ents.task ?? []) {
    // predecessoras apontam para ids de tarefas: remapeia também
    const preds = (t.predecessors as { id: string; type: string; lag: number }[] | undefined)?.map((p) => ({ ...p, id: remap(p.id)! })).filter((p) => p.id)
    db.putEntity('task', { ...t, id: remap(t.id as string)!, projectId: newId, parentId: remap(t.parentId as string | null), predecessors: preds } as never)
  }
  db.setStatuses(newId, raw.statuses ?? [])
  const byTask = new Map<string, string[]>()
  for (const l of raw.links ?? []) byTask.set(remap(l.taskId)!, [...(byTask.get(remap(l.taskId)!) ?? []), l.gid])
  for (const [taskId, gids] of byTask) db.setLinks(newId, taskId, gids, 'replace')
  db.addActivity(newId, user(), `Projeto importado de ${sourceDir}`)
  // Reprocessa os IFCs importados (o cache não vai no pacote, para ficar menor).
  for (const f of db.listEntities<IfcFile>('file', newId)) for (const v of f.versions) enqueue(f.id, v.version)
  return { data: db.loadAll(), projectId: newId }
}

export async function isExportFolder(dir: string) {
  try {
    return (await readdir(dir)).includes(EXPORT_MARK)
  } catch {
    return false
  }
}
