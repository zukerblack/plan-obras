import { assemblyIndexOf, statusOf, useViewer } from './store'
import { assemblyLabelField, assemblyStatus, groupLabel, partFieldFor, partMark } from '@/model/assembly'
import { useProjects } from '@/store/projects'
import type { BuiltStatus } from '@shared/types'

export interface ObjectGroup {
  key: string
  label: string
  gids: string[]
  status: BuiltStatus
}

/**
 * Agrupa GlobalIds em "objetos" para o cronograma: cada conjunto físico vira um objeto (pelo parâmetro de
 * conjunto configurado no IFC); peça solta vira um objeto sozinha. Elementos de modelos não carregados ficam
 * num grupo à parte.
 */
export function objectGroups(gids: Iterable<string>, limit = 2000): { groups: ObjectGroup[]; missing: number } {
  const st = useViewer.getState()
  const files = useProjects.getState().files
  const byKey = new Map<string, { label: () => string; gids: string[] }>()
  let missing = 0
  const models = [...st.models.values()]
  const ctx = new Map(
    models.map((m) => {
      const rule = files.find((f) => f.id === m.fileId)?.assembly
      const ai = assemblyIndexOf(m.modelId)
      return [m.modelId, { m, ai, labelField: ai ? assemblyLabelField(ai, rule, m.index) : undefined, partField: partFieldFor(rule, m.index) }]
    })
  )
  for (const g of gids) {
    let found = false
    for (const c of ctx.values()) {
      const id = c.m.byGid.get(g)
      if (id === undefined) continue
      found = true
      const gi = c.ai?.groupOf.get(id)
      if (c.ai && gi !== undefined) {
        const key = `${c.m.modelId}:a${gi}`
        let e = byKey.get(key)
        if (!e) {
          const ids = c.ai.groups[gi]
          byKey.set(key, (e = { label: () => groupLabel(c.m.byId, ids, c.labelField, c.m.fileName), gids: [] }))
        }
        e.gids.push(g)
      } else {
        const el = c.m.byId.get(id)!
        byKey.set(`${c.m.modelId}:e${id}`, { label: () => partMark(el, c.partField, c.m.fileName) ?? el.n ?? el.c, gids: [g] })
      }
      break
    }
    if (!found) missing++
  }
  const groups: ObjectGroup[] = []
  for (const [key, e] of byKey) {
    if (groups.length >= limit) break
    groups.push({ key, label: e.label(), gids: e.gids, status: assemblyStatus(e.gids, statusOf) })
  }
  groups.sort((a, b) => a.label.localeCompare(b.label, 'pt-BR', { numeric: true }))
  return { groups, missing }
}

/** Contagem por status de um conjunto de GlobalIds. */
export function statusCounts(gids: Iterable<string>): Map<BuiltStatus, number> {
  const out = new Map<BuiltStatus, number>()
  for (const g of gids) {
    const s = statusOf(g)
    out.set(s, (out.get(s) ?? 0) + 1)
  }
  return out
}
