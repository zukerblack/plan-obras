import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { clsx } from 'clsx'
import {
  Box,
  CalendarPlus,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  IndentDecrease,
  IndentIncrease,
  Link,
  ListTree,
  Pencil,
  Plus,
  Route,
  Trash,
  Unlink,
  X
} from 'lucide-react'
import { gidsToMap, mapToGids, statusOf, useViewer } from './store'
import { objectGroups } from './objectGroups'
import { HEALTH_COLOR, HEALTH_LABEL, TaskDialog } from '@/components/schedule'
import { Button, IconButton } from '@/components/ui'
import { useProjects } from '@/store/projects'
import { useWork } from '@/store/work'
import { useScheduleUi } from '@/store/scheduleUi'
import { addDays, daysBetween, hasProgressSource, resolveLinks, taskHealth, tasksProgress, taskTree, todayIso, type TaskHealth } from '@/model/schedule'
import { computeSchedule, duration, formatPreds, LINK_LABEL, parseBrDate, parseDuration, parsePreds, wouldCycle } from '@/model/cpm'
import { fileStatuses, statusColor, unionStatuses } from '@/model/statuses'
import { formatDate, uid } from '@/lib/format'
import type { ScheduleTask, StatusDef, TaskPred } from '@shared/types'

/**
 * Cronograma 4D expandido, no jeito do MS Project:
 * - grade editável (Nome, Duração, Início, Término, Predecessoras) — clique na célula da linha selecionada ou F2;
 * - dependências TI/II/TT/IT com defasagem, setas no gráfico, reagendamento automático em cadeia, caminho crítico;
 * - Insert cria tarefa abaixo, Delete exclui, Alt+Shift+→/← vira/deixa de ser subtarefa, Ctrl+F2 vincula as selecionadas;
 * - arrastar a barra muda as datas, a ponta direita muda a duração, e arrastar para cima/baixo até outra barra cria
 *   a dependência;
 * - ao expandir uma tarefa sem subtarefas aparecem os objetos atrelados, com status trocável.
 */

type Zoom = 'dia' | 'semana' | 'mes'
const PPD: Record<Zoom, number> = { dia: 26, semana: 7, mes: 2.4 }
const ROW = 26
const COLS = { id: 34, name: 250, dur: 66, start: 84, end: 84, pred: 104, obj: 48, sit: 100, status: 124, pct: 40 }
const LEFT = Object.values(COLS).reduce((a, b) => a + b, 0)
const MAX_OBJECTS = 500
type Col = 'name' | 'dur' | 'start' | 'end' | 'pred' | 'pct'
/** ordem das colunas editáveis (Tab / setas) */
const EDIT_COLS: Col[] = ['name', 'dur', 'start', 'end', 'pred', 'pct']
const longDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

type TaskRow = { kind: 'task'; task: ScheduleTask; num: number; depth: number; hasChildren: boolean; expandable: boolean; open: boolean }
type Row = TaskRow | { kind: 'obj'; key: string; taskId: string; label: string; gids: string[]; status: string; depth: number } | { kind: 'more'; key: string; depth: number; n: number }

interface Drag {
  id: string
  mode: 'move' | 'end' | 'link'
  x0: number
  y0: number
  days: number
  /** posição atual do ponteiro relativa ao gráfico */
  px: number
  py: number
}

