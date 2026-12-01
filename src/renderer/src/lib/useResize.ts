import { useCallback, useRef, useState } from 'react'

/**
 * Tamanho arrastável de painel, salvo por usuário.
 * axis 'x': arrastar para a esquerda aumenta (painel à direita). axis 'y': arrastar para cima aumenta (painel embaixo).
 */
export function useResize(key: string, initial: number, min: number, max: number, axis: 'x' | 'y') {
  const storageKey = `planobras-size-${key}`
  const [size, setSize] = useState(() => {
    try {
      const v = Number(localStorage.getItem(storageKey))
      return v >= min && v <= max ? v : initial
    } catch {
      return initial
    }
  })
  const latest = useRef(size)

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault()
      const start = axis === 'x' ? e.clientX : e.clientY
      const startSize = latest.current
      const move = (ev: PointerEvent) => {
        const delta = start - (axis === 'x' ? ev.clientX : ev.clientY)
        latest.current = Math.min(max, Math.max(min, startSize + delta))
        setSize(latest.current)
      }
      const up = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        document.body.style.cursor = ''
        try {
          localStorage.setItem(storageKey, String(latest.current))
        } catch {
          /* sem armazenamento: só não lembra o tamanho */
        }
      }
      document.body.style.cursor = axis === 'x' ? 'col-resize' : 'row-resize'
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
    },
    [axis, min, max, storageKey]
  )

  return { size, onPointerDown }
}
