import { create } from 'zustand'
import type { BuiltStatus, ColorMode, IndexElement, Markup, ModelIndex, ScheduleTask } from '@shared/types'
import { emptyVisuals, type ModelIdMap, type NavMode, type ViewerEngine, type Visuals } from './engine'
import { colorScale, distinctValues, getValue, type ElementRef } from '@/model/query'
import { simulate, type SimState } from '@/model/sim4d'
import { useWork } from '@/store/work'
import { useProjects } from '@/store/projects'
import { fileStatuses, statusColor, statusDef, unionStatuses } from '@/model/statuses'
import { assemblyLabelField, assemblyMembers, buildAssemblyIndex, groupLabel, partFieldFor, partMark, type AssemblyIndex } from '@/model/assembly'

/** Estado do visualizador aberto. Calcula o visual desejado e entrega ao motor. */

export interface LoadedModel {
  modelId: string
  fileId: string
  version: number
  fileName: string
  color: string
  index: ModelIndex
  byId: Map<number, IndexElement>
  byGid: Map<string, number>
  storeyIds: Map<string, number[]>
}

export type Tool = 'select' | 'window' | 'measure-length' | 'measure-area' | 'measure-angle' | 'markup-free' | 'markup-arrow' | 'markup-cloud' | 'section' | 'text'

export interface LoadingItem {
  fileId: string
  name: string
  stage: string
  progress: number
  error?: string
}

interface Snapshot {
  hidden: ModelIdMap
  hiddenFiles: Set<string>
}

export interface Legend {
  title: string
  items: { label: string; color: string; count: number }[]
}

interface Sim {
  active: boolean
  date: string
  mode: 'hide' | 'ghost'
  compare: boolean
  playing: boolean
}

interface ViewerState {
  engine: ViewerEngine | null
  projectId: string | null
  models: Map<string, LoadedModel>
  refs: ElementRef[]
  loading: LoadingItem[]
  selection: ModelIdMap
  hidden: ModelIdMap
  hiddenFiles: Set<string>
  undo: Snapshot[]
  redo: Snapshot[]
  colorMode: ColorMode
  ghost: number
  tool: Tool
  navMode: NavMode
  projection: 'Perspective' | 'Orthographic'
  markupColor: string
  markups: Markup[]
  sim: Sim
  simTasks: ScheduleTask[]
  simLinks: Map<string, Set<string>>
  legend: Legend | null
  planesVersion: number
  measuresVersion: number
  /** destaque temporário de um filtro/tarefa (em azul-claro) */
  focus: ModelIdMap | null
  /** Modo de seleção de conjunto: clicar numa peça seleciona o conjunto inteiro. */
  assemblyMode: boolean

  reset: (projectId: string) => void
  setEngine: (e: ViewerEngine | null) => void
  addModel: (m: LoadedModel) => void
  removeModel: (modelId: string) => void
  setLoading: (items: LoadingItem[] | ((prev: LoadingItem[]) => LoadingItem[])) => void
  select: (map: ModelIdMap, mode?: 'replace' | 'add' | 'toggle' | 'remove') => void
  setAssemblyMode: (on: boolean) => void
  clearSelection: () => void
  hide: (map: ModelIdMap) => void
  isolate: (map: ModelIdMap) => void
  showAll: () => void
  setHiddenGids: (gids: string[]) => void
  toggleFile: (fileId: string) => void
  setHiddenFiles: (ids: string[]) => void
  undoStep: () => void
  redoStep: () => void
  setColorMode: (m: ColorMode) => void
  setGhost: (v: number) => void
  setTool: (t: Tool) => void
  setNavMode: (m: NavMode) => void
  setProjection: (p: 'Perspective' | 'Orthographic') => void
  setMarkupColor: (c: string) => void
  setMarkups: (m: Markup[]) => void
  setSim: (patch: Partial<Sim>) => void
  setSimData: (tasks: ScheduleTask[], links: Map<string, Set<string>>) => void
  setFocus: (m: ModelIdMap | null) => void
  bumpPlanes: () => void
  bumpMeasures: () => void
  refresh: () => void
}

