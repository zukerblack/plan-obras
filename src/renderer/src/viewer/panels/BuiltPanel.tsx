import { useMemo, useState } from 'react'
import { clsx } from 'clsx'
import { CircleCheck, Palette, Settings2, X } from 'lucide-react'
import { assemblyIndexOf, mapToGids, mapToRefs, refsToMap, statusOf, useViewer } from '../store'
import { AssemblyList } from './AssemblyList'
import { SumPanel } from './SumPanel'
import { summarize, type SummaryBy, type SummaryWeight } from '@/model/built'
import { useWork } from '@/store/work'
import { useProjects } from '@/store/projects'
import { Button, TextInput } from '@/components/ui'
import { StatusDialog } from '@/components/viewer/StatusDialog'
import { todayIso } from '@/model/schedule'
import type { BuiltStatus } from '@shared/types'
import { fileStatuses, statusLabel, unionStatuses } from '@/model/statuses'

/** Construído: tudo aqui respeita o IFC escolhido no topo (status, conjuntos, somador e avanço são por IFC). */
export function BuiltPanel({ projectId }: { projectId: string }) {
  const selection = useViewer((s) => s.selection)
  const allRefs = useViewer((s) => s.refs)
  const models = useViewer((s) => s.models)
  const colorMode = useViewer((s) => s.colorMode)
  const { setColorMode, select } = useViewer()
  const files = useProjects((s) => s.files)
  const version = useWork((s) => s.version)
  const setStatus = useWork((s) => s.setStatus)
  const [date, setDate] = useState(todayIso())
  const [note, setNote] = useState('')
  const [by, setBy] = useState<SummaryBy>('pavimento')
  const [weight, setWeight] = useState<SummaryWeight>('quantidade')
  const [scope, setScope] = useState<string>('') // '' = todos os IFCs; senão modelId
  const [editStatuses, setEditStatuses] = useState(false)

  const scopeModels = useMemo(() => [...models.values()].filter((m) => !scope || m.modelId === scope), [models, scope])
  const scopeIds = useMemo(() => new Set(scopeModels.map((m) => m.modelId)), [scopeModels])
  const refs = useMemo(() => (scope ? allRefs.filter((r) => r.modelId === scope) : allRefs), [allRefs, scope])
  // status disponíveis = os dos IFCs em foco (a seleção pode ter peças de vários)
  const defs = useMemo(() => unionStatuses(scopeModels.map((m) => fileStatuses(files.find((f) => f.id === m.fileId)))), [scopeModels, files])

  const selRefs = useMemo(() => mapToRefs(selection), [selection])
  const selAssemblies = useMemo(() => {
    let n = 0
    for (const [modelId, ids] of selection) {
      const ai = assemblyIndexOf(modelId)
      if (!ai) continue
      const groups = new Set<number>()
      for (const id of ids) {
        const g = ai.groupOf.get(id)
        if (g !== undefined) groups.add(g)
      }
      n += groups.size
    }
    return n
  }, [selection])
  const summary = useMemo(() => summarize(refs, statusOf, by, weight), [refs, by, weight, version]) // eslint-disable-line react-hooks/exhaustive-deps

  const mark = async (status: BuiltStatus) => {
    const gids = mapToGids(selection)
    await setStatus(gids, status, status === 'nao-iniciado' ? undefined : date, note)
    void window.api.activity.add(projectId, `${gids.length} elemento(s) marcados como "${statusLabel(status)}"`)
    setNote('')
    useViewer.getState().refresh()
  }

  const selectGroup = (key: string, status?: BuiltStatus) => {
    const list = refs.filter((r) => {
      const k = by === 'pavimento' ? (r.el.s ?? '(sem pavimento)') : by === 'categoria' ? r.el.c : r.fileName
      return k === key && (!status || statusOf(r.el.g) === status)
    })
    select(refsToMap(list))
  }

  if (!allRefs.length) return <p className="px-3 py-6 text-center text-muted">Carregue um modelo para controlar o que foi construído.</p>

  return (
    <div className="flex flex-col gap-4 px-2 pb-4 text-[12px]">
      {models.size > 1 && (
        <label className="flex items-center gap-1.5">
          <span className="font-semibold whitespace-nowrap">IFC:</span>
          <select aria-label="IFC do painel Construído" value={scope} onChange={(e) => setScope(e.target.value)} className="h-7 min-w-0 flex-1 rounded-sm border border-border bg-surface text-text">
            <option value="">Todos os IFCs abertos</option>
            {[...models.values()].map((m) => (
              <option key={m.modelId} value={m.modelId}>
                {m.fileName}
              </option>
            ))}
          </select>
        </label>
      )}

      <section className="rounded-sm border border-border bg-surface p-2">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <h3 className="font-semibold">
            Marcar seleção ({selRefs.length.toLocaleString('pt-BR')} elementos{selAssemblies > 0 && ` · ${selAssemblies.toLocaleString('pt-BR')} conjunto(s)`})
          </h3>
          <button type="button" className="flex shrink-0 items-center gap-1 text-muted hover:text-accent" onClick={() => setEditStatuses(true)} title="Criar e editar os status de cada IFC">
            <Settings2 size={13} /> Status
          </button>
        </div>
        <div className="mb-2 grid grid-cols-2 gap-1.5">
          <label className="flex flex-col gap-0.5">
            <span className="text-muted">Data</span>
            <TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-muted">Observação</span>
            <TextInput value={note} onChange={(e) => setNote(e.target.value)} placeholder="opcional" />
          </label>
        </div>
        {selRefs.length === 0 ? (
          <p className="text-muted">Selecione no 3D (com a seleção de conjunto ligada, o clique pega o conjunto inteiro), na lista de conjuntos abaixo, na árvore ou pelo filtro.</p>
        ) : (
          <div className="grid grid-cols-3 gap-1" data-testid="status-buttons">
            {defs.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => void mark(s.key)}
                title={`${s.label} — vale ${s.progress}% no avanço`}
                className="flex h-8 min-w-0 items-center justify-center gap-1.5 rounded-sm border border-border bg-panel px-1 text-[12px] hover:border-accent"
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
                <span className="truncate">{s.label}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <div className="flex gap-1">
        <Button variant={colorMode.kind === 'status' ? 'primary' : 'default'} icon={Palette} className="flex-1 justify-center" onClick={() => setColorMode(colorMode.kind === 'status' ? { kind: 'none' } : { kind: 'status' })}>
          {colorMode.kind === 'status' ? 'Colorindo por status' : 'Colorir modelo por status'}
        </Button>
        {colorMode.kind === 'status' && <Button icon={X} onClick={() => setColorMode({ kind: 'none' })} />}
      </div>

      <AssemblyList projectId={projectId} date={date} note={note} modelIds={scopeIds} defs={defs} />

      <SumPanel models={scopeModels} />

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-semibold">Avanço físico</h3>
          <span className="text-[18px] font-light text-accent">{summary.total.percent.toLocaleString('pt-BR')}%</span>
        </div>
        <div className="mb-2 h-2 overflow-hidden rounded-full bg-surface-2">
          <div className="h-full bg-success" style={{ width: `${summary.total.percent}%` }} />
        </div>
        <div className="mb-2 flex gap-1">
          <select value={by} onChange={(e) => setBy(e.target.value as SummaryBy)} className="h-6 flex-1 rounded-sm border border-border bg-surface text-text">
            <option value="pavimento">Por pavimento</option>
            <option value="categoria">Por categoria</option>
            <option value="modelo">Por modelo (disciplina)</option>
          </select>
          <select value={weight} onChange={(e) => setWeight(e.target.value as SummaryWeight)} className="h-6 flex-1 rounded-sm border border-border bg-surface text-text">
            <option value="quantidade">Peso: quantidade</option>
            <option value="volume">Peso: volume (Qto)</option>
          </select>
        </div>
        {weight === 'volume' && summary.total.weight === 0 && (
          <p className="mb-2 rounded-sm bg-accent-soft p-1.5">Este IFC não tem quantidades de volume (Qto). Use o peso por quantidade.</p>
        )}
        <table className="w-full">
          <thead>
            <tr className="bg-btn text-left text-btn-text">
              <th className="px-1.5 py-1 font-semibold">Grupo</th>
              <th className="px-1 py-1 text-right font-semibold" title="Prontos (100%) / total">
                Feito
              </th>
              <th className="w-24 px-1.5 py-1 font-semibold">%</th>
            </tr>
          </thead>
          <tbody>
            {summary.rows.map((r) => (
              <tr key={r.key} className="border-b border-border hover:bg-surface">
                <td className="max-w-0 truncate px-1.5 py-1">
                  <button type="button" className="truncate text-left hover:text-accent" title="Selecionar elementos do grupo" onClick={() => selectGroup(r.key)}>
                    {r.key}
                  </button>
                </td>
                <td className="px-1 text-right whitespace-nowrap text-muted">
                  <button type="button" className="hover:text-accent" title="Selecionar os não iniciados" onClick={() => selectGroup(r.key, 'nao-iniciado')}>
                    {r.construido}/{r.total}
                  </button>
                </td>
                <td className="px-1.5">
                  <div className="flex items-center gap-1">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                      <div className={clsx('h-full', r.percent >= 100 ? 'bg-success' : 'bg-warning')} style={{ width: `${r.percent}%` }} />
                    </div>
                    <span className="w-9 text-right">{Math.round(r.percent)}%</span>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 flex items-center gap-1 text-[11px] text-muted">
          <CircleCheck size={12} /> Cada status vale o "avanço" definido nele (construído 100%, em execução 50%, os criados conforme você configurar). O status vale para todas as
          versões do IFC (pelo GlobalId).
        </p>
      </section>

      <StatusDialog open={editStatuses} onClose={() => setEditStatuses(false)} models={scopeModels} />
    </div>
  )
}
