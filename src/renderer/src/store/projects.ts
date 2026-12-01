import { create } from 'zustand'
import { uid } from '@/lib/format'
import { useSettings } from './settings'
import { registerStatuses } from '@/model/statuses'
import { reschedule } from '@/model/cpm'
import type {
  AllData,
  EntityKind,
  FederatedModel,
  FileVersion,
  FolderNode,
  IfcFile,
  Project,
  ProjectInput,
  SavedFilter,
  SavedView,
  ScheduleTask
} from '@shared/types'

/**
 * Espelho em memória dos dados do banco (SQLite no processo main).
 * Toda alteração é aplicada aqui na hora (interface responsiva) e gravada via IPC.
 */

type Keyed = { id: string; projectId?: string }

interface ProjectsState extends AllData {
  loaded: boolean
  init: () => Promise<void>
  replaceAll: (data: AllData) => void

  createProject: (input: ProjectInput) => string
  updateProject: (id: string, input: Partial<ProjectInput>) => void
  deleteProject: (id: string) => Promise<void>
  toggleFavorite: (id: string) => void
  toggleArchived: (id: string) => void
  markVisited: (id: string) => void

  createFolder: (projectId: string, name: string, parentId: string | null) => void
  renameFolder: (id: string, name: string) => void
  moveFolder: (id: string, parentId: string | null) => void
  deleteFolder: (id: string) => Promise<void>

  importFiles: (projectId: string, folderId: string | null, paths: string[], targetFileId?: string) => Promise<void>
  updateFile: (id: string, patch: Partial<Pick<IfcFile, 'name' | 'discipline' | 'offset' | 'folderId' | 'assembly' | 'built'>>) => void
  deleteFile: (id: string) => Promise<void>
  deleteVersion: (fileId: string, version: number) => Promise<void>

  saveFedModel: (m: FederatedModel) => void
  deleteFedModel: (id: string) => void
  saveView: (v: SavedView) => void
  deleteView: (id: string) => void
  saveFilter: (f: SavedFilter) => void
  deleteFilter: (id: string) => void
  saveTask: (t: ScheduleTask) => void
  /** Grava várias tarefas e reagenda as dependentes (datas em cadeia, tarefas-resumo). */
  updateTasks: (projectId: string, changed: ScheduleTask[]) => void
  deleteTask: (id: string) => Promise<void>
  replaceTasks: (projectId: string, tasks: ScheduleTask[]) => Promise<void>
}

const listKey: Record<EntityKind, keyof AllData> = {
  project: 'projects',
  folder: 'folders',
  file: 'files',
  fedmodel: 'fedmodels',
  view: 'views',
  filter: 'filters',
  task: 'tasks'
}

const now = () => new Date().toISOString()