const SIM_COLORS: Record<SimState, string | null> = { futuro: null, andamento: '#f2a900', concluido: null, atrasado: '#e23b2e' }
const FOCUS_COLOR = '#16a2b8'

const cloneMap = (m: ModelIdMap): ModelIdMap => new Map([...m].map(([k, v]) => [k, new Set(v)]))

export function statusOf(gid: string): BuiltStatus {
  return useWork.getState().statuses.get(gid)?.status ?? 'nao-iniciado'
}

export const useViewer = create<ViewerState>()((set, get) => {
  const snapshot = (): Snapshot => ({ hidden: cloneMap(get().hidden), hiddenFiles: new Set(get().hiddenFiles) })
  const pushUndo = () => set((s) => ({ undo: [...s.undo.slice(-49), snapshot()], redo: [] }))
  const apply = () => queueMicrotask(() => applyVisuals())

  return {
    engine: null,
    projectId: null,
    models: new Map(),
    refs: [],
    loading: [],
    selection: new Map(),
    hidden: new Map(),
    hiddenFiles: new Set(),
    undo: [],
    redo: [],
    colorMode: { kind: 'none' },
    ghost: 0,
    tool: 'select',
    navMode: 'orbit',
    projection: 'Perspective',
    markupColor: '#e23b2e',
    markups: [],
    sim: { active: false, date: '', mode: 'ghost', compare: false, playing: false },
    simTasks: [],
    simLinks: new Map(),
    legend: null,
    planesVersion: 0,
    measuresVersion: 0,
    focus: null,
    assemblyMode: false,

    reset: (projectId) =>
      set({
        projectId,
        models: new Map(),
        refs: [],
        loading: [],
        selection: new Map(),
        hidden: new Map(),
        hiddenFiles: new Set(),
        undo: [],
        redo: [],
        colorMode: { kind: 'none' },
        ghost: 0,
        tool: 'select',
        navMode: 'orbit',
        projection: 'Perspective',
        markups: [],
        sim: { active: false, date: '', mode: 'ghost', compare: false, playing: false },
        legend: null,
        focus: null
      }),
    setEngine: (engine) => set({ engine }),
    addModel: (m) => {
      const models = new Map(get().models)
      models.set(m.modelId, m)
      set({ models, refs: buildRefs(models) })
      apply()
    },
    removeModel: (modelId) => {
      const models = new Map(get().models)
      models.delete(modelId)
      const drop = (map: ModelIdMap) => {
        const n = cloneMap(map)
        n.delete(modelId)
        return n
      }
      set((s) => ({ models, refs: buildRefs(models), selection: drop(s.selection), hidden: drop(s.hidden) }))
      apply()
    },
    setLoading: (items) => set((s) => ({ loading: typeof items === 'function' ? items(s.loading) : items })),

    select: (map, mode = 'replace') => {
      let next: ModelIdMap
      if (mode === 'replace') next = cloneMap(map)
      else {
        next = cloneMap(get().selection)
        for (const [m, ids] of map) {
          const cur = next.get(m) ?? new Set<number>()
          for (const id of ids) {
            if (mode === 'remove' || (mode === 'toggle' && cur.has(id))) cur.delete(id)
            else cur.add(id)
          }
          if (cur.size) next.set(m, cur)
          else next.delete(m)
        }
      }
      for (const [m, ids] of next) if (!ids.size) next.delete(m)
      set({ selection: next })
      apply()
    },
    setAssemblyMode: (assemblyMode) => set({ assemblyMode }),
    clearSelection: () => {
      if (!get().selection.size) return
      set({ selection: new Map() })
      apply()
    },
    hide: (map) => {
      if (!map.size) return
      pushUndo()
      const next = cloneMap(get().hidden)
      for (const [m, ids] of map) {
        const cur = next.get(m) ?? new Set<number>()
        ids.forEach((id) => cur.add(id))
        next.set(m, cur)
      }
      set({ hidden: next, selection: new Map() })
      apply()
    },
    isolate: (map) => {
      if (!map.size) return
      pushUndo()
      const e = get().engine
      const next: ModelIdMap = new Map()
      for (const modelId of get().models.keys()) {
        const keep = map.get(modelId)
        const all = e?.itemIds(modelId) ?? []
        next.set(modelId, new Set(keep ? all.filter((id) => !keep.has(id)) : all))
      }
      set({ hidden: next })
      apply()
    },
    showAll: () => {
      pushUndo()
      set({ hidden: new Map(), hiddenFiles: new Set() })
      apply()
    },
    setHiddenGids: (gids) => {
      const next: ModelIdMap = new Map()
      const set_ = new Set(gids)
      for (const [modelId, m] of get().models) {
        const ids = new Set<number>()
        for (const g of set_) {
          const id = m.byGid.get(g)
          if (id !== undefined) ids.add(id)
        }
        if (ids.size) next.set(modelId, ids)
      }
      set({ hidden: next })
      apply()
    },
    toggleFile: (fileId) => {
      pushUndo()
      const next = new Set(get().hiddenFiles)
      if (next.has(fileId)) next.delete(fileId)
      else next.add(fileId)
      set({ hiddenFiles: next })
      apply()
    },
    setHiddenFiles: (ids) => {
      set({ hiddenFiles: new Set(ids) })
      apply()
    },
    undoStep: () => {
      const { undo } = get()
      if (!undo.length) return
      const prev = undo[undo.length - 1]
      set((s) => ({ undo: s.undo.slice(0, -1), redo: [...s.redo, snapshot()], hidden: prev.hidden, hiddenFiles: prev.hiddenFiles }))
      apply()
    },
    redoStep: () => {
      const { redo } = get()
      if (!redo.length) return
      const nxt = redo[redo.length - 1]
      set((s) => ({ redo: s.redo.slice(0, -1), undo: [...s.undo, snapshot()], hidden: nxt.hidden, hiddenFiles: nxt.hiddenFiles }))
      apply()
    },
    setColorMode: (colorMode) => {
      set({ colorMode })
      apply()
    },
    setGhost: (ghost) => {
      set({ ghost })
      apply()
    },
    setTool: (tool) => set({ tool }),
    setNavMode: (navMode) => {
      get().engine?.setNavMode(navMode)
      set({ navMode })
    },
    setProjection: (projection) => {
      void get().engine?.setProjection(projection)
      set({ projection })
    },
    setMarkupColor: (markupColor) => set({ markupColor }),
    setMarkups: (markups) => set({ markups }),
    setSim: (patch) => {
      set((s) => ({ sim: { ...s.sim, ...patch } }))
      apply()
    },
    setSimData: (simTasks, simLinks) => {
      set({ simTasks, simLinks })
      if (get().sim.active) apply()
    },
    setFocus: (focus) => {
      set({ focus })
      apply()
    },
    bumpPlanes: () => set((s) => ({ planesVersion: s.planesVersion + 1 })),
    bumpMeasures: () => set((s) => ({ measuresVersion: s.measuresVersion + 1 })),
    refresh: () => apply()
  }
})

