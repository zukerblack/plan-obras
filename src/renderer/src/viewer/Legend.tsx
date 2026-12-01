import { useState } from 'react'
import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { refsToMap, statusOf, useViewer } from './store'
import { getValue } from '@/model/query'

const pending: Record<string, string> = {}
let timer: ReturnType<typeof setTimeout> | null = null

export function Legend() {
  const legend = useViewer((s) => s.legend)
  const colorMode = useViewer((s) => s.colorMode)
  const sim = useViewer((s) => s.sim)
  const [open, setOpen] = useState(true)
  const [query, setQuery] = useState('')
  if (!legend) return null
  const canClose = colorMode.kind !== 'none' && !sim.active
  const editable = colorMode.kind === 'param' && !sim.active

  const selectValue = (label: string) => {
    const st = useViewer.getState()
    if (colorMode.kind !== 'param') return
    const refs = st.refs.filter((r) => {
      const v = getValue(r, colorMode.field, statusOf)
      return (typeof v === 'boolean' ? (v ? 'Verdadeiro' : 'Falso') : String(v)) === label
    })
    st.select(refsToMap(refs))
  }

  /** troca a cor de um valor (fica guardada no modo de cor e vai junto ao salvar o filtro de cor) */
  const setColor = (label: string, color: string) => {
    // o seletor dispara a cada movimento: agrupa e aplica no máximo a cada 120 ms (recolorir é caro)
    pending[label] = color
    if (timer) return
    timer = setTimeout(() => {
      timer = null
      const st = useViewer.getState()
      if (st.colorMode.kind !== 'param') return
      st.setColorMode({ ...st.colorMode, colors: { ...st.colorMode.colors, ...pending } })
      for (const k of Object.keys(pending)) delete pending[k]
    }, 120)
  }

  const q = query.trim().toLowerCase()
  const items = q ? legend.items.filter((it) => it.label.toLowerCase().includes(q)) : legend.items

  return (
    <div className="absolute bottom-14 left-12 z-[2] max-h-[50%] w-64 overflow-hidden rounded-sm border border-border bg-surface/95 text-[12px] shadow-lg backdrop-blur" data-testid="legend">
      <div className="flex h-7 items-center gap-1 border-b border-border px-2">
        <b className="truncate" title={legend.title}>
          {legend.title}
        </b>
        <span className="text-subtle">({legend.items.length})</span>
        <button type="button" className="ml-auto text-muted hover:text-text" onClick={() => setOpen(!open)} title={open ? 'Recolher' : 'Expandir'}>
          {open ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
        </button>
        {canClose && (
          <button type="button" className="text-muted hover:text-text" onClick={() => useViewer.getState().setColorMode({ kind: 'none' })} title="Tirar cores">
            <X size={14} />
          </button>
        )}
      </div>
      {open && (
        <>
          {legend.items.length > 12 && (
            <div className="border-b border-border p-1">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar valor"
                className="h-6 w-full rounded-sm border border-border bg-surface px-1.5 text-[12px] text-text outline-none focus:border-accent"
              />
            </div>
          )}
          <div className="max-h-64 overflow-auto py-1">
            {items.map((it) => (
              <div key={it.label} className="flex h-6 w-full items-center gap-2 px-2 hover:bg-accent-soft">
                {editable ? (
                  <label className="relative h-3.5 w-3.5 shrink-0 cursor-pointer rounded-[2px] border border-black/20" style={{ background: it.color }} title="Trocar a cor">
                    <input
                      type="color"
                      aria-label={`Cor de ${it.label}`}
                      value={it.color.startsWith('#') ? it.color : '#888888'}
                      onChange={(e) => setColor(it.label, e.target.value)}
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    />
                  </label>
                ) : (
                  <span className="h-3 w-3 shrink-0 rounded-[2px] border border-black/10" style={{ background: it.color }} />
                )}
                <button
                  type="button"
                  onClick={() => selectValue(it.label)}
                  className="min-w-0 flex-1 truncate text-left"
                  title={colorMode.kind === 'param' ? 'Clique para selecionar estes elementos' : undefined}
                >
                  {it.label}
                </button>
                <span className="text-subtle">{it.count.toLocaleString('pt-BR')}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