export const useProjects = create<ProjectsState>()((set, get) => {
  /** Grava (insere ou atualiza) uma entidade no estado e no banco. */
  function put<T extends Keyed>(kind: EntityKind, entity: T) {
    const key = listKey[kind]
    set((s) => {
      const list = s[key] as unknown as Keyed[]
      const exists = list.some((x) => x.id === entity.id)
      return { [key]: exists ? list.map((x) => (x.id === entity.id ? entity : x)) : [...list, entity] } as Partial<ProjectsState>
    })
    void window.api.data.put(kind, entity)
    if (kind !== 'project' && entity.projectId) touch(entity.projectId)
  }

  function drop(kind: EntityKind, id: string) {
    const key = listKey[kind]
    set((s) => ({ [key]: (s[key] as unknown as Keyed[]).filter((x) => x.id !== id) }) as Partial<ProjectsState>)
  }

  function touch(projectId: string) {
    set((s) => ({ projects: s.projects.map((p) => (p.id === projectId ? { ...p, updatedAt: now() } : p)) }))
  }

  const patchProject = (id: string, patch: Partial<Project>) => {
    const p = get().projects.find((x) => x.id === id)
    if (p) put('project', { ...p, ...patch })
  }

  const activity = (projectId: string, text: string) => void window.api.activity.add(projectId, text)

  return {
    projects: [],
    folders: [],
    files: [],
    fedmodels: [],
    views: [],
    filters: [],
    tasks: [],
    loaded: false,

    init: async () => {
      const data = await window.api.data.loadAll()
      set({ ...data, loaded: true })
      window.api.files.onUpdated((file) =>
        set((s) => ({
          files: s.files.some((f) => f.id === file.id) ? s.files.map((f) => (f.id === file.id ? file : f)) : [...s.files, file]
        }))
      )
    },
    replaceAll: (data) => set({ ...data }),

    createProject: (input) => {
      const id = uid()
      const t = now()
      put('project', {
        ...input,
        id,
        favorite: false,
        archived: false,
        createdAt: t,
        createdBy: useSettings.getState().settings?.userName ?? 'Usuário',
        updatedAt: t
      })
      activity(id, `Projeto "${input.name}" criado`)
      return id
    },
    updateProject: (id, input) => {
      patchProject(id, { ...input, updatedAt: now() })
      activity(id, 'Dados do projeto editados')
    },
    deleteProject: async (id) => {
      set((s) => ({
        projects: s.projects.filter((p) => p.id !== id),
        folders: s.folders.filter((f) => f.projectId !== id),
        files: s.files.filter((f) => f.projectId !== id),
        fedmodels: s.fedmodels.filter((f) => f.projectId !== id),
        views: s.views.filter((v) => v.projectId !== id),
        filters: s.filters.filter((f) => f.projectId !== id),
        tasks: s.tasks.filter((t) => t.projectId !== id)
      }))
      await window.api.data.remove('project', id)
    },
    toggleFavorite: (id) => patchProject(id, { favorite: !get().projects.find((p) => p.id === id)?.favorite }),
    toggleArchived: (id) => {
      const archived = !get().projects.find((p) => p.id === id)?.archived
      patchProject(id, { archived })
      activity(id, archived ? 'Projeto arquivado' : 'Projeto desarquivado')
    },
    markVisited: (id) => patchProject(id, { lastVisitedAt: now() }),

    createFolder: (projectId, name, parentId) => {
      put('folder', { id: uid(), projectId, parentId, name } satisfies FolderNode)
      activity(projectId, `Pasta "${name}" criada`)
    },
    renameFolder: (id, name) => {
      const f = get().folders.find((x) => x.id === id)
      if (f) put('folder', { ...f, name })
    },
    moveFolder: (id, parentId) => {
      const f = get().folders.find((x) => x.id === id)
      if (!f || id === parentId) return
      // impede mover uma pasta para dentro dela mesma
      let cur = parentId
      while (cur) {
        if (cur === id) return
        cur = get().folders.find((x) => x.id === cur)?.parentId ?? null
      }
      put('folder', { ...f, parentId })
    },
    deleteFolder: async (id) => {
      await window.api.data.remove('folder', id)
      const data = await window.api.data.loadAll()
      set({ folders: data.folders, files: data.files })
    },

    importFiles: async (projectId, folderId, paths, targetFileId) => {
      if (!paths.length) return
      const files = await window.api.files.import(projectId, folderId, paths, targetFileId)
      set((s) => {
        let list = s.files
        for (const f of files) list = list.some((x) => x.id === f.id) ? list.map((x) => (x.id === f.id ? f : x)) : [...list, f]
        return { files: list }
      })
      touch(projectId)
    },
    updateFile: (id, patch) => {
      const f = get().files.find((x) => x.id === id)
      if (f) put('file', { ...f, ...patch })
    },
    deleteFile: async (id) => {
      drop('file', id)
      await window.api.data.remove('file', id)
    },
    deleteVersion: async (fileId, version) => {
      const updated = await window.api.files.deleteVersion(fileId, version)
      if (updated) set((s) => ({ files: s.files.map((f) => (f.id === fileId ? updated : f)) }))
      else drop('file', fileId)
    },

    saveFedModel: (m) => put('fedmodel', m),
    deleteFedModel: (id) => {
      drop('fedmodel', id)
      void window.api.data.remove('fedmodel', id)
    },
    saveView: (v) => put('view', v),
    deleteView: (id) => {
      drop('view', id)
      void window.api.data.remove('view', id)
    },
    saveFilter: (f) => put('filter', f),
    deleteFilter: (id) => {
      drop('filter', id)
      void window.api.data.remove('filter', id)
    },
    saveTask: (t) => get().updateTasks(t.projectId, [t]),
    updateTasks: (projectId, changed) => {
      const map = new Map(get().tasks.filter((t) => t.projectId === projectId).map((t) => [t.id, t]))
      const touched = new Map<string, ScheduleTask>()
      for (const c of changed) {
        map.set(c.id, c)
        touched.set(c.id, c)
      }
      for (const m of reschedule([...map.values()])) touched.set(m.id, m)
      for (const t of touched.values()) put('task', t)
    },
    deleteTask: async (id) => {
      await window.api.data.remove('task', id)
      const data = await window.api.data.loadAll()
      set({ tasks: data.tasks })
    },
    replaceTasks: async (projectId, tasks) => {
      await window.api.tasks.replaceAll(projectId, tasks)
      set((s) => ({ tasks: [...s.tasks.filter((t) => t.projectId !== projectId), ...tasks] }))
    }
  }
})

export const latestVersion = (f: IfcFile): FileVersion => f.versions[f.versions.length - 1]

export const fileVersion = (f: IfcFile, version?: number | null): FileVersion =>
  (version ? f.versions.find((v) => v.version === version) : undefined) ?? latestVersion(f)

/** Endereço dos arquivos convertidos servidos pelo protocolo planobras://. */
export const fragUrl = (projectId: string, fileId: string, version: number) =>
  `planobras://data/projetos/${projectId}/cache/${fileId}/v${version}.frag`
export const indexUrl = (projectId: string, fileId: string, version: number) =>
  `planobras://data/projetos/${projectId}/cache/${fileId}/v${version}.index.json`

// Mantém o registro global de status (nome/cor/peso) em dia com os status criados em cada IFC.
useProjects.subscribe((s, prev) => {
  if (s.files !== prev.files) registerStatuses(s.files)
})