function buildRefs(models: Map<string, LoadedModel>): ElementRef[] {
  const out: ElementRef[] = []
  for (const m of models.values()) for (const el of m.index.elements) out.push({ modelId: m.modelId, fileName: m.fileName, el })
  return out
}

function addTo(map: ModelIdMap, modelId: string, id: number) {
  let s = map.get(modelId)
  if (!s) map.set(modelId, (s = new Set()))
  s.add(id)
}

/** Monta o visual desejado a partir do estado e entrega ao motor. */
export function applyVisuals() {
  const s = useViewer.getState()
  const e = s.engine
  if (!e) return
  const v: Visuals = emptyVisuals()
  v.selection = cloneMap(s.selection)
  for (const m of s.models.values()) if (s.hiddenFiles.has(m.fileId)) v.hiddenModels.add(m.modelId)
  v.hidden = cloneMap(s.hidden)

  const color = (hex: string, modelId: string, id: number) => {
    let m = v.colors.get(hex)
    if (!m) v.colors.set(hex, (m = new Map()))
    addTo(m, modelId, id)
  }

  let legend: Legend | null = null
  const mode = s.colorMode
  if (mode.kind === 'status') {
    const counts = new Map<BuiltStatus, number>()
    for (const r of s.refs) {
      const st = statusOf(r.el.g)
      counts.set(st, (counts.get(st) ?? 0) + 1)
      color(statusColor(st), r.modelId, r.el.id)
    }
    // legenda: status dos IFCs abertos (padrão + criados), do mais avançado para o menos
    const files = useProjects.getState().files
    const defs = unionStatuses([...s.models.values()].map((m) => fileStatuses(files.find((f) => f.id === m.fileId))))
    for (const k of counts.keys()) if (!defs.some((d) => d.key === k)) defs.push(statusDef(k))
    legend = {
      title: 'Status de construído',
      items: [...defs].reverse().map((d) => ({ label: d.label, color: d.color, count: counts.get(d.key) ?? 0 }))
    }
  } else if (mode.kind === 'param') {
    const values = distinctValues(s.refs, mode.field, statusOf, 20000)
    const scale = colorScale(values)
    // cores escolhidas pelo usuário (legenda / filtro de cor salvo) têm prioridade
    for (const [k, c] of Object.entries(mode.colors ?? {})) if (scale.has(k)) scale.set(k, c)
    for (const r of s.refs) {
      const raw = getValue(r, mode.field, statusOf)
      if (raw === undefined || raw === '') continue
      const key = typeof raw === 'boolean' ? (raw ? 'Verdadeiro' : 'Falso') : String(raw)
      const c = scale.get(key)
      if (c) color(c, r.modelId, r.el.id)
    }
    legend = { title: mode.field.startsWith('@') ? mode.field.slice(1) : mode.field, items: values.map((x) => ({ label: x.value, color: scale.get(x.value)!, count: x.count })) }
  } else if (mode.kind === 'model') {
    for (const m of s.models.values()) for (const id of e.itemIds(m.modelId)) color(m.color, m.modelId, id)
    legend = { title: 'Modelos', items: [...s.models.values()].map((m) => ({ label: m.fileName, color: m.color, count: m.index.elements.length })) }
  }

  if (s.focus) for (const [modelId, ids] of s.focus) for (const id of ids) color(FOCUS_COLOR, modelId, id)

  // Transparência manual: tudo menos a seleção.
  if (s.ghost > 0) {
    v.ghostOpacity = Math.max(0.05, 1 - s.ghost / 100)
    for (const modelId of s.models.keys()) {
      const sel = s.selection.get(modelId)
      const focus = s.focus?.get(modelId)
      const ids = e.itemIds(modelId).filter((id) => !sel?.has(id) && !focus?.has(id))
      v.ghosted.set(modelId, new Set(ids))
    }
  }

  // Simulação 4D
  if (s.sim.active && s.sim.date) {
    const states = simulate(s.simTasks, s.simLinks, s.sim.date, s.sim.compare, statusOf)
    const counts: Record<SimState, number> = { futuro: 0, andamento: 0, concluido: 0, atrasado: 0 }
    for (const m of s.models.values()) {
      for (const [gid, st] of states) {
        const id = m.byGid.get(gid)
        if (id === undefined) continue
        counts[st]++
        if (st === 'futuro') {
          if (s.sim.mode === 'hide') addTo(v.hidden, m.modelId, id)
          else addTo(v.ghosted, m.modelId, id)
        }
        const c = SIM_COLORS[st]
        if (c) color(c, m.modelId, id)
      }
    }
    if (s.sim.mode === 'ghost' && s.ghost === 0) v.ghostOpacity = 0.12
    legend = {
      title: `Simulação 4D`,
      items: [
        { label: 'Concluído (cor original)', color: 'linear-gradient(135deg,#d6c7a1 50%,#9aa1ab 50%)', count: counts.concluido },
        { label: 'Em execução', color: SIM_COLORS.andamento!, count: counts.andamento },
        ...(s.sim.compare ? [{ label: 'Atrasado (não construído)', color: SIM_COLORS.atrasado!, count: counts.atrasado }] : []),
        { label: s.sim.mode === 'hide' ? 'Não iniciado (oculto)' : 'Não iniciado (transparente)', color: '#c9ccd3', count: counts.futuro }
      ]
    }
  }

  if (legend !== s.legend) useViewer.setState({ legend })
  void e.setVisuals(v)
}

