import { Ruler, Square, Triangle, Trash, PenLine, ArrowUpRight, Cloud, Type, X } from 'lucide-react'
import { fmtM } from '../ruler'
import { useViewer, type Tool } from '../store'
import { Button, IconButton } from '@/components/ui'

const COLORS = ['#e23b2e', '#f2a900', '#3fae4a', '#2f6fd6', '#8e44ad', '#1e2228', '#ffffff']

export function MeasuresPanel() {
  const engine = useViewer((s) => s.engine)
  const tool = useViewer((s) => s.tool)
  useViewer((s) => s.measuresVersion)
  const markups = useViewer((s) => s.markups)
  const color = useViewer((s) => s.markupColor)
  const { setTool, setMarkups, setMarkupColor } = useViewer()
  const values = (engine?.measureValues() ?? []).filter((v) => v.kind !== 'length')
  const rulers = engine?.rulerList() ?? []
  const annotations = engine?.annotationsList() ?? []

  const toolBtn = (t: Tool, label: string, icon: typeof Ruler) => (
    <Button variant={tool === t ? 'primary' : 'default'} icon={icon} onClick={() => setTool(tool === t ? 'select' : t)}>
      {label}
    </Button>
  )
  const unit = { length: 'm', area: 'm²', angle: '°' } as const
  const kindLabel = { length: 'Distância', area: 'Área', angle: 'Ângulo' } as const

  return (
    <div className="flex flex-col gap-4 px-2 pb-4 text-[12px]">
      <section>
        <h3 className="mb-1.5 font-semibold">Medição</h3>
        <div className="grid grid-cols-3 gap-1">
          {toolBtn('measure-length', 'Distância', Ruler)}
          {toolBtn('measure-area', 'Área', Square)}
          {toolBtn('measure-angle', 'Ângulo', Triangle)}
        </div>
        <p className="mt-1.5 text-[11px] text-muted">
          Distância: clique no 1º e no 2º ponto. Encaixa em vértice (■), ponto médio (▲), aresta (⊘) ou face (●). Perto de um eixo a linha fica reta sozinha (cor do eixo: X vermelho, Y verde,
          Z azul); segure <b>Shift</b> para travar no eixo mais próximo. Área e ângulo: Enter, duplo clique ou botão direito para terminar. Esc cancela.
        </p>
        <div className="mt-2 flex flex-col" data-testid="ruler-list">
          {rulers.map((m, i) => (
            <div key={m.id} className="flex flex-col border-b border-border px-1 py-1">
              <div className="flex items-center justify-between">
                <span className="text-muted">
                  Distância {i + 1}
                  {m.axis && <span className="ml-1 rounded-sm bg-surface-2 px-1 text-[10px]">reta em {m.axis.toUpperCase()}</span>}
                </span>
                <span className="flex items-center gap-1">
                  <b>{fmtM(m.total)}</b>
                  <IconButton icon={X} label="Apagar medição" size={12} onClick={() => engine?.ruler.remove(m.id)} />
                </span>
              </div>
              {!m.axis && (
                <div className="flex gap-2 text-[11px]">
                  <span style={{ color: '#e0342b' }}>ΔX {fmtM(Math.abs(m.dx))}</span>
                  <span style={{ color: '#2e9e3e' }}>ΔY {fmtM(Math.abs(m.dy))}</span>
                  <span style={{ color: '#2f6fd6' }}>ΔZ {fmtM(Math.abs(m.dz))}</span>
                </div>
              )}
            </div>
          ))}
          {values.map((v, i) => (
            <div key={i} className="flex h-7 items-center justify-between border-b border-border px-1">
              <span className="text-muted">
                {kindLabel[v.kind]} {i + 1}
              </span>
              <span>
                {v.value} {unit[v.kind]}
              </span>
            </div>
          ))}
          {values.length === 0 && rulers.length === 0 && <span className="text-muted">Nenhuma medição.</span>}
        </div>
        {values.length + rulers.length > 0 && (
          <Button icon={Trash} className="mt-2" onClick={() => engine?.clearMeasures()}>
            Limpar medições
          </Button>
        )}
      </section>

      <section>
        <h3 className="mb-1.5 font-semibold">Marcações</h3>
        <div className="grid grid-cols-2 gap-1">
          {toolBtn('markup-free', 'Linha livre', PenLine)}
          {toolBtn('markup-arrow', 'Seta', ArrowUpRight)}
          {toolBtn('markup-cloud', 'Nuvem de revisão', Cloud)}
          {toolBtn('text', 'Texto no modelo', Type)}
        </div>
        <div className="mt-2 flex items-center gap-1.5">
          <span className="text-muted">Cor</span>
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              title={c}
              onClick={() => setMarkupColor(c)}
              className="h-5 w-5 rounded-sm border"
              style={{ background: c, borderColor: color === c ? 'var(--accent)' : 'var(--border-strong)', outline: color === c ? '2px solid var(--accent)' : undefined }}
            />
          ))}
        </div>
        <p className="mt-1.5 text-[11px] text-muted">Marcações ficam na tela e são salvas junto com a vista. Durante o desenho a câmera fica parada.</p>
        <div className="mt-2 flex gap-1">
          <Button icon={Trash} disabled={!markups.length} onClick={() => setMarkups([])}>
            Limpar marcações ({markups.length})
          </Button>
          <Button icon={Trash} disabled={!annotations.length} onClick={() => engine?.clearAnnotations()}>
            Limpar textos ({annotations.length})
          </Button>
        </div>
      </section>
    </div>
  )
}
