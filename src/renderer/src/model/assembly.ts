import type { AssemblyRule, BuiltStatus, IndexElement, IndexTreeNode, ModelIndex } from '@shared/types'
import { getValue } from './query'
import { statusWeight } from './statuses'

/**
 * Conjuntos (montagens): grupos de peças que são selecionadas juntas.
 * - ifc: a agregação do próprio IFC (IfcElementAssembly → peças), que identifica cada conjunto físico;
 * - param: todas as peças com o mesmo valor de um parâmetro (ex.: Tekla Common.Assembly mark).
 */

const SPATIAL = new Set([
  'IfcProject',
  'IfcSite',
  'IfcBuilding',
  'IfcBuildingStorey',
  'IfcSpace',
  'IfcFacility',
  'IfcFacilityPart',
  'IfcBridge',
  'IfcRoad',
  'IfcRailway',
  'IfcMarineFacility',
  'Sem estrutura espacial'
])

export interface AssemblyIndex {
  method: 'ifc' | 'param' | 'off'
  field?: string
  /** id da peça -> índice do grupo */
  groupOf: Map<number, number>
  groups: number[][]
}

const isSpatial = (n: IndexTreeNode) => n.id < 0 || SPATIAL.has(n.c)

/** Elementos que não são peça física (não viram conjunto). */
const NOT_PART = new Set([
  'IfcOpeningElement',
  'IfcMechanicalFastener',
  'IfcFastener',
  'IfcDiscreteAccessory',
  'IfcVoidingFeature',
  'IfcAnnotation',
  'IfcGrid',
  'IfcGridAxis',
  'IfcVirtualElement',
  'IfcDistributionPort',
  'IfcPort',
  'IfcAlignment'
])

/**
 * Grupos pela agregação do IFC: cada elemento (não espacial) com filhos, logo abaixo da estrutura espacial.
 * Com `loose`, a peça solta (conjunto de uma peça só, que o Tekla exporta sem IfcElementAssembly) vira
 * um conjunto dela mesma — senão ela não aparecia na lista de conjuntos.
 */
export function ifcGroups(tree: IndexTreeNode[], loose = false): number[][] {
  const groups: number[][] = []
  const collect = (n: IndexTreeNode, out: number[]) => {
    out.push(n.id)
    n.ch?.forEach((c) => collect(c, out))
  }
  const walk = (n: IndexTreeNode) => {
    if (isSpatial(n)) return n.ch?.forEach(walk)
    if (!n.ch?.length) {
      if (loose && n.id > 0 && !NOT_PART.has(n.c)) groups.push([n.id])
      return
    }
    const out: number[] = []
    collect(n, out)
    groups.push(out)
  }
  tree.forEach(walk)
  return groups
}

const PREFERRED = [/assembly[ _]?mark/i, /assembly[ _]?pos/i, /cast[ _]?unit[ _]?mark/i, /^.*\.conjunto$/i, /montagem/i, /assembly/i, /conjunto/i]

/** Campos que parecem marcar o conjunto, do mais provável para o menos. */
export function suggestAssemblyFields(fields: string[]): string[] {
  const out: string[] = []
  for (const re of PREFERRED) for (const f of fields) if (re.test(f) && !out.includes(f)) out.push(f)
  return out
}

export function paramGroups(index: ModelIndex, field: string, fileName = ''): number[][] {
  const by = new Map<string, number[]>()
  for (const el of index.elements) {
    const v = getValue({ modelId: '', fileName, el }, field)
    if (v === undefined || v === null || v === '') continue
    const k = String(v).trim()
    let list = by.get(k)
    if (!list) by.set(k, (list = []))
    list.push(el.id)
  }
  return [...by.values()]
}

// Percorrer todos os elementos é caro (dezenas de milhares): calcula uma vez por modelo.
const fieldsCache = new WeakMap<ModelIndex, string[]>()
const suggestCache = new WeakMap<ModelIndex, { asm: string[]; part: string[] }>()