const readLS = <T,>(k: string, def: T): T => {
  try {
    const v = localStorage.getItem(k)
    return v === null ? def : (JSON.parse(v) as T)
  } catch {
    return def
  }
}
const writeLS = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v))
  } catch {
    /* só não lembra */
  }
}
const short = (iso: string) => {
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y.slice(2)}`
}

export function GanttDock({ projectId, height, onResize, onClose }: { projectId: string; height: number; onResize: (e: React.PointerEvent) => void; onClose: () => void }) {
  const allTasks = useProjects((s) => s.tasks)
  const tasks = useMemo(() => allTasks.filter((t) => t.projectId === projectId), [allTasks, projectId])
  const files = useProjects((s) => s.files)
  const links = useWork((s) => s.links)
  const version = useWork((s) => s.version)
  const refs = useViewer((s) => s.refs)
  const selection = useViewer((s) => s.selection)
  const sim = useViewer((s) => s.sim)
  const taskId = useScheduleUi((s) => s.taskId)
  const setTask = useScheduleUi((s) => s.setTask)
  const [zoom, setZoomState] = useState<Zoom>(() => readLS('gantt-zoom-v2', 'semana'))
  const [showCritical, setShowCriticalState] = useState<boolean>(() => readLS('gantt-critical', false))
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [showObjs, setShowObjs] = useState<Set<string>>(() => new Set())
  const [multi, setMulti] = useState<Set<string>>(() => new Set())
  // célula ativa (como numa planilha) e célula em edição; 'initial' = tecla que começou a edição
  const [active, setActive] = useState<{ id: string; col: Col } | null>(null)
  const [editing, setEditing] = useState<{ id: string; col: Col; initial?: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dialog, setDialog] = useState<{ task?: ScheduleTask; parentId?: string } | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [boxW, setBoxW] = useState(1200)
  const rootRef = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)

  const update = (changed: ScheduleTask[]) => useProjects.getState().updateTasks(projectId, changed)
  const selected = useMemo(() => {
    const s = new Set(multi)
    if (taskId) s.add(taskId)
    return s
  }, [multi, taskId])

  const resolved = useMemo(() => resolveLinks(tasks, links, refs, statusOf), [tasks, links, refs, version]) // eslint-disable-line react-hooks/exhaustive-deps
  const today = todayIso()
  const progress = useMemo(() => tasksProgress(tasks, resolved, statusOf), [tasks, resolved, version]) // eslint-disable-line react-hooks/exhaustive-deps
  const health = useMemo(
    () => new Map<string, TaskHealth>(tasks.map((t) => [t.id, taskHealth(t, progress.get(t.id) ?? 0, today, hasProgressSource(t, resolved, tasks))])),
    [tasks, progress, resolved, today]
  )
  const defs = useMemo(() => unionStatuses(files.filter((f) => f.projectId === projectId).map((f) => fileStatuses(f))), [files, projectId])
  const tree = useMemo(() => taskTree(tasks), [tasks])
  const cpm = useMemo(() => computeSchedule(tasks), [tasks])
  const numOf = useMemo(() => new Map(tree.map((r, i) => [r.task.id, i + 1])), [tree])
  const idOfNum = (n: number) => tree[n - 1]?.task.id
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])
  const hasKids = useMemo(() => new Set(tree.filter((r) => r.hasChildren).map((r) => r.task.id)), [tree])

  useEffect(() => useViewer.getState().setSimData(tasks, resolved), [tasks, resolved])

  const rows = useMemo(() => {
    const out: Row[] = []
    const parentOf = new Map(tasks.map((t) => [t.id, t.parentId ?? null]))
    const hiddenBy = (id: string) => {
      let p = parentOf.get(id)
      const seen = new Set<string>()
      while (p && !seen.has(p)) {
        seen.add(p)
        if (collapsed.has(p)) return true
        p = parentOf.get(p) ?? null
      }
      return false
    }
    for (const r of tree) {
      if (hiddenBy(r.task.id)) continue
      const n = resolved.get(r.task.id)?.size ?? 0
      const open = r.hasChildren ? !collapsed.has(r.task.id) : showObjs.has(r.task.id)
      out.push({ kind: 'task', task: r.task, num: numOf.get(r.task.id)!, depth: r.depth, hasChildren: r.hasChildren, expandable: r.hasChildren || n > 0, open })
      if (!r.hasChildren && open && n) {
        const { groups } = objectGroups(resolved.get(r.task.id)!, MAX_OBJECTS + 1)
        for (const g of groups.slice(0, MAX_OBJECTS)) out.push({ kind: 'obj', key: `${r.task.id}|${g.key}`, taskId: r.task.id, label: g.label, gids: g.gids, status: g.status, depth: r.depth + 1 })
        if (groups.length > MAX_OBJECTS) out.push({ kind: 'more', key: `${r.task.id}|more`, depth: r.depth + 1, n: groups.length - MAX_OBJECTS })
      }
    }
    return out
  }, [tree, tasks, collapsed, showObjs, resolved, numOf, version]) // eslint-disable-line react-hooks/exhaustive-deps
  const rowIndex = useMemo(() => {
    const m = new Map<string, number>()
    rows.forEach((r, i) => r.kind === 'task' && m.set(r.task.id, i))
    return m
  }, [rows])

  // ---------- escala do gráfico ----------
  const range = useMemo(() => {
    if (!tasks.length) return { start: addDays(today, -7), end: addDays(today, 60) }
    let s = tasks[0].start
    let e = tasks[0].end
    for (const t of tasks) {
      if (t.start < s) s = t.start
      if (t.end > e) e = t.end
    }
    if (today < s) s = today
    if (today > e) e = today
    return { start: addDays(s, -7), end: addDays(e, 21) }
  }, [tasks, today])
  const ppd = PPD[zoom]
  const days = Math.max(1, daysBetween(range.start, range.end), Math.ceil((boxW - LEFT) / ppd))
  const width = days * ppd
  const x = (d: string) => daysBetween(range.start, d) * ppd
  const ticks = useMemo(() => {
    const out: { label: string; left: number; major: boolean }[] = []
    const d = new Date(range.start + 'T12:00:00')
    for (let i = 0; i <= days; i++) {
      const left = i * ppd
      const lastMajor = out.findLast((t) => t.major)
      const free = !lastMajor || left - lastMajor.left > 64
      if (d.getDate() === 1) out.push({ label: d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }), left, major: true })
      else if (zoom === 'dia' && free) out.push({ label: String(d.getDate()), left, major: false })
      else if (zoom === 'semana' && d.getDay() === 1 && free) out.push({ label: `${d.getDate()}`, left, major: false })
      d.setDate(d.getDate() + 1)
    }
    return out.filter((t, i) => t.major || !out.slice(i + 1, i + 4).some((m) => m.major && m.left - t.left < 24))
  }, [range.start, days, ppd, zoom])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [tasks.length > 0]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollLeft = Math.max(0, x(today) - 200)
  }, [zoom, tasks.length > 0]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- ações ----------
  const setStatus = async (gids: Iterable<string>, key: string) => {
    const list = [...gids]
    if (!list.length) return
    await useWork.getState().setStatus(list, key, key === 'nao-iniciado' ? undefined : todayIso())
    useViewer.getState().refresh()
  }
  const selectGids = (gids: Iterable<string>, fit = false) => {
    const m = gidsToMap(gids)
    if (!m.size) return
    useViewer.getState().select(m)
    if (fit) void useViewer.getState().engine?.fit(m)
  }
  const toggleRow = (r: TaskRow) => {
    const upd = (s: Set<string>) => {
      const n = new Set(s)
      if (n.has(r.task.id)) n.delete(r.task.id)
      else n.add(r.task.id)
      return n
    }
    if (r.hasChildren) setCollapsed(upd)
    else setShowObjs(upd)
  }
  const siblingsOf = (parentId: string | null | undefined) =>
    tasks
      .filter((t) => ((t.parentId && byId.has(t.parentId) ? t.parentId : null) ?? null) === (parentId ?? null))
      .sort((a, b) => a.order - b.order || a.start.localeCompare(b.start))
  /** Lista na ordem nova → tarefas cuja ordem (ou outro campo, via patch) mudou. */
  const reorder = (list: ScheduleTask[], patch: Record<string, Partial<ScheduleTask>> = {}) =>
    list.map((t, i) => (t.order === i && !patch[t.id] ? null : { ...t, ...patch[t.id], order: i })).filter(Boolean) as ScheduleTask[]

  const insertTask = (asChildOf?: ScheduleTask) => {
    const ref = asChildOf ? undefined : taskId ? byId.get(taskId) : undefined
    const parentId = asChildOf ? asChildOf.id : ref?.parentId && byId.has(ref.parentId) ? ref.parentId : null
    const sibs = siblingsOf(parentId)
    const at = asChildOf ? sibs.length : ref ? sibs.findIndex((s) => s.id === ref.id) + 1 : sibs.length
    const start = ref?.start ?? asChildOf?.start ?? today
    const parentCode = parentId ? byId.get(parentId)?.code : undefined
    const t: ScheduleTask = { id: uid(), projectId, code: parentCode ? `${parentCode}.${sibs.length + 1}` : String(sibs.length + 1), name: 'Nova tarefa', start, end: start, parentId, order: at }
    update(reorder([...sibs.slice(0, at), t, ...sibs.slice(at)], { [t.id]: {} }))
    if (asChildOf) setCollapsed((c) => new Set([...c].filter((id) => id !== asChildOf.id)))
    setTask(t.id)
    setMulti(new Set())
    setActive({ id: t.id, col: 'name' })
    setEditing({ id: t.id, col: 'name' })
  }

  const deleteSelected = () => {
    const ids = [...selected].filter((id) => byId.has(id))
    if (!ids.length) return
    const names = ids.map((id) => byId.get(id)!.name)
    if (!confirm(ids.length === 1 ? `Excluir a tarefa "${names[0]}" e suas subtarefas?` : `Excluir ${ids.length} tarefas (e subtarefas)?`)) return
    void (async () => {
      for (const id of ids) await useProjects.getState().deleteTask(id)
      // as dependências que apontavam para elas somem: reagenda
      const rest = useProjects.getState().tasks.filter((t) => t.projectId === projectId)
      if (rest.length) update([rest[0]])
    })()
    setTask(null)
    setMulti(new Set())
  }

  const indent = () => {
    const t = taskId ? byId.get(taskId) : undefined
    if (!t) return
    const sibs = siblingsOf(t.parentId && byId.has(t.parentId) ? t.parentId : null)
    const i = sibs.findIndex((s) => s.id === t.id)
    if (i <= 0) return setError('Para virar subtarefa, precisa haver uma tarefa acima no mesmo nível.')
    const prev = sibs[i - 1]
    // dependência entre mãe e filha não faz sentido: remove
    const preds = (t.predecessors ?? []).filter((p) => p.id !== prev.id)
    const prevPreds = (prev.predecessors ?? []).filter((p) => p.id !== t.id)
    update([{ ...t, parentId: prev.id, order: siblingsOf(prev.id).length, predecessors: preds }, ...(prevPreds.length !== (prev.predecessors ?? []).length ? [{ ...prev, predecessors: prevPreds }] : [])])
    setCollapsed((c) => new Set([...c].filter((id) => id !== prev.id)))
  }
  const outdent = () => {
    const t = taskId ? byId.get(taskId) : undefined
    const parent = t?.parentId ? byId.get(t.parentId) : undefined
    if (!t || !parent) return
    const grand = parent.parentId && byId.has(parent.parentId) ? parent.parentId : null
    const sibs = siblingsOf(grand)
    const at = sibs.findIndex((s) => s.id === parent.id) + 1
    update(reorder([...sibs.slice(0, at), t, ...sibs.slice(at)], { [t.id]: { parentId: grand } }))
  }

  const ordered = () => tree.map((r) => r.task.id).filter((id) => selected.has(id))
  const linkSelected = () => {
    const ids = ordered()
    if (ids.length < 2) return setError('Selecione duas ou mais tarefas (Ctrl+clique) para vincular em sequência.')
    const changed: ScheduleTask[] = []
    let work = tasks
    for (let i = 1; i < ids.length; i++) {
      const succ = work.find((t) => t.id === ids[i])!
      if ((succ.predecessors ?? []).some((p) => p.id === ids[i - 1])) continue
      if (wouldCycle(work, ids[i - 1], ids[i])) {
        setError(`Não dá para ligar "${byId.get(ids[i - 1])?.name}" → "${succ.name}": criaria um ciclo ou liga tarefa-mãe com filha.`)
        continue
      }
      const next = { ...succ, predecessors: [...(succ.predecessors ?? []), { id: ids[i - 1], type: 'FS' as const, lag: 0 }] }
      work = work.map((t) => (t.id === next.id ? next : t))
      changed.push(next)
    }
    if (changed.length) update(changed)
  }
  const unlinkSelected = () => {
    const ids = new Set(ordered())
    if (!ids.size) return
    const changed: ScheduleTask[] = []
    for (const t of tasks) {
      const preds = t.predecessors ?? []
      // uma tarefa: tira todas as ligações dela; várias: só as ligações entre elas
      const keep = ids.size === 1 ? (ids.has(t.id) ? [] : preds.filter((p) => !ids.has(p.id))) : preds.filter((p) => !(ids.has(t.id) && ids.has(p.id)))
      if (keep.length !== preds.length) changed.push({ ...t, predecessors: keep, notBefore: keep.length ? t.notBefore : undefined })
    }
    if (changed.length) update(changed)
  }
  const addLink = (fromId: string, toId: string) => {
    const to = byId.get(toId)
    if (!to || fromId === toId) return
    if ((to.predecessors ?? []).some((p) => p.id === fromId)) return
    if (wouldCycle(tasks, fromId, toId)) return setError('Essa dependência criaria um ciclo (ou liga tarefa-mãe com filha).')
    setError(null)
    update([{ ...to, predecessors: [...(to.predecessors ?? []), { id: fromId, type: 'FS', lag: 0 }] }])
  }

  /** Edição de uma célula da grade. Devolve mensagem de erro, se houver. */
  const commitCell = (t: ScheduleTask, col: Col, raw: string): string | null => {
    const v = raw.trim()
    if (col === 'name') {
      if (!v) return 'O nome não pode ficar vazio.'
      if (v !== t.name) update([{ ...t, name: v }])
    } else if (col === 'dur') {
      const n = parseDuration(v)
      if (!n) return 'Duração inválida. Ex.: 5, 5d, 2s (semanas).'
      if (n !== duration(t)) update([{ ...t, end: addDays(t.start, n - 1) }])
    } else if (col === 'start') {
      const d = parseBrDate(v, t.start)
      if (!d) return 'Data inválida. Ex.: 15/12/26, 15/12 ou 15.'
      if (d !== t.start) update([{ ...t, start: d, end: addDays(d, duration(t) - 1), notBefore: d }])
    } else if (col === 'end') {
      const d = parseBrDate(v, t.end)
      if (!d) return 'Data inválida. Ex.: 15/12/26, 15/12 ou 15.'
      if (d < t.start) return 'O término não pode ser antes do início.'
      if (d !== t.end) update([{ ...t, end: d }])
    } else if (col === 'pct') {
      if (resolved.get(t.id)?.size) return 'Esta tarefa tem objetos: o % vem do status deles (mude na coluna Status).'
      if (hasKids.has(t.id)) return 'Tarefa-resumo: o % vem das subtarefas.'
      const n = Number(v.replace('%', '').replace(',', '.'))
      if (!v || !Number.isFinite(n) || n < 0 || n > 100) return '% de 0 a 100.'
      if (Math.round(n) !== t.percent) update([{ ...t, percent: Math.round(n) }])
    } else if (col === 'pred') {
      const r = parsePreds(v, idOfNum)
      if ('error' in r) return r.error
      let work = tasks.map((x) => (x.id === t.id ? { ...x, predecessors: [] as TaskPred[] } : x))
      for (const p of r.preds) {
        if (wouldCycle(work, p.id, t.id)) return `A linha ${numOf.get(p.id)} criaria um ciclo (ou é mãe/filha desta tarefa).`
        work = work.map((x) => (x.id === t.id ? { ...x, predecessors: [...(x.predecessors ?? []), p] } : x))
      }
      update([{ ...t, predecessors: r.preds, notBefore: r.preds.length ? t.notBefore : undefined }])
    }
    return null
  }

  // ---------- teclado (como no MS Project) ----------
  const taskRows = () => rows.filter((r): r is TaskRow => r.kind === 'task')
  /** Move a célula ativa (linhas: dy; colunas: dx). */
  const moveActive = (dy: number, dx: number) => {
    const list = taskRows()
    const cur = active ?? (taskId ? { id: taskId, col: 'name' as Col } : null)
    const i = Math.max(0, list.findIndex((r) => r.task.id === cur?.id))
    const next = list[Math.max(0, Math.min(list.length - 1, i + dy))]
    if (!next) return
    const ci = Math.max(0, EDIT_COLS.indexOf(cur?.col ?? 'name'))
    const col = EDIT_COLS[Math.max(0, Math.min(EDIT_COLS.length - 1, ci + dx))]
    setActive({ id: next.task.id, col })
    setTask(next.task.id)
    setMulti(new Set())
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (editing || (e.target as HTMLElement).closest('input,select,textarea')) return
    const t = taskId ? byId.get(taskId) : undefined
    const stop = () => (e.preventDefault(), e.stopPropagation())
    const cell = active && active.id === taskId ? active : t ? { id: t.id, col: 'name' as Col } : null
    // digitar numa célula já começa a editar (substitui o conteúdo), como no Excel/MS Project
    if (cell && e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
      stop()
      setActive(cell)
      setEditing({ ...cell, initial: e.key })
      return
    }
    if (cell && (e.key === 'Enter' || (e.key === 'F2' && !e.ctrlKey))) {
      stop()
      setActive(cell)
      setEditing(cell)
      return
    }
    if (e.key === 'Tab') (stop(), moveActive(0, e.shiftKey ? -1 : 1))
    else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey) (stop(), moveActive(0, e.key === 'ArrowLeft' ? -1 : 1))
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.altKey) (stop(), moveActive(e.key === 'ArrowDown' ? 1 : -1, 0))
    else if (e.key === 'Insert') (stop(), insertTask())
    else if (e.key === 'Delete') (stop(), deleteSelected())
    else if (e.altKey && e.shiftKey && e.key === 'ArrowRight') (stop(), indent())
    else if (e.altKey && e.shiftKey && e.key === 'ArrowLeft') (stop(), outdent())
    else if (e.ctrlKey && e.shiftKey && e.key === 'F2') (stop(), unlinkSelected())
    else if (e.ctrlKey && e.key === 'F2') (stop(), linkSelected())
  }

  // ---------- arrastar barras ----------
  const chartPoint = (e: { clientX: number; clientY: number }) => {
    const el = scroller.current!
    const r = el.getBoundingClientRect()
    return { x: e.clientX - r.left + el.scrollLeft - LEFT, y: e.clientY - r.top + el.scrollTop - ROW }
  }
  const startDrag = (e: React.PointerEvent, t: ScheduleTask, mode: 'move' | 'end') => {
    if (e.button !== 0) return
    e.stopPropagation()
    scroller.current?.setPointerCapture(e.pointerId)
    const p = chartPoint(e)
    setTask(t.id)
    setMulti(new Set())
    rootRef.current?.focus({ preventScroll: true })
    // tarefa-resumo não se arrasta (datas vêm das filhas): só cria dependência
    setDrag({ id: t.id, mode: hasKids.has(t.id) ? 'link' : mode, x0: e.clientX, y0: e.clientY, days: 0, px: p.x, py: p.y })
  }
  const moveDrag = (e: React.PointerEvent) => {
    if (!drag) return
    const p = chartPoint(e)
    const dy = e.clientY - drag.y0
    const mode = drag.mode === 'link' || Math.abs(dy) > ROW * 0.8 ? 'link' : drag.mode
    setDrag({ ...drag, mode, days: Math.round((e.clientX - drag.x0) / ppd), px: p.x, py: p.y })
  }
  const endDrag = (e: React.PointerEvent) => {
    if (!drag) return
    const t = byId.get(drag.id)
    setDrag(null)
    if (!t) return
    if (drag.mode === 'link') {
      const row = rows[Math.floor(chartPoint(e).y / ROW)]
      if (row?.kind === 'task' && row.task.id !== t.id) addLink(t.id, row.task.id)
      return
    }
    if (!drag.days) return
    if (drag.mode === 'move') {
      const start = addDays(t.start, drag.days)
      update([{ ...t, start, end: addDays(t.end, drag.days), notBefore: start }])
    } else {
      const end = addDays(t.end, drag.days)
      update([{ ...t, end: end < t.start ? t.start : end }])
    }
  }

  const selTask = taskId ? byId.get(taskId) : undefined
  const selCount = mapToGids(selection).length
  const setZoom = (z: Zoom) => (setZoomState(z), writeLS('gantt-zoom-v2', z))

  // ---------- setas de dependência ----------
  const barOf = (t: ScheduleTask) => {
    let s = t.start
    let e = t.end
    if (drag && drag.id === t.id && drag.mode !== 'link' && drag.days) {
      if (drag.mode === 'move') (s = addDays(s, drag.days)), (e = addDays(e, drag.days))
      else e = addDays(e, drag.days) < s ? s : addDays(e, drag.days)
    }
    return { l: x(s), r: x(e) + ppd }
  }
  const arrows = useMemo(() => {
    const out: { key: string; d: string; critical: boolean }[] = []
    for (const t of tasks) {
      const ti = rowIndex.get(t.id)
      if (ti === undefined) continue
      for (const p of t.predecessors ?? []) {
        const pi = rowIndex.get(p.id)
        const pt = byId.get(p.id)
        if (pi === undefined || !pt) continue
        const a = barOf(pt)
        const b = barOf(t)
        const y1 = pi * ROW + ROW / 2
        const y2 = ti * ROW + ROW / 2
        const fromEnd = p.type === 'FS' || p.type === 'FF'
        const toStart = p.type === 'FS' || p.type === 'SS'
        const x1 = fromEnd ? a.r : a.l
        const x2 = toStart ? b.l : b.r
        const dir = y2 >= y1 ? 1 : -1
        let d: string
        if (fromEnd && toStart && x2 >= x1 + 12) {
          // caso comum (TI): sai do fim, desce e entra pelo começo
          d = `M${x1},${y1} H${x1 + 8} V${y2} H${x2}`
        } else {
          // cotovelo pela borda entre as linhas (como no MS Project)
          const out1 = fromEnd ? x1 + 8 : x1 - 8
          const xIn = toStart ? x2 - 8 : x2 + 8
          const midY = y1 + (dir * ROW) / 2
          d = `M${x1},${y1} H${out1} V${midY} H${xIn} V${y2} H${x2}`
        }
        out.push({ key: `${p.id}>${t.id}`, d, critical: showCritical && cpm.critical.has(t.id) && cpm.critical.has(p.id) })
      }
    }
    return out
  }, [tasks, rowIndex, byId, drag, showCritical, cpm, ppd, range.start]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={rootRef} tabIndex={0} onKeyDown={onKeyDown} className="relative flex shrink-0 flex-col border-t border-border bg-panel outline-none" style={{ height }} data-testid="gantt-dock">
      <div className="absolute -top-0.5 right-0 left-0 z-[4] h-1 cursor-row-resize hover:bg-accent" onPointerDown={onResize} />
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2 text-[12px]">
        <ListTree size={15} />
        <h2 className="mr-1 text-[14px]">Cronograma 4D</h2>
        <Button icon={Plus} onClick={() => insertTask()} title="Nova tarefa abaixo da selecionada (Insert)">
          Tarefa
        </Button>
        <Button icon={Plus} disabled={!selTask} onClick={() => selTask && insertTask(selTask)} title="Nova subtarefa da tarefa selecionada">
          Subtarefa
        </Button>
        <Button icon={CalendarPlus} disabled={!selCount} onClick={() => useScheduleUi.getState().openAdd(mapToGids(useViewer.getState().selection))} title="Adicionar os objetos selecionados no modelo ao cronograma">
          Objetos ({selCount.toLocaleString('pt-BR')})
        </Button>
        <span className="mx-1 h-5 w-px bg-border" />
        <IconButton icon={IndentDecrease} label="Deixar de ser subtarefa (Alt+Shift+←)" size={15} disabled={!selTask?.parentId} onClick={outdent} />
        <IconButton icon={IndentIncrease} label="Virar subtarefa da tarefa de cima (Alt+Shift+→)" size={15} disabled={!selTask} onClick={indent} />
        <IconButton icon={Link} label="Vincular tarefas selecionadas em sequência (Ctrl+F2)" size={15} disabled={selected.size < 2} onClick={linkSelected} />
        <IconButton icon={Unlink} label="Desvincular tarefas (Ctrl+Shift+F2)" size={15} disabled={!selected.size} onClick={unlinkSelected} />
        <span className="mx-1 h-5 w-px bg-border" />
        <IconButton icon={Pencil} label="Informações da tarefa" size={14} disabled={!selTask} onClick={() => selTask && setDialog({ task: selTask })} />
        <IconButton icon={Trash} label="Excluir tarefa (Delete)" size={14} disabled={!selected.size} onClick={deleteSelected} />
        <span className="mx-1 h-5 w-px bg-border" />
        <IconButton
          icon={ChevronsUpDown}
          label="Expandir tudo (com objetos)"
          size={14}
          onClick={() => {
            setCollapsed(new Set())
            setShowObjs(new Set(tasks.map((t) => t.id)))
          }}
        />
        <IconButton
          icon={ChevronsDownUp}
          label="Recolher tudo"
          size={14}
          onClick={() => {
            setCollapsed(new Set(hasKids))
            setShowObjs(new Set())
          }}
        />
        <IconButton
          icon={Route}
          label="Caminho crítico"
          size={15}
          active={showCritical}
          onClick={() => {
            setShowCriticalState(!showCritical)
            writeLS('gantt-critical', !showCritical)
          }}
        />
        {error && (
          <span className="ml-2 flex min-w-0 items-center gap-1 rounded-sm bg-danger/15 px-2 py-0.5 text-danger" role="alert">
            <span className="truncate">{error}</span>
            <button type="button" onClick={() => setError(null)} aria-label="Fechar aviso">
              <X size={12} />
            </button>
          </span>
        )}
        <div className="ml-auto flex rounded-sm bg-surface-2 p-0.5">
          {(['dia', 'semana', 'mes'] as Zoom[]).map((z) => (
            <button
              key={z}
              type="button"
              onClick={() => setZoom(z)}
              className={clsx('rounded-sm px-2 py-0.5', zoom === z ? 'bg-surface text-text shadow-[var(--shadow)]' : 'text-muted hover:text-text')}
            >
              {z === 'dia' ? 'Dias' : z === 'semana' ? 'Semanas' : 'Meses'}
            </button>
          ))}
        </div>
        <IconButton icon={X} label="Fechar cronograma expandido" size={16} onClick={onClose} />
      </div>

      {tasks.length === 0 ? (
        <p className="p-4 text-center text-[12px] text-muted">
          Sem tarefas. Crie com <b>+ Tarefa</b> (ou Insert), ou selecione objetos no modelo e use o botão direito → <b>Adicionar ao cronograma 4D…</b>
        </p>
      ) : (
        <div ref={scroller} className="min-h-0 flex-1 overflow-auto text-[12px]" data-testid="gantt-scroll" onPointerMove={moveDrag} onPointerUp={endDrag}>
          <div style={{ width: LEFT + width, position: 'relative' }}>
            {/* cabeçalho */}
            <div className="sticky top-0 z-[3] flex border-b border-border bg-panel" style={{ height: ROW }}>
              <div className="sticky left-0 z-[3] flex shrink-0 items-center bg-panel font-semibold text-muted" style={{ width: LEFT }}>
                <span style={{ width: COLS.id }} className="text-center">
                  Nº
                </span>
                <span style={{ width: COLS.name }} className="pl-1">
                  Nome da tarefa / objeto
                </span>
                <span style={{ width: COLS.dur }}>Duração</span>
                <span style={{ width: COLS.start }}>Início</span>
                <span style={{ width: COLS.end }}>Término</span>
                <span style={{ width: COLS.pred }} title="Nº das linhas predecessoras: 3 = término-início; 4II+2d = início-início com 2 dias; TT = término-término; IT = início-término">
                  Predecessoras
                </span>
                <span style={{ width: COLS.obj }}>Obj.</span>
                <span style={{ width: COLS.sit }}>Situação</span>
                <span style={{ width: COLS.status }}>Status</span>
                <span style={{ width: COLS.pct }}>%</span>
              </div>
              <div className="relative border-l border-border" style={{ width }}>
                {ticks.map((t) => (
                  <span key={t.left} className={clsx('absolute top-0 h-full border-l pl-0.5 leading-[26px] whitespace-nowrap', t.major ? 'border-border-strong text-text' : 'border-border text-subtle')} style={{ left: t.left }}>
                    {t.label}
                  </span>
                ))}
              </div>
            </div>
            {/* linhas */}
            {rows.map((r) =>
              r.kind === 'task' ? (
                <TaskLine
                  key={r.task.id}
                  r={r}
                  selected={selected.has(r.task.id)}
                  summary={r.hasChildren}
                  critical={showCritical && cpm.critical.has(r.task.id)}
                  slack={cpm.slack.get(r.task.id)}
                  objCount={resolved.get(r.task.id)?.size ?? 0}
                  health={health.get(r.task.id) ?? 'nao-iniciado'}
                  pct={progress.get(r.task.id) ?? 0}
                  defs={defs}
                  uniform={uniformStatus(resolved.get(r.task.id))}
                  bar={barOf(r.task)}
                  width={width}
                  predText={formatPreds(r.task.predecessors, (id) => numOf.get(id))}
                  predTitle={(r.task.predecessors ?? []).map((p) => `${numOf.get(p.id)} ${byId.get(p.id)?.name ?? ''} — ${LINK_LABEL[p.type]}${p.lag ? ` ${p.lag > 0 ? '+' : ''}${p.lag} d` : ''}`).join('\n')}
                  editing={editing?.id === r.task.id ? editing.col : null}
                  initial={editing?.id === r.task.id ? editing.initial : undefined}
                  activeCol={active?.id === r.task.id ? active.col : null}
                  onActivate={(col) => setActive({ id: r.task.id, col })}
                  onToggle={() => toggleRow(r)}
                  onSelect={(e) => {
                    rootRef.current?.focus({ preventScroll: true })
                    if (e.ctrlKey) {
                      setMulti((m) => {
                        const n = new Set(m)
                        if (taskId) n.add(taskId)
                        if (n.has(r.task.id)) n.delete(r.task.id)
                        else n.add(r.task.id)
                        return n
                      })
                      setTask(r.task.id)
                      return
                    }
                    if (e.shiftKey && taskId) {
                      const a = rows.findIndex((x) => x.kind === 'task' && x.task.id === taskId)
                      const b = rows.findIndex((x) => x.kind === 'task' && x.task.id === r.task.id)
                      setMulti(new Set(rows.slice(Math.min(a, b), Math.max(a, b) + 1).flatMap((x) => (x.kind === 'task' ? [x.task.id] : []))))
                      return
                    }
                    setMulti(new Set())
                    setTask(r.task.id)
                    selectGids(resolved.get(r.task.id) ?? [])
                  }}
                  onEdit={(col) => (setActive({ id: r.task.id, col }), setEditing({ id: r.task.id, col }))}
                  onCommit={(col, v, how) => {
                    const err = commitCell(r.task, col, v)
                    setError(err)
                    if (!err) {
                      setEditing(null)
                      rootRef.current?.focus({ preventScroll: true })
                      // Enter desce, Tab vai para a direita (como no MS Project)
                      if (how === 'enter') moveActive(1, 0)
                      else if (how === 'tab') moveActive(0, 1)
                      else if (how === 'shift-tab') moveActive(0, -1)
                    }
                    return !err
                  }}
                  onCancel={() => {
                    setEditing(null)
                    rootRef.current?.focus({ preventScroll: true })
                  }}
                  onInfo={() => setDialog({ task: r.task })}
                  onStatus={(k) => void setStatus(resolved.get(r.task.id) ?? [], k)}
                  onBarDown={(e, mode) => startDrag(e, r.task, mode)}
                />
              ) : r.kind === 'obj' ? (
                <ObjLine
                  key={r.key}
                  r={r}
                  defs={defs}
                  task={byId.get(r.taskId)!}
                  x={x}
                  ppd={ppd}
                  width={width}
                  onClick={() => selectGids(r.gids)}
                  onDoubleClick={() => selectGids(r.gids, true)}
                  onStatus={(k) => void setStatus(r.gids, k)}
                />
              ) : (
                <div key={r.key} className="sticky left-0 flex items-center text-muted" style={{ height: ROW, paddingLeft: COLS.id + 24 + r.depth * 14, width: LEFT }}>
                  + {r.n.toLocaleString('pt-BR')} objeto(s) — use “Selecionar elementos” no painel para ver todos
                </div>
              )
            )}
            {/* setas, hoje, simulação e linha de ligação */}
            <svg className="pointer-events-none absolute z-[1]" style={{ left: LEFT, top: ROW, width, height: rows.length * ROW }} data-testid="gantt-arrows">
              <defs>
                <marker id="po-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0,0 L8,4 L0,8 z" fill="var(--text)" />
                </marker>
                <marker id="po-arrow-crit" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0,0 L8,4 L0,8 z" fill="var(--danger)" />
                </marker>
              </defs>
              {arrows.map((a) => (
                <path key={a.key} d={a.d} fill="none" stroke={a.critical ? 'var(--danger)' : 'var(--text)'} strokeOpacity={0.75} strokeWidth={1.2} markerEnd={`url(#${a.critical ? 'po-arrow-crit' : 'po-arrow'})`} data-link={a.key} />
              ))}
              {drag?.mode === 'link' &&
                (() => {
                  const i = rowIndex.get(drag.id)
                  const t = byId.get(drag.id)
                  if (i === undefined || !t) return null
                  const b = barOf(t)
                  return <line x1={(b.l + b.r) / 2} y1={i * ROW + ROW / 2} x2={drag.px} y2={drag.py} stroke="var(--accent)" strokeWidth={2} strokeDasharray="4 3" />
                })()}
            </svg>
            <div className="pointer-events-none absolute top-0 bottom-0 z-[1] w-px bg-danger" style={{ left: LEFT + x(today) }} title="Hoje" />
            {sim.active && sim.date && <div className="pointer-events-none absolute top-0 bottom-0 z-[1] w-0.5 bg-accent" style={{ left: LEFT + x(sim.date) }} />}
          </div>
        </div>
      )}
      <div className="flex h-6 shrink-0 items-center gap-3 overflow-hidden border-t border-border px-2 text-[11px] whitespace-nowrap text-muted">
        <span>Clique na célula da tarefa selecionada (ou F2) para editar</span>
        <span>Insert: nova · Delete: excluir · Alt+Shift+→/←: subtarefa</span>
        <span>Ctrl+clique e Ctrl+F2: vincular</span>
        <span>Arraste a barra: datas · a ponta: duração · para cima/baixo até outra barra: dependência</span>
      </div>

      <TaskDialog
        open={!!dialog}
        task={dialog?.task}
        parentId={dialog?.parentId}
        tasks={tasks}
        projectId={projectId}
        onClose={() => setDialog(null)}
        onSave={(t) => {
          update([t])
          setTask(t.id)
        }}
      />
    </div>
  )
}

