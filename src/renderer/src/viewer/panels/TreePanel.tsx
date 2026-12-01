import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { clsx } from 'clsx'
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Eye,
  EyeOff,
  CalendarPlus,
  Focus,
  MoreVertical,
  MousePointer2,
  Palette,
  Plus,
  Save,
  Search,
  X
} from 'lucide-react'
import { assemblyIndexOf, mapToGids, partFieldOf, useViewer, type LoadedModel } from '../store'
import { useScheduleUi } from '@/store/scheduleUi'
import type { ModelIdMap } from '../engine'
import type { IndexElement, IndexTreeNode, SavedFilter } from '@shared/types'
import { Button, Dialog, FloatingMenu, IconButton, TextInput, useMenu, type MenuItem } from '@/components/ui'
import { useProjects } from '@/store/projects'
import { uid } from '@/lib/format'
import { BASE_FIELDS, fieldLabel, getValue } from '@/model/query'
import { indexFields, partMark, suggestAssemblyFields, suggestPartFields } from '@/model/assembly'

/**
 * Árvore de objetos (estilo "Organizador" do Trimble Connect): espacial, presets (pavimento, categoria, tipo)
 * ou organizada por PARÂMETROS escolhidos pelo usuário, em até 5 níveis (ex.: Fase → Conjunto → Peça).
 * Lista virtualizada: só as linhas visíveis são desenhadas, então expandir tudo continua leve.
 */

type Mode = 'espacial' | 'pavimento' | 'categoria' | 'tipo' | 'parametro'
export type OpenDefault = 'none' | 'first' | 'all'

const MODES: { key: Mode; label: string }[] = [
  { key: 'espacial', label: 'Espacial' },
  { key: 'pavimento', label: 'Pavimento' },
  { key: 'categoria', label: 'Categoria' },
  { key: 'tipo', label: 'Tipo' },
  { key: 'parametro', label: 'Parâmetro' }
]
const PRESETS: Record<Exclude<Mode, 'espacial' | 'parametro'>, string[]> = {
  pavimento: ['@pavimento', '@categoria'],
  categoria: ['@categoria', '@tipo'],
  tipo: ['@tipo']
}
const NO_VALUE = '(sem valor)'
const ROW_H = 28
const MAX_LEVELS = 5

const store = {
  get<T>(k: string, def: T): T {
    try {
      const v = localStorage.getItem(k)
      return v === null ? def : (JSON.parse(v) as T)
    } catch {
      return def
    }
  },
  set(k: string, v: unknown) {
    try {
      localStorage.setItem(k, JSON.stringify(v))
    } catch {
      /* sem armazenamento: só não lembra */
    }
  }
}

interface Node {
  key: string
  label: string
  sub?: string
  modelId: string
  ids: number[]
  /** campo pelo qual este grupo foi formado (nós de agrupamento) */
  field?: string
  children?: Node[]
}

function spatialNodes(m: LoadedModel): Node[] {
  const conv = (n: IndexTreeNode, path: string): Node => {
    const children = n.ch?.map((c, i) => conv(c, `${path}/${i}`))
    const ids: number[] = []
    if (n.id > 0 && m.byId.has(n.id)) ids.push(n.id)
    if (children) for (const c of children) for (const id of c.ids) ids.push(id)
    return {
      key: `${m.modelId}${path}`,
      label: n.n || n.c,
      sub: n.n ? n.c : undefined,
      modelId: m.modelId,
      ids,
      children: children?.length ? children : undefined
    }
  }
  return m.index.tree.map((n, i) => conv(n, `/${i}`))
}

function valueOf(m: LoadedModel, el: IndexElement, field: string): string {
  const v = field === '@tipo' ? (el.ty ?? el.ot) : getValue({ modelId: m.modelId, fileName: m.fileName, el }, field)
  if (v === undefined || v === null) return NO_VALUE
  const s = String(v).trim()
  return s === '' ? NO_VALUE : s
}

const byLabel = (a: string, b: string) => (a === NO_VALUE ? 1 : b === NO_VALUE ? -1 : a.localeCompare(b, 'pt-BR', { numeric: true }))

