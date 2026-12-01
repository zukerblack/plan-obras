import { XMLParser } from 'fast-xml-parser'
import type { BuiltStatus, LinkType, ScheduleTask } from '@shared/types'
import { statusWeight } from './statuses'
import { matchGroup, getValue, type ElementRef, type StatusLookup } from './query'

/** Cronograma: importação (MS Project XML / CSV), vínculos e progresso. Funções puras. */

export interface ParsedTask {
  uid: string
  code: string
  name: string
  start: string
  end: string
  parentUid: string | null
  /** predecessoras pelo uid (XML) ou código (CSV) */
  preds?: { uid: string; type: LinkType; lag: number }[]
}

const isoDate = (s: string | undefined) => {
  if (!s) return ''
  const t = s.trim()
  // 2027-03-10T08:00:00 / 2027-03-10
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  // 10/03/2027
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t)
  if (br) return `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`
  return ''
}

/** MS Project XML (Arquivo > Salvar como > XML). Usa OutlineLevel para montar a hierarquia. */
export function parseMsProjectXml(xml: string): ParsedTask[] {
  const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true })
  const doc = parser.parse(xml)
  const raw = doc?.Project?.Tasks?.Task
  if (!raw) throw new Error('XML sem tarefas. Exporte pelo MS Project em "Salvar como > XML".')
  const list = (Array.isArray(raw) ? raw : [raw]) as Record<string, string>[]
  const out: ParsedTask[] = []
  const stack: { level: number; uid: string }[] = []
  for (const t of list) {
    const level = Number(t.OutlineLevel ?? 1)
    if (String(t.UID) === '0' || level === 0 || t.IsNull === '1') continue
    const uid = String(t.UID ?? t.ID)
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop()
    const parentUid = stack.length ? stack[stack.length - 1].uid : null
    // PredecessorLink: Type 0=TT 1=TI 2=IT 3=II; LinkLag em décimos de minuto (dia de 8 h = 4800)
    const rawLinks = (t as unknown as { PredecessorLink?: unknown }).PredecessorLink
    const linkList = (rawLinks ? (Array.isArray(rawLinks) ? rawLinks : [rawLinks]) : []) as Record<string, string>[]
    const TYPES: LinkType[] = ['FF', 'FS', 'SF', 'SS']
    const preds = linkList
      .filter((l) => l.PredecessorUID !== undefined)
      .map((l) => ({ uid: String(l.PredecessorUID), type: TYPES[Number(l.Type ?? 1)] ?? 'FS', lag: Math.round(Number(l.LinkLag ?? 0) / 4800) }))
    out.push({
      uid,
      code: String(t.WBS ?? t.OutlineNumber ?? t.ID ?? uid),
      name: String(t.Name ?? `Tarefa ${uid}`),
      start: isoDate(t.Start),
      end: isoDate(t.Finish),
      parentUid,
      preds: preds.length ? preds : undefined
    })
    stack.push({ level, uid })
  }
  return out.filter((t) => t.start && t.end)
}

function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) {
      if (ch === '"' && line[i + 1] === '"') (cur += '"'), i++
      else if (ch === '"') q = false
      else cur += ch
    } else if (ch === '"') q = true
    else if (ch === sep) (out.push(cur), (cur = ''))
    else cur += ch
  }
  out.push(cur)
  return out.map((s) => s.trim())
}

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()

/**
 * CSV com cabeçalho. Colunas reconhecidas (qualquer ordem):
 * codigo/id/wbs, nome/tarefa, inicio, fim/termino, pai (código da tarefa-mãe, opcional).
 */