// ---------- conjuntos (montagens) ----------

const assemblyCache = new Map<string, { key: string; ai: AssemblyIndex }>()

/** Índice de conjuntos de um modelo carregado, conforme a regra configurada no IFC (com cache). */
export function assemblyIndexOf(modelId: string): AssemblyIndex | null {
  const m = useViewer.getState().models.get(modelId)
  if (!m) return null
  const rule = useProjects.getState().files.find((f) => f.id === m.fileId)?.assembly
  const key = JSON.stringify(rule ?? null)
  const hit = assemblyCache.get(modelId)
  if (hit && hit.key === key) return hit.ai
  const ai = buildAssemblyIndex(m.index, rule, m.fileName)
  assemblyCache.set(modelId, { key, ai })
  return ai
}

/** Identificação de um elemento conforme a configuração do IFC dele: marca da peça e conjunto. */
export function identityOf(modelId: string, id: number): {
  partField?: string
  part?: string
  assembly?: { label: string; labelField?: string; ids: number[] }
} {
  const m = useViewer.getState().models.get(modelId)
  const el = m?.byId.get(id)
  if (!m || !el) return {}
  const rule = useProjects.getState().files.find((f) => f.id === m.fileId)?.assembly
  const partField = partFieldFor(rule, m.index)
  const out: ReturnType<typeof identityOf> = { partField, part: partMark(el, partField, m.fileName) }
  const ai = assemblyIndexOf(modelId)
  const g = ai?.groupOf.get(id)
  if (ai && g !== undefined) {
    const ids = ai.groups[g]
    const labelField = assemblyLabelField(ai, rule, m.index)
    out.assembly = { label: groupLabel(m.byId, ids, labelField, m.fileName), labelField, ids }
  }
  return out
}

