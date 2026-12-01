import { clsx } from 'clsx'
import { Boxes, CalendarRange, CircleCheck, Funnel, Info, ListTree, Ruler, Scissors, Settings2, type LucideIcon } from 'lucide-react'

export type PanelId = 'models' | 'tree' | 'props' | 'filters' | 'sections' | 'built' | 'schedule' | 'measures' | 'settings'

export const panels: { id: PanelId; label: string; icon: LucideIcon }[] = [
  { id: 'models', label: 'Modelos', icon: Boxes },
  { id: 'tree', label: 'Árvore de objetos', icon: ListTree },
  { id: 'props', label: 'Propriedades', icon: Info },
  { id: 'filters', label: 'Filtros por parâmetro', icon: Funnel },
  { id: 'sections', label: 'Cortes', icon: Scissors },
  { id: 'built', label: 'Construído', icon: CircleCheck },
  { id: 'schedule', label: 'Cronograma 4D', icon: CalendarRange },
  { id: 'measures', label: 'Medições e marcações', icon: Ruler },
  { id: 'settings', label: 'Configurações do visualizador', icon: Settings2 }
]

/** Faixa vertical de ícones à direita (troca o conteúdo do painel). */
export function IconStrip({ active, onSelect }: { active: PanelId | null; onSelect: (id: PanelId) => void }) {
  return (
    <nav className="flex w-9 shrink-0 flex-col items-center gap-0.5 border-l border-border bg-bg pt-1">
      {panels.map((p) => (
        <button
          key={p.id}
          type="button"
          title={p.label}
          aria-label={p.label}
          onClick={() => onSelect(p.id)}
          className={clsx('flex h-8 w-8 items-center justify-center rounded-sm transition-colors', active === p.id ? 'bg-accent text-accent-contrast' : 'text-text hover:bg-surface-2')}
        >
          <p.icon size={17} strokeWidth={1.9} />
        </button>
      ))}
    </nav>
  )
}
