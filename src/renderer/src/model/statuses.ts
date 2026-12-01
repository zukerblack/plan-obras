import type { IfcFile, StatusDef } from '@shared/types'

/**
 * Status de construído. Os 3 padrão existem sempre; cada IFC pode ter status próprios
 * (ex.: Fabricado, Pintado, Entregue) com cor e quanto valem no avanço físico.
 * As chaves dos status criados são únicas, então um registro global resolve nome/cor/peso
 * de qualquer chave sem precisar saber de qual IFC ela veio.
 */

export const BUILTIN_STATUSES: StatusDef[] = [
  { key: 'nao-iniciado', label: 'Não iniciado', color: '#9aa1ab', progress: 0, builtin: true },
  { key: 'em-execucao', label: 'Em execução', color: '#f2a900', progress: 50, builtin: true },
  { key: 'construido', label: 'Construído', color: '#2e9e5b', progress: 100, builtin: true }
]

/** Lista ordenada de status de um IFC (os padrão sempre presentes). */
export function fileStatuses(file: Pick<IfcFile, 'built'> | undefined): StatusDef[] {
  const own = file?.built?.statuses
  if (!own?.length) return BUILTIN_STATUSES
  const list = own.map((s) => {
    const b = BUILTIN_STATUSES.find((x) => x.key === s.key)
    // padrão: nome, cor e peso fixos (garante coerência entre IFCs e com o cronograma)
    return b ?? s
  })
  // padrão que faltar entra no fim, na ordem padrão
  for (const b of BUILTIN_STATUSES) if (!list.some((s) => s.key === b.key)) list.push(b)
  return list
}

const registry = new Map<string, StatusDef>(BUILTIN_STATUSES.map((s) => [s.key, s]))

/** Atualiza o registro global com os status de todos os IFCs. */
export function registerStatuses(files: Pick<IfcFile, 'built'>[]) {
  registry.clear()
  for (const s of BUILTIN_STATUSES) registry.set(s.key, s)
  for (const f of files) for (const s of f.built?.statuses ?? []) if (!registry.has(s.key)) registry.set(s.key, s)
}

export function statusDef(key: string): StatusDef {
  return registry.get(key) ?? { key, label: key, color: '#9aa1ab', progress: 0 }
}
export const statusLabel = (key: string) => statusDef(key).label
export const statusColor = (key: string) => statusDef(key).color
/** 0..1 */
export const statusWeight = (key: string) => Math.max(0, Math.min(100, statusDef(key).progress)) / 100

/** Une as listas de vários IFCs, sem repetir chave, na ordem em que aparecem. */
export function unionStatuses(lists: StatusDef[][]): StatusDef[] {
  const out: StatusDef[] = []
  for (const l of lists) for (const s of l) if (!out.some((x) => x.key === s.key)) out.push(s)
  return out
}

export const STATUS_PALETTE = ['#2f6fd6', '#8e44ad', '#16a2b8', '#e67e22', '#c0392b', '#7f8c8d', '#27ae60', '#d35400', '#1abc9c', '#f39c12']
