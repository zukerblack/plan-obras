import { useEffect, useMemo, useRef, useState } from 'react'
import { clsx } from 'clsx'
import { Button, Dialog, TextInput } from './ui'
import { parseCsvSchedule, parseMsProjectXml, toScheduleTasks, taskTree, daysBetween, addDays, todayIso, type TaskHealth } from '@/model/schedule'
import { uid, formatDate } from '@/lib/format'
import type { ScheduleTask } from '@shared/types'

/** Peças do cronograma reaproveitadas na página do projeto e no visualizador. */

export const HEALTH_LABEL: Record<TaskHealth, string> = {
  'nao-iniciado': 'Não iniciado',
  'em-execucao': 'Em execução',
  concluido: 'Concluído',
  atrasado: 'Atrasado'
}
export const HEALTH_COLOR: Record<TaskHealth, string> = {
  'nao-iniciado': 'bg-placeholder',
  'em-execucao': 'bg-warning',
  concluido: 'bg-success',
  atrasado: 'bg-danger'
}

export async function importScheduleFile(file: File, projectId: string): Promise<ScheduleTask[]> {
  const text = await file.text()
  const parsed = file.name.toLowerCase().endsWith('.xml') ? parseMsProjectXml(text) : parseCsvSchedule(text)
  return toScheduleTasks(projectId, parsed, uid)
}

export function TaskDialog({
  open,
  task,
  tasks,
  projectId,
  parentId,
  onClose,
  onSave
}: {
  open: boolean
  task?: ScheduleTask
  /** tarefa-mãe já escolhida (nova subtarefa) */
  parentId?: string
  tasks: ScheduleTask[]
  projectId: string
  onClose: () => void
  onSave: (t: ScheduleTask) => void
}) {
  const [form, setForm] = useState({ code: '', name: '', start: todayIso(), end: addDays(todayIso(), 7), parentId: '' })
  useEffect(() => {
    if (!open) return
    setForm(
      task
        ? { code: task.code, name: task.name, start: task.start, end: task.end, parentId: task.parentId ?? '' }
        : (() => {
            const p = parentId ? tasks.find((t) => t.id === parentId) : undefined
            const n = p ? tasks.filter((t) => t.parentId === p.id).length + 1 : tasks.length + 1
            return { code: p ? `${p.code}.${n}` : String(n), name: '', start: p?.start ?? todayIso(), end: p?.end ?? addDays(todayIso(), 7), parentId: p?.id ?? '' }
          })()
    )
  }, [open, task, tasks.length, parentId]) // eslint-disable-line react-hooks/exhaustive-deps
  const invalid = !form.name.trim() || !form.start || !form.end || form.end < form.start
  const save = () => {
    if (invalid) return
    onSave({
      ...(task ?? { id: uid(), projectId, order: tasks.length }),
      code: form.code.trim() || String(tasks.length + 1),
      name: form.name.trim(),
      start: form.start,
      end: form.end,
      parentId: form.parentId || null
    } as ScheduleTask)
    onClose()
  }
  return (
    <Dialog
      open={open}
      title={task ? 'Editar tarefa' : parentId ? 'Nova subtarefa' : 'Nova tarefa'}
      onClose={onClose}
      width={480}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={invalid} onClick={save}>
            Salvar
          </Button>
        </>
      }
    >
      <form
        className="grid grid-cols-[90px_1fr] items-center gap-2 text-[12px]"
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <span className="text-muted">Código</span>
        <TextInput value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
        <span className="text-muted">Nome *</span>
        <TextInput autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <span className="text-muted">Início</span>
        <TextInput type="date" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
        <span className="text-muted">Fim</span>
        <TextInput type="date" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} className={form.end < form.start ? 'border-danger' : undefined} />
        <span className="text-muted">Tarefa-mãe</span>
        <select value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })} className="h-7 rounded-sm border border-border bg-surface px-1 text-text">
          <option value="">(nenhuma)</option>
          {tasks
            .filter((t) => t.id !== task?.id)
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.code} {t.name}
              </option>
            ))}
        </select>
        <button type="submit" className="hidden" />
      </form>
    </Dialog>
  )
}

