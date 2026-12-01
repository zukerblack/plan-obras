/** Miniatura provisória de vista salva (na Fase 2 vira um print real do viewport). */
export function ViewThumb({ seed = 0 }: { seed?: number }) {
  const cols = 9
  const shift = (seed % 3) * 6
  return (
    <svg viewBox="0 0 240 150" className="h-full w-full" aria-hidden="true">
      <defs>
        <linearGradient id={`vt-bg-${seed}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--viewport-top)" />
          <stop offset="1" stopColor="var(--viewport-bottom)" />
        </linearGradient>
      </defs>
      <rect width="240" height="150" fill={`url(#vt-bg-${seed})`} />
      <g transform={`translate(${30 + shift} 20)`} strokeWidth="1.6" fill="none">
        {Array.from({ length: cols }, (_, i) => (
          <g key={i}>
            <line x1={i * 18} y1={30 + i * 6} x2={i * 18} y2={100 + i * 6} stroke="#9aa1ab" />
            <line x1={i * 18} y1={30 + i * 6} x2={i * 18 + 40} y2={10 + i * 6} stroke="#e23b2e" />
          </g>
        ))}
        <line x1="0" y1="30" x2={(cols - 1) * 18} y2={30 + (cols - 1) * 6} stroke="#e8822a" strokeWidth="3" />
        <line x1="40" y1="10" x2={(cols - 1) * 18 + 40} y2={10 + (cols - 1) * 6} stroke="#3fae4a" strokeWidth="2" />
        <line x1="0" y1="65" x2={(cols - 1) * 18} y2={65 + (cols - 1) * 6} stroke="#e0c42a" />
        <line x1="0" y1="100" x2={(cols - 1) * 18} y2={100 + (cols - 1) * 6} stroke="#2f6fd6" />
      </g>
    </svg>
  )
}
