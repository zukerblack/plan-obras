import type { BuiltStatus, IndexElement, ModelIndex } from '@shared/types'
import { getValue, toNumber } from './query'

/** Somador de parâmetro por status (ex.: peso construído). Funções puras. */

const numericCache = new WeakMap<ModelIndex, { key: string; count: number }[]>()

/** Parâmetros com valor numérico no IFC (calculado uma vez por modelo). */
export function numericFields(index: ModelIndex): { key: string; count: number }[] {
  let out = numericCache.get(index)
  if (out) return out
  const counts = new Map<string, number>()
  for (const el of index.elements) {
    for (const [ps, props] of Object.entries(el.p)) {
      for (const [k, v] of Object.entries(props)) {
        if (typeof v === 'number' || (typeof v === 'string' && toNumber(v) !== null && /\d/.test(v))) {
          const key = `${ps}.${k}`
          counts.set(key, (counts.get(key) ?? 0) + 1)
        }
      }
    }
  }
  out = [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => a.key.localeCompare(b.key, 'pt-BR'))
  numericCache.set(index, out)
  return out
}

const SUM_PREFERRED = [/(^|\.)(net )?weight$/i, /peso/i, /massa/i, /weight/i, /net ?volume|volume l[ií]quido/i, /volume/i, /area/i, /length|comprimento/i]

/** Sugestões de campo para somar: peso primeiro, depois volume, área, comprimento. */
export function suggestSumFields(fields: string[]): string[] {
  const out: string[] = []
  for (const re of SUM_PREFERRED) for (const f of fields) if (re.test(f) && !out.includes(f)) out.push(f)
  return out
}

export interface SumRow {
  status: BuiltStatus
  count: number
  sum: number
}

/**
 * Soma o campo por status. Os IfcElementAssembly ficam de fora, porque o conjunto pode
 * repetir o total das peças dele (somaria em dobro).
 */
export function sumByStatus(
  elements: IndexElement[],
  field: string,
  status: (gid: string) => BuiltStatus,
  fileName = ''
): { rows: Map<BuiltStatus, SumRow>; total: SumRow; missing: number } {
  const rows = new Map<BuiltStatus, SumRow>()
  const total: SumRow = { status: '', count: 0, sum: 0 }
  let missing = 0
  for (const el of elements) {
    if (el.c === 'IfcElementAssembly') continue
    const n = toNumber(getValue({ modelId: '', fileName, el }, field))
    if (n === null) {
      missing++
      continue
    }
    const s = status(el.g)
    let r = rows.get(s)
    if (!r) rows.set(s, (r = { status: s, count: 0, sum: 0 }))
    r.count++
    r.sum += n
    total.count++
    total.sum += n
  }
  return { rows, total, missing }
}

export function formatSum(n: number): string {
  const abs = Math.abs(n)
  return n.toLocaleString('pt-BR', { maximumFractionDigits: abs >= 1000 ? 1 : abs >= 1 ? 2 : 4 })
}
