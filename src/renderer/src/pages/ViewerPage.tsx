import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import * as THREE from 'three'
import { PanelBottomOpen, PanelRightClose, X } from 'lucide-react'
import { TitleBar } from '@/components/TitleBar'
import { IconButton } from '@/components/ui'
import { ViewerToolbar } from '@/components/viewer/ViewerToolbar'
import { AxesGizmo, LeftVisualBar, NavModes, NavWheel } from '@/components/viewer/ViewportOverlays'
import { IconStrip, panels, type PanelId } from '@/components/viewer/SidePanels'
import { Viewport } from '@/viewer/Viewport'
import { ViewsBar } from '@/viewer/ViewsBar'
import { Legend } from '@/viewer/Legend'
import { ModelsPanel } from '@/viewer/panels/ModelsPanel'
import { TreePanel } from '@/viewer/panels/TreePanel'
import { PropertiesPanel } from '@/viewer/panels/PropertiesPanel'
import { FiltersPanel } from '@/viewer/panels/FiltersPanel'
import { SectionsPanel, clearSectionBoxState } from '@/viewer/panels/SectionsPanel'
import { BuiltPanel } from '@/viewer/panels/BuiltPanel'
import { SchedulePanel } from '@/viewer/panels/SchedulePanel'
import { MeasuresPanel } from '@/viewer/panels/MeasuresPanel'
import { SettingsPanel } from '@/viewer/panels/SettingsPanel'
import { expandToAssemblies, identityOf, gidsToMap, mapToGids, mapToRefs, refsToMap, useViewer } from '@/viewer/store'
import { AssemblyDialog } from '@/components/viewer/AssemblyDialog'
import { AddToScheduleDialog } from '@/components/viewer/AddToScheduleDialog'
import { GanttDock } from '@/viewer/GanttDock'
import { useScheduleUi } from '@/store/scheduleUi'
import { loadFile, unloadFile } from '@/viewer/loader'
import { mapSize, type ViewerEngine } from '@/viewer/engine'
import { fileVersion, useProjects } from '@/store/projects'
import { useWork } from '@/store/work'
import { useSettings } from '@/store/settings'
import { useResize } from '@/lib/useResize'
import { uid } from '@/lib/format'
import type { IfcFile, SavedView, ViewState } from '@shared/types'