/** Gantt compacto: barras por tarefa, linha de hoje e (opcional) cursor da simulação. */
export function Gantt({
  tasks,
  progress,
  health,
  selectedId,
  onSelect,
  onEdit,
  cursorDate,
  onCursor
}: {
  tasks: ScheduleTask[]
  progress: Map<string, number>
  health: Map<string, TaskHealth>
  selectedId?: string | null
  onSelect?: (id: string) => void
  onEdit?: (t: ScheduleTask) => void
  cursorDate?: string
  onCursor?: (date: string) => void
}) {
  const rows = useMemo(() => taskTree(tasks), [tasks])
  const range = useMemo(() => {
    if (!tasks.length) return null
    let s = tasks[0].start
    let e = tasks[0].end
    for (const t of tasks) {
      if (t.start < s) s = t.start
      if (t.end > e) e = t.end
    }
    return { start: addDays(s, -3), end: addDays(e, 3) }
  }, [tasks])
  const chartRef = useRef<HTMLDivElement>(null)
  if (!range) return null
  const total = Math.max(1, daysBetween(range.start, range.end))
  const pct = (d: string) => (Math.min(total, Math.max(0, daysBetween(range.start, d))) / total) * 100
  const today = todayIso()
  const months: { label: string; left: number }[] = []
  {
    const d = new Date(range.start + 'T12:00:00')
    d.setDate(1)
    for (let i = 0; i < 60; i++) {
      const iso = d.toISOString().slice(0, 10)
      if (iso > range.end) break
      if (iso >= range.start) months.push({ label: d.toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' }), left: pct(iso) })
      d.setMonth(d.getMonth() + 1)
    }
  }

  return (
    <div className="flex text-[11px]">
      <div className="w-[46%] shrink-0">
        <div className="h-6 border-b border-border" />
        {rows.map(({ task, depth, hasChildren }) => (
          <div
            key={task.id}
            onClick={() => onSelect?.(task.id)}
            onDoubleClick={() => onEdit?.(task)}
            className={clsx('flex h-7 cursor-default items-center gap-1 border-b border-border/60 pr-1', selectedId === task.id ? 'bg-accent-soft' : 'hover:bg-surface')}
            style={{ paddingLeft: 4 + depth * 12 }}
            title={`${task.code} ${task.name}\n${formatDate(task.start)} → ${formatDate(task.end)}`}
          >
            <span className={clsx('h-2 w-2 shrink-0 rounded-full', HEALTH_COLOR[health.get(task.id) ?? 'nao-iniciado'])} />
            <span className="shrink-0 text-subtle">{task.code}</span>
            <span className={clsx('truncate', hasChildren && 'font-semibold')}>{task.name}</span>
            <span className="ml-auto shrink-0 text-muted">{progress.get(task.id) ?? 0}%</span>
          </div>
        ))}
      </div>
      <div
        ref={chartRef}
        className="relative min-w-0 flex-1 border-l border-border"
        onClick={(e) => {
          if (!onCursor || !chartRef.current) return
          const r = chartRef.current.getBoundingClientRect()
          const days = Math.round(((e.clientX - r.left) / r.width) * total)
          onCursor(addDays(range.start, days))
        }}
      >
        <div className="relative h-6 border-b border-border">
          {months.map((m) => (
            <span key={m.left} className="absolute top-1 border-l border-border pl-0.5 text-subtle" style={{ left: `${m.left}%` }}>
              {m.label}
            </span>
          ))}
        </div>
        {rows.map(({ task, hasChildren }) => {
          const left = pct(task.start)
          const width = Math.max(0.6, pct(task.end) - left)
          const p = progress.get(task.id) ?? 0
          return (
            <div key={task.id} className={clsx('relative h-7 border-b border-border/60', selectedId === task.id && 'bg-accent-soft')}>
              <div
                className={clsx('absolute top-1.5 h-4 overflow-hidden rounded-[3px]', hasChildren ? 'bg-text/60' : 'bg-accent/35')}
                style={{ left: `${left}%`, width: `${width}%` }}
              >
                <div className={clsx('h-full', HEALTH_COLOR[health.get(task.id) ?? 'nao-iniciado'])} style={{ width: `${p}%` }} />
              </div>
            </div>
          )
        })}
        {today >= range.start && today <= range.end && <div className="pointer-events-none absolute top-0 bottom-0 w-px bg-danger" style={{ left: `${pct(today)}%` }} title="Hoje" />}
        {cursorDate && (
          <div className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-accent" style={{ left: `${pct(cursorDate)}%` }}>
            <span className="absolute top-0 left-1 rounded-sm bg-accent px-1 text-[10px] whitespace-nowrap text-accent-contrast">{formatDate(cursorDate)}</span>
          </div>
        )}
      </div>
    </div>
  )
}
