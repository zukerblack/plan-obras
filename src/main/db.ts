import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { dataDir } from './settings'
import type { Activity, AllData, ElementStatus, EntityKind, TaskLink } from '../shared/types'

/**
 * Banco SQLite local (planobras.db na pasta de dados).
 * Entidades pequenas (projeto, pasta, arquivo, vista...) ficam como JSON numa tabela genérica;
 * dados volumosos (status por elemento, vínculos de tarefas) têm tabelas próprias.
 */

let db: DatabaseSync | null = null
let openedAt = ''

export function getDb(): DatabaseSync {
  const path = join(dataDir(), 'planobras.db')
  if (db && openedAt === path) return db
  db?.close()
  db = new DatabaseSync(path)
  openedAt = path
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS entities (
      kind TEXT NOT NULL,
      id TEXT NOT NULL,
      project_id TEXT,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (kind, id)
    );
    CREATE INDEX IF NOT EXISTS entities_project ON entities(project_id);
    CREATE TABLE IF NOT EXISTS statuses (
      project_id TEXT NOT NULL,
      gid TEXT NOT NULL,
      status TEXT NOT NULL,
      date TEXT,
      note TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_id, gid)
    );
    CREATE TABLE IF NOT EXISTS task_links (
      project_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      gid TEXT NOT NULL,
      PRIMARY KEY (project_id, task_id, gid)
    );
    CREATE INDEX IF NOT EXISTS task_links_task ON task_links(task_id);
    CREATE TABLE IF NOT EXISTS activity (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      ts TEXT NOT NULL,
      user TEXT NOT NULL,
      text TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS activity_project ON activity(project_id, ts);
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
  `)
  return db
}

const kindsToKey: Record<EntityKind, keyof AllData> = {
  project: 'projects',
  folder: 'folders',
  file: 'files',
  fedmodel: 'fedmodels',
  view: 'views',
  filter: 'filters',
  task: 'tasks'
}

export function loadAll(): AllData {
  const out: AllData = { projects: [], folders: [], files: [], fedmodels: [], views: [], filters: [], tasks: [] }
  const rows = getDb().prepare('SELECT kind, data FROM entities').all() as { kind: EntityKind; data: string }[]
  for (const r of rows) {
    const key = kindsToKey[r.kind]
    if (key) (out[key] as unknown[]).push(JSON.parse(r.data))
  }
  return out
}

export function getEntity<T>(kind: EntityKind, id: string): T | null {
  const row = getDb().prepare('SELECT data FROM entities WHERE kind = ? AND id = ?').get(kind, id) as { data: string } | undefined
  return row ? (JSON.parse(row.data) as T) : null
}

export function listEntities<T>(kind: EntityKind, projectId: string): T[] {
  return (getDb().prepare('SELECT data FROM entities WHERE kind = ? AND project_id = ?').all(kind, projectId) as { data: string }[]).map(
    (r) => JSON.parse(r.data) as T
  )
}

export function putEntity<T extends { id: string; projectId?: string }>(kind: EntityKind, entity: T) {
  const projectId = kind === 'project' ? entity.id : (entity.projectId ?? null)
  getDb()
    .prepare(
      `INSERT INTO entities (kind, id, project_id, data, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(kind, id) DO UPDATE SET data = excluded.data, project_id = excluded.project_id, updated_at = excluded.updated_at`
    )
    .run(kind, entity.id, projectId, JSON.stringify(entity), new Date().toISOString())
}

export function deleteEntity(kind: EntityKind, id: string) {
  getDb().prepare('DELETE FROM entities WHERE kind = ? AND id = ?').run(kind, id)
}

export function deleteProjectData(projectId: string) {
  const d = getDb()
  d.prepare('DELETE FROM entities WHERE project_id = ?').run(projectId)
  d.prepare('DELETE FROM statuses WHERE project_id = ?').run(projectId)
  d.prepare('DELETE FROM task_links WHERE project_id = ?').run(projectId)
  d.prepare('DELETE FROM activity WHERE project_id = ?').run(projectId)
}

export function transaction(fn: () => void) {
  const d = getDb()
  d.exec('BEGIN')
  try {
    fn()
    d.exec('COMMIT')
  } catch (e) {
    d.exec('ROLLBACK')
    throw e
  }
}

// ---------- Status de construído ----------

export function listStatuses(projectId: string): ElementStatus[] {
  return (
    getDb().prepare('SELECT gid, status, date, note, updated_at FROM statuses WHERE project_id = ?').all(projectId) as {
      gid: string
      status: ElementStatus['status']
      date: string | null
      note: string | null
      updated_at: string
    }[]
  ).map((r) => ({ gid: r.gid, status: r.status, date: r.date ?? undefined, note: r.note ?? undefined, updatedAt: r.updated_at }))
}

export function setStatuses(projectId: string, entries: ElementStatus[]) {
  const d = getDb()
  const up = d.prepare(
    `INSERT INTO statuses (project_id, gid, status, date, note, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, gid) DO UPDATE SET status = excluded.status, date = excluded.date, note = excluded.note, updated_at = excluded.updated_at`
  )
  const del = d.prepare('DELETE FROM statuses WHERE project_id = ? AND gid = ?')
  transaction(() => {
    for (const e of entries) {
      // "Não iniciado" sem data/observação é o padrão: não precisa ocupar espaço.
      if (e.status === 'nao-iniciado' && !e.date && !e.note) del.run(projectId, e.gid)
      else up.run(projectId, e.gid, e.status, e.date ?? null, e.note ?? null, e.updatedAt)
    }
  })
}

// ---------- Vínculos tarefa <-> elemento ----------

export function listLinks(projectId: string): TaskLink[] {
  return (getDb().prepare('SELECT task_id, gid FROM task_links WHERE project_id = ?').all(projectId) as { task_id: string; gid: string }[]).map(
    (r) => ({ taskId: r.task_id, gid: r.gid })
  )
}

export function setLinks(projectId: string, taskId: string, gids: string[], mode: 'add' | 'remove' | 'replace') {
  const d = getDb()
  const ins = d.prepare('INSERT OR IGNORE INTO task_links (project_id, task_id, gid) VALUES (?, ?, ?)')
  const del = d.prepare('DELETE FROM task_links WHERE project_id = ? AND task_id = ? AND gid = ?')
  transaction(() => {
    if (mode === 'replace') d.prepare('DELETE FROM task_links WHERE project_id = ? AND task_id = ?').run(projectId, taskId)
    for (const g of gids) {
      if (mode === 'remove') del.run(projectId, taskId, g)
      else ins.run(projectId, taskId, g)
    }
  })
}

export function deleteTaskLinks(taskId: string) {
  getDb().prepare('DELETE FROM task_links WHERE task_id = ?').run(taskId)
}

// ---------- Atividade ----------

export function addActivity(projectId: string, user: string, text: string): Activity {
  const a: Activity = { id: randomUUID(), projectId, ts: new Date().toISOString(), user, text }
  getDb().prepare('INSERT INTO activity (id, project_id, ts, user, text) VALUES (?, ?, ?, ?, ?)').run(a.id, projectId, a.ts, user, text)
  return a
}

export function listActivity(projectId: string): Activity[] {
  return (
    getDb().prepare('SELECT id, project_id, ts, user, text FROM activity WHERE project_id = ? ORDER BY ts DESC LIMIT 500').all(projectId) as {
      id: string
      project_id: string
      ts: string
      user: string
      text: string
    }[]
  ).map((r) => ({ id: r.id, projectId: r.project_id, ts: r.ts, user: r.user, text: r.text }))
}

export function getMeta(key: string): string | null {
  const row = getDb().prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined
  return row?.value ?? null
}

export function setMeta(key: string, value: string) {
  getDb().prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}