function uniformStatus(gids: Set<string> | undefined): string {
  if (!gids?.size) return ''
  let first: string | null = null
  for (const g of gids) {
    const s = statusOf(g)
    if (first === null) first = s
    else if (s !== first) return ''
  }
  return first ?? ''
}

function StatusSelect({ value, defs, onChange, disabled, label }: { value: string; defs: StatusDef[]; onChange: (k: string) => void; disabled?: boolean; label: string }) {
  return (
    <span className="flex items-center gap-1 pr-1" style={{ width: COLS.status }} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <span className="h-2.5 w-2.5 shrink-0 rounded-full border border-border-strong" style={{ background: value ? statusColor(value) : 'transparent' }} />
      <select
        aria-label={label}
        disabled={disabled}
        value={value}
        onChange={(e) => e.target.value && onChange(e.target.value)}
        className="h-5 min-w-0 flex-1 rounded-sm border border-border bg-surface text-[11px] text-text disabled:opacity-40"
      >
        {!value && <option value="">{disabled ? '—' : 'Misto…'}</option>}
        {defs.map((d) => (
          <option key={d.key} value={d.key}>
            {d.label}
          </option>
        ))}
      </select>
    </span>
  )
}

type CommitHow = 'enter' | 'tab' | 'shift-tab' | 'blur'

