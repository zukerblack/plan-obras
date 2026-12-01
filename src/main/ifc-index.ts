import * as WebIFC from 'web-ifc'
import type { IfcMeta, IndexElement, IndexTreeNode, ModelIndex } from '../shared/types'

/**
 * Lê o IFC com web-ifc e monta o índice de propriedades usado pelos filtros, pela árvore
 * e pelo painel de propriedades. O id de cada elemento é o expressID, que é o localId no Fragments.
 */

const SPATIAL = new Set(['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY', 'IFCFACILITY', 'IFCFACILITYPART', 'IFCBRIDGE', 'IFCROAD', 'IFCRAILWAY'])

let prettyNames: Map<string, string> | null = null
function pretty(upper: string): string {
  if (!prettyNames) {
    prettyNames = new Map()
    for (const ns of [WebIFC.IFC2X3, WebIFC.IFC4, WebIFC.IFC4X3] as unknown as Record<string, unknown>[]) {
      if (!ns) continue
      for (const k of Object.keys(ns)) if (k.startsWith('Ifc')) prettyNames.set(k.toUpperCase(), k)
    }
  }
  return prettyNames.get(upper) ?? upper
}

/** Decodifica as sequências de escape do STEP (\X2\00E7\X0\, \S\, \X\E7). */
export function decodeIfc(s: string): string {
  if (!s || s.indexOf('\\') < 0) return s
  return s
    .replace(/\\X2\\([0-9A-F]+)\\X0\\/gi, (_, hex: string) => {
      let out = ''
      for (let i = 0; i + 4 <= hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16))
      return out
    })
    .replace(/\\X\\([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\S\\(.)/g, (_, ch: string) => String.fromCharCode(ch.charCodeAt(0) + 128))
}

type Val = string | number | boolean

function val(v: unknown): Val | undefined {
  if (v === null || v === undefined) return undefined
  if (typeof v === 'object') {
    const o = v as { value?: unknown; name?: string; type?: number }
    if (Array.isArray(v)) {
      const parts = v.map(val).filter((x) => x !== undefined)
      return parts.length ? parts.join(', ') : undefined
    }
    if ('value' in o) {
      const inner = o.value
      const name = (o.name ?? '').toUpperCase()
      if (name === 'IFCBOOLEAN' || name === 'IFCLOGICAL') {
        if (inner === 'T' || inner === true || inner === '.T.') return true
        if (inner === 'F' || inner === false || inner === '.F.') return false
        return 'Indefinido'
      }
      if (typeof inner === 'string') return decodeIfc(inner)
      if (typeof inner === 'number') return Math.round(inner * 1e6) / 1e6
      if (typeof inner === 'boolean') return inner
      return val(inner)
    }
    return undefined
  }
  if (typeof v === 'string') return decodeIfc(v)
  if (typeof v === 'number' || typeof v === 'boolean') return v
  return undefined
}

const str = (v: unknown) => {
  const x = val(v)
  return x === undefined || x === '' ? undefined : String(x)
}

const refs = (v: unknown): number[] =>
  Array.isArray(v) ? v.map((r) => (r && typeof r === 'object' ? (r as { value: number }).value : (r as number))).filter((n) => typeof n === 'number') : []
const ref = (v: unknown): number | undefined =>
  v && typeof v === 'object' && typeof (v as { value?: unknown }).value === 'number' ? (v as { value: number }).value : undefined

function readPset(api: WebIFC.IfcAPI, modelID: number, id: number): { name: string; props: Record<string, Val> } | null {
  let line: Record<string, unknown>
  try {
    line = api.GetLine(modelID, id, true)
  } catch {
    return null
  }
  if (!line) return null
  const name = str(line.Name) ?? `#${id}`
  const props: Record<string, Val> = {}
  const items = (line.HasProperties ?? line.Quantities) as Record<string, unknown>[] | undefined
  if (!Array.isArray(items)) return { name, props }
  for (const p of items) {
    if (!p || typeof p !== 'object') continue
    const pname = str(p.Name)
    if (!pname) continue
    let v: Val | undefined
    if ('NominalValue' in p) v = val(p.NominalValue)
    else if ('EnumerationValues' in p) v = val(p.EnumerationValues)
    else if ('ListValues' in p) v = val(p.ListValues)
    else if ('UpperBoundValue' in p || 'LowerBoundValue' in p) {
      const lo = val(p.LowerBoundValue)
      const hi = val(p.UpperBoundValue)
      v = [lo, hi].filter((x) => x !== undefined).join(' – ')
    } else {
      const key = Object.keys(p).find((k) => k.endsWith('Value') && k !== 'Unit')
      if (key) v = val(p[key])
    }
    if (v !== undefined && v !== '') props[pname] = v
  }
  return { name, props }
}

function materialName(api: WebIFC.IfcAPI, modelID: number, id: number): string | undefined {
  try {
    const m = api.GetLine(modelID, id, true) as Record<string, unknown>
    const t = api.GetNameFromTypeCode(m.type as number)
    if (t === 'IFCMATERIAL') return str(m.Name)
    if (t === 'IFCMATERIALLIST') return (m.Materials as Record<string, unknown>[]).map((x) => str(x?.Name)).filter(Boolean).join(', ')
    if (t === 'IFCMATERIALLAYERSETUSAGE') {
      const set = m.ForLayerSet as Record<string, unknown>
      const layers = (set?.MaterialLayers as Record<string, unknown>[]) ?? []
      return str(set?.LayerSetName) ?? layers.map((l) => str((l?.Material as Record<string, unknown>)?.Name)).filter(Boolean).join(', ')
    }
    if (t === 'IFCMATERIALLAYERSET') return str(m.LayerSetName)
    if (t === 'IFCMATERIALPROFILESETUSAGE') return str((m.ForProfileSet as Record<string, unknown>)?.Name)
    if (t === 'IFCMATERIALPROFILESET' || t === 'IFCMATERIALCONSTITUENTSET') return str(m.Name)
    return str(m.Name)
  } catch {
    return undefined
  }
}

function header(api: WebIFC.IfcAPI, modelID: number): IfcMeta {
  try {
    const h = api.GetHeaderLine(modelID, WebIFC.FILE_NAME)
    const a = (h?.arguments ?? []) as unknown[]
    const first = (x: unknown) => (Array.isArray(x) ? str(x[0]) : str(x))
    return {
      timestamp: str(a[1]),
      author: first(a[2]),
      organization: first(a[3]),
      application: str(a[5]) || str(a[4])
    }
  } catch {
    return {}
  }
}

export async function buildIndex(
  bytes: Uint8Array,
  wasmDir: string,
  onProgress: (p: number) => void
): Promise<ModelIndex> {
  const api = new WebIFC.IfcAPI()
  api.SetWasmPath(wasmDir, true)
  await api.Init(undefined, true)
  const modelID = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false })
  try {
    const schema = api.GetModelSchema(modelID)
    const meta = header(api, modelID)
    const lines = (type: number) => {
      const v = api.GetLineIDsWithType(modelID, type)
      const out: number[] = []
      for (let i = 0; i < v.size(); i++) out.push(v.get(i))
      return out
    }
    const typeOf = new Map<number, string>()
    const cat = (id: number) => {
      let t = typeOf.get(id)
      if (!t) {
        t = api.GetNameFromTypeCode(api.GetLineType(modelID, id))
        typeOf.set(id, t)
      }
      return t
    }

    // Decomposição (pai -> filhos) e contenção espacial.
    const children = new Map<number, number[]>()
    const contained = new Map<number, number[]>()
    const hasParent = new Set<number>()
    for (const id of lines(WebIFC.IFCRELAGGREGATES)) {
      const r = api.GetLine(modelID, id)
      const parent = ref(r.RelatingObject)
      if (parent === undefined) continue
      const kids = refs(r.RelatedObjects)
      children.set(parent, [...(children.get(parent) ?? []), ...kids])
      kids.forEach((k) => hasParent.add(k))
    }
    for (const id of lines(WebIFC.IFCRELNESTS)) {
      const r = api.GetLine(modelID, id)
      const parent = ref(r.RelatingObject)
      if (parent === undefined) continue
      const kids = refs(r.RelatedObjects)
      children.set(parent, [...(children.get(parent) ?? []), ...kids])
      kids.forEach((k) => hasParent.add(k))
    }
    for (const id of lines(WebIFC.IFCRELCONTAINEDINSPATIALSTRUCTURE)) {
      const r = api.GetLine(modelID, id)
      const parent = ref(r.RelatingStructure)
      if (parent === undefined) continue
      const kids = refs(r.RelatedElements)
      contained.set(parent, [...(contained.get(parent) ?? []), ...kids])
      kids.forEach((k) => hasParent.add(k))
    }
    onProgress(0.15)

    // Psets e quantidades
    const psetCache = new Map<number, { name: string; props: Record<string, Val> } | null>()
    const getPset = (id: number) => {
      if (!psetCache.has(id)) psetCache.set(id, readPset(api, modelID, id))
      return psetCache.get(id)!
    }
    const elementPsets = new Map<number, number[]>()
    for (const id of lines(WebIFC.IFCRELDEFINESBYPROPERTIES)) {
      const r = api.GetLine(modelID, id)
      const def = ref(r.RelatingPropertyDefinition)
      if (def === undefined) continue
      for (const e of refs(r.RelatedObjects)) elementPsets.set(e, [...(elementPsets.get(e) ?? []), def])
    }
    onProgress(0.35)

    // Tipos
    const elementType = new Map<number, number>()
    const typeInfo = new Map<number, { name?: string; psets: number[] }>()
    for (const id of lines(WebIFC.IFCRELDEFINESBYTYPE)) {
      const r = api.GetLine(modelID, id)
      const t = ref(r.RelatingType)
      if (t === undefined) continue
      if (!typeInfo.has(t)) {
        try {
          const tl = api.GetLine(modelID, t)
          typeInfo.set(t, { name: str(tl.Name), psets: refs(tl.HasPropertySets) })
        } catch {
          typeInfo.set(t, { psets: [] })
        }
      }
      for (const e of refs(r.RelatedObjects)) elementType.set(e, t)
    }

    // Materiais
    const elementMaterial = new Map<number, number>()
    for (const id of lines(WebIFC.IFCRELASSOCIATESMATERIAL)) {
      const r = api.GetLine(modelID, id)
      const m = ref(r.RelatingMaterial)
      if (m === undefined) continue
      for (const e of refs(r.RelatedObjects)) elementMaterial.set(e, m)
    }
    const matCache = new Map<number, string | undefined>()
    onProgress(0.5)

    // Árvore espacial e lista de elementos
    const storeys: ModelIndex['storeys'] = []
    const elements: IndexElement[] = []
    const seen = new Set<number>()
    const projects = lines(WebIFC.IFCPROJECT)

    const makeElement = (id: number, storeyName: string | undefined) => {
      const line = api.GetLine(modelID, id)
      const c = pretty(cat(id))
      const p: IndexElement['p'] = {}
      const t = elementType.get(id)
      const ti = t !== undefined ? typeInfo.get(t) : undefined
      for (const ps of ti?.psets ?? []) {
        const r = getPset(ps)
        if (r) p[r.name] = { ...r.props }
      }
      for (const ps of elementPsets.get(id) ?? []) {
        const r = getPset(ps)
        if (r) p[r.name] = { ...(p[r.name] ?? {}), ...r.props }
      }
      const mid = elementMaterial.get(id) ?? (t !== undefined ? elementMaterial.get(t) : undefined)
      let m: string | undefined
      if (mid !== undefined) {
        if (!matCache.has(mid)) matCache.set(mid, materialName(api, modelID, mid))
        m = matCache.get(mid)
      }
      const el: IndexElement = { id, g: str(line.GlobalId) ?? '', c, p }
      const n = str(line.Name)
      if (n) el.n = n
      const ot = str(line.ObjectType)
      if (ot) el.ot = ot
      const tg = str(line.Tag)
      if (tg) el.tg = tg
      if (ti?.name) el.ty = ti.name
      if (storeyName) el.s = storeyName
      if (m) el.m = m
      elements.push(el)
    }

    let processed = 0
    const total = Math.max(1, typeOf.size + hasParent.size)
    const visit = (id: number, storeyName: string | undefined): IndexTreeNode | null => {
      if (seen.has(id)) return null
      seen.add(id)
      const upper = cat(id)
      let line: Record<string, unknown> | null = null
      if (SPATIAL.has(upper)) {
        line = api.GetLine(modelID, id)
        if (upper === 'IFCBUILDINGSTOREY') {
          storeyName = str(line!.Name) ?? str(line!.LongName) ?? `Pavimento #${id}`
          const elev = val(line!.Elevation)
          storeys.push({ id, name: storeyName, elevation: typeof elev === 'number' ? elev : undefined })
        }
      } else {
        makeElement(id, storeyName)
      }
      processed++
      if (processed % 500 === 0) onProgress(0.5 + 0.5 * Math.min(1, processed / total))
      const node: IndexTreeNode = { id, c: pretty(upper) }
      const name = line ? str(line.Name) ?? str(line.LongName) : elements[elements.length - 1]?.n
      if (name) node.n = name
      const kids: IndexTreeNode[] = []
      for (const k of children.get(id) ?? []) {
        const child = visit(k, storeyName)
        if (child) kids.push(child)
      }
      for (const k of contained.get(id) ?? []) {
        const child = visit(k, storeyName)
        if (child) kids.push(child)
      }
      if (kids.length) node.ch = kids
      return node
    }

    const tree: IndexTreeNode[] = []
    for (const p of projects) {
      const n = visit(p, undefined)
      if (n) tree.push(n)
    }
    // Elementos soltos (sem estrutura espacial) para não sumirem dos filtros.
    const orphans: IndexTreeNode[] = []
    for (const [parent] of contained) {
      if (!seen.has(parent)) {
        const n = visit(parent, undefined)
        if (n) orphans.push(n)
      }
    }
    if (orphans.length) tree.push({ id: -1, c: 'Sem estrutura espacial', ch: orphans })
    onProgress(1)

    storeys.sort((a, b) => (a.elevation ?? 0) - (b.elevation ?? 0))
    return { schema, meta, storeys, tree, elements }
  } finally {
    api.CloseModel(modelID)
  }
}
