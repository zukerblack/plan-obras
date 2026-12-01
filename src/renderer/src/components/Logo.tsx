/**
 * Logo PROVISÓRIO do Plan Obras (cubo isométrico cortado por um plano).
 * Para trocar pelo logo definitivo: substituir este componente (ou apontar para src/assets/logo.svg)
 * e o build/icon.png usado no .exe.
 */
export function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M16 2 29 9.5v13L16 30 3 22.5v-13Z" fill="var(--accent)" />
      <path d="M16 2 29 9.5 16 17 3 9.5Z" fill="#fff" fillOpacity=".35" />
      <path d="M16 17v13L3 22.5v-13Z" fill="#000" fillOpacity=".18" />
      <path d="M3 17.5 29 13" stroke="var(--highlight)" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  )
}