export function parseCsvSchedule(text: string): ParsedTask[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim())
  if (lines.length < 2) throw new Error('CSV vazio. A primeira linha deve ser o cabeçalho.')
  const sep = (lines[0].match(/;/g)?.length ?? 0) >= (lines[0].match(/,/g)?.length ?? 0) ? ';' : ','
  const header = splitCsvLine(lines[0], sep).map(norm)
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h))
  const iCode = col('codigo', 'cod', 'id', 'wbs', 'edt')
  const iName = col('nome', 'tarefa', 'descricao', 'name', 'task')
  const iStart = col('inicio', 'start', 'data inicio', 'inicio previsto')
  const iEnd = col('fim', 'termino', 'finish', 'end', 'data fim', 'termino previsto')
  const iParent = col('pai', 'parent', 'mae', 'codigo pai')
  if (iName < 0 || iStart < 0 || iEnd < 0) throw new Error('O CSV precisa das colunas: nome, inicio e fim (codigo e pai são opcionais).')
  const out: ParsedTask[] = []
  lines.slice(1).forEach((line, i) => {
    const c = splitCsvLine(line, sep)
    const code = iCode >= 0 && c[iCode] ? c[iCode] : String(i + 1)
    const start = isoDate(c[iStart])
    const end = isoDate(c[iEnd])
    if (!start || !end || !c[iName]) return
    out.push({ uid: code, code, name: c[iName], start, end, parentUid: iParent >= 0 && c[iParent] ? c[iParent] : null })
  })
  if (!out.length) throw new Error('Nenhuma linha válida. Datas devem estar como AAAA-MM-DD ou DD/MM/AAAA.')
  return out
}

export function toScheduleTasks(projectId: string, parsed: ParsedTask[], newId: () => string): ScheduleTask[] {
  const ids = new Map(parsed.map((p) => [p.uid, newId()]))
  return parsed.map((p, i) => ({
    id: ids.get(p.uid)!,
    projectId,
    code: p.code,
    name: p.name,
    start: p.start,
    end: p.end,
    parentId: p.parentUid ? (ids.get(p.parentUid) ?? null) : null,
    order: i,
    predecessors: p.preds?.filter((x) => ids.has(x.uid)).map((x) => ({ id: ids.get(x.uid)!, type: x.type, lag: x.lag }))
  }))
}

/** Ordena em árvore (pais antes dos filhos) e devolve com a profundidade. */
export function taskTree(tasks: ScheduleTask[]): { task: ScheduleTask; depth: number; hasChildren: boolean }[] {
  const byParent = new Map<string | null, ScheduleTask[]>()
  for (const t of tasks) {
    const p = t.parentId && tasks.some((x) => x.id === t.parentId) ? t.parentId : null
    if (!byParent.has(p)) byParent.set(p, [])
    byParent.get(p)!.push(t)
  }
  for (const l of byParent.values()) l.sort((a, b) => a.order - b.order || a.start.localeCompare(b.start))
  const out: { task: ScheduleTask; depth: number; hasChildren: boolean }[] = []
  const walk = (p: string | null, depth: number) => {
    for (const t of byParent.get(p) ?? []) {
      out.push({ task: t, depth, hasChildren: byParent.has(t.id) })
      walk(t.id, depth + 1)
    }
  }
  walk(null, 0)
  return out
}

/** GlobalIds vinculados a cada tarefa (manual + regra + campo = código). */
export function resolveLinks(
  tasks: ScheduleTask[],
  manual: Map<string, Set<string>>,
  refs: ElementRef[],
  status?: StatusLookup
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const t of tasks) {
    const set = new Set(manual.get(t.id) ?? [])
    if (t.linkRule && t.linkRule.rules.some((r) => r.field)) {
      for (const r of refs) if (matchGroup(r, t.linkRule, status)) set.add(r.el.g)
    }
    if (t.linkField) {
      const code = norm(t.code)
      for (const r of refs) {
        const v = getValue(r, t.linkField, status)
        if (v !== undefined && norm(String(v)) === code) set.add(r.el.g)
      }
    }
    out.set(t.id, set)
  }
  // tarefa-mãe herda os elementos das filhas
  const children = new Map<string, string[]>()
  for (const t of tasks) if (t.parentId) children.set(t.parentId, [...(children.get(t.parentId) ?? []), t.id])
  const collect = (id: string, seen = new Set<string>()): Set<string> => {
    if (seen.has(id)) return new Set()
    seen.add(id)
    const s = new Set(out.get(id) ?? [])
    for (const c of children.get(id) ?? []) for (const g of collect(c, seen)) s.add(g)
    return s
  }
  const final = new Map<string, Set<string>>()
  for (const t of tasks) final.set(t.id, collect(t.id))
  return final
}

