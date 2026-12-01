import { clsx } from 'clsx'
import {
  Box,
  ChevronDown,
  ChevronLeft,
  EyeOff,
  Focus,
  Maximize2,
  MousePointer2,
  Palette,
  PenLine,
  Redo2,
  Ruler,
  ScanEye,
  Scissors,
  SquareDashedMousePointer,
  Type,
  Undo2,
  X,
  Group,
  Eye,
  Settings2,
  type LucideIcon
} from 'lucide-react'
import { FloatingMenu, VSep, useMenu, type MenuItem } from '../ui'
import type { Tool } from '@/viewer/store'

function TB({ icon: Icon, label, active, onClick, disabled }: { icon: LucideIcon; label: string; active?: boolean; onClick?: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        'flex h-9 w-9 shrink-0 items-center justify-center transition-colors disabled:opacity-35',
        active ? 'bg-accent text-accent-contrast' : 'text-text hover:bg-surface-2'
      )}
    >
      <Icon size={21} strokeWidth={1.7} />
    </button>
  )
}

/** Botão com setinha ▾ que abre um menu, e um ✕ opcional para limpar (como no Trimble). */
function TBMenu({
  icon,
  label,
  active,
  onClick,
  items,
  onClear,
  swatch
}: {
  icon: LucideIcon
  label: string
  active?: boolean
  onClick?: () => void
  items: (MenuItem | 'sep')[]
  onClear?: () => void
  swatch?: string
}) {
  const menu = useMenu()
  return (
    <div className="flex items-center">
      {swatch ? (
        <button type="button" title={label} className="flex h-9 w-9 items-center justify-center hover:bg-surface-2" onClick={(e) => menu.openBelow(e.currentTarget)}>
          <span className="h-5 w-5 border border-border-strong" style={{ background: swatch }} />
        </button>
      ) : (
        <TB icon={icon} label={label} active={active} onClick={onClick} />
      )}
      <button type="button" title={`${label}: opções`} className="flex h-9 w-4 items-center justify-center text-text hover:bg-surface-2" onClick={(e) => menu.openBelow(e.currentTarget.parentElement!)}>
        <ChevronDown size={13} strokeWidth={2.4} />
      </button>
      {onClear && (
        <button type="button" title={`Limpar ${label.toLowerCase()}`} className="ml-1 flex h-9 w-5 items-center justify-center text-muted hover:text-text" onClick={onClear}>
          <X size={14} />
        </button>
      )}
      <FloatingMenu at={menu.at} items={items} onClose={menu.close} />
    </div>
  )
}

const COLORS: [string, string][] = [
  ['#e23b2e', 'Vermelho'],
  ['#f2a900', 'Amarelo'],
  ['#3fae4a', 'Verde'],
  ['#2f6fd6', 'Azul'],
  ['#8e44ad', 'Roxo'],
  ['#1e2228', 'Preto'],
  ['#ffffff', 'Branco']
]

