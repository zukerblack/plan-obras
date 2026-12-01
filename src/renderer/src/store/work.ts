import { create } from 'zustand'
import type { BuiltStatus, ElementStatus } from '@shared/types'

/**
 * Dados volumosos de um projeto aberto: status de construído por GlobalId e vínculos tarefa -> elementos.
 * Carregados sob demanda quando um projeto é aberto.
 */

interface WorkState {
  projectId: string | null
  statuses: Map<string, ElementStatus>
  links: Map<string, Set<string>>
  version: number
  load: (projectId: string) => Promise<void>
  setStatus: (gids: string[], status: BuiltStatus, date?: string, note?: string) => Promise<void>
  link: (taskId: string, gids: string[], mode: 'add' | 'remove' | 'replace') => Promise<void>
}

export const useWork = create<WorkState>()((set, get) => ({
  projectId: null,
  statuses: new Map(),
  links: new Map(),
  version: 0,

  load: async (projectId) => {
    const [statuses, links] = await Promise.all([window.api.statuses.list(projectId), window.api.links.list(projectId)])
    const lmap = new Map<string, Set<string>>()
    for (const l of links) {
      if (!lmap.has(l.taskId)) lmap.set(l.taskId, new Set())
      lmap.get(l.taskId)!.add(l.gid)
    }
    set((s) => ({ projectId, statuses: new Map(statuses.map((x) => [x.gid, x])), links: lmap, version: s.version + 1 }))
  },

  setStatus: async (gids, status, date, note) => {
    const { projectId } = get()
    if (!projectId || !gids.length) return
    const updatedAt = new Date().toISOString()
    const entries: ElementStatus[] = gids.map((gid) => ({ gid, status, date: date || undefined, note: note || undefined, updatedAt }))
    set((s) => {
      const next = new Map(s.statuses)
      for (const e of entries) {
        if (e.status === 'nao-iniciado' && !e.date && !e.note) next.delete(e.gid)
        else next.set(e.gid, e)
      }
      return { statuses: next, version: s.version + 1 }
    })
    await window.api.statuses.set(projectId, entries)
  },

  link: async (taskId, gids, mode) => {
    const { projectId } = get()
    if (!projectId) return
    set((s) => {
      const next = new Map(s.links)
      const cur = new Set(mode === 'replace' ? [] : (next.get(taskId) ?? []))
      for (const g of gids) {
        if (mode === 'remove') cur.delete(g)
        else cur.add(g)
      }
      next.set(taskId, cur)
      return { links: next, version: s.version + 1 }
    })
    await window.api.links.set(projectId, taskId, gids, mode)
  }
}))
