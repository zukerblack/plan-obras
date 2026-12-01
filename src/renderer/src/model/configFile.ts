import type { AppSettings, ElementStatus, IfcFile, SavedFilter, SavedView, ThemeMode } from '@shared/types'

/**
 * Arquivo de configurações compartilhável (.planobras-config.json).
 * Leva TUDO que é configuração e o status de cada peça (não leva os IFCs nem o cronograma):
 * - preferências do app (qualidade 3D, velocidade de navegação, contornos) e tema;
 * - preferências de tela (árvore de objetos, Gantt, painéis, tamanhos…) — todo o localStorage;
 * - do projeto: filtros e filtros de cor, vistas salvas e, por IFC (casado pelo nome do arquivo),
 *   disciplina, deslocamento, regra de conjuntos e status/somador do Construído;
 * - status de cada peça (Construído), pelo GlobalId do IFC.
 * Não leva nome do usuário nem pasta de dados (são de cada computador).
 */

export const CONFIG_FORMAT = 'planobras-config'
export const CONFIG_VERSION = 1

export interface ConfigFileEntry {
  name: string
  discipline?: string
  offset?: [number, number, number]
  assembly?: IfcFile['assembly']
  built?: IfcFile['built']
}

type PortableView = Omit<SavedView, 'id' | 'projectId' | 'state'> & {
  state: Omit<SavedView['state'], 'files' | 'hiddenFiles'> & { files: { file: string; version: number }[]; hiddenFiles: string[] }
}

export interface ConfigBundle {
  format: typeof CONFIG_FORMAT
  version: number
  exportedAt: string
  app: Pick<AppSettings, 'quality' | 'navSpeed' | 'showEdges'>
  theme?: ThemeMode
  ui: Record<string, string>
  project?: {
    name: string
    filters: Omit<SavedFilter, 'id' | 'projectId'>[]
    views: PortableView[]
    files: ConfigFileEntry[]
    /** status de construído de cada peça (GlobalId) */
    statuses?: ElementStatus[]
  }
}

export interface ConfigSource {
  settings: AppSettings
  theme?: ThemeMode
  ui: Record<string, string>
  project?: { name: string; filters: SavedFilter[]; views: SavedView[]; files: IfcFile[]; statuses?: ElementStatus[] }
}

const norm = (s: string) => s.trim().toLowerCase()
/** tira id e projectId (são do banco de cada computador) */
function omitIds<T extends { id: string; projectId: string }>(x: T): Omit<T, 'id' | 'projectId'> {
  const o: Partial<T> = { ...x }
  delete o.id
  delete o.projectId
  return o as Omit<T, 'id' | 'projectId'>
}

export function buildConfig(src: ConfigSource, now = new Date().toISOString()): ConfigBundle {
  const out: ConfigBundle = {
    format: CONFIG_FORMAT,
    version: CONFIG_VERSION,
    exportedAt: now,
    app: { quality: src.settings.quality, navSpeed: src.settings.navSpeed, showEdges: src.settings.showEdges },
    theme: src.theme,
    ui: { ...src.ui }
  }
  const p = src.project
  if (p) {
    const nameOf = new Map(p.files.map((f) => [f.id, f.name]))
    out.project = {
      name: p.name,
      filters: p.filters.map((f) => omitIds(f)),
      views: p.views.map(({ state, ...v }) => ({
        ...omitIds(v),
        state: {
          ...state,
          files: state.files.filter((f) => nameOf.has(f.fileId)).map((f) => ({ file: nameOf.get(f.fileId)!, version: f.version })),
          hiddenFiles: state.hiddenFiles.filter((id) => nameOf.has(id)).map((id) => nameOf.get(id)!)
        }
      })),
      files: p.files.map((f) => {
        const e: ConfigFileEntry = { name: f.name }
        if (f.discipline) e.discipline = f.discipline
        if (f.offset) e.offset = f.offset
        if (f.assembly) e.assembly = f.assembly
        if (f.built) e.built = f.built
        return e
      }),
      statuses: (p.statuses ?? []).map((x) => ({ ...x }))
    }
  }
  return out
}

/** Lê e valida o texto de um arquivo de configurações. */
export function parseConfig(text: string): ConfigBundle {
  let j: unknown
  try {
    j = JSON.parse(text)
  } catch {
    throw new Error('O arquivo não é um JSON válido.')
  }
  const b = j as Partial<ConfigBundle>
  if (!b || b.format !== CONFIG_FORMAT) throw new Error('Este arquivo não é uma configuração do Plan Obras.')
  if (typeof b.version !== 'number' || b.version > CONFIG_VERSION) throw new Error('Configuração feita numa versão mais nova do Plan Obras. Atualize o app.')
  return { ...b, ui: b.ui ?? {}, app: b.app ?? ({} as ConfigBundle['app']) } as ConfigBundle
}