export function ViewerToolbar({
  tool,
  onTool,
  onBack,
  onAction,
  color,
  onColor,
  canUndo,
  canRedo,
  hasSelection,
  assemblyMode,
  colorFilters = []
}: {
  assemblyMode: boolean
  /** filtros de cor salvos (aplicam com um clique) */
  colorFilters?: { id: string; name: string }[]
  tool: Tool
  onTool: (t: Tool) => void
  onBack: () => void
  onAction: (action: string) => void
  color: string
  onColor: (c: string) => void
  canUndo: boolean
  canRedo: boolean
  hasSelection: boolean
}) {
  const toggle = (t: Tool) => onTool(tool === t ? 'select' : t)
  return (
    <div className="flex h-[46px] shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border bg-bg pr-2">
      <button type="button" title="Voltar ao projeto" onClick={onBack} className="flex h-full w-8 shrink-0 items-center justify-center bg-accent text-accent-contrast hover:bg-accent-hover">
        <ChevronLeft size={24} strokeWidth={2.4} />
      </button>
      <div className="w-1" />
      <TB icon={MousePointer2} label="Selecionar (clique; Ctrl soma)" active={tool === 'select'} onClick={() => onTool('select')} />
      <TB icon={SquareDashedMousePointer} label="Seleção por janela (→ inteiro dentro, ← encostando)" active={tool === 'window'} onClick={() => toggle('window')} />
      <TBMenu
        icon={Group}
        label={assemblyMode ? 'Seleção de conjunto: LIGADA (clique seleciona o conjunto inteiro)' : 'Seleção de conjunto (clique seleciona o conjunto inteiro)'}
        active={assemblyMode}
        onClick={() => onAction('toggle-assembly')}
        items={[
          { label: assemblyMode ? 'Desligar seleção de conjunto' : 'Ligar seleção de conjunto', onClick: () => onAction('toggle-assembly') },
          { label: 'Configurar conjuntos e peças por IFC…', icon: Settings2, onClick: () => onAction('assembly-config') },
          'sep',
          { label: 'Selecionar conjunto da seleção', disabled: !hasSelection, onClick: () => onAction('select-assembly') },
          { label: 'Selecionar mesmo tipo da seleção', disabled: !hasSelection, onClick: () => onAction('select-same-type') }
        ]}
      />
      <VSep />
      <TB icon={EyeOff} label="Ocultar selecionados (H)" disabled={!hasSelection} onClick={() => onAction('hide')} />
      <TB icon={ScanEye} label="Isolar selecionados (I)" disabled={!hasSelection} onClick={() => onAction('isolate')} />
      <TB icon={Eye} label="Mostrar tudo (Shift+S)" onClick={() => onAction('show-all')} />
      <TB icon={Maximize2} label="Enquadrar tudo (F)" onClick={() => onAction('fit')} />
      <TB icon={Focus} label="Enquadrar seleção" disabled={!hasSelection} onClick={() => onAction('fit-selection')} />
      <TBMenu
        icon={Box}
        label="Vistas padrão"
        onClick={() => onAction('view-iso')}
        items={[
          { label: 'Isométrica', onClick: () => onAction('view-iso') },
          { label: 'Topo (planta)', onClick: () => onAction('view-top') },
          { label: 'Frente', onClick: () => onAction('view-front') },
          { label: 'Fundo', onClick: () => onAction('view-back') },
          { label: 'Esquerda', onClick: () => onAction('view-left') },
          { label: 'Direita', onClick: () => onAction('view-right') },
          { label: 'Por baixo', onClick: () => onAction('view-bottom') }
        ]}
      />
      <VSep />
      <TBMenu
        icon={Ruler}
        label="Medição"
        active={tool.startsWith('measure')}
        onClick={() => toggle('measure-length')}
        onClear={() => onAction('clear-measures')}
        items={[
          { label: 'Distância', onClick: () => onTool('measure-length') },
          { label: 'Área', onClick: () => onTool('measure-area') },
          { label: 'Ângulo', onClick: () => onTool('measure-angle') }
        ]}
      />
      <TBMenu
        icon={PenLine}
        label="Marcação"
        active={tool.startsWith('markup')}
        onClick={() => toggle('markup-free')}
        onClear={() => onAction('clear-markups')}
        items={[
          { label: 'Linha livre', onClick: () => onTool('markup-free') },
          { label: 'Seta', onClick: () => onTool('markup-arrow') },
          { label: 'Nuvem de revisão', onClick: () => onTool('markup-cloud') }
        ]}
      />
      <TBMenu icon={Palette} label="Cor da marcação" swatch={color} items={COLORS.map(([c, name]) => ({ label: name, onClick: () => onColor(c) }))} />
      <VSep />
      <TBMenu
        icon={Scissors}
        label="Cortes"
        active={tool === 'section'}
        onClick={() => toggle('section')}
        onClear={() => onAction('clear-sections')}
        items={[
          { label: 'Plano livre (duplo clique numa face)', onClick: () => onTool('section') },
          'sep',
          { label: 'Plano X', onClick: () => onAction('section-x') },
          { label: 'Plano Y', onClick: () => onAction('section-y') },
          { label: 'Plano Z (horizontal)', onClick: () => onAction('section-z') },
          'sep',
          { label: 'Caixa de corte e corte por pavimento…', onClick: () => onAction('panel-sections') }
        ]}
      />
      <VSep />
      <TBMenu
        icon={Palette}
        label="Colorir"
        onClick={() => onAction('panel-filters')}
        items={[
          { label: 'Por status de construído', onClick: () => onAction('color-status') },
          { label: 'Por modelo (disciplina)', onClick: () => onAction('color-model') },
          { label: 'Por categoria IFC', onClick: () => onAction('color-category') },
          { label: 'Por pavimento', onClick: () => onAction('color-storey') },
          { label: 'Por outro parâmetro / salvar filtro de cor…', onClick: () => onAction('panel-filters') },
          ...(colorFilters.length ? ['sep' as const, ...colorFilters.map((c) => ({ label: c.name, icon: Palette, onClick: () => onAction(`color-saved:${c.id}`) }))] : []),
          'sep',
          { label: 'Tirar cores', onClick: () => onAction('color-none') }
        ]}
      />
      <VSep />
      <TB icon={Undo2} label="Desfazer visibilidade (Ctrl+Z)" disabled={!canUndo} onClick={() => onAction('undo')} />
      <TB icon={Redo2} label="Refazer (Ctrl+Y)" disabled={!canRedo} onClick={() => onAction('redo')} />
      <VSep />
      <TBMenu
        icon={Type}
        label="Texto no modelo"
        active={tool === 'text'}
        onClick={() => toggle('text')}
        onClear={() => onAction('clear-annotations')}
        items={[
          { label: 'Texto (clique no modelo)', onClick: () => onTool('text') },
          { label: 'Etiqueta com o nome do selecionado', onClick: () => onAction('label-selection') }
        ]}
      />
    </div>
  )
}
