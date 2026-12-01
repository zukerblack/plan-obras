import type { LinkType, ScheduleTask, TaskPred } from '@shared/types'

/**
 * Agendamento estilo MS Project (funções puras):
 * - dependências Término-Início (TI), Início-Início (II), Término-Término (TT) e Início-Término (IT), com defasagem em dias
 *   (negativa = antecipação);
 * - tarefa com predecessoras começa o mais cedo possível ("o quanto antes"), respeitando "não iniciar antes de" (notBefore)
 *   quando a pessoa arrasta ou digita a data;
 * - tarefas-resumo (com subtarefas) vão da menor data de início à maior de término das filhas; dependência de uma
 *   tarefa-resumo vale para todas as filhas;
 * - caminho crítico: folga total = 0.
 * Datas em dias corridos, inclusivas (início 01 e término 01 = 1 dia).
 */

const DAY = 86400000
export const dayNum = (iso: string) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY)
export const isoOf = (n: number) => new Date(n * DAY).toISOString().slice(0, 10)
export const duration = (t: Pick<ScheduleTask, 'start' | 'end'>) => dayNum(t.end) - dayNum(t.start) + 1

export interface ScheduleResult {
  dates: Map<string, { start: string; end: string }>
  slack: Map<string, number>
  critical: Set<string>
  /** tarefas presas num ciclo de dependências (ficaram com as datas que tinham) */
  cycle: Set<string>
}

interface Edge {
  from: string
  to: string
  type: LinkType
  lag: number
}

function structure(tasks: ScheduleTask[]) {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const children = new Map<string, string[]>()
  for (const t of tasks) {
    if (t.parentId && byId.has(t.parentId)) {
      let l = children.get(t.parentId)
      if (!l) children.set(t.parentId, (l = []))
      l.push(t.id)
    }
  }
  const leafCache = new Map<string, string[]>()
  const leaves = (id: string, seen = new Set<string>()): string[] => {
    const c = leafCache.get(id)
    if (c) return c
    if (seen.has(id)) return []
    seen.add(id)
    const kids = children.get(id)
    const out = kids?.length ? kids.flatMap((k) => leaves(k, seen)) : [id]
    leafCache.set(id, out)
    return out
  }
  const ancestors = (id: string): string[] => {
    const out: string[] = []
    let p = byId.get(id)?.parentId
    while (p && byId.has(p) && !out.includes(p)) {
      out.push(p)
      p = byId.get(p)?.parentId
    }
    return out
  }
  return { byId, children, leaves, ancestors }
}

/** Dependências levadas até as tarefas "folha" (as que têm duração própria). */
function leafEdges(tasks: ScheduleTask[], s: ReturnType<typeof structure>): Edge[] {
  const out: Edge[] = []
  const seen = new Set<string>()
  for (const t of tasks) {
    for (const p of t.predecessors ?? []) {
      if (!s.byId.has(p.id)) continue
      for (const to of s.leaves(t.id)) {
        for (const from of s.leaves(p.id)) {
          if (from === to) continue
          const k = `${from}>${to}>${p.type}>${p.lag}`
          if (seen.has(k)) continue
          seen.add(k)
          out.push({ from, to, type: p.type, lag: p.lag })
        }
      }
    }
  }
  return out
}