/** Agrupa os elementos do modelo pelos campos (um nível por campo); as folhas são as peças. */
export function levelNodes(m: LoadedModel, levels: string[], skipAssemblies = false): Node[] {
  const part = partFieldOf(m.modelId)
  const ai = assemblyIndexOf(m.modelId)
  // quantidade do grupo = nº de conjuntos (peça solta conta como um); sem regra de conjunto, nº de peças
  const qty = (list: IndexElement[]): string => {
    const pcs = list.length.toLocaleString('pt-BR')
    if (!ai || ai.method === 'off') return pcs
    const seen = new Set<string>()
    for (const el of list) {
      const g = ai.groupOf.get(el.id)
      seen.add(g === undefined ? `#${el.id}` : `g${g}`)
    }
    return `${seen.size.toLocaleString('pt-BR')} conj. · ${pcs} pç`
  }
  const leaf = (el: IndexElement, path: string): Node => {
    const mark = part ? partMark(el, part, m.fileName) : undefined
    const name = el.n || el.c
    return {
      key: `${path}/#${el.id}`,
      label: mark && mark !== name ? `${mark} · ${name}` : name,
      sub: el.c,
      modelId: m.modelId,
      ids: [el.id]
    }
  }
  const build = (els: IndexElement[], depth: number, path: string): Node[] => {
    if (depth >= levels.length) return els.map((el) => leaf(el, path))
    const groups = new Map<string, IndexElement[]>()
    for (const el of els) {
      const k = valueOf(m, el, levels[depth])
      let g = groups.get(k)
      if (!g) groups.set(k, (g = []))
      g.push(el)
    }
    return [...groups]
      .sort((a, b) => byLabel(a[0], b[0]))
      .map(([k, list]) => {
        const key = `${path}/${depth}:${k}`
        return {
          key,
          field: levels[depth],
          label: k,
          sub: qty(list),
          modelId: m.modelId,
          ids: list.map((e) => e.id),
          children: build(list, depth + 1, key)
        }
      })
  }
  // não lista IfcElementAssembly como peça: as peças dele já aparecem
  const els = m.index.elements.filter((el) => el.c !== 'IfcElementAssembly' || !skipAssemblies)
  return build(els, 0, m.modelId)
}

interface Row {
  node: Node
  depth: number
  open: boolean
}

/** Cor por parâmetro: aplica e (opcional) salva como filtro de cor com nome — o mesmo dos Filtros. */
function colorBy(field: string) {
  useViewer.getState().setColorMode({ kind: 'param', field })
}

