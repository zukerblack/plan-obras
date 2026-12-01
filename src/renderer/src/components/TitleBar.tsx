import { useEffect, useState } from 'react'
import { CircleQuestionMark, Copy, Minus, Monitor, Moon, Settings, Square, Sun, User, X } from 'lucide-react'
import { clsx } from 'clsx'
import { Logo } from './Logo'
import { useTheme } from '@/store/theme'
import { useUi } from './GlobalDialogs'

const themeMeta = {
  light: { icon: Sun, label: 'Tema claro (clique para escuro)' },
  dark: { icon: Moon, label: 'Tema escuro (clique para seguir o Windows)' },
  system: { icon: Monitor, label: 'Tema do sistema (clique para claro)' }
} as const

function BarButton({
  label,
  onClick,
  children,
  danger
}: {
  label: string
  onClick?: () => void
  children: React.ReactNode
  danger?: boolean
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={clsx(
        'no-drag flex h-full w-10 items-center justify-center text-text transition-colors',
        danger ? 'hover:bg-[#e81123] hover:text-white' : 'hover:bg-surface-2'
      )}
    >
      {children}
    </button>
  )
}

export function TitleBar({ title }: { title?: string }) {
  const { mode, cycle } = useTheme()
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    if (!window.api) return
    void window.api.window.isMaximized().then(setMaximized)
    return window.api.window.onMaximizedChange(setMaximized)
  }, [])

  const ThemeIcon = themeMeta[mode].icon

  return (
    <header
      className="drag relative flex h-[30px] shrink-0 items-center bg-bg"
      onDoubleClick={() => window.api?.window.toggleMaximize()}
    >
      <div className="flex items-center gap-1.5 pl-2">
        <Logo size={18} />
        <span className="text-[16px] font-semibold tracking-tight text-text">
          Plan <span className="font-normal">Obras</span>
        </span>
      </div>
      <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 truncate text-[12px] text-text">
        {title}
      </div>
      <div className="ml-auto flex h-full items-center">
        <BarButton label="Usuário" onClick={() => useUi.getState().open('user')}>
          <User size={16} />
        </BarButton>
        <BarButton label="Configurações" onClick={() => useUi.getState().open('settings')}>
          <Settings size={16} />
        </BarButton>
        <BarButton label="Ajuda" onClick={() => useUi.getState().open('help')}>
          <CircleQuestionMark size={16} />
        </BarButton>
        <BarButton label={themeMeta[mode].label} onClick={cycle}>
          <ThemeIcon size={16} />
        </BarButton>
        <div className="mx-1 h-4 w-px bg-border" />
        <BarButton label="Minimizar" onClick={() => window.api?.window.minimize()}>
          <Minus size={16} />
        </BarButton>
        <BarButton label={maximized ? 'Restaurar' : 'Maximizar'} onClick={() => window.api?.window.toggleMaximize()}>
          {maximized ? <Copy size={13} className="-scale-x-100" /> : <Square size={13} />}
        </BarButton>
        <BarButton label="Fechar" onClick={() => window.api?.window.close()} danger>
          <X size={17} />
        </BarButton>
      </div>
    </header>
  )
}
