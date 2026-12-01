import { useMemo, useState } from 'react'
import { clsx } from 'clsx'
import { ChevronDown, ChevronRight, Settings2 } from 'lucide-react'
import { assemblyIndexOf, partFieldOf, statusOf, useViewer } from '../store'
import { useWork } from '@/store/work'
import { useProjects } from '@/store/projects'
import { assemblyItems, assemblyStatus, partsSummary, type AssemblyIndex, type AssemblyItem } from '@/model/assembly'
import { FloatingMenu, TextInput, dotIcon, useMenu } from '@/components/ui'
import { AssemblyDialog } from '@/components/viewer/AssemblyDialog'
import { statusColor, statusLabel, statusWeight } from '@/model/statuses'
import type { BuiltStatus, StatusDef } from '@shared/types'
import type { ModelIdMap } from '../engine'


interface Inst extends AssemblyItem {
  modelId: string
  key: string
  status: BuiltStatus
}

interface Row {
  label: string
  insts: Inst[]
  done: number
  status: BuiltStatus
}

const itemsCache = new WeakMap<AssemblyIndex, AssemblyItem[]>()

/** Lista de conjuntos (montagens) com status de montagem, conforme a regra configurada em cada IFC. */
export function AssemblyList({
  projectId,
  date,
  note,
  modelIds,
  defs
}: {
  projectId: string
  date: string
  note?: string
  /** IFCs em foco no painel (cada IFC tem sua regra de conjunto e seus status) */
  modelIds: Set<string>
  defs: StatusDef[]
}) {
  const models = useViewer((s) => s.models)
  const assemblyMode = useViewer((s) => s.assemblyMode)
  const { select, setAssemblyMode } = useViewer()
  const files = useProjects((s) => s.files)
  const version = useWork((s) => s.version)
  const setStatus = useWork((s) => s.setStatus)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'todos' | BuiltStatus>('todos')
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [cfg, setCfg] = useState(false)

  // conjuntos de todos os modelos abertos (recalcula se a regra do IFC mudar)
  const base = useMemo(() => {
    const out: Omit<Inst, 'status'>[] = []
    const methods = new Set<string>()
    for (const m of models.values()) {
      if (!modelIds.has(m.modelId)) continue
      const ai = assemblyIndexOf(m.modelId)
      if (!ai || ai.method === 'off') continue
      methods.add(ai.method === 'ifc' ? 'agregação do IFC' : `parâmetro "${ai.field}"`)
      let items = itemsCache.get(ai)
      if (!items) {
        items = assemblyItems(m.index, ai, files.find((f) => f.id === m.fileId)?.assembly, m.fileName)
        itemsCache.set(ai, items)
      }
      for (const it of items) out.push({ ...it, modelId: m.modelId, key: `${m.modelId}:${it.group}` })
    }
    return { insts: out, methods: [...methods] }
  }, [models, files, modelIds])

  const { rows, total, done } = useMemo(() => {
    const byLabel = new Map<string, Inst[]>()
    let total = 0
    let done = 0
    for (const b of base.insts) {
      const inst: Inst = { ...b, status: assemblyStatus(b.gids, statusOf) }
      total++
      if (statusWeight(inst.status) >= 1) done++
      let list = byLabel.get(inst.label)
      if (!list) byLabel.set(inst.label, (list = []))
      list.push(inst)
    }
    const rows: Row[] = [...byLabel].map(([label, insts]) => {
      const d = insts.filter((i) => statusWeight(i.status) >= 1).length
      const first = insts[0].status
      const st: BuiltStatus = insts.every((i) => i.status === first) ? first : insts.some((i) => statusWeight(i.status) > 0) ? 'em-execucao' : 'nao-iniciado'
      return { label, insts, done: d, status: st }
    })
    rows.sort((a, b) => a.label.localeCompare(b.label, 'pt-BR', { numeric: true }))
    return { rows, total, done }
  }, [base, version])

  const q = query.trim().toLowerCase()
  const visible = rows
    .map((r) => ({ ...r, shown: filter === 'todos' ? r.insts : r.insts.filter((i) => i.status === filter) }))
    .filter((r) => r.shown.length && (!q || r.label.toLowerCase().includes(q)))

  const toMap = (insts: Inst[]): ModelIdMap => {
    const map: ModelIdMap = new Map()
    for (const i of insts) {
      let s = map.get(i.modelId)
      if (!s) map.set(i.modelId, (s = new Set()))
      i.ids.forEach((id) => s!.add(id))
    }
    return map
  }
  const pick = (insts: Inst[], fit: boolean) => {
    const map = toMap(insts)
    select(map)
    if (fit) void useViewer.getState().engine?.fit(map)
  }
  const mark = async (insts: Inst[], status: BuiltStatus, label: string) => {
    const gids = insts.flatMap((i) => i.gids)
    await setStatus(gids, status, status === 'nao-iniciado' ? undefined : date, note)
    void window.api.activity.add(projectId, `${insts.length} conjunto(s) "${label}" marcados como "${statusLabel(status)}"`)
    useViewer.getState().refresh()
  }

  const pct = total ? (done / total) * 100 : 0

  /** dica com as peças do conjunto pela marca configurada no IFC (ex.: "LL1 ×2, P12") */
  const piecesTitle = (i: Inst) => {
    const m = models.get(i.modelId)
    if (!m) return ''
    const field = partFieldOf(i.modelId)
    const els = i.ids.map((id) => m.byId.get(id)).filter((e): e is NonNullable<typeof e> => !!e)
    const list = partsSummary(els, field, m.fileName)
    return `Peças${field ? ` (${field})` : ''}: ` + list.map((p) => (p.count > 1 ? `${p.mark} ×${p.count}` : p.mark)).join(', ')
  }

  return (
    <section className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Conjuntos (montagem)</h3>
        <button type="button" className="flex items-center gap-1 text-muted hover:text-accent" onClick={() => setCfg(true)} title="Escolher, para cada IFC, o parâmetro do conjunto e da peça">
          <Settings2 size={13} /> Configurar
        </button>
      </div>
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={assemblyMode} onChange={(e) => setAssemblyMode(e.target.checked)} className="accent-[var(--accent)]" />
        Clique no 3D seleciona o conjunto inteiro
      </label>

      {total === 0 ? (
        <p className="rounded-sm bg-accent-soft p-1.5">
          Nenhum conjunto reconhecido nos IFCs abertos. Use <b>Configurar</b> para escolher o parâmetro que marca o conjunto (ex.: Assembly mark).
        </p>
      ) : (
        <>
          <div className="text-[11px] text-muted">Pela {base.methods.join(' e ')}</div>
          <div className="flex items-center gap-2">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2">
              <div className="h-full bg-success" style={{ width: `${pct}%` }} />
            </div>
            <span className="whitespace-nowrap">
              <b>{done.toLocaleString('pt-BR')}</b> de {total.toLocaleString('pt-BR')} montados
            </span>
          </div>
          <div className="flex gap-1">
            <TextInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar conjunto" className="h-6 min-w-0 flex-1" />
            <select aria-label="Filtrar por status" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="h-6 rounded-sm border border-border bg-surface text-text">
              <option value="todos">Todos</option>
              {defs.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
          <div className="max-h-[340px] overflow-auto rounded-sm border border-border" data-testid="assembly-list">
            {visible.length === 0 && <p className="p-2 text-muted">Nenhum conjunto encontrado.</p>}
            {visible.map((r) => {
              const multi = r.insts.length > 1
              const isOpen = open.has(r.label) || (!!q && r.shown.length <= 5)
              return (
                <div key={r.label} className="border-b border-border last:border-b-0">
                  <div className="flex h-7 items-center gap-1 px-1 hover:bg-surface">
                    {multi ? (
                      <button
                        type="button"
                        aria-label={isOpen ? 'Recolher' : 'Expandir'}
                        className="text-muted"
                        onClick={() =>
                          setOpen((s) => {
                            const n = new Set(s)
                            if (n.has(r.label)) n.delete(r.label)
                            else n.add(r.label)
                            return n
                          })
                        }
                      >
                        {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </button>
                    ) : (
                      <span className="w-[13px]" />
                    )}
                    <Dot status={r.status} />
                    <button type="button" className="min-w-0 flex-1 truncate text-left font-medium hover:text-accent" title={multi ? 'Selecionar todos estes conjuntos' : 'Selecionar e enquadrar'} onClick={() => pick(r.shown, !multi)}>
                      {r.label}
                    </button>
                    <span className="text-[11px] whitespace-nowrap text-muted" title="Prontos (100%) / conjuntos">
                      {multi ? `${r.done}/${r.insts.length}` : <span onMouseEnter={(e) => (e.currentTarget.title = piecesTitle(r.insts[0]))}>{r.insts[0].ids.length} pç</span>}
                    </span>
                    <StatusButtons defs={defs} onMark={(s) => void mark(r.shown, s, r.label)} title={multi ? `todos os ${r.shown.length} "${r.label}"` : `"${r.label}"`} />
                  </div>
                  {multi &&
                    isOpen &&
                    r.shown.map((i, n) => (
                      <div key={i.key} className="flex h-6 items-center gap-1 pr-1 pl-6 hover:bg-surface">
                        <Dot status={i.status} />
                        <button type="button" className="min-w-0 flex-1 truncate text-left hover:text-accent" title="Selecionar e enquadrar este conjunto" onClick={() => pick([i], true)}>
                          {r.label} · {n + 1}
                          {i.storey && <span className="text-muted"> — {i.storey}</span>}
                        </button>
                        <span className="text-[11px] text-muted" onMouseEnter={(e) => (e.currentTarget.title = piecesTitle(i))}>
                          {i.ids.length} pç
                        </span>
                        <StatusButtons defs={defs} onMark={(s) => void mark([i], s, r.label)} title={`este "${r.label}"`} />
                      </div>
                    ))}
                </div>
              )
            })}
          </div>
          <p className="text-[11px] text-muted">Clique no nome para selecionar no 3D. As bolinhas à direita marcam o status (com a data acima) de todas as peças do conjunto.</p>
        </>
      )}
      <AssemblyDialog open={cfg} onClose={() => setCfg(false)} />
    </section>
  )
}

function Dot({ status }: { status: BuiltStatus }) {
  const c = statusColor(status)
  return <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: c }} title={statusLabel(status)} />
}

