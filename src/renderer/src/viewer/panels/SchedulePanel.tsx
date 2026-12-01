import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarRange, GanttChart, FileUp, Link2, Pause, Pencil, Play, Plus, SquareCheck, Trash, Unlink, Wand2 } from 'lucide-react'
import { gidsToMap, mapToGids, statusOf, useViewer } from '../store'
import { FilterBuilder } from './FilterBuilder'
import { Gantt, TaskDialog, importScheduleFile } from '@/components/schedule'
import { Button, Dialog, IconButton, TextInput } from '@/components/ui'
import { useProjects } from '@/store/projects'
import { useWork } from '@/store/work'
import { useScheduleUi } from '@/store/scheduleUi'
import { fileStatuses, statusLabel, unionStatuses } from '@/model/statuses'
import { HEALTH_LABEL } from '@/components/schedule'
import { resolveLinks, tasksProgress, hasProgressSource, taskHealth, todayIso, addDays, daysBetween, type TaskHealth } from '@/model/schedule'
import { runFilter, getValue, collectFields, BASE_FIELDS } from '@/model/query'
import { scheduleRange } from '@/model/sim4d'
import { formatDate } from '@/lib/format'
import type { FilterGroup, ScheduleTask } from '@shared/types'

export function SchedulePanel({ projectId }: { projectId: string }) {
  const allTasks = useProjects((s) => s.tasks)
  const tasks = useMemo(() => allTasks.filter((t) => t.projectId === projectId), [allTasks, projectId])
  const { saveTask, deleteTask, replaceTasks } = useProjects()
  const links = useWork((s) => s.links)
  const version = useWork((s) => s.version)
  const link = useWork((s) => s.link)
  const refs = useViewer((s) => s.refs)
  const selection = useViewer((s) => s.selection)
  const sim = useViewer((s) => s.sim)
  const { setSim, setSimData, select, setFocus } = useViewer()
  const selectedId = useScheduleUi((s) => s.taskId)
  const setSelectedId = useScheduleUi((s) => s.setTask)
  const ganttOpen = useScheduleUi((s) => s.ganttOpen)
  const files = useProjects((s) => s.files)
  const defs = useMemo(() => unionStatuses(files.filter((f) => f.projectId === projectId).map((f) => fileStatuses(f))), [files, projectId])
  const [editing, setEditing] = useState<ScheduleTask | undefined>()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [ruleOpen, setRuleOpen] = useState(false)
  const [rule, setRule] = useState<FilterGroup>({ mode: 'and', rules: [{ field: '@pavimento', op: 'eq', value: '' }] })
  const [ruleField, setRuleField] = useState('')
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const playRef = useRef<number | null>(null)

  const resolved = useMemo(() => resolveLinks(tasks, links, refs, statusOf), [tasks, links, refs, version]) // eslint-disable-line react-hooks/exhaustive-deps
  const today = todayIso()
  const progress = useMemo(() => tasksProgress(tasks, resolved, statusOf), [tasks, resolved, version]) // eslint-disable-line react-hooks/exhaustive-deps
  const health = useMemo(() => new Map<string, TaskHealth>(tasks.map((t) => [t.id, taskHealth(t, progress.get(t.id) ?? 0, today, hasProgressSource(t, resolved, tasks))])), [tasks, progress, resolved, today])
  const range = scheduleRange(tasks)
  const selTask = tasks.find((t) => t.id === selectedId)
  const selCount = mapToGids(selection).length
  const fields = useMemo(() => collectFields(refs), [refs])

  useEffect(() => setSimData(tasks, resolved), [tasks, resolved, setSimData])

  // Play da simulação: avança ~1/120 do cronograma a cada 120 ms.
  useEffect(() => {
    if (!sim.playing || !range) return
    const total = Math.max(1, daysBetween(range.start, range.end))
    const step = Math.max(1, Math.round(total / 120))
    playRef.current = window.setInterval(() => {
      const cur = useViewer.getState().sim.date || range.start
      const next = addDays(cur, step)
      if (next > range.end) {
        setSim({ date: range.end, playing: false })
      } else setSim({ date: next })
    }, 120)
    return () => {
      if (playRef.current) clearInterval(playRef.current)
    }
  }, [sim.playing, range?.start, range?.end]) // eslint-disable-line react-hooks/exhaustive-deps

  const doImport = async (file: File) => {
    setError(null)
    try {
      const imported = await importScheduleFile(file, projectId)
      if (tasks.length && !confirm(`Substituir as ${tasks.length} tarefas atuais pelas ${imported.length} do arquivo? Os vínculos atuais serão perdidos.`)) return
      await replaceTasks(projectId, imported)
      await useWork.getState().load(projectId)
      void window.api.activity.add(projectId, `Cronograma importado de "${file.name}" (${imported.length} tarefas)`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const applyRule = async () => {
    if (!selTask) return
    const gids = new Set<string>()
    if (rule.rules.some((r) => r.field)) runFilter(refs, rule, statusOf).forEach((r) => gids.add(r.el.g))
    if (ruleField) {
      const code = selTask.code.trim().toLowerCase()
      for (const r of refs) {
        const v = getValue(r, ruleField, statusOf)
        if (v !== undefined && String(v).trim().toLowerCase() === code) gids.add(r.el.g)
      }
    }
    saveTask({ ...selTask, linkRule: rule, linkField: ruleField || undefined })
    await link(selTask.id, [...gids], 'replace')
    setRuleOpen(false)
  }

  const linkByFieldAll = async () => {
    if (!ruleField) return
    for (const t of tasks) {
      const code = t.code.trim().toLowerCase()
      const gids = refs.filter((r) => {
        const v = getValue(r, ruleField, statusOf)
        return v !== undefined && String(v).trim().toLowerCase() === code
      }).map((r) => r.el.g)
      if (gids.length) await link(t.id, gids, 'replace')
    }
    setRuleOpen(false)
  }

  return (
    <div className="flex flex-col gap-3 px-2 pb-4 text-[12px]">
      <div className="flex flex-wrap gap-1">
        <Button icon={Plus} onClick={() => (setEditing(undefined), setDialogOpen(true))}>
          Tarefa
        </Button>
        <Button icon={FileUp} onClick={() => fileRef.current?.click()} title="MS Project XML ou CSV (codigo; nome; inicio; fim; pai)">
          Importar
        </Button>
        <Button icon={GanttChart} variant={ganttOpen ? 'primary' : 'default'} onClick={() => useScheduleUi.getState().setGanttOpen(!ganttOpen)} title="Abre o Gantt grande embaixo do modelo, com tarefas, subtarefas e objetos">
          {ganttOpen ? 'Fechar Gantt expandido' : 'Expandir Gantt'}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".xml,.csv,.txt"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void doImport(f)
            e.target.value = ''
          }}
        />
      </div>
      {error && <p className="rounded-sm bg-danger/15 p-2 text-danger">{error}</p>}

      {tasks.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-6 text-center text-muted">
          <CalendarRange size={32} className="text-placeholder" />
          <p>Sem cronograma. Importe do MS Project (Salvar como XML) ou de um CSV com as colunas codigo; nome; inicio; fim; pai — ou crie as tarefas aqui.</p>
        </div>
      ) : (
        <>
          <div className="max-h-[38vh] overflow-auto rounded-sm border border-border">
            <Gantt
              tasks={tasks}
              progress={progress}
              health={health}
              selectedId={selectedId}
              onSelect={(id) => {
                setSelectedId(id)
                const m = gidsToMap(resolved.get(id) ?? [])
                setFocus(m.size ? m : null)
              }}
              onEdit={(t) => (setEditing(t), setDialogOpen(true))}
              cursorDate={sim.active ? sim.date : undefined}
              onCursor={sim.active ? (d) => setSim({ date: d }) : undefined}
            />
          </div>

          {selTask && (
            <section className="rounded-sm border border-border bg-surface p-2">
              <div className="mb-1 flex items-center gap-1">
                <b className="truncate">
                  {selTask.code} {selTask.name}
                </b>
                <IconButton icon={Pencil} label="Editar" size={14} className="ml-auto" onClick={() => (setEditing(selTask), setDialogOpen(true))} />
                <IconButton
                  icon={Trash}
                  label="Excluir tarefa"
                  size={14}
                  onClick={() => {
                    if (confirm(`Excluir a tarefa "${selTask.name}" e suas subtarefas?`)) {
                      void deleteTask(selTask.id)
                      setSelectedId(null)
                      setFocus(null)
                    }
                  }}
                />
              </div>
              <p className="mb-2 text-muted">
                {formatDate(selTask.start)} → {formatDate(selTask.end)} · {resolved.get(selTask.id)?.size ?? 0} elementos vinculados · {progress.get(selTask.id) ?? 0}% construído
              </p>
              <div className="mb-2 flex items-center gap-2">
                <span className="text-muted">Situação:</span>
                <b>{HEALTH_LABEL[health.get(selTask.id) ?? 'nao-iniciado']}</b>
                <select
                  aria-label="Mudar status dos objetos da tarefa"
                  value=""
                  disabled={!resolved.get(selTask.id)?.size}
                  onChange={async (e) => {
                    const k = e.target.value
                    if (!k) return
                    await useWork.getState().setStatus([...(resolved.get(selTask.id) ?? [])], k, k === 'nao-iniciado' ? undefined : todayIso())
                    useViewer.getState().refresh()
                  }}
                  className="ml-auto h-7 rounded-sm border border-border bg-surface px-1 text-text disabled:opacity-40"
                >
                  <option value="">Marcar objetos como…</option>
                  {defs.map((d) => (
                    <option key={d.key} value={d.key}>
                      {statusLabel(d.key)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-1">
                <Button icon={Link2} disabled={!selCount} onClick={() => void link(selTask.id, mapToGids(selection), 'add')} title="Adiciona os elementos selecionados a esta tarefa">
                  Vincular seleção ({selCount})
                </Button>
                <Button icon={Unlink} disabled={!selCount} onClick={() => void link(selTask.id, mapToGids(selection), 'remove')}>
                  Desvincular seleção
                </Button>
                <Button icon={SquareCheck} disabled={!resolved.get(selTask.id)?.size} onClick={() => select(gidsToMap(resolved.get(selTask.id) ?? []))}>
                  Selecionar elementos
                </Button>
                <Button
                  icon={Wand2}
                  onClick={() => {
                    setRule(selTask.linkRule ?? { mode: 'and', rules: [{ field: '@pavimento', op: 'eq', value: '' }] })
                    setRuleField(selTask.linkField ?? '')
                    setRuleOpen(true)
                  }}
                >
                  Vincular por regra…
                </Button>
              </div>
            </section>
          )}

          <section className="rounded-sm border border-border p-2">
            <label className="mb-2 flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={sim.active}
                onChange={(e) => setSim({ active: e.target.checked, date: sim.date || (range && today >= range.start && today <= range.end ? today : (range?.start ?? today)), playing: false })}
                className="accent-[var(--accent)]"
              />
              Simulação 4D
            </label>
            {sim.active && range && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <IconButton icon={sim.playing ? Pause : Play} label={sim.playing ? 'Pausar' : 'Reproduzir'} size={16} onClick={() => setSim({ playing: !sim.playing, date: !sim.playing && sim.date >= range.end ? range.start : sim.date })} />
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, daysBetween(range.start, range.end))}
                    value={Math.max(0, daysBetween(range.start, sim.date || range.start))}
                    onChange={(e) => setSim({ date: addDays(range.start, Number(e.target.value)) })}
                    className="flex-1 accent-[var(--accent)]"
                    aria-label="Data da simulação"
                  />
                  <TextInput type="date" value={sim.date} min={range.start} max={range.end} onChange={(e) => e.target.value && setSim({ date: e.target.value })} className="w-32" />
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1">
                    <input type="radio" checked={sim.mode === 'ghost'} onChange={() => setSim({ mode: 'ghost' })} className="accent-[var(--accent)]" />
                    Não iniciado transparente
                  </label>
                  <label className="flex items-center gap-1">
                    <input type="radio" checked={sim.mode === 'hide'} onChange={() => setSim({ mode: 'hide' })} className="accent-[var(--accent)]" />
                    Não iniciado oculto
                  </label>
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={sim.compare} onChange={(e) => setSim({ compare: e.target.checked })} className="accent-[var(--accent)]" />
                    Planejado × real (atrasos em vermelho)
                  </label>
                </div>
                <p className="text-[11px] text-muted">Clique no Gantt para pular para uma data. Só elementos vinculados a tarefas entram na simulação.</p>
              </div>
            )}
          </section>
        </>
      )}

      <TaskDialog open={dialogOpen} task={editing} tasks={tasks} projectId={projectId} onClose={() => setDialogOpen(false)} onSave={saveTask} />

      <Dialog
        open={ruleOpen}
        title={`Vincular por regra — ${selTask?.code ?? ''} ${selTask?.name ?? ''}`}
        onClose={() => setRuleOpen(false)}
        width={520}
        footer={
          <>
            <Button onClick={() => setRuleOpen(false)}>Cancelar</Button>
            <Button variant="primary" onClick={() => void applyRule()}>
              Vincular a esta tarefa
            </Button>
          </>
        }
      >
        <p className="mb-2 text-[12px] text-muted">Os elementos que atenderem à regra substituem os vínculos atuais desta tarefa.</p>
        <FilterBuilder group={rule} onChange={setRule} />
        <div className="mt-4 border-t border-border pt-3 text-[12px]">
          <p className="mb-1 font-semibold">Ou por parâmetro igual ao código da tarefa</p>
          <p className="mb-1 text-muted">Ex.: o IFC tem uma propriedade "Etapa" com o código da tarefa (1.2, 1.3…).</p>
          <div className="flex gap-1">
            <input list="po-link-fields" value={ruleField} onChange={(e) => setRuleField(e.target.value)} placeholder="Campo (ex.: Dados.Etapa)" className="h-7 min-w-0 flex-1 rounded-sm border border-border bg-surface px-1.5 text-text outline-none focus:border-accent" />
            <datalist id="po-link-fields">
              {BASE_FIELDS.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
              {fields.map((f) => (
                <option key={f.key} value={f.key} />
              ))}
            </datalist>
            <Button disabled={!ruleField} onClick={() => void linkByFieldAll()} title="Aplica este campo a todas as tarefas do cronograma">
              Aplicar em todas
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}