export interface ConfigPlan {
  /** filtros a gravar (com id novo ou o id do filtro de mesmo nome, que é substituído) */
  filters: SavedFilter[]
  views: SavedView[]
  files: { id: string; patch: Partial<Pick<IfcFile, 'discipline' | 'offset' | 'assembly' | 'built'>> }[]
  /** status de peças a gravar (só os que não existem no destino ou são mais novos que os de lá) */
  statuses: ElementStatus[]
  /** IFCs da configuração que não existem no projeto de destino */
  missingFiles: string[]
}

/** O que aplicar num projeto: filtros/vistas de mesmo nome são substituídos; IFCs casados pelo nome. */
export function planProjectImport(
  b: ConfigBundle,
  target: { projectId: string; filters: SavedFilter[]; views: SavedView[]; files: IfcFile[]; statuses?: ElementStatus[] },
  newId: () => string,
  now = new Date().toISOString()
): ConfigPlan {
  const plan: ConfigPlan = { filters: [], views: [], files: [], statuses: [], missingFiles: [] }
  const p = b.project
  if (!p) return plan
  const files = target.files.filter((f) => f.projectId === target.projectId)
  const byName = new Map(files.map((f) => [norm(f.name), f]))
  const kindOf = (f: { kind?: string }) => f.kind ?? 'filter'
  for (const f of p.filters ?? []) {
    const same = target.filters.find((x) => x.projectId === target.projectId && norm(x.name) === norm(f.name) && kindOf(x) === kindOf(f))
    plan.filters.push({ ...f, id: same?.id ?? newId(), projectId: target.projectId, createdAt: f.createdAt ?? now })
  }
  for (const v of p.views ?? []) {
    const same = target.views.find((x) => x.projectId === target.projectId && norm(x.name) === norm(v.name))
    const st = v.state
    const vfiles = (st.files ?? []).flatMap((f) => {
      const m = byName.get(norm(f.file))
      return m ? [{ fileId: m.id, version: m.versions.some((x) => x.version === f.version) ? f.version : (m.versions.at(-1)?.version ?? f.version) }] : []
    })
    const hidden = (st.hiddenFiles ?? []).flatMap((n) => {
      const m = byName.get(norm(n))
      return m ? [m.id] : []
    })
    plan.views.push({ ...v, id: same?.id ?? newId(), projectId: target.projectId, state: { ...st, files: vfiles, hiddenFiles: hidden } })
  }
  for (const e of p.files ?? []) {
    const m = byName.get(norm(e.name))
    if (!m) {
      plan.missingFiles.push(e.name)
      continue
    }
    const patch: ConfigPlan['files'][number]['patch'] = {}
    if (e.discipline !== undefined) patch.discipline = e.discipline
    if (e.offset !== undefined) patch.offset = e.offset
    if (e.assembly !== undefined) patch.assembly = e.assembly
    if (e.built !== undefined) patch.built = e.built
    if (Object.keys(patch).length) plan.files.push({ id: m.id, patch })
  }
  // status das peças: vale o mais recente (a mesma peça pode ter sido atualizada nos dois computadores)
  const mine = new Map((target.statuses ?? []).map((x) => [x.gid, x]))
  for (const st of p.statuses ?? []) {
    if (!st?.gid || !st.status) continue
    const cur = mine.get(st.gid)
    if (cur && (cur.updatedAt ?? '') >= (st.updatedAt ?? '')) continue
    plan.statuses.push({ ...st, updatedAt: st.updatedAt ?? now })
  }
  return plan
}

/** Resumo do conteúdo para mostrar antes de importar. */
export function describeConfig(b: ConfigBundle): string[] {
  const out = ['Preferências do app e do tema', `${Object.keys(b.ui).length} preferência(s) de tela (árvore, Gantt, painéis…)`]
  if (b.project) {
    const color = b.project.filters.filter((f) => f.kind === 'color').length
    out.push(`${b.project.filters.length - color} filtro(s) e ${color} filtro(s) de cor`)
    out.push(`${b.project.views.length} vista(s) salva(s)`)
    const withCfg = b.project.files.filter((f) => f.assembly || f.built || f.offset || f.discipline)
    out.push(`Configuração de ${withCfg.length} IFC(s): conjuntos, status do Construído, somador, deslocamento`)
    out.push(`Status de ${b.project.statuses?.length ?? 0} peça(s) (Construído)`)
  }
  return out
}
