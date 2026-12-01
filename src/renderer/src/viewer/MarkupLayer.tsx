import { useRef, useState } from 'react'
import { useViewer } from './store'
import type { Markup } from '@shared/types'

/** Camada de marcações 2D sobre o viewport (linha livre, seta, nuvem de revisão). Coordenadas relativas 0..1. */

function cloudPath(points: [number, number][], w: number, h: number) {
  if (points.length < 2) return ''
  const [a, b] = [points[0], points[points.length - 1]]
  const x0 = Math.min(a[0], b[0]) * w
  const y0 = Math.min(a[1], b[1]) * h
  const x1 = Math.max(a[0], b[0]) * w
  const y1 = Math.max(a[1], b[1]) * h
  const r = Math.max(8, Math.min(18, (x1 - x0 + y1 - y0) / 24))
  let d = `M${x0},${y0}`
  const arc = (fx: number, fy: number, tx: number, ty: number) => {
    const len = Math.hypot(tx - fx, ty - fy)
    const n = Math.max(1, Math.round(len / (r * 1.6)))
    for (let i = 1; i <= n; i++) {
      const x = fx + ((tx - fx) * i) / n
      const y = fy + ((ty - fy) * i) / n
      d += ` A${r},${r} 0 0 1 ${x},${y}`
    }
  }
  arc(x0, y0, x1, y0)
  arc(x1, y0, x1, y1)
  arc(x1, y1, x0, y1)
  arc(x0, y1, x0, y0)
  return d
}

export function MarkupShape({ m, w, h }: { m: Markup; w: number; h: number }) {
  const pts = m.points.map(([x, y]) => [x * w, y * h] as [number, number])
  if (m.kind === 'free') {
    return <polyline points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke={m.color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
  }
  if (m.kind === 'arrow' && pts.length >= 2) {
    const [a, b] = [pts[0], pts[pts.length - 1]]
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0])
    const head = 16
    const l = [b[0] - head * Math.cos(ang - 0.45), b[1] - head * Math.sin(ang - 0.45)]
    const r = [b[0] - head * Math.cos(ang + 0.45), b[1] - head * Math.sin(ang + 0.45)]
    return (
      <g stroke={m.color} strokeWidth={3} strokeLinecap="round" fill="none">
        <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />
        <polyline points={`${l.join(',')} ${b.join(',')} ${r.join(',')}`} />
      </g>
    )
  }
  if (m.kind === 'cloud') return <path d={cloudPath(m.points, w, h)} fill="none" stroke={m.color} strokeWidth={2.5} />
  return null
}

export function MarkupLayer() {
  const tool = useViewer((s) => s.tool)
  const markups = useViewer((s) => s.markups)
  const color = useViewer((s) => s.markupColor)
  const setMarkups = useViewer((s) => s.setMarkups)
  const ref = useRef<SVGSVGElement>(null)
  const [draft, setDraft] = useState<Markup | null>(null)
  const [size, setSize] = useState({ w: 1, h: 1 })
  const active = tool.startsWith('markup')

  const rel = (e: React.PointerEvent): [number, number] => {
    const r = ref.current!.getBoundingClientRect()
    if (r.width !== size.w || r.height !== size.h) setSize({ w: r.width, h: r.height })
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
  }

  const kind = tool === 'markup-arrow' ? 'arrow' : tool === 'markup-cloud' ? 'cloud' : 'free'
  const box = ref.current?.getBoundingClientRect()
  const w = box?.width ?? size.w
  const h = box?.height ?? size.h

  return (
    <svg
      ref={ref}
      className="absolute inset-0 h-full w-full"
      style={{ pointerEvents: active ? 'auto' : 'none', cursor: active ? 'crosshair' : undefined }}
      onPointerDown={(e) => {
        if (!active || e.button !== 0) return
        ;(e.target as Element).setPointerCapture(e.pointerId)
        const p = rel(e)
        setDraft({ kind, color, points: [p, p] })
      }}
      onPointerMove={(e) => {
        if (!draft) return
        const p = rel(e)
        setDraft({ ...draft, points: draft.kind === 'free' ? [...draft.points, p] : [draft.points[0], p] })
      }}
      onPointerUp={() => {
        if (!draft) return
        const [a, b] = [draft.points[0], draft.points[draft.points.length - 1]]
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.005 || draft.points.length > 3) setMarkups([...markups, draft])
        setDraft(null)
      }}
    >
      {markups.map((m, i) => (
        <MarkupShape key={i} m={m} w={w} h={h} />
      ))}
      {draft && <MarkupShape m={draft} w={w} h={h} />}
    </svg>
  )
}