/** Até 4 status: bolinhas diretas. Mais que isso: um botão que abre a lista de status. */
function StatusButtons({ defs, onMark, title }: { defs: StatusDef[]; onMark: (s: BuiltStatus) => void; title: string }) {
  const menu = useMenu()
  if (defs.length > 4)
    return (
      <span className="shrink-0">
        <button
          type="button"
          aria-label="Marcar status"
          title={`Marcar ${title} como…`}
          onClick={(e) => menu.openBelow(e.currentTarget)}
          className="flex h-5 items-center gap-0.5 rounded-sm px-1 text-[11px] text-muted hover:bg-surface-2 hover:text-text"
        >
          {defs.slice(0, 3).map((d) => (
            <span key={d.key} className="h-2 w-2 rounded-full" style={{ background: d.color }} />
          ))}
          <ChevronDown size={11} />
        </button>
        <FloatingMenu at={menu.at} onClose={menu.close} items={defs.map((d) => ({ label: d.label, icon: dotIcon(d.color), onClick: () => onMark(d.key) }))} />
      </span>
    )
  return (
    <span className="flex shrink-0 items-center gap-0.5">
      {defs.map((s) => (
        <button
          key={s.key}
          type="button"
          title={`Marcar ${title} como "${statusLabel(s.key)}"`}
          aria-label={`Marcar como ${statusLabel(s.key)}`}
          onClick={() => onMark(s.key)}
          className={clsx('flex h-5 w-5 items-center justify-center rounded-sm hover:bg-surface-2')}
        >
          <span className="h-2.5 w-2.5 rounded-full border border-border-strong" style={{ background: s.color }} />
        </button>
      ))}
    </span>
  )
}

