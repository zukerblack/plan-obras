import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { EyeOff, Focus, Info, Maximize2, ScanEye, Scissors, SquareCheck, Tag, Link2, CircleCheck, Group } from 'lucide-react'
import { ViewerEngine, mapSize, isTyping, type ModelIdMap } from './engine'
import { expandToAssemblies, mapToGids, useViewer } from './store'
import { MarkupLayer } from './MarkupLayer'
import { FloatingMenu, dotIcon, useMenu, type MenuItem } from '@/components/ui'
import { useProjects } from '@/store/projects'
import { useWork } from '@/store/work'
import { fileStatuses, unionStatuses } from '@/model/statuses'
import { todayIso } from '@/model/schedule'
import { useSettings } from '@/store/settings'

/**
 * Área 3D. Converte eventos do mouse em ações conforme a ferramenta ativa:
 * selecionar (clique, Ctrl = somar), janela (arrastar), corte (duplo clique numa face),
 * medições, texto e marcações.
 */
export function Viewport({
  onReady,
  onContext
}: {
  onReady: (engine: ViewerEngine) => void
  onContext: (action: string) => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const glRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<ViewerEngine | null>(null)
  const tool = useViewer((s) => s.tool)
  const [rect, setRect] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [textAt, setTextAt] = useState<{ x: number; y: number; point: THREE.Vector3 } | null>(null)
  const [textValue, setTextValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const menu = useMenu()
  const [menuItems, setMenuItems] = useState<(MenuItem | 'sep')[]>([])
  /** max = maior afastamento durante o arraste (arrastar e voltar ao ponto inicial NÃO é clique) */
  const down = useRef<{ x: number; y: number; t: number; button: number; max: number } | null>(null)
  /** o menu de contexto chega DEPOIS de soltar o botão: lembra se o botão direito foi arrastado (mover) */
  const rightDragged = useRef(false)
  const pendingCtx = useRef<{ clientX: number; clientY: number } | null>(null)

  useEffect(() => {
    const host = hostRef.current!
    const engine = new ViewerEngine()
    engineRef.current = engine
    const s = useSettings.getState().settings
    let cancelled = false
    engine
      .init(glRef.current!, { quality: s?.quality ?? 'alta', edges: s?.showEdges ?? false })
      .then(() => {
        if (cancelled) return
        engine.setNavSpeed(s?.navSpeed ?? 1)
        engine.onClipChange = () => useViewer.getState().bumpPlanes()
        engine.onMeasuresChange = () => useViewer.getState().bumpMeasures()
        useViewer.getState().setEngine(engine)
        onReady(engine)
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
    const ro = new ResizeObserver(() => engine.resize())
    ro.observe(host)
    return () => {
      cancelled = true
      ro.disconnect()
      useViewer.getState().setEngine(null)
      engine.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Ferramenta ativa -> motor
  useEffect(() => {
    const e = engineRef.current
    if (!e?.world) return
    e.setClipTool(tool === 'section')
    e.setMeasureTool(tool === 'measure-length' ? 'length' : tool === 'measure-area' ? 'area' : tool === 'measure-angle' ? 'angle' : null)
    e.world.camera.controls.enabled = !tool.startsWith('markup')
  }, [tool])

  // Atalhos de teclado
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (isTyping(ev)) return
      const st = useViewer.getState()
      const k = ev.key.toLowerCase()
      if (ev.ctrlKey && k === 'z') return (ev.preventDefault(), st.undoStep())
      if (ev.ctrlKey && (k === 'y' || (ev.shiftKey && k === 'z'))) return (ev.preventDefault(), st.redoStep())
      if (ev.ctrlKey || ev.altKey) return
      if (st.navMode === 'walk' && 'wasdqe'.includes(k)) return
      if (k === 'escape') {
        if (st.tool.startsWith('measure')) engineRef.current?.measureCancel()
        st.clearSelection()
        st.setTool('select')
      } else if (k === 'enter' && st.tool.startsWith('measure')) engineRef.current?.measureEnd()
      else if (k === 'f') onContext(st.selection.size ? 'fit-selection' : 'fit')
      else if (k === 'h') st.hide(st.selection)
      else if (k === 'i') st.isolate(st.selection)
      else if (k === 's' && ev.shiftKey) st.showAll()
      else if (k === 'delete' && st.tool.startsWith('measure')) engineRef.current?.clearMeasures()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onContext])

  const local = (e: { clientX: number; clientY: number }) => {
    const r = hostRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const onPointerDown = (e: React.PointerEvent) => {
    const start = { x: e.clientX, y: e.clientY, t: performance.now(), button: e.button, max: 0 }
    down.current = start
    // acompanha o arraste pela janela toda (o mouse pode sair da área 3D e voltar)
    const track = (ev: PointerEvent) => {
      start.max = Math.max(start.max, Math.hypot(ev.clientX - start.x, ev.clientY - start.y))
    }
    const stop = () => {
      window.removeEventListener('pointermove', track)
      window.removeEventListener('pointerup', stop, true)
    }
    window.addEventListener('pointermove', track)
    window.addEventListener('pointerup', stop, true)
    if (tool === 'window' && e.button === 0) {
      const p = local(e)
      setRect({ x0: p.x, y0: p.y, x1: p.x, y1: p.y })
      engineRef.current!.world.camera.controls.enabled = false
      ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    }
  }

  // régua: encaixe e linha ao vivo seguindo o mouse
  const rulerPos = useRef<{ x: number; y: number; shift: boolean } | null>(null)
  const rulerBusy = useRef(false)
  const rulerHover = (x: number, y: number, shift: boolean) => {
    rulerPos.current = { x, y, shift }
    if (rulerBusy.current) return
    // uma busca por vez; ao terminar, refaz se o mouse andou nesse meio tempo
    rulerBusy.current = true
    const run = async () => {
      let p = rulerPos.current
      while (p) {
        await engineRef.current?.rulerMove(p.x, p.y, p.shift)
        const next = rulerPos.current
        if (next === p) break
        p = next
      }
      rulerBusy.current = false
    }
    void run()
  }
  useEffect(() => {
    if (tool !== 'measure-length') return
    const onKey = (e: KeyboardEvent) => {
      const p = rulerPos.current
      if (e.key === 'Shift' && p) rulerHover(p.x, p.y, e.type === 'keydown')
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
    }
  }, [tool]) // eslint-disable-line react-hooks/exhaustive-deps

  const onPointerMove = (e: React.PointerEvent) => {
    if (tool === 'measure-length' && e.buttons === 0) rulerHover(e.clientX, e.clientY, e.shiftKey)
    if (rect) {
      const p = local(e)
      setRect({ ...rect, x1: p.x, y1: p.y })
    }
  }

  const onPointerUp = async (e: React.PointerEvent) => {
    const engine = engineRef.current
    const d = down.current
    down.current = null
    if (d && d.button === 2) {
      const dragged = Math.max(d.max, Math.hypot(e.clientX - d.x, e.clientY - d.y)) > 4
      rightDragged.current = dragged
      const pend = pendingCtx.current
      pendingCtx.current = null
      if (pend) {
        rightDragged.current = false
        if (!dragged) void showContextMenu(pend)
        return
      }
    }
    if (!engine || !d) return
    const st = useViewer.getState()
    if (rect) {
      setRect(null)
      engine.world.camera.controls.enabled = true
      const host = hostRef.current!.getBoundingClientRect()
      const a = { x: host.left + rect.x0, y: host.top + rect.y0 }
      const b = { x: host.left + rect.x1, y: host.top + rect.y1 }
      if (Math.abs(rect.x1 - rect.x0) < 4 && Math.abs(rect.y1 - rect.y0) < 4) return
      // arrastar para a direita = só o que está inteiro dentro; para a esquerda = o que encosta (como no CAD)
      const map = await engine.rectSelect(a, b, rect.x1 > rect.x0)
      st.select(st.assemblyMode ? expandToAssemblies(map) : map, e.ctrlKey || e.shiftKey ? 'add' : 'replace')
      return
    }
    const moved = Math.max(d.max, Math.hypot(e.clientX - d.x, e.clientY - d.y)) > 4
    if (moved || e.button !== 0) return
    if (tool.startsWith('measure')) return void engine.measureClick(e.clientX, e.clientY, e.shiftKey)
    if (tool === 'section' || tool.startsWith('markup')) return
    if (tool === 'text') {
      const hit = await engine.pick(e.clientX, e.clientY)
      if (hit) {
        const p = local(e)
        setTextValue('')
        setTextAt({ x: p.x, y: p.y, point: hit.point })
      }
      return
    }
    const hit = await engine.pick(e.clientX, e.clientY)
    if (!hit) {
      if (!e.ctrlKey) st.clearSelection()
      return
    }
    const one: ModelIdMap = new Map([[hit.modelId, new Set([hit.localId])]])
    if (st.assemblyMode) {
      // conjunto inteiro; Ctrl tira o conjunto se a peça clicada já estava selecionada
      const group = expandToAssemblies(one)
      const wasSelected = !!st.selection.get(hit.modelId)?.has(hit.localId)
      st.select(group, e.ctrlKey ? (wasSelected ? 'remove' : 'add') : e.shiftKey ? 'add' : 'replace')
      return
    }
    st.select(one, e.ctrlKey ? 'toggle' : e.shiftKey ? 'add' : 'replace')
  }

  const onDoubleClick = async (e: React.MouseEvent) => {
    const engine = engineRef.current
    if (!engine) return
    if (tool === 'section') return engine.createPlaneAtCursor()
    if (tool.startsWith('measure')) return engine.measureEnd()
    if (tool === 'select') {
      const hit = await engine.pick(e.clientX, e.clientY)
      if (hit) await engine.fit(new Map([[hit.modelId, new Set([hit.localId])]]))
    }
  }

  /** Submenu com os status dos IFCs da seleção (padrão + criados). Marca com a data de hoje. */
  const openStatusMenu = (x: number, y: number) => {
    const st = useViewer.getState()
    const files = useProjects.getState().files
    const lists = [...st.selection.keys()].map((modelId) => {
      const m = st.models.get(modelId)
      return fileStatuses(files.find((f) => f.id === m?.fileId))
    })
    const defs = unionStatuses(lists.length ? lists : [fileStatuses(undefined)])
    const n = mapSize(st.selection)
    setMenuItems([
      ...defs.map((d) => ({
        label: d.label,
        icon: dotIcon(d.color),
        onClick: async () => {
          const gids = mapToGids(useViewer.getState().selection)
          await useWork.getState().setStatus(gids, d.key, d.key === 'nao-iniciado' ? undefined : todayIso())
          const pid = useViewer.getState().projectId
          if (pid) void window.api.activity.add(pid, `${gids.length} elemento(s) marcados como "${d.label}"`)
          useViewer.getState().refresh()
        }
      })),
      'sep' as const,
      { label: `Com data/observação… (${n.toLocaleString('pt-BR')} elem.)`, icon: CircleCheck, onClick: () => onContext('status') }
    ])
    // reabre no mesmo ponto como submenu
    setTimeout(() => menu.openAt(x, y), 0)
  }

  /**
   * O navegador manda o "menu de contexto" no APERTAR (alguns sistemas) ou no SOLTAR (Windows) do botão
   * direito. Como arrastar com o direito move a vista, o menu só abre ao soltar e se não houve arraste.
   */
  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    const d = down.current
    if (d && d.button === 2) {
      // botão ainda apertado: decide no soltar
      pendingCtx.current = { clientX: e.clientX, clientY: e.clientY }
      return
    }
    if (rightDragged.current) {
      rightDragged.current = false
      return
    }
    void showContextMenu({ clientX: e.clientX, clientY: e.clientY })
  }

  const showContextMenu = async (e: { clientX: number; clientY: number }) => {
    const engine = engineRef.current
    if (!engine) return
    if (tool.startsWith('measure')) return engine.measureEnd()
    const st = useViewer.getState()
    const hit = await engine.pick(e.clientX, e.clientY)
    if (hit && !st.selection.get(hit.modelId)?.has(hit.localId)) {
      const one: ModelIdMap = new Map([[hit.modelId, new Set([hit.localId])]])
      st.select(st.assemblyMode ? expandToAssemblies(one) : one)
    }
    const has = mapSize(useViewer.getState().selection) > 0
    setMenuItems([
      { label: 'Isolar', icon: ScanEye, disabled: !has, onClick: () => onContext('isolate') },
      { label: 'Ocultar', icon: EyeOff, disabled: !has, onClick: () => onContext('hide') },
      { label: 'Transparência nos demais', icon: Focus, disabled: !has, onClick: () => onContext('ghost-others') },
      { label: 'Enquadrar', icon: Maximize2, onClick: () => onContext(has ? 'fit-selection' : 'fit') },
      'sep',
      { label: 'Selecionar mesma categoria', icon: SquareCheck, disabled: !has, onClick: () => onContext('select-same-category') },
      { label: 'Selecionar mesmo tipo', icon: SquareCheck, disabled: !has, onClick: () => onContext('select-same-type') },
      { label: 'Selecionar conjunto inteiro', icon: Group, disabled: !has, onClick: () => onContext('select-assembly') },
      { label: 'Propriedades', icon: Info, disabled: !has, onClick: () => onContext('properties') },
      'sep',
      { label: 'Marcar com status  ▸', icon: CircleCheck, disabled: !has, onClick: () => openStatusMenu(e.clientX, e.clientY) },
      { label: 'Adicionar ao cronograma 4D…', icon: Link2, disabled: !has, onClick: () => onContext('add-to-schedule') },
      { label: 'Corte na face clicada', icon: Scissors, disabled: !hit, onClick: () => hit && onContext(`plane:${hit.point.toArray().join(',')}:${(hit.normal ?? new THREE.Vector3(0, 1, 0)).toArray().join(',')}`) },
      { label: 'Adicionar texto aqui', icon: Tag, disabled: !hit, onClick: () => {
        if (!hit) return
        const p = local(e)
        setTextValue('')
        setTextAt({ x: p.x, y: p.y, point: hit.point })
      } }
    ])
    menu.openAt(e.clientX, e.clientY)
  }

  const cursor = tool === 'window' ? 'crosshair' : tool.startsWith('measure') || tool === 'section' || tool === 'text' ? 'crosshair' : 'default'

  return (
    <div className="absolute inset-0">
      <div
        ref={hostRef}
        className="absolute inset-0 [&_canvas]:outline-none"
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
      >
        {/* Área própria da biblioteca 3D: ela troca o posicionamento do container para "relative",
            o que impediria a área de encolher. Este filho ocupa sempre 100% do espaço e corta o excesso. */}
        <div ref={glRef} className="relative h-full w-full overflow-hidden" />
      </div>
      <MarkupLayer />
      {rect && (
        <div
          className="pointer-events-none absolute border"
          style={{
            left: Math.min(rect.x0, rect.x1),
            top: Math.min(rect.y0, rect.y1),
            width: Math.abs(rect.x1 - rect.x0),
            height: Math.abs(rect.y1 - rect.y0),
            borderColor: 'var(--accent)',
            borderStyle: rect.x1 > rect.x0 ? 'solid' : 'dashed',
            background: rect.x1 > rect.x0 ? 'rgb(31 139 255 / 0.12)' : 'rgb(63 174 74 / 0.12)'
          }}
        />
      )}
      {textAt && (
        <form
          className="absolute z-10 flex gap-1 rounded-sm border border-border bg-surface p-1 shadow-lg"
          style={{ left: textAt.x, top: textAt.y }}
          onSubmit={(ev) => {
            ev.preventDefault()
            if (textValue.trim()) engineRef.current?.addAnnotation(textAt.point, textValue.trim(), useViewer.getState().markupColor)
            setTextAt(null)
          }}
        >
          <input
            autoFocus
            value={textValue}
            onChange={(ev) => setTextValue(ev.target.value)}
            onKeyDown={(ev) => ev.key === 'Escape' && setTextAt(null)}
            placeholder="Texto da anotação"
            className="h-7 w-56 rounded-sm border border-border bg-surface px-2 text-[13px] text-text outline-none focus:border-accent"
          />
          <button type="submit" className="h-7 rounded-sm bg-accent px-2 text-[12px] text-accent-contrast">
            OK
          </button>
        </form>
      )}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center p-8 text-center text-danger">
          Não foi possível iniciar o 3D: {error}
        </div>
      )}
      <FloatingMenu at={menu.at} items={menuItems} onClose={menu.close} />
    </div>
  )
}
