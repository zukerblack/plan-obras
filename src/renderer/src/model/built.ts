import type { BuiltStatus } from '@shared/types'
import type { ElementRef } from './query'
import { statusWeight } from './statuses'

/** Resumo de % construído por pavimento / categoria / disciplina. Função pura. */

export interface SummaryRow {
  key: string
  total: number
  construido: number
  execucao: number
  /** % ponderado (quantidade ou volume) */
  percent: number
  /** soma do peso (m³ quando por volume) */
  weight: number
}

export type SummaryBy = 'pavimento' | 'categoria' | 'modelo'
export type SummaryWeight = 'quantidade' | 'volume'

const VOLUME_KEYS = ['NetVolume', 'GrossVolume', 'Volume', 'Volume líquido', 'Volume bruto']

export function elementVolume(ref: ElementRef): number {
  for (const props of Object.values(ref.el.p)) {
    for (const k of VOLUME_KEYS) {
      const v = props[k]
      if (typeof v === 'number' && v > 0) return v
    }
  }
  return 0
}

export function summarize(
  refs: ElementRef[],
  status: (gid: string) => BuiltStatus,
  by: SummaryBy,
  weight: SummaryWeight
): { rows: SummaryRow[]; total: SummaryRow } {
  const groups = new Map<string, SummaryRow>()
  const total: SummaryRow = { key: 'Total', total: 0, construido: 0, execucao: 0, percent: 0, weight: 0 }
  const acc = new Map<string, { done: number; w: number }>()
  const totalAcc = { done: 0, w: 0 }
  for (const r of refs) {
    const key = by === 'pavimento' ? (r.el.s ?? '(sem pavimento)') : by === 'categoria' ? r.el.c : r.fileName
    if (!groups.has(key)) {
      groups.set(key, { key, total: 0, construido: 0, execucao: 0, percent: 0, weight: 0 })
      acc.set(key, { done: 0, w: 0 })
    }
    const g = groups.get(key)!
    const a = acc.get(key)!
    const s = status(r.el.g)
    const w = weight === 'volume' ? elementVolume(r) : 1
    g.total++
    total.total++
    // peso do status (padrão: construído 100%, em execução 50%; status criados têm o seu)
    const sw = statusWeight(s)
    if (sw >= 1) (g.construido++, total.construido++)
    else if (sw > 0) (g.execucao++, total.execucao++)
    const done = w * sw
    a.done += done
    a.w += w
    totalAcc.done += done
    totalAcc.w += w
  }
  for (const [k, g] of groups) {
    const a = acc.get(k)!
    g.weight = a.w
    g.percent = a.w > 0 ? Math.round((a.done / a.w) * 1000) / 10 : 0
  }
  total.weight = totalAcc.w
  total.percent = totalAcc.w > 0 ? Math.round((totalAcc.done / totalAcc.w) * 1000) / 10 : 0
  const rows = [...groups.values()].sort((a, b) => a.key.localeCompare(b.key, 'pt-BR', { numeric: true }))
  return { rows, total }
}
