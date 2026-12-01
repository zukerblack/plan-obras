import { useEffect, useRef, useState } from 'react'
import { Camera, ChevronDown, PanelBottomClose, Pause, Pencil, Play, Plus, Search, Trash, X, RefreshCw } from 'lucide-react'
import { IconButton, TextInput, FloatingMenu, useMenu, type MenuItem } from '@/components/ui'
import { PromptDialog } from '@/components/PromptDialog'
import { useProjects } from '@/store/projects'
import type { SavedView } from '@shared/types'

export function ViewsBar({
  projectId,
  height,
  onResize,
  onClose,
  loadedFileIds,
  onSave,
  onApply,
  onUpdate
}: {
  projectId: string
  height: number
  onResize: (e: React.PointerEvent) => void
  onClose: () => void
  loadedFileIds: string[]
  onSave: (name: string) => void
  onApply: (v: SavedView) => void
  onUpdate: (v: SavedView) => void
}) {
  const all = useProjects((s) => s.views).filter((v) => v.projectId === projectId)
  const { saveView, deleteView } = useProjects()
  const [scope, setScope] = useState<'todas' | 'modelos'>('todas')
  const [query, setQuery] = useState('')
  const [naming, setNaming] = useState(false)
  const [renaming, setRenaming] = useState<SavedView | null>(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState<string | null>(null)
  const menu = useMenu()
  const [menuItems, setMenuItems] = useState<(MenuItem | 'sep')[]>([])
  const timer = useRef<number | null>(null)

  const views = all
    .filter((v) => scope === 'todas' || v.state.files.every((f) => loadedFileIds.includes(f.fileId)))
    .filter((v) => !query || v.name.toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))

  useEffect(() => {
    if (!playing) return
    let i = Math.max(0, views.findIndex((v) => v.id === current))
    const step = () => {
      const v = views[i % views.length]
      if (!v) return setPlaying(false)
      setCurrent(v.id)
      onApply(v)
      i++
    }
    step()
    timer.current = window.setInterval(step, 3500)
    return () => {
      if (timer.current) clearInterval(timer.current)
    }
  }, [playing]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex shrink-0 flex-col border-t border-border bg-panel" style={{ height }}>
      <div className="h-1 shrink-0 cursor-row-resize hover:bg-accent" onPointerDown={onResize} />
      <div className="flex h-9 shrink-0 items-center gap-1 px-1.5">
        <div className="relative">
          <select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)} className="h-7 w-52 appearance-none rounded-sm border border-border bg-surface pr-6 pl-1.5 text-[12px] text-text outline-none">
            <option value="todas">Vistas do projeto</option>
            <option value="modelos">Vistas destes modelos</option>
          </select>
          <ChevronDown size={14} className="pointer-events-none absolute top-1/2 right-1.5 -translate-y-1/2" />
        </div>
        <IconButton icon={playing ? Pause : Play} label={playing ? 'Parar apresentação' : 'Apresentação (passa pelas vistas)'} size={16} disabled={views.length < 2} onClick={() => setPlaying(!playing)} />
        <div className="mx-1 h-6 w-px bg-border" />
        <IconButton icon={Camera} label="Salvar vista atual" size={16} onClick={() => setNaming(true)} />
        <div className="relative ml-auto">
          <TextInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar" className="w-40 pr-7" />
          <Search size={13} className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-muted" />
        </div>
        <IconButton icon={PanelBottomClose} label="Recolher painel" size={16} onClick={onClose} />
        <IconButton icon={X} label="Fechar painel" size={16} onClick={onClose} />
      </div>
      <div className="flex min-h-0 flex-1 items-start gap-3 overflow-x-auto px-3 pb-2">
        <button type="button" title="Salvar vista atual" onClick={() => setNaming(true)} className="flex h-full max-h-28 w-10 shrink-0 items-center justify-center text-text hover:text-accent">
          <Plus size={26} strokeWidth={1.6} />
        </button>
        {views.map((v) => (
          <button
            key={v.id}
            type="button"
            title={`${v.name} — clique para abrir`}
            onClick={() => {
              setCurrent(v.id)
              onApply(v)
            }}
            onContextMenu={(e) => {
              setMenuItems([
                { label: 'Abrir', icon: Play, onClick: () => onApply(v) },
                { label: 'Atualizar com a vista atual', icon: RefreshCw, onClick: () => onUpdate(v) },
                { label: 'Renomear', icon: Pencil, onClick: () => setRenaming(v) },
                'sep',
                { label: 'Excluir', icon: Trash, danger: true, onClick: () => deleteView(v.id) }
              ])
              menu.openAtEvent(e)
            }}
            className="flex h-full max-h-32 w-44 shrink-0 flex-col overflow-hidden border bg-surface text-left"
            style={{ borderColor: current === v.id ? 'var(--accent)' : 'var(--border)', borderWidth: current === v.id ? 2 : 1 }}
          >
            <div className="min-h-0 flex-1 bg-placeholder-bg">{v.thumb && <img src={v.thumb} alt="" className="h-full w-full object-cover" draggable={false} />}</div>
            <div className="truncate px-1.5 py-0.5 text-[11px]">{v.name}</div>
          </button>
        ))}
        {views.length === 0 && <p className="self-center text-[12px] text-muted">Nenhuma vista salva. Clique na câmera para salvar a vista atual (câmera, cortes, visibilidade, cores e marcações).</p>}
      </div>
      <FloatingMenu at={menu.at} items={menuItems} onClose={menu.close} />
      <PromptDialog open={naming} title="Salvar vista" label="Nome da vista" initial={`Vista ${all.length + 1}`} confirmLabel="Salvar" onClose={() => setNaming(false)} onConfirm={onSave} />
      <PromptDialog
        open={!!renaming}
        title="Renomear vista"
        label="Nome"
        initial={renaming?.name ?? ''}
        confirmLabel="Renomear"
        onClose={() => setRenaming(null)}
        onConfirm={(name) => renaming && saveView({ ...renaming, name })}
      />
    </div>
  )
}