export function computeSchedule(tasks: ScheduleTask[]): ScheduleResult {
  const s = structure(tasks)
  const leafIds = tasks.filter((t) => !s.children.get(t.id)?.length).map((t) => t.id)
  const edges = leafEdges(tasks, s)
  const inE = new Map<string, Edge[]>()
  const outE = new Map<string, Edge[]>()
  for (const e of edges) {
    ;(inE.get(e.to) ?? inE.set(e.to, []).get(e.to)!).push(e)
    ;(outE.get(e.from) ?? outE.set(e.from, []).get(e.from)!).push(e)
  }
  // ordem topológica (Kahn)
  const indeg = new Map(leafIds.map((id) => [id, inE.get(id)?.length ?? 0]))
  const queue = leafIds.filter((id) => indeg.get(id) === 0)
  const order: string[] = []
  while (queue.length) {
    const id = queue.shift()!
    order.push(id)
    for (const e of outE.get(id) ?? []) {
      const n = indeg.get(e.to)! - 1
      indeg.set(e.to, n)
      if (n === 0) queue.push(e.to)
    }
  }
  const cycle = new Set(leafIds.filter((id) => !order.includes(id)))

  const es = new Map<string, number>()
  const ef = new Map<string, number>()
  const dur = new Map<string, number>()
  for (const id of leafIds) {
    const t = s.byId.get(id)!
    const d = Math.max(1, duration(t))
    dur.set(id, d)
    es.set(id, dayNum(t.start))
    ef.set(id, dayNum(t.start) + d - 1)
  }
  // ida: o mais cedo possível
  for (const id of order) {
    const t = s.byId.get(id)!
    const d = dur.get(id)!
    const ins = inE.get(id) ?? []
    if (!ins.length) continue
    let start = -Infinity
    for (const e of ins) {
      const qs = es.get(e.from)!
      const qf = ef.get(e.from)!
      const c = e.type === 'FS' ? qf + 1 + e.lag : e.type === 'SS' ? qs + e.lag : e.type === 'FF' ? qf + e.lag - d + 1 : qs + e.lag - d + 1
      if (c > start) start = c
    }
    if (t.notBefore) start = Math.max(start, dayNum(t.notBefore))
    es.set(id, start)
    ef.set(id, start + d - 1)
  }
  // volta: datas mais tarde e folga
  let projectEnd = -Infinity
  for (const id of leafIds) projectEnd = Math.max(projectEnd, ef.get(id)!)
  const lf = new Map<string, number>()
  const ls = new Map<string, number>()
  for (const id of [...order].reverse()) {
    const d = dur.get(id)!
    let f = projectEnd
    for (const e of outE.get(id) ?? []) {
      if (cycle.has(e.to)) continue
      const sls = ls.get(e.to)!
      const slf = lf.get(e.to)!
      const c = e.type === 'FS' ? sls - 1 - e.lag : e.type === 'SS' ? sls - e.lag + d - 1 : e.type === 'FF' ? slf - e.lag : slf - e.lag + d - 1
      if (c < f) f = c
    }
    lf.set(id, f)
    ls.set(id, f - d + 1)
  }
  const dates = new Map<string, { start: string; end: string }>()
  const slack = new Map<string, number>()
  const critical = new Set<string>()
  for (const id of leafIds) {
    dates.set(id, { start: isoOf(es.get(id)!), end: isoOf(ef.get(id)!) })
    if (cycle.has(id)) continue
    const sl = ls.get(id)! - es.get(id)!
    slack.set(id, sl)
    if (sl <= 0) critical.add(id)
  }
  // tarefas-resumo
  for (const t of tasks) {
    const kids = s.children.get(t.id)
    if (!kids?.length) continue
    const ls2 = s.leaves(t.id)
    let a = Infinity
    let b = -Infinity
    for (const l of ls2) {
      const d = dates.get(l)
      if (!d) continue
      a = Math.min(a, dayNum(d.start))
      b = Math.max(b, dayNum(d.end))
    }
    if (a !== Infinity) dates.set(t.id, { start: isoOf(a), end: isoOf(b) })
    if (ls2.some((l) => critical.has(l))) critical.add(t.id)
  }
  return { dates, slack, critical, cycle }
}

/** Tarefas cujas datas mudam com o reagendamento (já com as datas novas). */
export function reschedule(tasks: ScheduleTask[]): ScheduleTask[] {
  const { dates } = computeSchedule(tasks)
  const out: ScheduleTask[] = []
  for (const t of tasks) {
    const d = dates.get(t.id)
    if (d && (d.start !== t.start || d.end !== t.end)) out.push({ ...t, start: d.start, end: d.end })
  }
  return out
}

