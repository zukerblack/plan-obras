import { useEffect, useMemo, useState } from 'react'
import { CalendarPlus } from 'lucide-react'
import { Button, Dialog, TextInput } from '@/components/ui'
import { useProjects } from '@/store/projects'
import { useWork } from '@/store/work'
import { useScheduleUi } from '@/store/scheduleUi'
import { objectGroups, statusCounts } from '@/viewer/objectGroups'
import { addDays, taskTree, todayIso } from '@/model/schedule'
import { statusColor, statusLabel, statusWeight } from '@/model/statuses'
import { formatDate, uid } from '@/lib/format'
import type { ScheduleTask } from '@shared/types'

/**
 * "Adicionar ao cronograma 4D": vincula os objetos selecionados a uma tarefa existente ou a uma nova
 * (tarefa ou subtarefa). A situação da tarefa vem do status de execução dos objetos (tudo construído = concluída).
 */
export function AddToScheduleDialog({ projectId, onDone }: { projectId: string; onDone?: (taskId: string) => void }) {
  const gids = useScheduleUi((s) => s.addGids)
  const close = useScheduleUi((s) => s.closeAdd)
  const allTasks = useProjects((s) => s.tasks)
  const tasks = useMemo(() => allTasks.filter((t) => t.projectId === projectId), [allTasks, projectId])
  const rows = useMemo(() => taskTree(tasks), [tasks])
  const links = useWork((s) => s.links)

  const info = useMemo(() => {
    if (!gids) return null
    const counts = statusCounts(gids)
    let weight = 0
    for (const [s, n] of counts) weight += statusWeight(s) * n
    const pct = gids.length ? Math.round((weight / gids.length) * 100) : 0
    // datas dos status (para sugerir início/fim de uma tarefa já executada)
    let first = ''
    let last = ''
    const statuses = useWork.getState().statuses
    for (const g of gids) {
      const d = statuses.get(g)?.date
      if (!d) continue
      if (!first || d < first) first = d
      if (!last || d > last) last = d
    }
    const { groups } = objectGroups(gids, 3)
    const already = new Set<string>()
    const set = new Set(gids)
    for (const [taskId, s] of links) for (const g of s) if (set.has(g)) already.add(taskId)
    return { counts, pct, first, last, groups, already: [...already] }
  }, [gids, links])

  const [mode, setMode] = useState<'new' | 'existing'>('new')
  const [taskId, setTaskId] = useState('')
  const [form, setForm] = useState({ code: '', name: '', start: todayIso(), end: addDays(todayIso(), 7), parentId: '' })

  useEffect(() => {
    if (!gids || !info) return
    const sel = useScheduleUi.getState().taskId
    setMode(tasks.length ? 'existing' : 'new')
    setTaskId(sel && tasks.some((t) => t.id === sel) ? sel : (tasks[0]?.id ?? ''))
    const name = info.groups.length === 1 ? info.groups[0].label : ''
    const start = info.first || todayIso()
    const end = info.last && info.pct >= 100 ? info.last : addDays(start, 7)
    setForm({ code: String(tasks.length + 1), name, start, end: end < start ? start : end, parentId: '' })
  }, [gids]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!gids || !info) return null

  const invalid = mode === 'new' ? !form.name.trim() || !form.start || !form.end || form.end < form.start : !taskId
  const save = async () => {
    if (invalid) return
    let id = taskId
    if (mode === 'new') {
      const t: ScheduleTask = {
        id: uid(),
        projectId,
        order: tasks.length,
        code: form.code.trim() || String(tasks.length + 1),
        name: form.name.trim(),
        start: form.start,
        end: form.end,
        parentId: form.parentId || null
      }
      useProjects.getState().saveTask(t)
      id = t.id
    }
    await useWork.getState().link(id, gids, 'add')
    const t = mode === 'new' ? form.name : tasks.find((x) => x.id === id)?.name
    void window.api.activity.add(projectId, `${gids.length} elemento(s) adicionados ao cronograma 4D na tarefa "${t}"`)
    useScheduleUi.getState().setTask(id)
    close()
    onDone?.(id)
  }

  const situation = info.pct >= 100 ? 'Concluída' : info.pct > 0 ? 'Em execução' : 'Não iniciada'
  const label = (t: ScheduleTask) => `${t.code} ${t.name}`

  return (
    <Dialog
      open
      title="Adicionar ao cronograma 4D"
      width={520}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancelar</Button>
          <Button variant="primary" icon={CalendarPlus} disabled={invalid} onClick={() => void save()}>
            Adicionar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-[13px]" data-testid="add-to-schedule">
        <section className="rounded-sm border border-border bg-surface p-2">
          <div>
            <b>{gids.length.toLocaleString('pt-BR')}</b> elemento(s)
            {info.groups.length === 1 && (
              <>
                {' '}
                · <b>{info.groups[0].label}</b>
              </>
            )}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[12px]">
            {[...info.counts].map(([s, n]) => (
              <span key={s} className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full border border-border-strong" style={{ background: statusColor(s) }} />
                {statusLabel(s)}: {n.toLocaleString('pt-BR')}
              </span>
            ))}
          </div>
          <div className="mt-1 text-[12px]">
            Situação pela execução: <b data-testid="add-situation">{situation}</b> ({info.pct}%)
            {info.first && (
              <span className="text-muted">
                {' '}
                · executado entre {formatDate(info.first)} e {formatDate(info.last)}
              </span>
            )}
          </div>
          {info.already.length > 0 && (
            <div className="mt-1 text-[12px] text-muted">
              Já está em: {info.already.map((id) => tasks.find((t) => t.id === id)).filter(Boolean).map((t) => label(t!)).join(', ')}
            </div>
          )}
        </section>

        <label className="flex items-center gap-2">
          <input type="radio" checked={mode === 'existing'} disabled={!tasks.length} onChange={() => setMode('existing')} className="accent-[var(--accent)]" />
          Em uma tarefa que já existe
        </label>
        {mode === 'existing' && (
          <select aria-label="Tarefa" value={taskId} onChange={(e) => setTaskId(e.target.value)} className="ml-6 h-8 rounded-sm border border-border bg-surface px-1 text-text">
            {rows.map(({ task, depth }) => (
              <option key={task.id} value={task.id}>
                {'   '.repeat(depth)}
                {label(task)} ({formatDate(task.start)} → {formatDate(task.end)})
              </option>
            ))}
          </select>
        )}

        <label className="flex items-center gap-2">
          <input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} className="accent-[var(--accent)]" />
          Em uma tarefa nova (ou subtarefa)
        </label>
        {mode === 'new' && (
          <div className="ml-6 grid grid-cols-[90px_1fr] items-center gap-2 text-[12px]">
            <span className="text-muted">Nome *</span>
            <TextInput autoFocus aria-label="Nome da tarefa" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Montagem do conjunto CA1" />
            <span className="text-muted">Código</span>
            <TextInput aria-label="Código da tarefa" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
            <span className="text-muted">Início</span>
            <TextInput type="date" aria-label="Início" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
            <span className="text-muted">Fim</span>
            <TextInput type="date" aria-label="Fim" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} className={form.end < form.start ? 'border-danger' : undefined} />
            <span className="text-muted">Subtarefa de</span>
            <select aria-label="Tarefa-mãe" value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })} className="h-7 rounded-sm border border-border bg-surface px-1 text-text">
              <option value="">(nenhuma — tarefa principal)</option>
              {rows.map(({ task, depth }) => (
                <option key={task.id} value={task.id}>
                  {'   '.repeat(depth)}
                  {label(task)}
                </option>
              ))}
            </select>
          </div>
        )}
        <p className="text-[12px] text-muted">
          A situação da tarefa segue o status de execução dos objetos (tudo construído = concluída). Para mudar o status, use o cronograma 4D ou o botão direito → Marcar com status.
        </p>
      </div>
    </Dialog>
  )
}
