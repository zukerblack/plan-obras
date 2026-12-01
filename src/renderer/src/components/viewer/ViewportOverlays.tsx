import { clsx } from 'clsx'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Eye, Footprints, Hand, Maximize, Minus, Plus, Rotate3d, Box, PenTool, Play, CircleCheck } from 'lucide-react'
import type { NavMode } from '@/viewer/engine'

/** Modos de navegação no canto superior direito (orbit, pan, walk, perspectiva/orto, tela cheia). */
export function NavModes({
  mode,
  onMode,
  ortho,
  onToggleOrtho,
  onFullscreen
}: {
  mode: NavMode
  onMode: (m: NavMode) => void
  ortho: boolean
  onToggleOrtho: () => void
  onFullscreen: () => void
}) {
  const btn = (active: boolean) =>
    clsx('flex h-7 w-7 items-center justify-center rounded-sm transition-colors', active ? 'bg-accent text-accent-contrast' : 'text-text hover:bg-surface-2')
  return (
    <div className="flex items-center gap-0.5 rounded-sm border border-border bg-surface/90 p-0.5 shadow-[var(--shadow)] backdrop-blur">
      <button type="button" title="Orbitar: botão esquerdo gira em torno do ponto clicado" className={btn(mode === 'orbit')} onClick={() => onMode('orbit')}>
        <Rotate3d size={16} />
      </button>
      <button type="button" title="Mover (pan) com o botão esquerdo" className={btn(mode === 'pan')} onClick={() => onMode('pan')}>
        <Hand size={16} />
      </button>
      <button type="button" title="Caminhar em primeira pessoa (W A S D)" className={btn(mode === 'walk')} onClick={() => onMode('walk')}>
        <Footprints size={16} />
      </button>
      <button type="button" title={ortho ? 'Câmera ortográfica (clique para perspectiva)' : 'Câmera em perspectiva (clique para ortográfica)'} className={btn(ortho)} onClick={onToggleOrtho}>
        <Box size={16} />
      </button>
      <button type="button" title="Tela cheia" className={btn(false)} onClick={onFullscreen}>
        <Maximize size={15} />
      </button>
    </div>
  )
}

/** Roda de navegação circular + slider vertical de zoom. */
export function NavWheel({
  zoom,
  onZoom,
  onZoomStep,
  onStep
}: {
  zoom: number
  onZoom: (z: number) => void
  onZoomStep: (dir: 1 | -1) => void
  onStep: (dir: string) => void
}) {
  const arrow = 'absolute flex h-5 w-5 items-center justify-center text-text hover:text-accent'
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative h-[76px] w-[76px] rounded-full border border-border bg-surface/90 shadow-[var(--shadow)] backdrop-blur">
        <button type="button" title="Girar para cima" className={clsx(arrow, 'top-1 left-1/2 -translate-x-1/2')} onClick={() => onStep('up')}>
          <ChevronUp size={18} strokeWidth={2.4} />
        </button>
        <button type="button" title="Girar para baixo" className={clsx(arrow, 'bottom-1 left-1/2 -translate-x-1/2')} onClick={() => onStep('down')}>
          <ChevronDown size={18} strokeWidth={2.4} />
        </button>
        <button type="button" title="Girar para a esquerda" className={clsx(arrow, 'top-1/2 left-1 -translate-y-1/2')} onClick={() => onStep('left')}>
          <ChevronLeft size={18} strokeWidth={2.4} />
        </button>
        <button type="button" title="Girar para a direita" className={clsx(arrow, 'top-1/2 right-1 -translate-y-1/2')} onClick={() => onStep('right')}>
          <ChevronRight size={18} strokeWidth={2.4} />
        </button>
        <button
          type="button"
          title="Vista inicial (isométrica)"
          className="absolute top-1/2 left-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface text-text hover:text-accent"
          onClick={() => onStep('home')}
        >
          <Rotate3d size={15} />
        </button>
      </div>
      <div className="flex w-7 flex-col items-center rounded-sm border border-border bg-surface/90 py-1 shadow-[var(--shadow)] backdrop-blur">
        <button type="button" title="Aproximar" className="text-text hover:text-accent" onClick={() => onZoomStep(1)}>
          <Plus size={16} />
        </button>
        <input
          type="range"
          min={0}
          max={100}
          value={zoom}
          onChange={(e) => onZoom(Number(e.target.value))}
          aria-label="Zoom"
          className="my-1 h-16 w-4 cursor-pointer accent-[var(--accent)] [direction:rtl] [writing-mode:vertical-lr]"
        />
        <button type="button" title="Afastar" className="text-text hover:text-accent" onClick={() => onZoomStep(-1)}>
          <Minus size={16} />
        </button>
      </div>
    </div>
  )
}

/** Barra vertical à esquerda: transparência + atalhos de visual. */
export function LeftVisualBar({
  ghost,
  onGhost,
  edges,
  onEdges,
  statusColors,
  onStatusColors,
  onPresentation
}: {
  ghost: number
  onGhost: (v: number) => void
  edges: boolean
  onEdges: () => void
  statusColors: boolean
  onStatusColors: () => void
  onPresentation: () => void
}) {
  const item = (active: boolean) => clsx('flex h-6 w-6 items-center justify-center rounded-sm', active ? 'bg-accent text-accent-contrast' : 'text-text hover:bg-surface-2')
  return (
    <div className="flex w-7 flex-col items-center gap-1 rounded-sm border border-border bg-surface/90 py-1.5 shadow-[var(--shadow)] backdrop-blur">
      <input
        type="range"
        min={0}
        max={95}
        value={ghost}
        onChange={(e) => onGhost(Number(e.target.value))}
        title={`Transparência dos não selecionados: ${ghost}%`}
        aria-label="Transparência"
        className="h-20 w-4 cursor-pointer accent-[var(--accent)] [writing-mode:vertical-lr]"
      />
      <div className="my-0.5 h-px w-4 bg-border" />
      <button type="button" title="Transparência nos não selecionados" className={item(ghost > 0)} onClick={() => onGhost(ghost > 0 ? 0 : 75)}>
        <Eye size={14} />
      </button>
      <button type="button" title="Contornos e sombreamento" className={item(edges)} onClick={onEdges}>
        <PenTool size={14} />
      </button>
      <button type="button" title="Colorir por status de construído" className={item(statusColors)} onClick={onStatusColors}>
        <CircleCheck size={14} />
      </button>
      <button type="button" title="Painel de vistas / apresentação" className={item(false)} onClick={onPresentation}>
        <Play size={12} />
      </button>
    </div>
  )
}

/** Gizmo de eixos XYZ (canto inferior direito). */
export function AxesGizmo() {
  return (
    <svg width="46" height="46" viewBox="0 0 46 46" aria-hidden="true">
      <line x1="14" y1="34" x2="14" y2="8" stroke="#2f6fd6" strokeWidth="2" />
      <line x1="14" y1="34" x2="36" y2="40" stroke="#d63b3b" strokeWidth="2" />
      <line x1="14" y1="34" x2="32" y2="26" stroke="#3fae4a" strokeWidth="2" />
      <text x="11" y="7" fontSize="8" fill="#2f6fd6">
        Z
      </text>
      <text x="38" y="43" fontSize="8" fill="#d63b3b">
        X
      </text>
      <text x="33" y="25" fontSize="8" fill="#3fae4a">
        Y
      </text>
    </svg>
  )
}
