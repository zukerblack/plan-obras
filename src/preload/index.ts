import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  Activity,
  AllData,
  AppSettings,
  ElementStatus,
  EntityKind,
  IfcFile,
  ScheduleTask,
  TaskLink
} from '../shared/types'

const invoke = <T>(channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args) as Promise<T>

function on<T>(channel: string, cb: (value: T) => void) {
  const listener = (_: unknown, value: T) => cb(value)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api = {
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
    close: () => ipcRenderer.send('window:close'),
    isMaximized: () => invoke<boolean>('window:is-maximized'),
    onMaximizedChange: (cb: (maximized: boolean) => void) => on('window:maximized', cb)
  },
  theme: {
    set: (mode: 'light' | 'dark' | 'system') => ipcRenderer.send('theme:set', mode)
  },
  data: {
    loadAll: () => invoke<AllData>('data:loadAll'),
    put: (kind: EntityKind, entity: { id: string; projectId?: string }) => invoke<void>('data:put', kind, entity),
    remove: (kind: EntityKind, id: string) => invoke<void>('data:remove', kind, id)
  },
  files: {
    pathFor: (file: File) => webUtils.getPathForFile(file),
    pick: () => invoke<string[]>('files:pickIfc'),
    import: (projectId: string, folderId: string | null, paths: string[], targetFileId?: string) => invoke<IfcFile[]>('files:import', projectId, folderId, paths, targetFileId),
    deleteVersion: (fileId: string, version: number) => invoke<IfcFile | null>('files:deleteVersion', fileId, version),
    retry: (fileId: string, version: number) => invoke<void>('files:retry', fileId, version),
    download: (fileId: string, version: number) => invoke<boolean>('files:download', fileId, version),
    showInFolder: (fileId: string, version: number) => invoke<void>('files:showInFolder', fileId, version),
    onUpdated: (cb: (file: IfcFile) => void) => on('files:updated', cb)
  },
  statuses: {
    list: (projectId: string) => invoke<ElementStatus[]>('statuses:list', projectId),
    set: (projectId: string, entries: ElementStatus[]) => invoke<void>('statuses:set', projectId, entries)
  },
  links: {
    list: (projectId: string) => invoke<TaskLink[]>('links:list', projectId),
    set: (projectId: string, taskId: string, gids: string[], mode: 'add' | 'remove' | 'replace') =>
      invoke<void>('links:set', projectId, taskId, gids, mode)
  },
  tasks: {
    replaceAll: (projectId: string, tasks: ScheduleTask[]) => invoke<void>('tasks:replaceAll', projectId, tasks)
  },
  activity: {
    list: (projectId: string) => invoke<Activity[]>('activity:list', projectId),
    add: (projectId: string, text: string) => invoke<Activity>('activity:add', projectId, text)
  },
  settings: {
    get: () => invoke<AppSettings>('settings:get'),
    set: (patch: Partial<AppSettings>) => invoke<AppSettings>('settings:set', patch),
    openDataDir: () => invoke<string>('settings:openDataDir'),
    chooseDataDir: () => invoke<{ settings: AppSettings; data: AllData } | null>('settings:chooseDataDir')
  },
  project: {
    export: (projectId: string) => invoke<string | null>('project:export', projectId),
    import: () => invoke<{ data: AllData; projectId: string } | null>('project:import')
  },
  config: {
    save: (text: string, suggestedName: string) => invoke<string | null>('config:save', text, suggestedName),
    open: () => invoke<{ path: string; text: string } | null>('config:open')
  },
  app: {
    takePendingOpen: () => invoke<string[]>('app:takePendingOpen'),
    onOpenIfc: (cb: () => void) => on('app:open-ifc', cb),
    version: () => invoke<string>('app:version')
  }
}

export type PlanObrasApi = typeof api

contextBridge.exposeInMainWorld('api', api)
