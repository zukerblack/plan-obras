import { clsx } from 'clsx'
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X, type LucideIcon } from 'lucide-react'

type Variant = 'default' | 'primary' | 'highlight' | 'ghost' | 'danger'

const variants: Record<Variant, string> = {
  default: 'bg-btn text-btn-text hover:bg-btn-hover',
  primary: 'bg-accent text-accent-contrast hover:bg-accent-hover',
  highlight: 'bg-highlight text-highlight-text hover:bg-highlight-hover font-medium',
  ghost: 'text-text hover:bg-surface-2',
  danger: 'bg-danger text-white hover:opacity-90'
}

export function Button({
  variant = 'default',
  className,
  icon: Icon,
  iconRight: IconRight,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; icon?: LucideIcon; iconRight?: LucideIcon }) {
  return (
    <button
      type="button"
      className={clsx(
        'inline-flex h-7 items-center gap-1.5 rounded-sm px-2.5 text-[13px] whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50',
        variants[variant],
        className
      )}
      {...rest}
    >
      {Icon && <Icon size={15} strokeWidth={2} />}
      {children}
      {IconRight && <IconRight size={15} strokeWidth={2.2} />}
    </button>
  )
}

export function IconButton({
  icon: Icon,
  label,
  active,
  size = 18,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: LucideIcon; label: string; active?: boolean; size?: number }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={clsx(
        'inline-flex h-8 min-w-8 items-center justify-center rounded-sm transition-colors disabled:pointer-events-none disabled:opacity-40',
        active ? 'bg-accent text-accent-contrast' : 'text-text hover:bg-surface-2',
        className
      )}
      {...rest}
    >
      <Icon size={size} strokeWidth={1.9} />
    </button>
  )
}

export const VSep = ({ className }: { className?: string }) => (
  <div className={clsx('mx-1 h-7 w-px shrink-0 bg-border', className)} />
)

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={clsx(
        'h-7 rounded-sm border border-border bg-surface px-2 text-[13px] text-text outline-none placeholder:text-subtle placeholder:italic focus:border-accent',
        props.className
      )}
    />
  )
}

export function Dialog({
  open,
  title,
  onClose,
  children,
  footer,
  width = 560
}: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: number
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay)]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[90vh] flex-col rounded-md border border-border bg-panel shadow-2xl"
        style={{ width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
          <h2 className="text-[16px] text-accent">{title}</h2>
          <IconButton icon={X} label="Fechar" onClick={onClose} size={16} />
        </div>
        <div className="overflow-auto p-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-border px-4 py-2.5">{footer}</div>}
      </div>
    </div>,
    document.body
  )
}

export interface MenuItem {
  label: string
  icon?: LucideIcon
  onClick: () => void
  danger?: boolean
  disabled?: boolean
}

/** Menu flutuante posicionado num ponto da tela (usado para dropdowns e menus de contexto). */
export function FloatingMenu({
  at,
  items,
  onClose
}: {
  at: { x: number; y: number } | null
  items: (MenuItem | 'sep')[]
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState(at)

  useLayoutEffect(() => {
    if (!at || !ref.current) return setPos(at)
    const r = ref.current.getBoundingClientRect()
    setPos({
      x: Math.min(at.x, window.innerWidth - r.width - 4),
      y: Math.min(at.y, window.innerHeight - r.height - 4)
    })
  }, [at])

  useEffect(() => {
    if (!at) return
    const close = (e: Event) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('mousedown', close)
    window.addEventListener('blur', onClose)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('keydown', onKey)
    }
  }, [at, onClose])

  if (!at || !pos) return null
  return createPortal(
    <div
      ref={ref}
      role="menu"
      className="fixed z-50 min-w-44 rounded-sm border border-border bg-surface py-1 shadow-lg"
      style={{ left: pos.x, top: pos.y }}
    >
      {items.map((it, i) =>
        it === 'sep' ? (
          <div key={i} className="my-1 h-px bg-border" />
        ) : (
          <button
            key={i}
            role="menuitem"
            type="button"
            disabled={it.disabled}
            onClick={() => {
              onClose()
              it.onClick()
            }}
            className={clsx(
              'flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-accent-soft disabled:opacity-40',
              it.danger ? 'text-danger' : 'text-text'
            )}
          >
            {it.icon ? <it.icon size={14} /> : <span className="w-3.5" />}
            {it.label}
          </button>
        )
      )}
    </div>,
    document.body
  )
}

export function useMenu() {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  return {
    at,
    close: () => setAt(null),
    /** abre (ou reabre, ex.: submenu) num ponto da tela */
    openAt: (x: number, y: number) => setAt({ x, y }),
    openAtEvent: (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setAt({ x: e.clientX, y: e.clientY })
    },
    openBelow: (el: HTMLElement) => {
      const r = el.getBoundingClientRect()
      setAt({ x: r.left, y: r.bottom + 2 })
    }
  }
}

/** Ícone de bolinha colorida para itens de menu (ex.: lista de status). */
const dotCache = new Map<string, LucideIcon>()
export function dotIcon(color: string): LucideIcon {
  let I = dotCache.get(color)
  if (!I) {
    const C = (() => <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-border-strong" style={{ background: color }} />) as unknown as LucideIcon
    dotCache.set(color, (I = C))
  }
  return I
}

export function EmptyState({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center text-muted">
      <Icon size={36} strokeWidth={1.4} className="text-placeholder" />
      <div className="text-[14px] text-text">{title}</div>
      {children && <div className="max-w-72 text-[12px]">{children}</div>}
    </div>
  )
}
