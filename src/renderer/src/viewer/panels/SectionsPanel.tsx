import { useEffect, useMemo, useState } from 'react'
import * as THREE from 'three'
import { Box, Eye, EyeOff, FlipVertical2, Layers, MousePointerClick, Trash } from 'lucide-react'
import { useViewer } from '../store'
import { Button, IconButton } from '@/components/ui'

/** Cortes: planos X/Y/Z, plano livre, caixa de corte (6 planos com sliders) e corte por pavimento. */

interface BoxState {
  ids: string[]
  min: THREE.Vector3
  max: THREE.Vector3
  bounds: THREE.Box3
}

let sectionBox: BoxState | null = null

const AXES: { key: 'x' | 'y' | 'z'; label: string }[] = [
  { key: 'x', label: 'X' },
  { key: 'z', label: 'Y' },
  { key: 'y', label: 'Z (altura)' }
]

export function SectionsPanel() {
  const engine = useViewer((s) => s.engine)
  const tool = useViewer((s) => s.tool)
  const setTool = useViewer((s) => s.setTool)
  useViewer((s) => s.planesVersion)
  const models = useViewer((s) => s.models)
  const [boxOn, setBoxOn] = useState(!!sectionBox)
  const [, force] = useState(0)
  const [storey, setStorey] = useState('')
  const [cutHeight, setCutHeight] = useState(1.2)

  const planes = engine?.planes() ?? []
  const boxIds = new Set(sectionBox?.ids ?? [])
  const freePlanes = planes.filter((p) => !boxIds.has(p.id))

  const storeys = useMemo(() => {
    const out: { name: string; modelId: string; ids: number[] }[] = []
    for (const m of models.values()) for (const [name, ids] of m.storeyIds) if (!out.some((s) => s.name === name)) out.push({ name, modelId: m.modelId, ids })
    return out
  }, [models])

  useEffect(() => {
    // se os planos da caixa foram apagados por fora (ex.: "limpar cortes"), desliga a caixa
    if (sectionBox && !sectionBox.ids.every((id) => planes.some((p) => p.id === id))) {
      sectionBox = null
      setBoxOn(false)
    }
  }, [planes])

  if (!engine) return null

  const createBox = () => {
    const b = engine.sceneBox()
    if (b.isEmpty()) return
    const pad = b.getSize(new THREE.Vector3()).multiplyScalar(0.02)
    const bounds = b.clone().expandByVector(pad)
    const min = bounds.min.clone()
    const max = bounds.max.clone()
    const ids = [
      engine.addPlane(new THREE.Vector3(1, 0, 0), min.clone(), false),
      engine.addPlane(new THREE.Vector3(-1, 0, 0), max.clone(), false),
      engine.addPlane(new THREE.Vector3(0, 1, 0), min.clone(), false),
      engine.addPlane(new THREE.Vector3(0, -1, 0), max.clone(), false),
      engine.addPlane(new THREE.Vector3(0, 0, 1), min.clone(), false),
      engine.addPlane(new THREE.Vector3(0, 0, -1), max.clone(), false)
    ]
    sectionBox = { ids, min, max, bounds }
    setBoxOn(true)
  }

  const removeBox = () => {
    if (sectionBox) for (const id of sectionBox.ids) void engine.deletePlane(id)
    sectionBox = null
    setBoxOn(false)
  }

  const updateBox = (axis: 'x' | 'y' | 'z', side: 'min' | 'max', value: number) => {
    const b = sectionBox
    if (!b) return
    b[side][axis] = value
    if (b.min[axis] > b.max[axis] - 0.01) {
      if (side === 'min') b.min[axis] = b.max[axis] - 0.01
      else b.max[axis] = b.min[axis] + 0.01
    }
    const idx = { x: 0, y: 2, z: 4 }[axis] + (side === 'min' ? 0 : 1)
    const n = new THREE.Vector3()
    n[axis] = side === 'min' ? 1 : -1
    engine.updatePlane(b.ids[idx], n, side === 'min' ? b.min.clone() : b.max.clone())
    force((x) => x + 1)
  }

  const cutAtStorey = async () => {
    const s = storeys.find((x) => x.name === storey)
    if (!s) return
    const box = await engine.storeyBox(s.modelId, s.ids)
    if (!box || box.isEmpty()) return
    const y = box.min.y + cutHeight
    engine.addPlane(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, y, 0))
    await engine.setStdView('top')
    useViewer.getState().setProjection('Orthographic')
  }

  return (
    <div className="flex flex-col gap-4 px-2 pb-4 text-[12px]">
      <section>
        <h3 className="mb-1.5 font-semibold">Planos de corte</h3>
        <div className="mb-2 grid grid-cols-3 gap-1">
          <Button onClick={() => engine.addAxisPlane('x')}>Plano X</Button>
          <Button onClick={() => engine.addAxisPlane('y')}>Plano Y</Button>
          <Button onClick={() => engine.addAxisPlane('z')}>Plano Z</Button>
        </div>
        <Button variant={tool === 'section' ? 'primary' : 'default'} icon={MousePointerClick} className="w-full justify-center" onClick={() => setTool(tool === 'section' ? 'select' : 'section')}>
          {tool === 'section' ? 'Duplo clique numa face para cortar…' : 'Plano livre (duplo clique numa face)'}
        </Button>
        <p className="mt-1 text-[11px] text-muted">Arraste as setas do plano no 3D para mover o corte.</p>
        <div className="mt-2 flex flex-col">
          {freePlanes.length === 0 && <span className="text-muted">Nenhum plano ativo.</span>}
          {freePlanes.map((p, i) => (
            <div key={p.id} className="flex h-8 items-center gap-1 rounded-sm px-1 hover:bg-surface">
              <span className="flex-1">
                Plano {i + 1}{' '}
                <span className="text-subtle">
                  ({p.normal
                    .toArray()
                    .map((v) => v.toFixed(2))
                    .join(', ')})
                </span>
              </span>
              <IconButton icon={p.visible ? Eye : EyeOff} label={p.visible ? 'Esconder alça do plano' : 'Mostrar alça do plano'} size={14} onClick={() => (engine.setPlaneVisible(p.id, !p.visible), force((x) => x + 1))} />
              <IconButton icon={FlipVertical2} label="Inverter lado do corte" size={14} onClick={() => engine.flipPlane(p.id)} />
              <IconButton icon={Trash} label="Remover plano" size={14} onClick={() => void engine.deletePlane(p.id)} />
            </div>
          ))}
        </div>
      </section>

      <section>
        <h3 className="mb-1.5 font-semibold">Caixa de corte</h3>
        {!boxOn ? (
          <Button icon={Box} className="w-full justify-center" onClick={createBox}>
            Criar caixa de corte
          </Button>
        ) : (
          sectionBox && (
            <div className="flex flex-col gap-2">
              {AXES.map(({ key, label }) => {
                const lo = sectionBox!.bounds.min[key]
                const hi = sectionBox!.bounds.max[key]
                const step = (hi - lo) / 400 || 0.01
                return (
                  <div key={key}>
                    <div className="mb-0.5 text-muted">{label}</div>
                    <div className="flex items-center gap-2">
                      <input type="range" min={lo} max={hi} step={step} value={sectionBox!.min[key]} onChange={(e) => updateBox(key, 'min', Number(e.target.value))} className="flex-1 accent-[var(--accent)]" aria-label={`${label} mínimo`} />
                      <input type="range" min={lo} max={hi} step={step} value={sectionBox!.max[key]} onChange={(e) => updateBox(key, 'max', Number(e.target.value))} className="flex-1 accent-[var(--accent)]" aria-label={`${label} máximo`} />
                    </div>
                  </div>
                )
              })}
              <Button icon={Trash} onClick={removeBox}>
                Remover caixa
              </Button>
            </div>
          )
        )}
      </section>

      <section>
        <h3 className="mb-1.5 font-semibold">Corte por pavimento (planta)</h3>
        {storeys.length === 0 ? (
          <p className="text-muted">Os modelos carregados não têm pavimentos (IfcBuildingStorey).</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <select value={storey} onChange={(e) => setStorey(e.target.value)} className="h-7 rounded-sm border border-border bg-surface px-1 text-text">
              <option value="">Escolha o pavimento…</option>
              {storeys.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-2">
              <span className="text-muted">Altura do corte acima do piso (m)</span>
              <input type="number" step="0.1" value={cutHeight} onChange={(e) => setCutHeight(Number(e.target.value))} className="h-6 w-16 rounded-sm border border-border bg-surface px-1 text-text" />
            </label>
            <Button icon={Layers} disabled={!storey} onClick={() => void cutAtStorey()}>
              Cortar e ver em planta
            </Button>
          </div>
        )}
      </section>

      <Button
        variant="danger"
        icon={Trash}
        disabled={!planes.length}
        onClick={() => {
          sectionBox = null
          setBoxOn(false)
          engine.clearPlanes()
        }}
      >
        Remover todos os cortes
      </Button>
    </div>
  )
}

export function clearSectionBoxState() {
  sectionBox = null
}
