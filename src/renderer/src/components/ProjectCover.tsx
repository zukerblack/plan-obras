import { clsx } from 'clsx'

/** Capa do projeto: imagem enviada pelo usuário ou o placeholder de capacete. */
export function ProjectCover({ src, className }: { src?: string; className?: string; iconSize?: number }) {
  return (
    <div className={clsx('flex items-end justify-center overflow-hidden bg-placeholder-bg', className)}>
      {src ? (
        <img src={src} alt="" className="h-full w-full object-cover" draggable={false} />
      ) : (
        <svg viewBox="0 0 200 120" className="h-full w-full" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
          <g fill="var(--placeholder)">
            {/* casco */}
            <path d="M28 104c0-44 30-74 72-74s72 30 72 74Z" />
            {/* aba */}
            <rect x="10" y="100" width="180" height="20" rx="6" />
          </g>
          {/* frisos do casco */}
          <g stroke="var(--placeholder-bg)" strokeWidth="5" fill="none" strokeLinecap="round">
            <path d="M74 36c-6 20-8 40-7 62" />
            <path d="M126 36c6 20 8 40 7 62" />
          </g>
        </svg>
      )}
    </div>
  )
}