/** Célula editável da grade (texto livre: datas como 15/12/26, duração 5d, % 40). */
function Cell({
  w,
  value,
  display,
  editing,
  initial,
  active,
  disabled,
  onActivate,
  onEdit,
  onCommit,
  onCancel,
  label,
  title,
  className
}: {
  w: number
  value: string
  display: React.ReactNode
  editing: boolean
  initial?: string
  active: boolean
  disabled?: boolean
  onActivate: () => void
  onEdit: () => void
  onCommit: (v: string, how: CommitHow) => boolean
  onCancel: () => void
  label: string
  title?: string
  className?: string
}) {
  const [v, setV] = useState(value)
  const done = useRef(false)
  useEffect(() => {
    if (editing) {
      setV(initial ?? value)
      done.current = false
    }
  }, [editing]) // eslint-disable-line react-hooks/exhaustive-deps
  if (editing && !disabled)
    return (
      <span style={{ width: w }} className="shrink-0 pr-1" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <input
          autoFocus
          aria-label={label}
          value={v}
          onChange={(e) => setV(e.target.value)}
          onFocus={(e) => {
            // começou digitando: cursor no fim; com Enter/F2/duplo clique: seleciona tudo
            if (initial === undefined) e.target.select()
            else e.target.setSelectionRange(e.target.value.length, e.target.value.length)
          }}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault()
              done.current = onCommit(v, e.key === 'Enter' ? 'enter' : e.shiftKey ? 'shift-tab' : 'tab')
            } else if (e.key === 'Escape') {
              done.current = true
              onCancel()
            }
          }}
          onBlur={() => {
            if (done.current) return
            done.current = true
            if (!onCommit(v, 'blur')) onCancel()
          }}
          className="h-5 w-full rounded-sm border border-accent bg-surface px-1 text-[12px] text-text outline-none"
        />
      </span>
    )
  return (
    <span
      style={{ width: w }}
      className={clsx('shrink-0 truncate pr-1', disabled && 'text-muted', active && 'rounded-[2px] outline outline-2 -outline-offset-2 outline-accent', className)}
      title={title}
      data-cell={label}
      onClick={(e) => {
        if (e.ctrlKey || e.shiftKey) return
        // 1º clique marca a célula; clique de novo na célula marcada = editar
        if (active && !disabled) {
          e.stopPropagation()
          onEdit()
          return
        }
        onActivate()
      }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        if (!disabled) onEdit()
      }}
    >
      {display}
    </span>
  )
}

