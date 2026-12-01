import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Copy, Search } from 'lucide-react'
import { identityOf, mapToRefs, partFieldOf, statusOf, useViewer } from '../store'
import { partMark } from '@/model/assembly'
import { type ElementRef } from '@/model/query'
import { statusLabel } from '@/model/statuses'
import { TextInput } from '@/components/ui'
import { useWork } from '@/store/work'
import { useProjects } from '@/store/projects'
import { formatDate } from '@/lib/format'

const fmt = (v: unknown) => (typeof v === 'boolean' ? (v ? 'Verdadeiro' : 'Falso') : v === undefined || v === null ? '—' : String(v))

export function PropertiesPanel({ projectId }: { projectId: string }) {
  const selection = useViewer((s) => s.selection)
  useViewer((s) => s.models)
  useProjects((s) => s.files) // regra de conjunto/peça do IFC mudou -> atualiza
  const refs = useMemo(() => mapToRefs(selection), [selection])
  const [query, setQuery] = useState('')

  if (!refs.length) return <p className="px-3 py-6 text-center text-muted">Selecione um elemento no 3D para ver as propriedades.</p>
  if (refs.length > 1) return <MultiSummary refs={refs} />

  return (
    <div className="flex h-full flex-col text-[12px]">
      <div className="relative px-2 pb-2">
        <TextInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar propriedade ou valor" className="w-full pr-7" />
        <Search size={13} className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-muted" />
      </div>
      <div className="min-h-0 flex-1 overflow-auto pb-4">
        <ElementProps r={refs[0]} query={query} projectId={projectId} />
      </div>
    </div>
  )
}

function ElementProps({ r, query, projectId }: { r: ElementRef; query: string; projectId: string }) {
  useWork((s) => s.version)
  const st = useWork.getState().statuses.get(r.el.g)
  const links = useWork((s) => s.links)
  const tasks = useProjects((s) => s.tasks).filter((t) => t.projectId === projectId && links.get(t.id)?.has(r.el.g))
  const idt = identityOf(r.modelId, r.el.id)
  const groups: [string, [string, unknown][]][] = [
    [
      'Identificação',
      [
        [idt.partField ? `Peça (${idt.partField})` : 'Peça', idt.part ?? r.el.n],
        [
          idt.assembly?.labelField && idt.assembly.labelField !== '@assembly' ? `Conjunto (${idt.assembly.labelField})` : 'Conjunto',
          idt.assembly ? `${idt.assembly.label} — ${idt.assembly.ids.length} peças` : undefined
        ]
      ]
    ],
    [
      'Elemento',
      [
        ['Categoria', r.el.c],
        ['Nome', r.el.n],
        ['Tipo', r.el.ty],
        ['ObjectType', r.el.ot],
        ['Tag', r.el.tg],
        ['Pavimento', r.el.s],
        ['Material', r.el.m],
        ['GlobalId', r.el.g],
        ['ID (express)', r.el.id],
        ['Modelo', r.fileName]
      ]
    ],
    [
      'Obra',
      [
        ['Status', statusLabel(statusOf(r.el.g))],
        ['Data', st?.date ? formatDate(st.date) : undefined],
        ['Observação', st?.note],
        ['Tarefas', tasks.map((t) => `${t.code} ${t.name}`).join('; ') || undefined]
      ]
    ],
    ...Object.entries(r.el.p)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([pset, props]) => [pset, Object.entries(props).sort((a, b) => a[0].localeCompare(b[0]))] as [string, [string, unknown][]])
  ]
  const q = query.trim().toLowerCase()
  return (
    <>
      {groups.map(([title, rows]) => {
        const visible = rows.filter(([k, v]) => v !== undefined && v !== '' && (!q || k.toLowerCase().includes(q) || fmt(v).toLowerCase().includes(q) || title.toLowerCase().includes(q)))
        if (!visible.length) return null
        return <Group key={title} title={title} rows={visible} />
      })}
    </>
  )
}

function Group({ title, rows }: { title: string; rows: [string, unknown][] }) {
  const [open, setOpen] = useState(true)
  return (
    <div className="mb-1">
      <button type="button" onClick={() => setOpen(!open)} className="flex h-7 w-full items-center gap-1 bg-surface-2 px-2 text-left font-semibold">
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span className="truncate">{title}</span>
        <span className="ml-auto text-[11px] font-normal text-subtle">{rows.length}</span>
      </button>
      {open && (
        <table className="w-full table-fixed">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k} className="group border-b border-border/60 align-top">
                <td className="w-[42%] truncate px-2 py-1 text-muted" title={k}>
                  {k}
                </td>
                <td className="px-2 py-1 break-words select-text">
                  <span>{fmt(v)}</span>
                  <button
                    type="button"
                    title="Copiar valor"
                    className="ml-1 align-middle text-subtle opacity-0 group-hover:opacity-100 hover:text-accent"
                    onClick={() => void navigator.clipboard.writeText(fmt(v))}
                  >
                    <Copy size={11} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function MultiSummary({ refs }: { refs: ElementRef[] }) {
  const byCat = new Map<string, number>()
  const byStatus = new Map<string, number>()
  const byPart = new Map<string, number>()
  const assemblies = new Map<string, string>()
  const partFields = new Set<string>()
  for (const r of refs) {
    byCat.set(r.el.c, (byCat.get(r.el.c) ?? 0) + 1)
    const s = statusLabel(statusOf(r.el.g))
    byStatus.set(s, (byStatus.get(s) ?? 0) + 1)
    if (r.el.c === 'IfcElementAssembly') continue
    const pf = partFieldOf(r.modelId)
    if (pf) partFields.add(pf)
    const mark = partMark(r.el, pf, r.fileName) ?? r.el.n ?? r.el.c
    byPart.set(mark, (byPart.get(mark) ?? 0) + 1)
  }
  // conjuntos presentes na seleção (no máximo 200 consultas)
  for (const r of refs.slice(0, 2000)) {
    if (assemblies.size >= 200) break
    const a = identityOf(r.modelId, r.el.id).assembly
    if (a) assemblies.set(`${r.modelId}:${a.ids[0]}`, a.label)
  }
  const asmCount = new Map<string, number>()
  for (const label of assemblies.values()) asmCount.set(label, (asmCount.get(label) ?? 0) + 1)
  return (
    <div className="px-2 text-[12px]">
      <p className="mb-2 text-[13px]">
        <b>{refs.length.toLocaleString('pt-BR')}</b> elementos selecionados
        {assemblies.size > 0 && (
          <>
            {' '}
            · <b>{assemblies.size}</b> conjunto(s)
          </>
        )}
      </p>
      {asmCount.size > 0 && <Group title="Conjuntos" rows={[...asmCount].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR', { numeric: true }))} />}
      <Group
        title={partFields.size ? `Peças (${[...partFields].join(', ')})` : 'Peças (nome)'}
        rows={[...byPart].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR', { numeric: true })).slice(0, 300)}
      />
      <Group title="Por categoria" rows={[...byCat].sort((a, b) => b[1] - a[1])} />
      <Group title="Por status de construído" rows={[...byStatus]} />
    </div>
  )
}