export type PlanState = 'futuro' | 'andamento' | 'previsto-concluido'

export function planStateAt(task: ScheduleTask, date: string): PlanState {
  if (date < task.start) return 'futuro'
  if (date > task.end) return 'previsto-concluido'
  return 'andamento'
}

/** % concluído de uma tarefa pelo status real dos elementos vinculados (peso de cada status: construído = 1, em execução = 0,5…). */
export function taskProgress(gids: Set<string>, status: (gid: string) => BuiltStatus): number {
  if (!gids.size) return 0
  let sum = 0
  for (const g of gids) sum += statusWeight(status(g))
  return Math.round((sum / gids.size) * 100)
}

export type TaskHealth = 'concluido' | 'em-execucao' | 'atrasado' | 'nao-iniciado'

export function taskHealth(task: ScheduleTask, progress: number, today: string, hasLinks: boolean): TaskHealth {
  if (hasLinks && progress >= 100) return 'concluido'
  if (today > task.end) return 'atrasado'
  if (hasLinks ? progress > 0 : today >= task.start) return 'em-execucao'
  return 'nao-iniciado'
}

export function todayIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function addDays(iso: string, days: number) {
  const d = new Date(iso + 'T12:00:00')
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}

export function daysBetween(a: string, b: string) {
  return Math.round((new Date(b + 'T12:00:00').getTime() - new Date(a + 'T12:00:00').getTime()) / 86400000)
}

/**
 * % concluído de todas as tarefas: pelos objetos vinculados (status de execução); sem objetos, o % digitado;
 * tarefa-resumo sem objetos = média das filhas ponderada pela duração (como no MS Project).
 */
export function tasksProgress(tasks: ScheduleTask[], resolved: Map<string, Set<string>>, status: (gid: string) => BuiltStatus): Map<string, number> {
  const out = new Map<string, number>()
  const kids = new Map<string, ScheduleTask[]>()
  for (const t of tasks) if (t.parentId) (kids.get(t.parentId) ?? kids.set(t.parentId, []).get(t.parentId)!).push(t)
  const days = (t: ScheduleTask) => Math.max(1, daysBetween(t.start, t.end) + 1)
  const calc = (t: ScheduleTask, seen: Set<string>): number => {
    if (out.has(t.id)) return out.get(t.id)!
    if (seen.has(t.id)) return 0
    seen.add(t.id)
    const g = resolved.get(t.id)
    let v = 0
    if (g?.size) v = taskProgress(g, status)
    else if (kids.get(t.id)?.length) {
      let w = 0
      let sum = 0
      for (const k of kids.get(t.id)!) {
        sum += calc(k, seen) * days(k)
        w += days(k)
      }
      v = w ? Math.round(sum / w) : 0
    } else v = Math.max(0, Math.min(100, Math.round(t.percent ?? 0)))
    out.set(t.id, v)
    return v
  }
  for (const t of tasks) calc(t, new Set())
  return out
}

/** A tarefa tem como medir avanço (objetos, % digitado ou filhas)? */
export function hasProgressSource(t: ScheduleTask, resolved: Map<string, Set<string>>, tasks: ScheduleTask[]): boolean {
  return (resolved.get(t.id)?.size ?? 0) > 0 || t.percent !== undefined || tasks.some((x) => x.parentId === t.id && x.percent !== undefined)
}
