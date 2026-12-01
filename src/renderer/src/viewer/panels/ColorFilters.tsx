import { useMemo, useState } from 'react'
import { Palette, RefreshCw, Save, Trash, X } from 'lucide-react'
import { useViewer } from '../store'
import { BASE_FIELDS, collectFields } from '@/model/query'
import { Button, IconButton, TextInput } from '@/components/ui'
import { useProjects } from '@/store/projects'
import { uid } from '@/lib/format'
import type { SavedFilter } from '@shared/types'

const ATTR = '@atributos'

/**
 * Filtro de cor: escolhe o GRUPO de parâmetros do IFC (ex.: Tekla Common) e o PARÂMETRO dentro dele
 * (ex.: Assembly mark); cada valor ganha uma cor (troca na legenda). Dá para salvar com nome.
 */
export function ColorFilters({ projectId }: { projectId: string }) {
  const refs = useViewer((s) => s.refs)
  const colorMode = useViewer((s) => s.colorMode)
  const legend = useViewer((s) => s.legend)
  const setColorMode = useViewer((s) => s.setColorMode)
  const saved = useProjects((s) => s.filters).filter((f) => f.projectId === projectId && f.kind === 'color')
  const { saveFilter, deleteFilter } = useProjects()
  const fields = useMemo(() => collectFields(refs), [refs])

  // grupos = Psets (parte antes do primeiro ponto) + atributos fixos do elemento
  const groups = useMemo(() => {
    const m = new Map<string, { key: string; prop: string; count: number }[]>()
    for (const f of fields) {
      const dot = f.key.indexOf('.')
      const g = f.key.slice(0, dot)
      if (!m.has(g)) m.set(g, [])
      m.get(g)!.push({ key: f.key, prop: f.key.slice(dot + 1), count: f.count })
    }
    return m
  }, [fields])

  const current = colorMode.kind === 'param' ? colorMode.field : ''
  const initialGroup = current ? (current.startsWith('@') ? ATTR : current.slice(0, current.indexOf('.'))) : groups.has('Tekla Common') ? 'Tekla Common' : ATTR
  const [group, setGroup] = useState(initialGroup)
  const props = group === ATTR ? BASE_FIELDS.map((f) => ({ key: f.key, prop: f.label, count: 0 })) : (groups.get(group) ?? [])
  const [field, setField] = useState(current || (props[0]?.key ?? '@categoria'))
  const [name, setName] = useState('')
  const fieldOk = props.some((p) => p.key === field)
  const activeSaved = saved.find((s) => colorMode.kind === 'param' && s.color?.field === colorMode.field && JSON.stringify(s.color?.colors ?? {}) === JSON.stringify(colorMode.colors ?? {}))

  const apply = (f = field, colors?: Record<string, string>) => setColorMode({ kind: 'param', field: f, colors })
  const pickGroup = (g: string) => {
    setGroup(g)
    const first = g === ATTR ? BASE_FIELDS[0].key : groups.get(g)?.[0]?.key
    if (first) setField(first)
  }
  const save = () => {
    const f: SavedFilter = {
      id: uid(),
      projectId,
      name: name.trim(),
      group: { mode: 'and', rules: [] },
      createdAt: new Date().toISOString(),
      kind: 'color',
      // guarda as cores trocadas na legenda, se o parâmetro colorido agora é o mesmo
      color: { field, colors: colorMode.kind === 'param' && colorMode.field === field ? colorMode.colors : undefined }
    }
    saveFilter(f)
    if (colorMode.kind !== 'param' || colorMode.field !== field) apply(field)
    setName('')
  }

  return (
    <section className="flex flex-col gap-1.5" data-testid="color-filters">
      <h3 className="font-semibold">Filtro de cor por parâmetro</h3>
      <label className="flex items-center gap-1">
        <span className="w-16 shrink-0 text-muted">Grupo</span>
        <select aria-label="Grupo de parâmetros" value={group} onChange={(e) => pickGroup(e.target.value)} className="h-7 min-w-0 flex-1 rounded-sm border border-border bg-surface text-text">
          <option value={ATTR}>Atributos do elemento (categoria, tipo, pavimento…)</option>
          {[...groups.keys()].sort((a, b) => a.localeCompare(b, 'pt-BR')).map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1">
        <span className="w-16 shrink-0 text-muted">Parâmetro</span>
        <select aria-label="Parâmetro" value={fieldOk ? field : ''} onChange={(e) => setField(e.target.value)} className="h-7 min-w-0 flex-1 rounded-sm border border-border bg-surface text-text">
          {!fieldOk && <option value="">Escolha…</option>}
          {props.map((p) => (
            <option key={p.key} value={p.key}>
              {p.prop}
              {p.count ? ` (${p.count.toLocaleString('pt-BR')})` : ''}
            </option>
          ))}
        </select>
      </label>
      <div className="flex gap-1">
        <Button variant="primary" icon={Palette} disabled={!fieldOk} onClick={() => apply()} className="flex-1 justify-center">
          Colorir
        </Button>
        {colorMode.kind !== 'none' && <IconButton icon={X} label="Tirar cores" size={15} onClick={() => setColorMode({ kind: 'none' })} />}
      </div>
      {colorMode.kind === 'param' && legend && (
        <p className="text-[11px] text-muted">
          {legend.items.length.toLocaleString('pt-BR')} valores, cada um com uma cor. Clique no quadradinho de cor na legenda para trocar a cor de um valor.
        </p>
      )}
      <div className="flex gap-1">
        <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome do filtro de cor (ex.: Por conjunto)" className="min-w-0 flex-1" aria-label="Nome do filtro de cor" />
        <Button icon={Save} disabled={!name.trim() || !fieldOk} onClick={save}>
          Salvar
        </Button>
      </div>
      {saved.length > 0 && (
        <div className="flex flex-col" data-testid="saved-color-filters">
          {saved.map((s) => {
            const active = activeSaved?.id === s.id
            return (
              <div key={s.id} className="group flex h-8 items-center gap-1 rounded-sm px-1 hover:bg-surface">
                <Palette size={13} className={active ? 'text-accent' : 'text-muted'} />
                <button type="button" className="min-w-0 flex-1 truncate text-left" title={`Colorir por ${s.color?.field}`} onClick={() => s.color && apply(s.color.field, s.color.colors)}>
                  <span className={active ? 'font-semibold text-accent' : ''}>{s.name}</span>
                  <span className="ml-1 text-[11px] text-muted">{s.color?.field}</span>
                </button>
                {colorMode.kind === 'param' && colorMode.field === s.color?.field && !active && (
                  <IconButton
                    icon={RefreshCw}
                    label="Atualizar com as cores atuais"
                    size={13}
                    onClick={() => saveFilter({ ...s, color: { field: s.color!.field, colors: colorMode.colors } })}
                  />
                )}
                <IconButton icon={Trash} label="Excluir filtro de cor" size={14} className="opacity-0 group-hover:opacity-100" onClick={() => deleteFilter(s.id)} />
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