export function ViewerPage() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const projects = useProjects((s) => s.projects)
  const files = useProjects((s) => s.files)
  const fedmodels = useProjects((s) => s.fedmodels)
  const views = useProjects((s) => s.views)
  const allFilters = useProjects((s) => s.filters)
  const colorFilters = useMemo(() => allFilters.filter((x) => x.projectId === id && x.kind === 'color').map((x) => ({ id: x.id, name: x.name })), [allFilters, id])
  const { markVisited, saveView, updateFile } = useProjects()
  const project = projects.find((p) => p.id === id)
  const settings = useSettings((s) => s.settings)
  const v = useViewer()
  const workVersion = useWork((s) => s.version)
  const [panel, setPanel] = useState<PanelId | null>('models')
  // painel de Vistas: fechado por padrão (mais tela para o modelo); lembra a escolha
  const [bottomOpen, setBottomOpenRaw] = useState(() => {
    try {
      return localStorage.getItem('viewer-bottom-open') === '1'
    } catch {
      return false
    }
  })
  const setBottomOpen = (open: boolean) => {
    setBottomOpenRaw(open)
    try {
      localStorage.setItem('viewer-bottom-open', open ? '1' : '0')
    } catch {
      /* sem armazenamento: só não lembra */
    }
  }
  const [zoom, setZoom] = useState(50)
  const [assemblyDlg, setAssemblyDlg] = useState(false)
  const side = useResize('viewer-side', 400, 300, 720, 'x')
  const bottom = useResize('viewer-bottom', 170, 110, 420, 'y')
  const ganttSize = useResize('viewer-gantt', 320, 140, 800, 'y')
  const ganttOpen = useScheduleUi((s) => s.ganttOpen)
  const engineRef = useRef<ViewerEngine | null>(null)
  const pendingView = useRef<SavedView | null>(null)
  const firstFit = useRef(true)

  // Quais arquivos abrir: ?arquivos=, ?modelo= (federado), ?vista=, ou todos os prontos do projeto.
  const initial = useMemo(() => {
    const projectFiles = files.filter((f) => f.projectId === id)
    const viewId = params.get('vista')
    const view = viewId ? views.find((x) => x.id === viewId) : undefined
    if (view) return { items: view.state.files.map((f) => ({ fileId: f.fileId, version: f.version as number | null })), view }
    const fedId = params.get('modelo')
    const fed = fedId ? fedmodels.find((m) => m.id === fedId) : undefined
    if (fed) return { items: fed.items, view: undefined }
    const ids = params.get('arquivos')?.split(',').filter(Boolean)
    const pinned = Number(params.get('versao')) || null
    const list = ids ? projectFiles.filter((f) => ids.includes(f.id)) : projectFiles.filter((f) => f.versions.some((x) => x.status === 'ready'))
    return { items: list.map((f) => ({ fileId: f.id, version: list.length === 1 ? pinned : (null as number | null) })), view: undefined }
    // só na abertura
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const [wanted, setWanted] = useState(initial.items)

  useEffect(() => {
    v.reset(id)
    clearSectionBoxState()
    markVisited(id)
    void useWork.getState().load(id)
    pendingView.current = initial.view ?? null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  // Status/vínculos mudaram -> recolore (status, 4D)
  useEffect(() => {
    v.refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workVersion])

  // cor/nome de status editados num IFC -> recolore quando o modo é "por status"
  useEffect(() => {
    if (useViewer.getState().colorMode.kind === 'status') v.refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files])

  const colorIndex = (fileId: string) => Math.max(0, files.filter((f) => f.projectId === id).findIndex((f) => f.id === fileId))

  // Carrega o que foi pedido assim que o arquivo estiver convertido.
  useEffect(() => {
    if (!v.engine) return
    let cancelled = false
    void (async () => {
      for (const item of wanted) {
        if (cancelled) return
        const file = files.find((f) => f.id === item.fileId)
        if (!file) continue
        const ver = fileVersion(file, item.version)
        const already = [...useViewer.getState().models.values()].some((m) => m.fileId === file.id && m.version === ver.version)
        const isLoading = useViewer.getState().loading.some((l) => l.fileId === file.id && !l.error && l.stage !== 'Aguardando conversão')
        if (already || isLoading) continue
        if (ver.status !== 'ready') {
          v.setLoading((prev) => [
            ...prev.filter((x) => x.fileId !== file.id),
            {
              fileId: file.id,
              name: file.name,
              stage: ver.status === 'error' ? 'Erro' : 'Aguardando conversão',
              progress: ver.progress,
              error: ver.status === 'error' ? (ver.error ?? 'Falha na conversão') : undefined
            }
          ])
          continue
        }
        await loadFile(file, ver.version, colorIndex(file.id))
        if (cancelled) return
        if (firstFit.current && useViewer.getState().models.size === 1 && !pendingView.current) {
          firstFit.current = false
          await engineRef.current?.setStdView('iso')
        }
      }
      if (pendingView.current && wanted.every((w) => [...useViewer.getState().models.values()].some((m) => m.fileId === w.fileId))) {
        const pv = pendingView.current
        pendingView.current = null
        await applyView(pv)
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.engine, wanted, files])

  const onReady = useCallback((engine: ViewerEngine) => {
    engineRef.current = engine
    engine.onCameraChange = () => setZoom(engine.zoomLevel())
  }, [])

  if (!project) return <Navigate to="/" replace />

  const loadedIds = [...v.models.values()].map((m) => m.fileId)

  // ---------- vistas ----------

  function captureState(): ViewState {
    const e = engineRef.current!
    const st = useViewer.getState()
    return {
      camera: e.getCamera(),
      files: [...st.models.values()].map((m) => ({ fileId: m.fileId, version: m.version })),
      hiddenFiles: [...st.hiddenFiles],
      hiddenGids: mapToGids(st.hidden),
      planes: e.planes().map((p) => ({ normal: p.normal.toArray() as [number, number, number], point: p.point.toArray() as [number, number, number] })),
      colorBy: st.colorMode,
      ghost: st.ghost,
      markups: st.markups
    }
  }

  async function applyView(view: SavedView) {
    const e = engineRef.current
    if (!e) return
    const s = view.state
    const missing = s.files.filter((f) => !loadedIds.includes(f.fileId) && files.some((x) => x.id === f.fileId))
    if (missing.length) {
      pendingView.current = view
      setWanted((w) => [...w, ...missing.map((m) => ({ fileId: m.fileId, version: m.version as number | null }))])
      return
    }
    const st = useViewer.getState()
    st.setHiddenFiles(s.hiddenFiles)
    st.setHiddenGids(s.hiddenGids)
    st.setColorMode(s.colorBy ?? { kind: 'none' })
    st.setGhost(s.ghost ?? 0)
    st.setMarkups(s.markups ?? [])
    clearSectionBoxState()
    e.clearPlanes()
    for (const p of s.planes) e.addPlane(new THREE.Vector3(...p.normal), new THREE.Vector3(...p.point), false)
    useViewer.setState({ projection: s.camera.projection })
    await e.setCamera(s.camera)
  }

  function saveCurrentView(name: string) {
    const e = engineRef.current
    if (!e) return
    saveView({ id: uid(), projectId: id, name, createdAt: new Date().toISOString(), state: captureState(), thumb: e.snapshot() })
    void window.api.activity.add(id, `Vista "${name}" salva`)
  }

  // ---------- ações da toolbar / menu de contexto ----------

  const onAction = async (action: string) => {
    const e = engineRef.current
    const st = useViewer.getState()
    if (!e) return
    const sel = st.selection
    if (action === 'hide') st.hide(sel)
    else if (action === 'isolate') st.isolate(sel)
    else if (action === 'show-all') st.showAll()
    else if (action === 'ghost-others') st.setGhost(st.ghost > 0 ? st.ghost : 85)
    else if (action === 'fit') await e.fit()
    else if (action === 'fit-selection') await e.fit(sel)
    else if (action.startsWith('view-')) {
      await e.setStdView(action.slice(5) as never)
    } else if (action === 'clear-measures') e.clearMeasures()
    else if (action === 'clear-markups') st.setMarkups([])
    else if (action === 'clear-annotations') e.clearAnnotations()
    else if (action === 'clear-sections') {
      clearSectionBoxState()
      e.clearPlanes()
    } else if (action === 'section-x') e.addAxisPlane('x')
    else if (action === 'section-y') e.addAxisPlane('y')
    else if (action === 'section-z') e.addAxisPlane('z')
    else if (action === 'panel-sections') setPanel('sections')
    else if (action === 'panel-filters') setPanel('filters')
    else if (action === 'color-status') st.setColorMode({ kind: 'status' })
    else if (action === 'color-model') st.setColorMode({ kind: 'model' })
    else if (action === 'color-category') st.setColorMode({ kind: 'param', field: '@categoria' })
    else if (action === 'color-storey') st.setColorMode({ kind: 'param', field: '@pavimento' })
    else if (action === 'color-none') st.setColorMode({ kind: 'none' })
    else if (action.startsWith('color-saved:')) {
      const cf = useProjects.getState().filters.find((x) => x.id === action.slice(12))
      if (cf?.color) st.setColorMode({ kind: 'param', field: cf.color.field, colors: cf.color.colors })
    }
    else if (action === 'undo') st.undoStep()
    else if (action === 'redo') st.redoStep()
    else if (action === 'properties') setPanel('props')
    else if (action === 'status') setPanel('built')
    else if (action === 'link-task') setPanel('schedule')
    else if (action === 'add-to-schedule') useScheduleUi.getState().openAdd(mapToGids(sel))
    else if (action === 'toggle-assembly') st.setAssemblyMode(!st.assemblyMode)
    else if (action === 'assembly-config') setAssemblyDlg(true)
    else if (action === 'select-assembly') st.select(expandToAssemblies(sel))
    else if (action === 'select-same-category' || action === 'select-same-type') {
      const chosen = mapToRefs(sel)
      const key = (r: (typeof chosen)[number]) => (action === 'select-same-category' ? r.el.c : `${r.el.c}|${r.el.ty ?? r.el.ot ?? ''}`)
      const keys = new Set(chosen.map(key))
      st.select(refsToMap(st.refs.filter((r) => keys.has(key(r)))))
    } else if (action === 'label-selection') {
      const refs = mapToRefs(sel).slice(0, 50)
      if (!refs.length) return
      const byModel = new Map<string, number[]>()
      refs.forEach((r) => byModel.set(r.modelId, [...(byModel.get(r.modelId) ?? []), r.el.id]))
      for (const [modelId, ids] of byModel) {
        const model = e.fragments.list.get(modelId)
        if (!model) continue
        const boxes = await model.getBoxes(ids)
        boxes.forEach((b, i) => {
          const r = refs.find((x) => x.modelId === modelId && x.el.id === ids[i])
          if (r && !b.isEmpty()) e.addAnnotation(b.getCenter(new THREE.Vector3()), identityOf(r.modelId, r.el.id).part ?? r.el.n ?? r.el.c, st.markupColor)
        })
      }
    } else if (action.startsWith('plane:')) {
      const [, p, n] = action.split(':')
      const point = new THREE.Vector3(...(p.split(',').map(Number) as [number, number, number]))
      const normal = new THREE.Vector3(...(n.split(',').map(Number) as [number, number, number])).negate()
      e.addPlane(normal, point)
      setPanel('sections')
    }
  }

  const onLoadFiles = (ids: string[]) => setWanted((w) => [...w.filter((x) => !ids.includes(x.fileId)), ...ids.map((fileId) => ({ fileId, version: null }))])
  const onUnload = (fileId: string) => {
    setWanted((w) => w.filter((x) => x.fileId !== fileId))
    v.setLoading((prev) => prev.filter((x) => x.fileId !== fileId))
    void unloadFile(fileId)
  }
  const onVersion = (fileId: string, version: number) => setWanted((w) => w.map((x) => (x.fileId === fileId ? { fileId, version } : x)))
  const onOffset = (fileId: string, offset: [number, number, number]) => {
    const file = files.find((f) => f.id === fileId) as IfcFile
    const e = engineRef.current
    const m = [...v.models.values()].find((x) => x.fileId === fileId)
    if (e && m) {
      const prev = file.offset ?? [0, 0, 0]
      const base = e.modelBasePosition(m.modelId).sub(new THREE.Vector3(...prev))
      e.setModelOffset(m.modelId, base, offset)
    }
    updateFile(fileId, { offset })
  }

  const activePanel = panels.find((p) => p.id === panel)
  const selCount = mapSize(v.selection)
  const totalElements = v.refs.length

  return (
    <div className="flex h-full flex-col">
      <TitleBar title={project.name} />
      <ViewerToolbar
        tool={v.tool}
        onTool={v.setTool}
        onBack={() => navigate(`/projetos/${id}`)}
        onAction={(a) => void onAction(a)}
        color={v.markupColor}
        onColor={v.setMarkupColor}
        canUndo={v.undo.length > 0}
        canRedo={v.redo.length > 0}
        hasSelection={selCount > 0}
        assemblyMode={v.assemblyMode}
        colorFilters={colorFilters}
      />
      <AssemblyDialog open={assemblyDlg} onClose={() => setAssemblyDlg(false)} />

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div id="viewport" className="relative min-h-0 flex-1" style={{ background: 'linear-gradient(to bottom, var(--viewport-top), var(--viewport-bottom))' }}>
            <Viewport onReady={onReady} onContext={(a) => void onAction(a)} />
            <div className="absolute top-2 left-1.5">
              <LeftVisualBar
                ghost={v.ghost}
                onGhost={v.setGhost}
                edges={settings?.showEdges ?? false}
                onEdges={() => {
                  const next = !(settings?.showEdges ?? false)
                  void useSettings.getState().update({ showEdges: next })
                  engineRef.current?.setQuality(settings?.quality ?? 'alta', next)
                }}
                onStatusColors={() => v.setColorMode(v.colorMode.kind === 'status' ? { kind: 'none' } : { kind: 'status' })}
                statusColors={v.colorMode.kind === 'status'}
                onPresentation={() => setBottomOpen(true)}
              />
            </div>
            <div className="absolute top-2 right-2 flex flex-col items-end gap-2">
              <NavModes
                mode={v.navMode}
                onMode={v.setNavMode}
                ortho={v.projection === 'Orthographic'}
                onToggleOrtho={() => v.setProjection(v.projection === 'Orthographic' ? 'Perspective' : 'Orthographic')}
                onFullscreen={() => {
                  if (document.fullscreenElement) void document.exitFullscreen()
                  else void document.getElementById('viewport')?.requestFullscreen()
                }}
              />
              <div className="mr-1">
                <NavWheel
                  zoom={zoom}
                  onZoom={(z) => {
                    setZoom(z)
                    engineRef.current?.setZoomLevel(z)
                  }}
                  onZoomStep={(dir) => engineRef.current?.zoomStep(dir > 0 ? 0.75 : 1.33)}
                  onStep={(dir) => {
                    if (dir === 'home') void engineRef.current?.setStdView('iso')
                    else engineRef.current?.rotateStep(dir as 'up' | 'down' | 'left' | 'right')
                  }}
                />
              </div>
            </div>
            <div className="absolute right-3 bottom-2">
              <AxesGizmo />
            </div>
            <Legend />
            {v.navMode === 'walk' && (
              <div className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 rounded-sm bg-surface/90 px-3 py-1 text-[12px] shadow">
                Modo caminhar: W A S D para andar (Shift corre), Q/E desce/sobe, arraste para olhar
              </div>
            )}
            <div className="pointer-events-none absolute bottom-2 left-12 flex gap-3 rounded-sm bg-surface/80 px-2 py-0.5 text-[11px] text-muted">
              <span>{v.models.size} modelo(s)</span>
              <span>{totalElements.toLocaleString('pt-BR')} elementos</span>
              {selCount > 0 && <span className="text-accent">{selCount.toLocaleString('pt-BR')} selecionado(s)</span>}
              {v.assemblyMode && <span className="text-text">Seleção de conjunto ligada</span>}
              {v.tool !== 'select' && <span className="text-text">Ferramenta: {toolLabel(v.tool)} (Esc sai)</span>}
            </div>
            {!bottomOpen && (
              <button
                type="button"
                onClick={() => setBottomOpen(true)}
                title="Mostrar painel de vistas"
                className="absolute right-16 bottom-2 flex items-center gap-1 rounded-sm border border-border bg-surface/90 px-2 py-1 text-[12px] text-text hover:bg-surface"
              >
                <PanelBottomOpen size={14} /> Vistas
              </button>
            )}
          </div>

          {ganttOpen && <GanttDock projectId={id} height={ganttSize.size} onResize={ganttSize.onPointerDown} onClose={() => useScheduleUi.getState().setGanttOpen(false)} />}
          <AddToScheduleDialog projectId={id} onDone={() => !useScheduleUi.getState().ganttOpen && setPanel('schedule')} />
          {bottomOpen && (
            <ViewsBar
              projectId={id}
              height={bottom.size}
              onResize={bottom.onPointerDown}
              onClose={() => setBottomOpen(false)}
              loadedFileIds={loadedIds}
              onSave={saveCurrentView}
              onApply={(view) => void applyView(view)}
              onUpdate={(view) => {
                const e = engineRef.current
                if (e) saveView({ ...view, state: captureState(), thumb: e.snapshot() })
              }}
            />
          )}
        </div>

        {activePanel && (
          <aside className="relative flex shrink-0 flex-col border-l border-border bg-panel" style={{ width: side.size }}>
            <div className="absolute top-0 bottom-0 -left-0.5 z-[1] w-1 cursor-col-resize hover:bg-accent" onPointerDown={side.onPointerDown} />
            <div className="flex h-10 shrink-0 items-center gap-2 px-2">
              <activePanel.icon size={15} className="text-text" />
              <h2 className="text-[15px]">{activePanel.label}</h2>
              <IconButton icon={PanelRightClose} label="Recolher painel" size={15} className="ml-auto" onClick={() => setPanel(null)} />
              <IconButton icon={X} label="Fechar" size={16} onClick={() => setPanel(null)} />
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              {panel === 'models' && (
                <ModelsPanel projectId={id} projectName={project.name} onLoad={onLoadFiles} onUnload={onUnload} onVersion={onVersion} onOffset={onOffset} />
              )}
              {panel === 'tree' && <TreePanel projectId={id} />}
              {panel === 'props' && <PropertiesPanel projectId={id} />}
              {panel === 'filters' && <FiltersPanel projectId={id} onGhostOthers={() => v.setGhost(85)} />}
              {panel === 'sections' && <SectionsPanel />}
              {panel === 'built' && <BuiltPanel projectId={id} />}
              {panel === 'schedule' && <SchedulePanel projectId={id} />}
              {panel === 'measures' && <MeasuresPanel />}
              {panel === 'settings' && <SettingsPanel />}
            </div>
          </aside>
        )}
        <IconStrip active={panel} onSelect={(p) => setPanel((cur) => (cur === p ? null : p))} />
      </div>
    </div>
  )
}

function toolLabel(t: string) {
  const map: Record<string, string> = {
    window: 'seleção por janela',
    'measure-length': 'medir distância',
    'measure-area': 'medir área',
    'measure-angle': 'medir ângulo',
    'markup-free': 'marcação livre',
    'markup-arrow': 'seta',
    'markup-cloud': 'nuvem de revisão',
    section: 'corte (duplo clique numa face)',
    text: 'texto no modelo'
  }
  return map[t] ?? t
}

// usados pelos testes automatizados (window.__po)
export const __viewerDebug = { gidsToMap, mapToGids }