const TaskLine = memo(function TaskLine({
  r,
  selected,
  summary,
  critical,
  slack,
  objCount,
  health,
  pct,
  defs,
  uniform,
  bar,
  width,
  predText,
  predTitle,
  editing,
  initial,
  activeCol,
  onActivate,
  onToggle,
  onSelect,
  onEdit,
  onCommit,
  onCancel,
  onInfo,
  onStatus,
  onBarDown
}: {
  r: TaskRow
  selected: boolean
  summary: boolean
  critical: boolean
  slack?: number
  objCount: number
  health: TaskHealth
  pct: number
  defs: StatusDef[]
  uniform: string
  bar: { l: number; r: number }
  width: number
  predText: string
  predTitle: string
  editing: Col | null
  initial?: string
  activeCol: Col | null
  onActivate: (col: Col) => void
  onToggle: () => void
  onSelect: (e: React.MouseEvent) => void
  onEdit: (col: Col) => void
  onCommit: (col: Col, v: string, how: CommitHow) => boolean
  onCancel: () => void
  onInfo: () => void
  onStatus: (k: string) => void
  onBarDown: (e: React.PointerEvent, mode: 'move' | 'end') => void
}) {
  const t = r.task
  const bg = selected ? 'bg-accent-soft' : 'bg-panel'
  const cell = (col: Col) => ({
    editing: editing === col,
    initial: editing === col ? initial : undefined,
    active: activeCol === col,
    onActivate: () => onActivate(col),
    onEdit: () => onEdit(col),
    onCommit: (v: string, how: CommitHow) => onCommit(col, v, how),
    onCancel
  })
  const barColor = critical ? 'var(--danger)' : 'var(--accent)'
  const sumColor = critical ? 'var(--danger)' : 'var(--text)'
  const dur = duration(t)
  return (
    <div
      className={clsx('group flex border-b border-border/60', selected ? 'bg-accent-soft' : 'hover:bg-surface')}
      style={{ height: ROW }}
      data-gantt-task={t.id}
      data-selected={selected}
      onClick={onSelect}
      onDoubleClick={onInfo}
    >
      <div className={clsx('sticky left-0 z-[2] flex shrink-0 items-center', bg, !selected && 'group-hover:bg-surface')} style={{ width: LEFT }}>
        <span style={{ width: COLS.id }} className="shrink-0 self-stretch border-r border-border/60 text-center leading-[26px] text-subtle">
          {r.num}
        </span>
        <span className="flex min-w-0 shrink-0 items-center gap-1" style={{ width: COLS.name, paddingLeft: 4 + r.depth * 14 }}>
          {r.expandable ? (
            <button
              type="button"
              aria-label={r.open ? 'Recolher' : r.hasChildren ? 'Expandir' : 'Mostrar objetos'}
              className="shrink-0 text-muted"
              onClick={(e) => {
                e.stopPropagation()
                onToggle()
              }}
            >
              {r.open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          ) : (
            <span className="w-[13px] shrink-0" />
          )}
          <Cell w={COLS.name - 22 - r.depth * 14} label="Nome" value={t.name} display={t.name} title={`${t.code} ${t.name}`} className={summary ? 'font-semibold' : undefined} {...cell('name')} />
        </span>
        <Cell w={COLS.dur} label="Duração" value={`${dur}d`} display={`${dur} dia${dur > 1 ? 's' : ''}`} disabled={summary} {...cell('dur')} />
        <Cell w={COLS.start} label="Início" value={longDate(t.start)} display={short(t.start)} disabled={summary} title={t.notBefore ? `Não iniciar antes de ${formatDate(t.notBefore)}` : undefined} {...cell('start')} />
        <Cell w={COLS.end} label="Término" value={longDate(t.end)} display={short(t.end)} disabled={summary} {...cell('end')} />
        <Cell w={COLS.pred} label="Predecessoras" value={predText} display={predText} title={predTitle || undefined} {...cell('pred')} />
        <span style={{ width: COLS.obj }} className="shrink-0 text-muted">
          {objCount ? objCount.toLocaleString('pt-BR') : '—'}
        </span>
        <span className="flex shrink-0 items-center gap-1" style={{ width: COLS.sit }} data-testid="task-health" title={slack !== undefined ? `Folga total: ${slack} dia(s)` : undefined}>
          <span className={clsx('h-2 w-2 shrink-0 rounded-full', HEALTH_COLOR[health])} />
          {HEALTH_LABEL[health]}
        </span>
        <StatusSelect label={`Status da tarefa ${t.code}`} value={uniform} defs={defs} disabled={!objCount} onChange={onStatus} />
        <Cell
          w={COLS.pct}
          label="% concluído"
          value={String(pct)}
          display={`${pct}%`}
          disabled={summary || objCount > 0}
          title={objCount > 0 ? '% pelo status dos objetos' : summary ? '% pelas subtarefas' : 'Digite o % concluído'}
          className="pl-1"
          {...cell('pct')}
        />
      </div>
      <div className="relative border-l border-border/60" style={{ width }}>
        {summary ? (
          // barra de resumo (colchete), como no MS Project
          <div
            className="absolute top-[8px] h-[7px] cursor-crosshair"
            style={{ left: bar.l, width: Math.max(4, bar.r - bar.l), background: sumColor }}
            data-bar={t.id}
            title={`${t.name}\n${formatDate(t.start)} → ${formatDate(t.end)}\nArraste para cima/baixo até outra barra para criar dependência`}
            onPointerDown={(e) => onBarDown(e, 'move')}
          >
            <span className="absolute top-full left-0 h-0 w-0 border-t-[6px] border-r-[5px] border-r-transparent" style={{ borderTopColor: sumColor }} />
            <span className="absolute top-full right-0 h-0 w-0 border-t-[6px] border-l-[5px] border-l-transparent" style={{ borderTopColor: sumColor }} />
          </div>
        ) : (
          <div
            className="absolute top-[5px] h-[16px] cursor-grab overflow-hidden rounded-[2px] border active:cursor-grabbing"
            style={{ left: bar.l, width: Math.max(4, bar.r - bar.l), background: `color-mix(in srgb, ${barColor} 40%, transparent)`, borderColor: barColor }}
            data-bar={t.id}
            title={`${t.name}\n${formatDate(t.start)} → ${formatDate(t.end)} · ${pct}%${slack !== undefined ? ` · folga ${slack} d` : ''}`}
            onPointerDown={(e) => onBarDown(e, 'move')}
          >
            <div className="h-[6px] translate-y-[4px]" style={{ width: `${pct}%`, background: barColor }} />
            <span className="absolute top-0 right-0 h-full w-[6px] cursor-ew-resize" data-bar-end={t.id} onPointerDown={(e) => (e.stopPropagation(), onBarDown(e, 'end'))} />
          </div>
        )}
        <span className="pointer-events-none absolute top-[6px] text-[11px] whitespace-nowrap text-muted" style={{ left: bar.r + 6 }}>
          {t.name}
        </span>
      </div>
    </div>
  )
})

const ObjLine = memo(function ObjLine({
  r,
  defs,
  task,
  x,
  ppd,
  width,
  onClick,
  onDoubleClick,
  onStatus
}: {
  r: Extract<Row, { kind: 'obj' }>
  defs: StatusDef[]
  task: ScheduleTask
  x: (d: string) => number
  ppd: number
  width: number
  onClick: () => void
  onDoubleClick: () => void
  onStatus: (k: string) => void
}) {
  const date = r.gids
    .map((g) => useWork.getState().statuses.get(g)?.date)
    .filter(Boolean)
    .sort()
    .at(-1)
  return (
    <div className="group flex border-b border-border/40 hover:bg-surface" style={{ height: ROW }} data-gantt-obj={r.key} onClick={onClick} onDoubleClick={onDoubleClick}>
      <div className="sticky left-0 z-[2] flex shrink-0 items-center bg-panel text-muted group-hover:bg-surface" style={{ width: LEFT }}>
        <span style={{ width: COLS.id }} className="shrink-0 self-stretch border-r border-border/60" />
        <span className="flex min-w-0 shrink-0 items-center gap-1" style={{ width: COLS.name, paddingLeft: 4 + r.depth * 14 + 13 }}>
          <Box size={12} className="shrink-0" />
          <span className="truncate text-text" title={r.label}>
            {r.label}
          </span>
        </span>
        <span style={{ width: COLS.dur }} className="shrink-0" />
        <span style={{ width: COLS.start + COLS.end }} className="shrink-0">
          {date ? `executado ${formatDate(date)}` : ''}
        </span>
        <span style={{ width: COLS.pred }} className="shrink-0" />
        <span style={{ width: COLS.obj }} className="shrink-0">
          {r.gids.length}
        </span>
        <span style={{ width: COLS.sit }} className="shrink-0" />
        <StatusSelect label={`Status do objeto ${r.label}`} value={r.status} defs={defs} onChange={onStatus} />
        <span style={{ width: COLS.pct }} className="shrink-0" />
      </div>
      <div className="relative border-l border-border/40" style={{ width }}>
        <div className="absolute top-[11px] h-[4px] rounded-full opacity-80" style={{ left: x(task.start), width: Math.max(ppd, (daysBetween(task.start, task.end) + 1) * ppd), background: statusColor(r.status) }} />
        {date && <div className="absolute top-[7px] h-3 w-3 -translate-x-1/2 rotate-45 border border-border-strong" style={{ left: x(date) + ppd / 2, background: statusColor(r.status) }} title={`Executado em ${formatDate(date)}`} />}
      </div>
    </div>
  )
})