/** Campo da peça configurado para um modelo carregado. */
export function partFieldOf(modelId: string): string | undefined {
  const m = useViewer.getState().models.get(modelId)
  if (!m) return undefined
  return partFieldFor(useProjects.getState().files.find((f) => f.id === m.fileId)?.assembly, m.index)
}

/** Amplia uma seleção para os conjuntos inteiros das peças. */
export function expandToAssemblies(map: ModelIdMap): ModelIdMap {
  const out: ModelIdMap = new Map()
  for (const [modelId, ids] of map) {
    const ai = assemblyIndexOf(modelId)
    const set = new Set<number>()
    for (const id of ids) for (const x of ai ? assemblyMembers(ai, id) : [id]) set.add(x)
    out.set(modelId, set)
  }
  return out
}

/** Converte GlobalIds em ModelIdMap para os modelos carregados. */
export function gidsToMap(gids: Iterable<string>): ModelIdMap {
  const out: ModelIdMap = new Map()
  const models = useViewer.getState().models
  const list = [...gids]
  for (const m of models.values()) {
    for (const g of list) {
      const id = m.byGid.get(g)
      if (id !== undefined) addTo(out, m.modelId, id)
    }
  }
  return out
}

export function mapToGids(map: ModelIdMap): string[] {
  const models = useViewer.getState().models
  const out: string[] = []
  for (const [modelId, ids] of map) {
    const m = models.get(modelId)
    if (!m) continue
    for (const id of ids) {
      const el = m.byId.get(id)
      if (el?.g) out.push(el.g)
    }
  }
  return out
}

export function refsToMap(refs: ElementRef[]): ModelIdMap {
  const out: ModelIdMap = new Map()
  for (const r of refs) addTo(out, r.modelId, r.el.id)
  return out
}

export function mapToRefs(map: ModelIdMap): ElementRef[] {
  const models = useViewer.getState().models
  const out: ElementRef[] = []
  for (const [modelId, ids] of map) {
    const m = models.get(modelId)
    if (!m) continue
    for (const id of ids) {
      const el = m.byId.get(id)
      if (el) out.push({ modelId, fileName: m.fileName, el })
    }
  }
  return out
}