export function indexFields(index: ModelIndex): string[] {
  let out = fieldsCache.get(index)
  if (out) return out
  const set = new Set<string>()
  for (const el of index.elements) for (const [ps, props] of Object.entries(el.p)) for (const k of Object.keys(props)) set.add(`${ps}.${k}`)
  out = [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'))
  fieldsCache.set(index, out)
  return out
}

function suggestionsOf(index: ModelIndex) {
  let s = suggestCache.get(index)
  if (!s) {
    const fields = indexFields(index)
    s = { asm: suggestAssemblyFields(fields), part: suggestPartFields(fields) }
    suggestCache.set(index, s)
  }
  return s
}

const ifcGroupsCache = new WeakMap<ModelIndex, { agg: number[][]; all: number[][] }>()
/** `agg`: só as agregações reais (decide o "auto"); `all`: agregações + peças soltas. */
function ifcGroupsOf(index: ModelIndex) {
  let g = ifcGroupsCache.get(index)
  if (!g) ifcGroupsCache.set(index, (g = { agg: ifcGroups(index.tree), all: ifcGroups(index.tree, true) }))
  return g
}

/** Decide o método efetivo (resolve o "auto"). */
export function resolveAssemblyRule(rule: AssemblyRule | undefined, index: ModelIndex): { method: 'ifc' | 'param' | 'off'; field?: string } {
  const mode = rule?.mode ?? 'auto'
  if (mode === 'off') return { method: 'off' }
  if (mode === 'ifc') return { method: 'ifc' }
  if (mode === 'param') return rule?.field ? { method: 'param', field: rule.field } : { method: 'off' }
  if (ifcGroupsOf(index).agg.length) return { method: 'ifc' }
  const field = suggestionsOf(index).asm[0]
  return field ? { method: 'param', field } : { method: 'off' }
}

export function buildAssemblyIndex(index: ModelIndex, rule: AssemblyRule | undefined, fileName = ''): AssemblyIndex {
  const r = resolveAssemblyRule(rule, index)
  const groups = r.method === 'ifc' ? ifcGroupsOf(index).all : r.method === 'param' ? paramGroups(index, r.field!, fileName) : []
  const groupOf = new Map<number, number>()
  groups.forEach((g, i) => g.forEach((id) => groupOf.set(id, i)))
  return { method: r.method, field: r.field, groupOf, groups }
}

/** Peças do conjunto de uma peça (ela mesma se não pertencer a nenhum). */
export function assemblyMembers(ai: AssemblyIndex, id: number): number[] {
  const g = ai.groupOf.get(id)
  return g === undefined ? [id] : ai.groups[g]
}

/** Um conjunto físico na lista do painel Construído. */
export interface AssemblyItem {
  /** índice do grupo no AssemblyIndex */
  group: number
  /** nome mostrado (valor do parâmetro configurado, ou nome do IfcElementAssembly) */
  label: string
  ids: number[]
  gids: string[]
  storey?: string
}

/** Campo usado como nome dos conjuntos da agregação do IFC. */
export function labelFieldFor(rule: AssemblyRule | undefined, index: ModelIndex): string | undefined {
  if (rule?.labelField) return rule.labelField
  return suggestionsOf(index).asm[0]
}

/** Campo efetivo do nome do conjunto (no modo parâmetro, é o próprio campo do conjunto). */
export function assemblyLabelField(ai: AssemblyIndex, rule: AssemblyRule | undefined, index: ModelIndex): string | undefined {
  return ai.method === 'param' ? ai.field : labelFieldFor(rule, index)
}

/** Nome de um conjunto: valor do campo configurado em alguma peça, senão o nome do IfcElementAssembly. */
export function groupLabel(byId: Map<number, IndexElement>, ids: number[], labelField: string | undefined, fileName = ''): string {
  let head: string | undefined
  for (const id of ids) {
    const el = byId.get(id)
    if (!el) continue
    if (el.c === 'IfcElementAssembly') head ??= el.n
    if (labelField && labelField !== '@assembly') {
      const v = getValue({ modelId: '', fileName, el }, labelField)
      if (v !== undefined && v !== null && v !== '') return String(v).trim()
    }
  }
  return head ?? `Conjunto #${ids[0]}`
}

export function assemblyItems(index: ModelIndex, ai: AssemblyIndex, rule: AssemblyRule | undefined, fileName = ''): AssemblyItem[] {
  const byId = new Map(index.elements.map((e) => [e.id, e]))
  const labelField = assemblyLabelField(ai, rule, index)
  return ai.groups.map((ids, group) => {
    let storey: string | undefined
    const gids: string[] = []
    for (const id of ids) {
      const el = byId.get(id)
      if (!el) continue
      if (el.g) gids.push(el.g)
      storey ??= el.s
    }
    return { group, label: groupLabel(byId, ids, labelField, fileName), ids, gids, storey }
  })
}

// ---------- identificação da peça ----------

const PART_PREFERRED = [/part[ _]?mark/i, /part[ _]?pos/i, /posi[cç][aã]o/i, /^.*\.pe[cç]a$/i, /piece[ _]?mark/i, /pe[cç]a/i]

export function suggestPartFields(fields: string[]): string[] {
  const out: string[] = []
  for (const re of PART_PREFERRED) for (const f of fields) if (re.test(f) && !out.includes(f)) out.push(f)
  return out
}

/** Campo que identifica a peça neste IFC (configurado ou sugerido). */
export function partFieldFor(rule: AssemblyRule | undefined, index: ModelIndex): string | undefined {
  if (rule?.partField) return rule.partField === '@none' ? undefined : rule.partField
  return suggestionsOf(index).part[0]
}

export function partMark(el: IndexElement, field: string | undefined, fileName = ''): string | undefined {
  if (!field) return undefined
  const v = getValue({ modelId: '', fileName, el }, field)
  return v === undefined || v === null || v === '' ? undefined : String(v).trim()
}

/** Resumo das peças de um conjunto pela marca: "LL1 ×2, P12". */
export function partsSummary(els: IndexElement[], field: string | undefined, fileName = ''): { mark: string; count: number }[] {
  const by = new Map<string, number>()
  for (const el of els) {
    if (el.c === 'IfcElementAssembly') continue
    const m = partMark(el, field, fileName) ?? el.n ?? el.c
    by.set(m, (by.get(m) ?? 0) + 1)
  }
  return [...by].map(([mark, count]) => ({ mark, count })).sort((a, b) => a.mark.localeCompare(b.mark, 'pt-BR', { numeric: true }))
}

/**
 * Status do conjunto a partir das peças: todas com o mesmo status = esse status;
 * misturado com alguma peça já iniciada (peso > 0) = em execução; senão, não iniciado.
 */
export function assemblyStatus(gids: string[], status: (gid: string) => BuiltStatus): BuiltStatus {
  if (!gids.length) return 'nao-iniciado'
  const first = status(gids[0])
  let same = true
  let started = statusWeight(first) > 0
  for (let i = 1; i < gids.length; i++) {
    const s = status(gids[i])
    if (s !== first) same = false
    if (!started && statusWeight(s) > 0) started = true
  }
  if (same) return first
  return started ? 'em-execucao' : 'nao-iniciado'
}

export function describeGroups(groups: number[][]): { count: number; avg: number; max: number } {
  if (!groups.length) return { count: 0, avg: 0, max: 0 }
  const sizes = groups.map((g) => g.length)
  return { count: groups.length, avg: sizes.reduce((a, b) => a + b, 0) / groups.length, max: Math.max(...sizes) }
}
