import { useState } from 'react'
import { Download, EyeOff, Focus, Save, ScanEye, SquareCheck, Trash, Highlighter } from 'lucide-react'
import { FilterBuilder } from './FilterBuilder'
import { ColorFilters } from './ColorFilters'
import { refsToMap, statusOf, useViewer } from '../store'
import { runFilter, toCsv } from '@/model/query'
import { Button, IconButton, TextInput } from '@/components/ui'
import { useProjects } from '@/store/projects'
import { uid } from '@/lib/format'
import type { FilterGroup } from '@shared/types'

const emptyGroup = (): FilterGroup => ({ mode: 'and', rules: [{ field: '@categoria', op: 'eq', value: '' }] })

export function FiltersPanel({ projectId, onGhostOthers }: { projectId: string; onGhostOthers: () => void }) {
  const refs = useViewer((s) => s.refs)
  const st = useViewer()
  const filters = useProjects((s) => s.filters).filter((f) => f.projectId === projectId && f.kind !== 'color')
  const { saveFilter, deleteFilter } = useProjects()
  const [group, setGroup] = useState<FilterGroup>(emptyGroup)
  const [result, setResult] = useState<ReturnType<typeof runFilter> | null>(null)
  const [name, setName] = useState('')

  const apply = (g = group) => setResult(runFilter(refs, g, statusOf))
  const map = result ? refsToMap(result) : null

  const exportCsv = () => {
    if (!result) return
    const usedFields = [...new Set(group.rules.map((r) => r.field).filter(Boolean)), '@tipo', '@pavimento', '@material']
    const blob = new Blob([toCsv(result, usedFields, statusOf)], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `filtro-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }

  if (!refs.length) return <p className="px-3 py-6 text-center text-muted">Carregue um modelo para filtrar elementos.</p>

  return (
    <div className="flex flex-col gap-3 px-2 pb-4 text-[12px]">
      <FilterBuilder group={group} onChange={setGroup} />
      <div className="flex gap-1">
        <Button variant="primary" onClick={() => apply()}>
          Aplicar filtro
        </Button>
        <Button
          onClick={() => {
            setGroup(emptyGroup())
            setResult(null)
            st.setFocus(null)
          }}
        >
          Limpar
        </Button>
      </div>

      {result && (
        <div className="rounded-sm border border-border bg-surface p-2">
          <div className="mb-2 text-[13px]">
            <b>{result.length.toLocaleString('pt-BR')}</b> elemento(s) encontrados
          </div>
          <div className="grid grid-cols-2 gap-1">
            <Button icon={SquareCheck} disabled={!result.length} onClick={() => map && st.select(map)}>
              Selecionar
            </Button>
            <Button icon={ScanEye} disabled={!result.length} onClick={() => map && st.isolate(map)}>
              Isolar
            </Button>
            <Button icon={EyeOff} disabled={!result.length} onClick={() => map && st.hide(map)}>
              Ocultar
            </Button>
            <Button
              icon={Focus}
              disabled={!result.length}
              onClick={() => {
                if (!map) return
                st.select(map)
                onGhostOthers()
              }}
            >
              Transparência nos demais
            </Button>
            <Button icon={Highlighter} disabled={!result.length} onClick={() => st.setFocus(st.focus ? null : map)}>
              {st.focus ? 'Tirar destaque' : 'Destacar'}
            </Button>
            <Button icon={Download} disabled={!result.length} onClick={exportCsv}>
              Exportar CSV
            </Button>
          </div>
        </div>
      )}

      <ColorFilters projectId={projectId} />

      <section>
        <h3 className="mb-1 font-semibold">Filtros salvos</h3>
        <div className="mb-2 flex gap-1">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome do filtro" className="min-w-0 flex-1" />
          <Button
            icon={Save}
            disabled={!name.trim()}
            onClick={() => {
              saveFilter({ id: uid(), projectId, name: name.trim(), group, createdAt: new Date().toISOString() })
              setName('')
            }}
          >
            Salvar
          </Button>
        </div>
        {filters.length === 0 && <p className="text-muted">Nenhum filtro salvo.</p>}
        {filters.map((f) => (
          <div key={f.id} className="group flex h-8 items-center gap-1 rounded-sm px-1 hover:bg-surface">
            <button
              type="button"
              className="flex-1 truncate text-left"
              title={f.group.rules.map((r) => `${r.field} ${r.op} ${r.value}`).join(f.group.mode === 'and' ? ' E ' : ' OU ')}
              onClick={() => {
                setGroup(f.group)
                apply(f.group)
              }}
            >
              {f.name}
            </button>
            <IconButton icon={Trash} label="Excluir filtro" size={14} className="opacity-0 group-hover:opacity-100" onClick={() => deleteFilter(f.id)} />
          </div>
        ))}
      </section>
    </div>
  )
}
