import { useState } from 'react'
import { Gauge } from 'lucide-react'
import { useViewer } from '../store'
import { useSettings } from '@/store/settings'
import { Button } from '@/components/ui'

export function SettingsPanel() {
  const engine = useViewer((s) => s.engine)
  const { settings, update } = useSettings()
  const [fps, setFps] = useState<number | null>(null)
  const [measuring, setMeasuring] = useState(false)
  if (!settings) return null

  return (
    <div className="flex flex-col gap-4 px-2 pb-4 text-[12px]">
      <label className="flex flex-col gap-1">
        <span className="font-semibold">Qualidade de imagem</span>
        <select
          value={settings.quality}
          onChange={(e) => {
            const quality = e.target.value as 'alta' | 'media' | 'baixa'
            void update({ quality })
            engine?.setQuality(quality, settings.showEdges)
          }}
          className="h-7 rounded-sm border border-border bg-surface px-1 text-text"
        >
          <option value="alta">Alta (nitidez máxima)</option>
          <option value="media">Média</option>
          <option value="baixa">Baixa (máquinas mais fracas)</option>
        </select>
        <span className="text-[11px] text-muted">Durante o movimento a resolução cai automaticamente e volta ao parar, para manter a fluidez.</span>
      </label>

      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={settings.showEdges}
          onChange={(e) => {
            void update({ showEdges: e.target.checked })
            engine?.setQuality(settings.quality, e.target.checked)
          }}
          className="accent-[var(--accent)]"
        />
        <span>
          Contornos (linhas nas arestas) <span className="text-muted">— desligado deixa a imagem lisa, igual à do movimento</span>
        </span>
      </label>

      <label className="flex flex-col gap-1">
        <span className="font-semibold">Velocidade de navegação: {settings.navSpeed.toFixed(1)}×</span>
        <input
          type="range"
          min={0.3}
          max={3}
          step={0.1}
          value={settings.navSpeed}
          onChange={(e) => {
            const navSpeed = Number(e.target.value)
            void update({ navSpeed })
            engine?.setNavSpeed(navSpeed)
          }}
          className="accent-[var(--accent)]"
        />
      </label>

      <section>
        <h3 className="mb-1 font-semibold">Desempenho</h3>
        <Button
          icon={Gauge}
          disabled={!engine || measuring}
          onClick={async () => {
            if (!engine) return
            setMeasuring(true)
            setFps(await engine.measureFps(2000))
            setMeasuring(false)
          }}
        >
          {measuring ? 'Medindo…' : 'Medir FPS (2 s)'}
        </Button>
        {fps !== null && <p className="mt-1">≈ {Math.round(fps)} quadros por segundo renderizando continuamente.</p>}
      </section>

      <section className="text-[11px] text-muted">
        <h3 className="mb-1 text-[12px] font-semibold text-text">Atalhos</h3>
        <ul className="list-disc pl-4 leading-5">
          <li>Botão esquerdo: girar em torno do ponto clicado · meio/direito: mover · roda: zoom no cursor</li>
          <li>Clique: selecionar · Ctrl+clique: somar/tirar · duplo clique: enquadrar elemento</li>
          <li>F enquadrar · H ocultar · I isolar · Shift+S mostrar tudo · Esc limpar</li>
          <li>Ctrl+Z / Ctrl+Y desfazer e refazer visibilidade</li>
          <li>Modo caminhar: W A S D (Shift corre), Q/E desce/sobe</li>
        </ul>
      </section>
    </div>
  )
}