export function TreePanel({ projectId }: { projectId: string }) {
  const models = useViewer((s) => s.models)
  const [mode, setModeState] = useState<Mode>(() => store.get<Mode>('tree-mode', 'espacial'))
  const [defOpen, setDefOpenState] = useState<OpenDefault>(() => store.get<OpenDefault>('tree-default-open', 'none'))
  // "base" = estado atual de todos (muda com Expandir/Recolher tudo); "toggled" = nós trocados à mão em relação à base
  const [base, setBase] = useState<OpenDefault>(defOpen)
  const [toggled, setToggled] = useState<Set<string>>(() => new Set())
  const [query, setQuery] = useState('')
  const [levels, setLevelsState] = useState<string[]>(() => store.get<string[]>('tree-levels', []))
  const menu = useMenu()
  const [saveField, setSaveField] = useState<string | null>(null)

  const setMode = (m: Mode) => {
    setModeState(m)
    store.set('tree-mode', m)
    setBase(defOpen)
    setToggled(new Set())
  }
  const setLevels = (l: string[]) => {
    setLevelsState(l)
    store.set('tree-levels', l)
    setBase(defOpen)
    setToggled(new Set())
  }
  const setDefOpen = (d: OpenDefault) => {
    setDefOpenState(d)
    store.set('tree-default-open', d)
    setBase(d)
    setToggled(new Set())
  }

  // campos disponíveis (atributos fixos + todos os "Pset.Propriedade" dos modelos carregados)
  const fields = useMemo(() => {
    const set = new Set<string>()
    for (const m of models.values()) for (const f of indexFields(m.index)) set.add(f)
    const all = [...set].sort((a, b) => a.localeCompare(b, 'pt-BR'))
    const suggested = [...new Set([...suggestAssemblyFields(all), ...suggestPartFields(all)])]
    return { all, suggested }
  }, [models])

  // primeira vez no modo Parâmetro: sugere conjunto (ex.: Tekla Assembly mark) ou categoria
  const effLevels = levels.length ? levels : [fields.suggested[0] ?? '@categoria']

  // regra de conjunto de cada IFC (muda a contagem dos grupos)
  const asmKey = useProjects((s) => JSON.stringify(s.files.map((f) => f.assembly ?? null)))
  const roots = useMemo(() => {
    const out: { model: LoadedModel; nodes: Node[] }[] = []
    for (const m of models.values()) {
      const nodes = mode === 'espacial' ? spatialNodes(m) : levelNodes(m, mode === 'parametro' ? effLevels : PRESETS[mode], mode === 'parametro')
      out.push({ model: m, nodes })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [models, mode, effLevels.join('|'), asmKey])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return roots
    const prune = (n: Node): Node | null => {
      if (n.label.toLowerCase().includes(q) || n.sub?.toLowerCase().includes(q)) return n
      const kids = n.children?.map(prune).filter(Boolean) as Node[] | undefined
      return kids?.length ? { ...n, children: kids } : null
    }
    return roots.map((r) => ({
      ...r,
      nodes: r.nodes.map(prune).filter(Boolean) as Node[]
    }))
  }, [roots, query])

  const searching = !!query.trim()
  const isOpen = useCallback(
    (key: string, depth: number) => {
      if (searching) return !toggled.has(key)
      const b = base === 'all' || (base === 'first' && depth === 0)
      return b !== toggled.has(key)
    },
    [base, toggled, searching]
  )

  // achata a árvore só com os nós visíveis (abertos)
  const rows = useMemo(() => {
    const out: (Row | { header: LoadedModel; open: boolean })[] = []
    const walk = (n: Node, depth: number) => {
      const open = !!n.children && isOpen(n.key, depth)
      out.push({ node: n, depth, open })
      if (open) for (const c of n.children!) walk(c, depth + 1)
    }
    for (const { model, nodes } of filtered) {
      const hk = `@model:${model.modelId}`
      const open = !toggled.has(hk)
      out.push({ header: model, open })
      if (open) for (const n of nodes) walk(n, 0)
    }
    return out
  }, [filtered, isOpen, toggled])

  const toggle = useCallback((key: string) => {
    setToggled((t) => {
      const next = new Set(t)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  // virtualização
  const scroller = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ top: 0, h: 600 })
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const update = () => setView({ top: el.scrollTop, h: el.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    el.addEventListener('scroll', update, { passive: true })
    return () => {
      ro.disconnect()
      el.removeEventListener('scroll', update)
    }
  }, [models.size])
  useEffect(() => {
    if (scroller.current && scroller.current.scrollTop > rows.length * ROW_H) scroller.current.scrollTop = 0
  }, [rows.length])
  const first = Math.max(0, Math.floor(view.top / ROW_H) - 10)
  const last = Math.min(rows.length, Math.ceil((view.top + view.h) / ROW_H) + 10)

  if (!models.size) return <p className="px-3 py-6 text-center text-muted">Carregue um modelo para ver a árvore de objetos.</p>

  const check = (on: boolean) => (on ? Check : undefined)
  const menuItems: (MenuItem | 'sep')[] = [
    {
      label: 'Expandir tudo',
      icon: ChevronsUpDown,
      onClick: () => (setBase('all'), setToggled(new Set()))
    },
    {
      label: 'Recolher tudo',
      icon: ChevronsDownUp,
      onClick: () => (setBase('none'), setToggled(new Set()))
    },
    'sep',
    {
      label: 'Ao abrir: tudo recolhido',
      icon: check(defOpen === 'none'),
      onClick: () => setDefOpen('none')
    },
    {
      label: 'Ao abrir: 1º nível aberto',
      icon: check(defOpen === 'first'),
      onClick: () => setDefOpen('first')
    },
    {
      label: 'Ao abrir: tudo expandido',
      icon: check(defOpen === 'all'),
      onClick: () => setDefOpen('all')
    }
  ]

  return (
    <div className="flex h-full flex-col text-[12px]" data-testid="tree-panel">
      <div className="flex flex-col gap-1.5 px-2 pb-2">
        <div className="flex items-center gap-1">
          <div className="flex min-w-0 flex-1 rounded-sm bg-surface-2 p-0.5">
            {MODES.map((m) => (
              <button
                key={m.key}
                type="button"
                onClick={() => setMode(m.key)}
                className={clsx('flex-1 truncate rounded-sm px-0.5 py-1', mode === m.key ? 'bg-surface text-text shadow-[var(--shadow)]' : 'text-muted hover:text-text')}
              >
                {m.label}
              </button>
            ))}
          </div>
          <IconButton icon={MoreVertical} label="Opções da árvore" size={15} onClick={(e) => menu.openBelow(e.currentTarget)} />
        </div>
        {mode === 'parametro' && <LevelsEditor levels={effLevels} fields={fields} onChange={setLevels} onSaveColor={setSaveField} />}
        <div className="relative">
          <TextInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar na árvore" className="w-full pr-7" />
          <Search size={13} className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-muted" />
        </div>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto" data-testid="tree-scroll">
        <div style={{ height: rows.length * ROW_H + 16, position: 'relative' }}>
          <div
            style={{
              position: 'absolute',
              top: first * ROW_H,
              left: 0,
              right: 0
            }}
          >
            {rows.slice(first, last).map((r) =>
              'header' in r ? (
                <div
                  key={`h-${r.header.modelId}`}
                  className="flex cursor-default items-center gap-1.5 bg-panel px-2 font-semibold"
                  style={{ height: ROW_H }}
                  onClick={() => toggle(`@model:${r.header.modelId}`)}
                >
                  {r.open ? <ChevronDown size={13} className="text-muted" /> : <ChevronRight size={13} className="text-muted" />}
                  <span className="h-3 w-3 shrink-0 rounded-[2px]" style={{ background: r.header.color }} />
                  <span className="truncate">{r.header.fileName}</span>
                </div>
              ) : (
                <TreeRow key={r.node.key} node={r.node} depth={r.depth} open={r.open} onToggle={toggle} onSaveColor={setSaveField} />
              )
            )}
          </div>
        </div>
      </div>
      <FloatingMenu at={menu.at} items={menuItems} onClose={menu.close} />
      {saveField && <SaveColorDialog projectId={projectId} field={saveField} onClose={() => setSaveField(null)} />}
    </div>
  )
}

function LevelsEditor({
  levels,
  fields,
  onChange,
  onSaveColor
}: {
  levels: string[]
  fields: { all: string[]; suggested: string[] }
  onChange: (l: string[]) => void
  onSaveColor: (field: string) => void
}) {
  return (
    <div className="flex flex-col gap-1 rounded-sm border border-border p-1.5" data-testid="tree-levels">
      <div className="text-[11px] text-muted">Organizar por (cada linha é um nível da árvore):</div>
      {levels.map((f, i) => (
        <div key={i} className="flex items-center gap-1">
          <span className="w-4 shrink-0 text-right text-subtle">{i + 1}.</span>
          <select
            aria-label={`Nível ${i + 1}`}
            value={f}
            onChange={(e) => onChange(levels.map((x, j) => (j === i ? e.target.value : x)))}
            className="h-7 min-w-0 flex-1 rounded-sm border border-border bg-surface px-1 text-text"
          >
            <optgroup label="Atributos do elemento">
              {BASE_FIELDS.filter((b) => b.key !== '@guid' && b.key !== '@status').map((b) => (
                <option key={b.key} value={b.key}>
                  {b.label}
                </option>
              ))}
            </optgroup>
            {fields.suggested.length > 0 && (
              <optgroup label="Sugeridos">
                {fields.suggested.map((s) => (
                  <option key={`s-${s}`} value={s}>
                    {s}
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Parâmetros do IFC">
              {fields.all.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </optgroup>
          </select>
          <IconButton icon={Palette} label="Colorir por este parâmetro" size={13} onClick={() => colorBy(f)} />
          <IconButton icon={Save} label="Salvar filtro de cor deste parâmetro" size={13} onClick={() => onSaveColor(f)} />
          <IconButton icon={X} label="Remover nível" size={13} disabled={levels.length === 1} onClick={() => onChange(levels.filter((_, j) => j !== i))} />
        </div>
      ))}
      {levels.length < MAX_LEVELS && (
        <button type="button" className="flex items-center gap-1 self-start px-1 text-accent hover:underline" onClick={() => onChange([...levels, '@categoria'])}>
          <Plus size={12} /> Adicionar nível
        </button>
      )}
    </div>
  )
}

const TreeRow = memo(function TreeRow({
  node,
  depth,
  open,
  onToggle,
  onSaveColor
}: {
  node: Node
  depth: number
  open: boolean
  onToggle: (key: string) => void
  onSaveColor: (field: string) => void
}) {
  const hidden = useViewer((s) => s.hidden.get(node.modelId))
  const selection = useViewer((s) => s.selection.get(node.modelId))
  const menu = useMenu()
  const n = node.ids.length
  // atalho de tamanho evita percorrer milhares de ids quando não pode estar tudo marcado
  const allHidden = n > 0 && !!hidden && hidden.size >= n && node.ids.every((id) => hidden.has(id))
  const selected = n > 0 && !!selection && selection.size >= n && node.ids.every((id) => selection.has(id))
  const map = (): ModelIdMap => new Map([[node.modelId, new Set(node.ids)]])
  const show = () => {
    const st = useViewer.getState()
    const next = new Map(st.hidden)
    const s = new Set(next.get(node.modelId) ?? [])
    node.ids.forEach((id) => s.delete(id))
    next.set(node.modelId, s)
    useViewer.setState({
      hidden: next,
      undo: [...st.undo, { hidden: st.hidden, hiddenFiles: st.hiddenFiles }],
      redo: []
    })
    st.refresh()
  }
  const items: (MenuItem | 'sep')[] = [
    {
      label: 'Selecionar',
      icon: MousePointer2,
      onClick: () => useViewer.getState().select(map(), 'replace')
    },
    {
      label: 'Adicionar à seleção',
      icon: Plus,
      onClick: () => useViewer.getState().select(map(), 'add')
    },
    {
      label: 'Ajustar zoom',
      icon: Focus,
      onClick: () => void useViewer.getState().engine?.fit(map())
    },
    'sep',
    {
      label: 'Isolar',
      icon: Eye,
      onClick: () => useViewer.getState().isolate(map())
    },
    allHidden
      ? { label: 'Mostrar', icon: Eye, onClick: show }
      : {
          label: 'Ocultar',
          icon: EyeOff,
          onClick: () => useViewer.getState().hide(map())
        }
  ]
  items.push('sep', { label: 'Adicionar ao cronograma 4D…', icon: CalendarPlus, onClick: () => useScheduleUi.getState().openAdd(mapToGids(map())) })
  if (node.field) {
    const f = node.field
    items.push(
      'sep',
      { label: `Colorir por ${fieldLabel(f)}`, icon: Palette, onClick: () => colorBy(f) },
      { label: 'Salvar filtro de cor…', icon: Save, onClick: () => onSaveColor(f) }
    )
  }
  if (node.children) {
    items.push('sep', {
      label: open ? 'Recolher' : 'Expandir',
      icon: open ? ChevronDown : ChevronRight,
      onClick: () => onToggle(node.key)
    })
  }

  return (
    <>
      <div
        className={clsx('group flex cursor-default items-center gap-1 pr-2', selected ? 'bg-accent-soft' : 'hover:bg-surface')}
        style={{ paddingLeft: 6 + depth * 14, height: ROW_H }}
        data-tree-key={node.key}
        onClick={(e) => n && useViewer.getState().select(map(), e.ctrlKey ? 'add' : 'replace')}
        onDoubleClick={() => n && void useViewer.getState().engine?.fit(map())}
        onContextMenu={menu.openAtEvent}
      >
        {node.children ? (
          <button
            type="button"
            aria-label={open ? 'Recolher' : 'Expandir'}
            className="text-muted"
            onClick={(e) => {
              e.stopPropagation()
              onToggle(node.key)
            }}
          >
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
        ) : (
          <span className="w-[13px] shrink-0" />
        )}
        <button
          type="button"
          title={allHidden ? 'Mostrar' : 'Ocultar'}
          className="text-text"
          onClick={(e) => {
            e.stopPropagation()
            if (allHidden) show()
            else useViewer.getState().hide(map())
          }}
        >
          {allHidden ? <EyeOff size={14} className="text-subtle" /> : <Eye size={14} className="opacity-60 group-hover:opacity-100" />}
        </button>
        <span className={clsx('truncate', allHidden && 'text-subtle')} title={node.label}>
          {node.label}
        </span>
        {node.sub && <span className="ml-auto shrink-0 pl-2 text-[11px] text-subtle">{node.sub}</span>}
      </div>
      <FloatingMenu at={menu.at} items={items} onClose={menu.close} />
    </>
  )
})

function SaveColorDialog({ projectId, field, onClose }: { projectId: string; field: string; onClose: () => void }) {
  const [name, setName] = useState(fieldLabel(field))
  const save = () => {
    const cm = useViewer.getState().colorMode
    const colors = cm.kind === 'param' && cm.field === field ? cm.colors : undefined
    const f: SavedFilter = {
      id: uid(),
      projectId,
      name: name.trim(),
      group: { mode: 'and', rules: [] },
      createdAt: new Date().toISOString(),
      kind: 'color',
      color: { field, colors }
    }
    useProjects.getState().saveFilter(f)
    if (!(cm.kind === 'param' && cm.field === field)) colorBy(field)
    onClose()
  }
  return (
    <Dialog
      open
      title="Salvar filtro de cor"
      width={420}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" icon={Save} disabled={!name.trim()} onClick={save}>
            Salvar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2 text-[13px]">
        <div>
          Colorir por <span className="font-semibold">{fieldLabel(field)}</span> — cada valor com uma cor. As cores trocadas na legenda são salvas junto.
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-muted">Nome do filtro</span>
          <TextInput
            autoFocus
            aria-label="Nome do filtro de cor"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && name.trim() && save()}
          />
        </label>
        <div className="text-[12px] text-muted">Fica em Filtros → Filtros de cor salvos e no menu Colorir da barra de cima.</div>
      </div>
    </Dialog>
  )
}