/** true se ligar pred → succ cria um ciclo (inclui ligar tarefa-mãe com filha). */
export function wouldCycle(tasks: ScheduleTask[], predId: string, succId: string): boolean {
  if (predId === succId) return true
  const s = structure(tasks)
  if (s.ancestors(predId).includes(succId) || s.ancestors(succId).includes(predId)) return true
  const test = tasks.map((t) => (t.id === succId ? { ...t, predecessors: [...(t.predecessors ?? []), { id: predId, type: 'FS' as LinkType, lag: 0 }] } : t))
  return computeSchedule(test).cycle.size > 0
}

// ---------- texto da coluna "Predecessoras" (como no MS Project em português) ----------

const PT: Record<LinkType, string> = { FS: 'TI', SS: 'II', FF: 'TT', SF: 'IT' }
const FROM_TEXT: Record<string, LinkType> = { TI: 'FS', FS: 'FS', II: 'SS', SS: 'SS', TT: 'FF', FF: 'FF', IT: 'SF', SF: 'SF' }
export const LINK_LABEL: Record<LinkType, string> = { FS: 'Término-Início (TI)', SS: 'Início-Início (II)', FF: 'Término-Término (TT)', SF: 'Início-Término (IT)' }

export function formatPreds(preds: TaskPred[] | undefined, rowOf: (id: string) => number | undefined): string {
  return (preds ?? [])
    .map((p) => {
      const row = rowOf(p.id)
      if (row === undefined) return ''
      const type = p.type === 'FS' && !p.lag ? '' : PT[p.type]
      const lag = p.lag ? `${p.lag > 0 ? '+' : ''}${p.lag}d` : ''
      return `${row}${type}${lag}`
    })
    .filter(Boolean)
    .join(';')
}

/** "3; 4II+2d; 5TT-1" → predecessoras. Linhas são os números (Nº) da grade. */
export function parsePreds(text: string, idOfRow: (row: number) => string | undefined): { preds: TaskPred[] } | { error: string } {
  const preds: TaskPred[] = []
  for (const raw of text.split(/[;,]/)) {
    const part = raw.trim().toUpperCase().replace(/\s+/g, '')
    if (!part) continue
    const m = /^(\d+)([A-Z]{2})?([+-]\d+)?(D|DIAS?)?$/.exec(part)
    if (!m) return { error: `Não entendi "${raw.trim()}". Use, por exemplo: 3 ou 3TI+2d ou 4II ou 5TT-1d.` }
    const id = idOfRow(Number(m[1]))
    if (!id) return { error: `Não existe a linha ${m[1]}.` }
    const type = m[2] ? FROM_TEXT[m[2]] : 'FS'
    if (!type) return { error: `Tipo "${m[2]}" desconhecido. Use TI, II, TT ou IT.` }
    preds.push({ id, type, lag: m[3] ? Number(m[3]) : 0 })
  }
  return { preds }
}

// ---------- digitação na grade ----------

/**
 * Data digitada: 15/12/2026, 15/12/26, 15/12 (ano da data de referência), 15 (dia no mês da referência),
 * 15-12-26, 15.12.26 ou 2026-12-15. Devolve AAAA-MM-DD ou null.
 */
export function parseBrDate(text: string, ref: string): string | null {
  const s = text.trim()
  if (!s) return null
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s)
  let y: number, mo: number, d: number
  if (m) [y, mo, d] = [+m[1], +m[2], +m[3]]
  else {
    m = /^(\d{1,2})(?:[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?)?$/.exec(s)
    if (!m) return null
    d = +m[1]
    mo = m[2] ? +m[2] : +ref.slice(5, 7)
    y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : +ref.slice(0, 4)
  }
  if (mo < 1 || mo > 12 || d < 1) return null
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  // confere se o dia existe no mês (ex.: 31/02)
  return isoOf(dayNum(iso)) === iso ? iso : null
}

/** Duração digitada: 5, 5d, 5 dias, 2s, 2 semanas. Devolve dias (≥ 1) ou null. */
export function parseDuration(text: string): number | null {
  const m = /^(\d+)\s*(d|dia|dias|s|sem|semana|semanas)?\.?$/i.exec(text.trim())
  if (!m) return null
  const n = +m[1] * (m[2] && m[2].toLowerCase().startsWith('s') ? 7 : 1)
  return n >= 1 ? n : null
}
