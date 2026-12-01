import * as THREE from 'three'
import * as OBC from '@thatopen/components'
import * as OBF from '@thatopen/components-front'
import type * as FRAGS from '@thatopen/fragments'
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import workerUrl from '@thatopen/fragments/worker?url'
import { Ruler, type RulerMeasure } from './ruler'

/**
 * Núcleo 3D (sem React). Guarda o estado visual "desejado" (ocultos, cores, transparência, seleção)
 * e aplica no Fragments por diferença, numa fila serializada para não haver corridas.
 */

export type ModelIdMap = Map<string, Set<number>>
export type NavMode = 'orbit' | 'pan' | 'walk'
export type MeasureKind = 'length' | 'area' | 'angle'
export type StdView = 'iso' | 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right'

export type SnapKind = 'vertice' | 'meio' | 'aresta' | 'face'
export interface SnapResult {
  point: THREE.Vector3
  kind: SnapKind
  edge?: [THREE.Vector3, THREE.Vector3]
  modelId: string
  localId: number
}

export interface PickResult {
  modelId: string
  localId: number
  point: THREE.Vector3
  normal?: THREE.Vector3
}

export interface CameraState {
  position: [number, number, number]
  target: [number, number, number]
  projection: 'Perspective' | 'Orthographic'
}

export interface Visuals {
  hiddenModels: Set<string>
  hidden: ModelIdMap
  /** cor hex -> elementos */
  colors: Map<string, ModelIdMap>
  /** elementos esmaecidos (transparentes) */
  ghosted: ModelIdMap
  ghostOpacity: number
  selection: ModelIdMap
}

const SELECT_COLOR = new THREE.Color('#1f8bff')

const ACTION = { NONE: 0, ROTATE: 1, TRUCK: 2, DOLLY: 16, ZOOM: 32 } as const

export class ViewerEngine {
  readonly components = new OBC.Components()
  world!: OBC.SimpleWorld<OBC.SimpleScene, OBC.OrthoPerspectiveCamera, OBF.PostproductionRenderer | OBF.RendererWith2D>
  fragments!: OBC.FragmentsManager
  clipper!: OBC.Clipper
  private container!: HTMLElement
  private allIds = new Map<string, number[]>()
  private applied: Visuals = emptyVisuals()
  private desired: Visuals = emptyVisuals()
  private applying: Promise<void> = Promise.resolve()
  private dirty = false
  private pivot!: THREE.Mesh
  private measures: Partial<Record<MeasureKind, OBF.LengthMeasurement | OBF.AreaMeasurement | OBF.AngleMeasurement>> = {}
  private activeMeasure: MeasureKind | null = null
  private annotations: CSS2DObject[] = []
  /** régua própria (distância) com encaixe e trava de eixo */
  ruler!: Ruler
  private rulerSeq = 0
  private keys = new Set<string>()
  private walkTimer: number | null = null
  private busyTimer: number | null = null
  private lowRes = false
  private fullPixelRatio = Math.min(window.devicePixelRatio, 2)
  private disposed = false
  navMode: NavMode = 'orbit'
  navSpeed = 1
  onCameraChange?: () => void
  onClipChange?: () => void
  /** Medições: avisa a interface quando a lista muda. */
  onMeasuresChange?: () => void

  async init(container: HTMLElement, opts: { quality: 'alta' | 'media' | 'baixa'; edges: boolean }) {
    this.container = container
    const worlds = this.components.get(OBC.Worlds)
    this.world = worlds.create()
    const world = this.world
    world.scene = new OBC.SimpleScene(this.components)
    world.scene.setup()
    world.scene.three.background = null

    let renderer: OBF.PostproductionRenderer | OBF.RendererWith2D
    try {
      renderer = new OBF.PostproductionRenderer(this.components, container, { alpha: true, antialias: true })
    } catch {
      renderer = new OBF.RendererWith2D(this.components, container, { alpha: true, antialias: true })
    }
    world.renderer = renderer
    try {
      renderer.showLogo = false
    } catch {
      /* versão sem logo */
    }
    renderer.three.setClearColor(0x000000, 0)
    world.camera = new OBC.OrthoPerspectiveCamera(this.components)
    this.components.init()

    this.fullPixelRatio = restPixelRatio(opts.quality)
    renderer.three.setPixelRatio(this.fullPixelRatio)
    this.setEdges(opts.edges)

    this.components.get(OBC.Raycasters).get(world)
    this.setupFragments()
    this.setupControls()
    this.setupClipper()
    this.setupPivot()
    this.ruler = new Ruler(() => this.world.renderer!.three.getSize(new THREE.Vector2()), this.requestRender)
    this.ruler.onChange = () => this.onMeasuresChange?.()
    world.scene.three.add(this.ruler.group)

    renderer.mode = OBC.RendererMode.MANUAL
    this.requestRender()
    container.addEventListener('pointermove', this.onPointerMove)
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('blur', this.onBlur)
  }

  // ---------- render sob demanda ----------

  requestRender = () => {
    if (this.world?.renderer) this.world.renderer.needsUpdate = true
  }

  private onPointerMove = () => {
    // ferramentas (medição, cortes) desenham pré-visualização seguindo o mouse
    if (this.activeMeasure || this.clipper?.enabled) this.requestRender()
  }

  private setEdges(on: boolean) {
    const r = this.world.renderer as OBF.PostproductionRenderer
    if (!('postproduction' in r)) return
    try {
      const pp = r.postproduction
      // Em modo manual o renderizador desliga o pós-processamento durante o movimento e religa
      // depois. Sem contornos isso não deve acontecer (religaria algo nunca inicializado).
      r.turnOffOnManualMode = on
      // desligar antes de inicializar dispara erro na biblioteca: só desliga se já esteve ligado
      if (on || pp.enabled) pp.enabled = on
      if (on) {
        // O pós-processamento desenha em alvos sem antisserrilhado: devolve o MSAA
        // e passa SMAA no final para suavizar também as linhas de contorno.
        // Com supersampling (resolução ≥ 2×) o MSAA é redundante e só gasta memória.
        pp.msaaEnabled = this.fullPixelRatio < 1.75
        pp.smaaEnabled = true
        pp.style = OBF.PostproductionAspect.COLOR_PEN
      }
    } catch {
      /* pós-processamento indisponível nesta GPU */
    }
  }

  setQuality(quality: 'alta' | 'media' | 'baixa', edges: boolean) {
    this.fullPixelRatio = restPixelRatio(quality)
    this.lowRes = false
    this.world.renderer!.three.setPixelRatio(this.fullPixelRatio)
    this.setEdges(edges)
    this.world.renderer!.resize()
    this.requestRender()
  }

  // ---------- Fragments ----------

  private setupFragments() {
    this.fragments = this.components.get(OBC.FragmentsManager)
    this.fragments.init(workerUrl)
    const core = this.fragments.core
    core.settings.autoCoordinate = true

    core.models.materials.list.onItemSet.add(({ value: material }) => {
      const m = material as THREE.Material & { isLodMaterial?: boolean }
      if (!m.isLodMaterial) {
        m.polygonOffset = true
        m.polygonOffsetUnits = 1
        m.polygonOffsetFactor = Math.random()
      }
    })

    this.fragments.list.onItemSet.add(({ value: model }) => {
      model.useCamera(this.world.camera.three)
      this.world.scene.three.add(model.object)
      // a geometria chega aos poucos do worker: redesenha quando cada lote termina (sem isso o último
      // lote podia chegar depois do último quadro e o modelo ficava pela metade até mexer a câmera)
      model.onViewUpdated.add(() => this.requestRender())
      void core.update(true)
      this.requestRender()
    })

    this.world.camera.projection.onChanged.add((camera: THREE.PerspectiveCamera | THREE.OrthographicCamera) => {
      for (const [, model] of this.fragments.list) model.useCamera(camera)
      void core.update(true)
      this.requestRender()
    })

    // Enquanto algum modelo carrega/atualiza geometria, redesenha periodicamente.
    // Ao terminar, mais um quadro (o último lote pode ter chegado depois do último redesenho).
    let wasBusy = false
    this.busyTimer = window.setInterval(() => {
      let busy = false
      for (const [, model] of this.fragments.list) if (model.isBusy) busy = true
      if (busy || wasBusy) this.requestRender()
      wasBusy = busy
    }, 120)
  }

  async loadModel(modelId: string, data: ArrayBuffer, offset?: [number, number, number]) {
    const model = await this.fragments.core.load(data, { modelId, camera: this.world.camera.three })
    if (offset) model.object.position.add(new THREE.Vector3(...offset))
    this.allIds.set(modelId, await model.getItemsIdsWithGeometry())
    await this.fragments.core.update(true)
    this.requestRender()
    return model
  }

  async unloadModel(modelId: string) {
    await this.fragments.core.disposeModel(modelId)
    this.allIds.delete(modelId)
    for (const map of [this.applied.hidden, this.applied.selection, this.applied.ghosted]) map.delete(modelId)
    for (const [, m] of this.applied.colors) m.delete(modelId)
    this.applied.hiddenModels.delete(modelId)
    this.requestRender()
  }

  setModelOffset(modelId: string, base: THREE.Vector3, offset: [number, number, number]) {
    const model = this.fragments.list.get(modelId)
    if (!model) return
    model.object.position.copy(base).add(new THREE.Vector3(...offset))
    void this.fragments.core.update(true)
    this.requestRender()
  }

  modelBasePosition(modelId: string) {
    return this.fragments.list.get(modelId)?.object.position.clone() ?? new THREE.Vector3()
  }

  get modelIds() {
    return [...this.fragments.list.keys()]
  }

  itemIds(modelId: string) {
    return this.allIds.get(modelId) ?? []
  }

  // ---------- Câmera e navegação ----------

  private setupControls() {
    const controls = this.world.camera.controls
    controls.dollyToCursor = true
    controls.infinityDolly = true
    controls.minDistance = 1
    controls.maxDistance = 1e6
    controls.smoothTime = 0.12
    controls.draggingSmoothTime = 0.06
    controls.restThreshold = 0.005
    this.applyMouseButtons()

    controls.addEventListener('update', () => {
      void this.fragments.core.update()
      this.requestRender()
      this.onCameraChange?.()
    })
    // baixa a resolução só se o botão apertado mexe a câmera (no modo orbitar o esquerdo é tratado
    // à mão e não mexe nada aqui: sem isso a imagem ficava em resolução baixa depois de um clique)
    controls.addEventListener('controlstart', () => {
      if (controls.currentAction !== ACTION.NONE) this.setLowRes(true)
    })
    controls.addEventListener('controlend', () => {
      if (!this.orbit && !controls.active) this.setLowRes(false)
    })
    controls.addEventListener('rest', () => {
      this.setLowRes(false)
      void this.fragments.core.update(true)
      this.requestRender()
      this.pivot.visible = false
    })
    controls.addEventListener('sleep', () => {
      this.setLowRes(false)
      this.requestRender()
    })

    // Giro estilo Tekla: o eixo é o ponto clicado, que fica PARADO na tela; a vista gira rígida em volta
    // dele (sem recentralizar a câmera). Feito à mão porque o camera-controls sempre olha para o alvo.
    const dom = this.world.renderer!.three.domElement
    dom.addEventListener('pointerdown', (e) => {
      const panButton = e.button === 1 || e.button === 2 || (e.button === 0 && this.navMode === 'pan')
      if (panButton) this.panStart(e)
      else this.orbitStart(e)
    })
    dom.addEventListener('wheel', () => this.setLowRes(true), { passive: true })
  }

  // ---------- mover (pan) "agarrando" o ponto clicado ----------
  // O ponto sob o cursor fica grudado nele: a posição é calculada a partir do INÍCIO do arraste
  // (câmera inicial), então voltar o mouse ao ponto de partida volta a vista exatamente ao começo.

  private panDrag: {
    id: number
    lastX: number
    lastY: number
    startCam: THREE.Camera
    startPos: THREE.Vector3
    startTarget: THREE.Vector3
    plane: THREE.Plane | null
    pivot: THREE.Vector3 | null
    moved: boolean
  } | null = null

  private panStart(e: PointerEvent) {
    const controls = this.world.camera.controls
    if (!controls.enabled || !(this.navMode === 'orbit' || this.navMode === 'pan')) return
    const cam = this.world.camera.three
    cam.updateMatrixWorld()
    const startCam = cam.clone()
    startCam.updateMatrixWorld()
    const drag = {
      id: e.pointerId,
      lastX: e.clientX,
      lastY: e.clientY,
      startCam,
      startPos: controls.getPosition(new THREE.Vector3(), true),
      startTarget: controls.getTarget(new THREE.Vector3(), true),
      plane: null as THREE.Plane | null,
      pivot: null as THREE.Vector3 | null,
      moved: false
    }
    this.panDrag = drag
    window.addEventListener('pointermove', this.panMove)
    window.addEventListener('pointerup', this.panEnd)
    window.addEventListener('pointercancel', this.panEnd)
    // ponto agarrado: a peça sob o cursor; no vazio, o ponto do raio na distância do alvo
    void this.pick(e.clientX, e.clientY).then((hit) => {
      if (this.panDrag !== drag) return
      const pivot = hit?.point.clone() ?? this.pointOnRay(e.clientX, e.clientY)
      const forward = drag.startTarget.clone().sub(drag.startPos).normalize()
      drag.pivot = pivot
      drag.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(forward, pivot)
      if (drag.moved) this.panApply(drag, drag.lastX, drag.lastY)
    })
  }

  private panMove = (e: PointerEvent) => {
    const d = this.panDrag
    if (!d || e.pointerId !== d.id) return
    if (!this.world.camera.controls.enabled) return this.panEnd(e)
    if (e.clientX === d.lastX && e.clientY === d.lastY) return
    d.lastX = e.clientX
    d.lastY = e.clientY
    d.moved = true
    this.setLowRes(true)
    if (d.plane) this.panApply(d, e.clientX, e.clientY)
  }

  private panEnd = (e: PointerEvent) => {
    const d = this.panDrag
    if (!d || e.pointerId !== d.id) return
    this.panDrag = null
    window.removeEventListener('pointermove', this.panMove)
    window.removeEventListener('pointerup', this.panEnd)
    window.removeEventListener('pointercancel', this.panEnd)
    if (!d.moved) return
    this.setLowRes(false)
    void this.fragments.core.update(true)
    this.requestRender()
  }

  /** Desloca câmera e alvo para que o ponto agarrado fique exatamente sob o cursor. */
  private panApply(d: NonNullable<typeof this.panDrag>, clientX: number, clientY: number) {
    const r = this.container.getBoundingClientRect()
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(ndc, d.startCam)
    const q = ray.ray.intersectPlane(d.plane!, new THREE.Vector3())
    if (!q) return
    // mover a câmera (sem girar) por T leva o ponto q (visto do início) para pivot + ...: T = pivot - q
    const t = d.pivot!.clone().sub(q)
    const p = d.startPos.clone().add(t)
    const tg = d.startTarget.clone().add(t)
    void this.world.camera.controls.setLookAt(p.x, p.y, p.z, tg.x, tg.y, tg.z, false)
    this.requestRender()
  }

  // ---------- giro em torno do ponto clicado ----------

  private orbit: { id: number; x: number; y: number; dx: number; dy: number; pivot: THREE.Vector3 | null; cancelled: boolean; rotated: boolean } | null = null

  private orbitStart(e: PointerEvent) {
    const controls = this.world.camera.controls
    // vale também medindo (arrastar gira; clicar sem arrastar marca o ponto)
    if (e.button !== 0 || this.navMode !== 'orbit' || !controls.enabled) return
    const drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, pivot: null as THREE.Vector3 | null, cancelled: false, rotated: false }
    this.orbit = drag
    window.addEventListener('pointermove', this.orbitMove)
    window.addEventListener('pointerup', this.orbitEnd)
    window.addEventListener('pointercancel', this.orbitEnd)
    // eixo: ponto da peça sob o cursor; no vazio, o ponto do raio na distância do alvo atual
    void this.pick(e.clientX, e.clientY).then((hit) => {
      if (this.orbit !== drag || drag.cancelled) return
      drag.pivot = hit?.point.clone() ?? this.pointOnRay(e.clientX, e.clientY)
      this.pivot.position.copy(drag.pivot)
      const dist = this.world.camera.three.position.distanceTo(drag.pivot)
      this.pivot.scale.setScalar(Math.max(0.02, dist * 0.008))
      // o que foi arrastado enquanto o ponto era procurado é aplicado agora
      if (drag.dx || drag.dy) {
        this.pivot.visible = true
        this.orbitApply(drag.dx, drag.dy, drag.pivot)
        drag.dx = drag.dy = 0
      }
    })
  }

  private orbitMove = (e: PointerEvent) => {
    const d = this.orbit
    if (!d || e.pointerId !== d.id) return
    // outra ferramenta assumiu o arraste (ex.: alça do plano de corte)
    if (!this.world.camera.controls.enabled) {
      d.cancelled = true
      return this.orbitEnd(e)
    }
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    d.x = e.clientX
    d.y = e.clientY
    if (!dx && !dy) return
    d.rotated = true
    this.setLowRes(true)
    if (!d.pivot) {
      d.dx += dx
      d.dy += dy
      return
    }
    this.pivot.visible = true
    this.orbitApply(dx, dy, d.pivot)
  }

  private orbitEnd = (e: PointerEvent) => {
    const d = this.orbit
    if (!d || e.pointerId !== d.id) return
    this.orbit = null
    window.removeEventListener('pointermove', this.orbitMove)
    window.removeEventListener('pointerup', this.orbitEnd)
    window.removeEventListener('pointercancel', this.orbitEnd)
    // clique simples (sem arrastar) não mexe em nada: a seleção cuida dele
    if (!d.rotated) return
    this.pivot.visible = false
    this.setLowRes(false)
    void this.fragments.core.update(true)
    this.requestRender()
  }

  /** Gira câmera e alvo juntos em volta do eixo (mesmos sentidos do camera-controls). */
  private orbitApply(dx: number, dy: number, pivot: THREE.Vector3) {
    const controls = this.world.camera.controls
    const h = Math.max(1, this.container.clientHeight)
    const speed = 1
    const yaw = (-2 * Math.PI * dx * speed) / h
    let pitch = (-2 * Math.PI * dy * speed) / h
    // valores FINAIS (não os da câmera neste quadro): vários movimentos do mouse chegam antes
    // da câmera atualizar, e misturar posição antiga com alvo novo faria o eixo escorregar
    const pos = controls.getPosition(new THREE.Vector3(), true)
    const target = controls.getTarget(new THREE.Vector3(), true)
    const up = new THREE.Vector3(0, 1, 0)
    // não deixa passar do zênite/nadir (câmera de cabeça para baixo)
    const offset = pos.clone().sub(target).normalize()
    const phi = Math.acos(THREE.MathUtils.clamp(offset.y, -1, 1))
    const newPhi = THREE.MathUtils.clamp(phi + pitch, 0.01, Math.PI - 0.01)
    pitch = newPhi - phi
    const fwd = target.clone().sub(pos).normalize()
    const right = fwd.clone().cross(up)
    if (right.lengthSq() < 1e-8) right.set(1, 0, 0)
    right.normalize()
    const q = new THREE.Quaternion().setFromAxisAngle(up, yaw).multiply(new THREE.Quaternion().setFromAxisAngle(right, pitch))
    const p2 = pos.sub(pivot).applyQuaternion(q).add(pivot)
    const t2 = target.sub(pivot).applyQuaternion(q).add(pivot)
    void controls.setLookAt(p2.x, p2.y, p2.z, t2.x, t2.y, t2.z, false)
    this.requestRender()
  }

  /** Ponto no raio do cursor, na distância atual entre câmera e alvo. */
  private pointOnRay(clientX: number, clientY: number): THREE.Vector3 {
    const cam = this.world.camera.three
    const r = this.container.getBoundingClientRect()
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1)
    const ray = new THREE.Raycaster()
    ray.setFromCamera(ndc, cam)
    const dist = cam.position.distanceTo(this.world.camera.controls.getTarget(new THREE.Vector3()))
    return ray.ray.at(dist, new THREE.Vector3())
  }

  private applyMouseButtons() {
    const c = this.world.camera.controls
    const ortho = this.world.camera.projection.current === 'Orthographic'
    const zoom = ortho ? ACTION.ZOOM : ACTION.DOLLY
    // no modo orbitar o botão esquerdo é tratado à mão (giro em torno do ponto clicado, estilo Tekla)
    // mover (pan) também é à mão, "agarrando" o ponto clicado (estilo Trimble): esquerdo no modo mover,
    // meio e direito nos modos orbitar/mover. No modo caminhar fica com o camera-controls.
    const manual = this.navMode === 'orbit' || this.navMode === 'pan'
    c.mouseButtons.left = manual ? ACTION.NONE : ACTION.ROTATE
    c.mouseButtons.middle = manual ? ACTION.NONE : ACTION.TRUCK
    c.mouseButtons.right = manual ? ACTION.NONE : ACTION.TRUCK
    c.mouseButtons.wheel = zoom
    c.touches.one = this.navMode === 'pan' ? 64 : 32 // TOUCH_TRUCK / TOUCH_ROTATE
    c.touches.two = ortho ? 2048 : 1024 // TOUCH_ZOOM_TRUCK / TOUCH_DOLLY_TRUCK
    c.dollySpeed = this.navSpeed
    c.truckSpeed = 2 * this.navSpeed
    c.azimuthRotateSpeed = 1
    c.polarRotateSpeed = 1
  }

  private setLowRes(low: boolean) {
    if (this.lowRes === low || !this.world.renderer) return
    this.lowRes = low
    const r = this.world.renderer.three
    r.setPixelRatio(low ? Math.min(this.fullPixelRatio, 1) * 0.7 : this.fullPixelRatio)
    const pp = this.world.renderer as OBF.PostproductionRenderer
    if ('postproduction' in pp) {
      try {
        pp.applyPostproductionSize()
      } catch {
        /* ignora */
      }
    }
    this.requestRender()
  }

  setNavMode(mode: NavMode) {
    this.navMode = mode
    const cam = this.world.camera
    if (mode === 'walk') {
      if (cam.projection.current === 'Orthographic') void cam.projection.set('Perspective')
      cam.set('FirstPerson')
      this.startWalkLoop()
    } else {
      if (cam.mode.id !== 'Orbit') cam.set('Orbit')
      this.stopWalkLoop()
    }
    this.applyMouseButtons()
  }

  setNavSpeed(speed: number) {
    this.navSpeed = speed
    this.applyMouseButtons()
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (isTyping(e)) return
    this.keys.add(e.key.toLowerCase())
  }
  private onKeyUp = (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase())
  private onBlur = () => this.keys.clear()

  private startWalkLoop() {
    if (this.walkTimer !== null) return
    let last = performance.now()
    const tick = () => {
      const now = performance.now()
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const k = this.keys
      const speed = 3 * this.navSpeed * (k.has('shift') ? 3 : 1) * dt
      const c = this.world.camera.controls
      let moved = false
      if (k.has('w') || k.has('arrowup')) (c.forward(speed, false), (moved = true))
      if (k.has('s') || k.has('arrowdown')) (c.forward(-speed, false), (moved = true))
      if (k.has('a') || k.has('arrowleft')) (c.truck(-speed, 0, false), (moved = true))
      if (k.has('d') || k.has('arrowright')) (c.truck(speed, 0, false), (moved = true))
      if (k.has('q')) (c.elevate(-speed, false), (moved = true))
      if (k.has('e')) (c.elevate(speed, false), (moved = true))
      if (moved) this.requestRender()
      this.walkTimer = requestAnimationFrame(tick)
    }
    this.walkTimer = requestAnimationFrame(tick)
  }

  private stopWalkLoop() {
    if (this.walkTimer !== null) cancelAnimationFrame(this.walkTimer)
    this.walkTimer = null
  }

  async setProjection(p: 'Perspective' | 'Orthographic') {
    if (this.navMode === 'walk' && p === 'Orthographic') this.setNavMode('orbit')
    await this.world.camera.projection.set(p)
    this.applyMouseButtons()
    this.requestRender()
  }

  get projection() {
    return this.world.camera.projection.current as 'Perspective' | 'Orthographic'
  }

  sceneBox(map?: ModelIdMap): THREE.Box3 {
    const box = new THREE.Box3()
    for (const [id, model] of this.fragments.list) {
      if (map && !map.has(id)) continue
      if (!model.object.visible) continue
      box.union(model.box)
    }
    return box
  }

  async fit(map?: ModelIdMap) {
    if (map && map.size) {
      const boxes = await this.fragments.getBBoxes(toRecord(map))
      const box = new THREE.Box3()
      boxes.forEach((b) => box.union(b))
      if (!box.isEmpty()) return this.fitBox(box)
    }
    const box = this.sceneBox()
    if (!box.isEmpty()) await this.fitBox(box)
  }

  private async fitBox(box: THREE.Box3, forcedDir?: THREE.Vector3) {
    // Enquadra mantendo a direção atual da câmera (o fitToBox do camera-controls gira para a face da caixa).
    const c = this.world.camera.controls
    const cam = this.world.camera.three
    const center = box.getCenter(new THREE.Vector3())
    const pos = c.getPosition(new THREE.Vector3())
    const tgt = c.getTarget(new THREE.Vector3())
    const dir = forcedDir ? forcedDir.clone() : pos.clone().sub(tgt)
    if (dir.lengthSq() < 1e-9) dir.set(1, 0.8, 1)
    dir.normalize()
    const up = new THREE.Vector3(0, 1, 0)
    const right = new THREE.Vector3().crossVectors(up, dir)
    if (right.lengthSq() < 1e-9) right.set(1, 0, 0)
    right.normalize()
    const camUp = new THREE.Vector3().crossVectors(dir, right).normalize()
    const corners: THREE.Vector3[] = []
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z).sub(center))
    const margin = 1.08
    if (cam instanceof THREE.PerspectiveCamera) {
      const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))
      const tanH = tanV * cam.aspect
      let d = 0.5
      for (const v of corners) {
        const x = Math.abs(v.dot(right)) * margin
        const y = Math.abs(v.dot(camUp)) * margin
        const z = v.dot(dir)
        d = Math.max(d, z + x / tanH, z + y / tanV)
      }
      const p = center.clone().addScaledVector(dir, d)
      await c.setLookAt(p.x, p.y, p.z, center.x, center.y, center.z, true)
    } else {
      let mx = 0.1
      let my = 0.1
      let mz = 1
      for (const v of corners) {
        mx = Math.max(mx, Math.abs(v.dot(right)) * margin)
        my = Math.max(my, Math.abs(v.dot(camUp)) * margin)
        mz = Math.max(mz, Math.abs(v.dot(dir)))
      }
      const p = center.clone().addScaledVector(dir, mz * 2 + 10)
      await c.setLookAt(p.x, p.y, p.z, center.x, center.y, center.z, false)
      const zoom = Math.min((cam.right - cam.left) / (2 * mx), (cam.top - cam.bottom) / (2 * my))
      await c.zoomTo(zoom, true)
    }
    c.setOrbitPoint(center.x, center.y, center.z)
  }

  async setStdView(view: StdView) {
    const box = this.sceneBox()
    if (box.isEmpty()) return
    const dirs: Record<StdView, [number, number, number]> = {
      iso: [1, 0.8, 1],
      top: [0, 1, 0.0001],
      bottom: [0, -1, 0.0001],
      front: [0, 0, 1],
      back: [0, 0, -1],
      left: [-1, 0, 0],
      right: [1, 0, 0]
    }
    const dir = new THREE.Vector3(...dirs[view]).normalize()
    await this.fitBox(box, dir)
  }

  rotateStep(dir: 'up' | 'down' | 'left' | 'right') {
    const a = THREE.MathUtils.degToRad(15)
    const c = this.world.camera.controls
    if (dir === 'left') void c.rotate(a, 0, true)
    if (dir === 'right') void c.rotate(-a, 0, true)
    if (dir === 'up') void c.rotate(0, a, true)
    if (dir === 'down') void c.rotate(0, -a, true)
  }

  zoomStep(factor: number) {
    const c = this.world.camera.controls
    if (this.projection === 'Orthographic') void c.zoom(c.camera.zoom * (factor - 1), true)
    else void c.dolly(c.distance * (factor - 1), true)
  }

  /** Nível de zoom 0..100 (escala logarítmica relativa ao tamanho da cena), para o slider. */
  zoomLevel(): number {
    const c = this.world.camera.controls
    const r = Math.max(1, this.sceneBox().getSize(new THREE.Vector3()).length() / 2)
    if (this.projection === 'Orthographic') {
      const z = c.camera.zoom
      return Math.round(THREE.MathUtils.clamp(((Math.log(z) - Math.log(0.05)) / (Math.log(50) - Math.log(0.05))) * 100, 0, 100))
    }
    const min = Math.log(r * 0.01)
    const max = Math.log(r * 12)
    return Math.round(THREE.MathUtils.clamp((1 - (Math.log(Math.max(c.distance, 1e-3)) - min) / (max - min)) * 100, 0, 100))
  }

  setZoomLevel(level: number) {
    const c = this.world.camera.controls
    const t = THREE.MathUtils.clamp(level, 0, 100) / 100
    if (this.projection === 'Orthographic') {
      void c.zoomTo(Math.exp(Math.log(0.05) + t * (Math.log(50) - Math.log(0.05))), true)
      return
    }
    const r = Math.max(1, this.sceneBox().getSize(new THREE.Vector3()).length() / 2)
    const min = Math.log(r * 0.01)
    const max = Math.log(r * 12)
    void c.dollyTo(Math.exp(max - t * (max - min)), true)
  }

  getCamera(): CameraState {
    const c = this.world.camera.controls
    const p = c.getPosition(new THREE.Vector3())
    const t = c.getTarget(new THREE.Vector3())
    return { position: p.toArray() as [number, number, number], target: t.toArray() as [number, number, number], projection: this.projection }
  }

  async setCamera(s: CameraState, animate = true) {
    if (s.projection !== this.projection) await this.setProjection(s.projection)
    await this.world.camera.controls.setLookAt(...s.position, ...s.target, animate)
  }

  // ---------- Seleção / pick ----------

  /**
   * Peça sob o cursor. Num clique, o giro e a seleção pedem o mesmo ponto quase juntos:
   * reaproveita a busca se a câmera não mudou (uma ida só ao worker, sem buscas concorrentes).
   */
  pick(clientX: number, clientY: number): Promise<PickResult | null> {
    const cam = this.world.camera.three
    cam.updateMatrixWorld()
    const key = `${clientX},${clientY},${cam.matrixWorld.elements.map((v) => v.toFixed(5)).join(',')}`
    const last = this.lastPick
    if (last && last.key === key && performance.now() - last.t < 1500) return last.p
    const p = this.pickNow(clientX, clientY)
    this.lastPick = { key, t: performance.now(), p }
    return p
  }

  private lastPick: { key: string; t: number; p: Promise<PickResult | null> } | null = null

  private async pickNow(clientX: number, clientY: number): Promise<PickResult | null> {
    const res = await this.fragments.raycast({
      camera: this.world.camera.three,
      mouse: new THREE.Vector2(clientX, clientY),
      dom: this.world.renderer!.three.domElement
    })
    if (!res) return null
    const r = res as FRAGS.RaycastResult & { fragments?: FRAGS.FragmentsModel }
    const modelId = r.fragments?.modelId ?? findModelIdOf(this.fragments, r.object)
    if (!modelId) return null
    return { modelId, localId: r.localId, point: r.point.clone(), normal: r.normal?.clone() }
  }

  /** Ponto da tela (px, relativo à janela) de um ponto 3D. */
  toScreen(p: THREE.Vector3): { x: number; y: number } {
    const cam = this.world.camera.three
    cam.updateMatrixWorld()
    const v = p.clone().project(cam)
    const r = this.world.renderer!.three.domElement.getBoundingClientRect()
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height }
  }

  /**
   * Ponto com ENCAIXE (para a régua): vértice, ponto médio de aresta, aresta ou face, nessa prioridade,
   * desde que esteja a poucos pixels do cursor e não escondido atrás da face mais próxima.
   */
  async snapPick(clientX: number, clientY: number, tolPx = 12): Promise<SnapResult | null> {
    const cam = this.world.camera.three
    const data = { camera: cam, mouse: new THREE.Vector2(clientX, clientY), dom: this.world.renderer!.three.domElement, snappingClasses: [0, 1, 2] }
    const all: (FRAGS.RaycastResult & { modelId: string })[] = []
    await Promise.all(
      [...this.fragments.list].map(async ([id, model]) => {
        if (this.desired.hiddenModels.has(id)) return
        try {
          const res = await (model as unknown as { raycastWithSnapping: (d: unknown) => Promise<FRAGS.RaycastResult[] | null> }).raycastWithSnapping(data)
          for (const r of res ?? []) all.push({ ...r, modelId: id })
        } catch {
          /* modelo sem suporte: ignora */
        }
      })
    )
    const camPos = cam.position
    // face mais próxima (o que se vê de fato)
    let face: (typeof all)[number] | null = null
    for (const r of all) if (r.snappingClass === 2 && (!face || r.point.distanceTo(camPos) < face.point.distanceTo(camPos))) face = r
    if (!face) {
      const hit = await this.pick(clientX, clientY)
      if (!hit) return null
      return { point: hit.point, kind: 'face', modelId: hit.modelId, localId: hit.localId }
    }
    const faceDist = face.point.distanceTo(camPos)
    const visible = (p: THREE.Vector3) => p.distanceTo(camPos) <= faceDist * 1.02 + 0.05
    const px = (p: THREE.Vector3) => {
      const s = this.toScreen(p)
      return Math.hypot(s.x - clientX, s.y - clientY)
    }
    let best: { score: number; res: SnapResult } | null = null
    const offer = (score: number, res: SnapResult) => {
      if (!best || score < best.score) best = { score, res }
    }
    for (const r of all) {
      if (!visible(r.point)) continue
      if (r.snappingClass === 0) {
        const d = px(r.point)
        if (d <= tolPx) offer(d, { point: r.point.clone(), kind: 'vertice', modelId: r.modelId, localId: r.localId })
      } else if (r.snappingClass === 1 && r.snappedEdgeP1 && r.snappedEdgeP2) {
        const mid = r.snappedEdgeP1.clone().add(r.snappedEdgeP2).multiplyScalar(0.5)
        const dm = px(mid)
        const edge: [THREE.Vector3, THREE.Vector3] = [r.snappedEdgeP1.clone(), r.snappedEdgeP2.clone()]
        if (dm <= tolPx) offer(100 + dm, { point: mid, kind: 'meio', edge, modelId: r.modelId, localId: r.localId })
        const d = px(r.point)
        if (d <= tolPx * 0.75) offer(200 + d, { point: r.point.clone(), kind: 'aresta', edge, modelId: r.modelId, localId: r.localId })
      }
    }
    if (best) return (best as { res: SnapResult }).res
    return { point: face.point.clone(), kind: 'face', modelId: face.modelId, localId: face.localId }
  }

  async rectSelect(a: { x: number; y: number }, b: { x: number; y: number }, fullyIncluded: boolean): Promise<ModelIdMap> {
    const out: ModelIdMap = new Map()
    const topLeft = new THREE.Vector2(Math.min(a.x, b.x), Math.min(a.y, b.y))
    const bottomRight = new THREE.Vector2(Math.max(a.x, b.x), Math.max(a.y, b.y))
    for (const [id, model] of this.fragments.list) {
      if (this.desired.hiddenModels.has(id)) continue
      const res = await model.rectangleRaycast({
        camera: this.world.camera.three,
        dom: this.world.renderer!.three.domElement,
        topLeft,
        bottomRight,
        fullyIncluded
      })
      if (res?.localIds.length) {
        const hidden = this.desired.hidden.get(id)
        const ids = hidden ? res.localIds.filter((x) => !hidden.has(x)) : res.localIds
        if (ids.length) out.set(id, new Set(ids))
      }
    }
    return out
  }

  // ---------- Estado visual ----------

  setVisuals(v: Visuals) {
    this.desired = v
    this.dirty = true
    this.applying = this.applying.then(() => this.flush()).catch((e) => console.error('[viewer] visuals', e))
    return this.applying
  }

  private async flush() {
    if (!this.dirty || this.disposed) return
    this.dirty = false
    const want = this.desired
    const have = this.applied
    const tasks: Promise<unknown>[] = []

    for (const [modelId, model] of this.fragments.list) {
      const all = this.allIds.get(modelId) ?? []
      // 1) visibilidade
      const modelHidden = want.hiddenModels.has(modelId)
      const wasModelHidden = have.hiddenModels.has(modelId)
      const wantHidden = want.hidden.get(modelId) ?? new Set<number>()
      const hadHidden = have.hidden.get(modelId) ?? new Set<number>()
      if (modelHidden !== wasModelHidden) {
        if (modelHidden) tasks.push(model.setVisible(undefined, false))
        else {
          tasks.push(model.setVisible(undefined, true).then(() => (wantHidden.size ? model.setVisible([...wantHidden], false) : undefined)))
        }
      } else if (!modelHidden) {
        const toHide = [...wantHidden].filter((x) => !hadHidden.has(x))
        const toShow = [...hadHidden].filter((x) => !wantHidden.has(x))
        if (toHide.length) tasks.push(model.setVisible(toHide, false))
        if (toShow.length) tasks.push(model.setVisible(toShow, true))
      }

      // 2) cores + seleção (mesma camada de destaque). Recalcula só o que mudou.
      const wantColor = colorOf(want, modelId)
      const hadColor = colorOf(have, modelId)
      const wantSel = want.selection.get(modelId) ?? new Set<number>()
      const hadSel = have.selection.get(modelId) ?? new Set<number>()
      const changed = new Set<number>()
      for (const [id, c] of wantColor) if (hadColor.get(id) !== c) changed.add(id)
      for (const [id] of hadColor) if (!wantColor.has(id)) changed.add(id)
      for (const id of wantSel) if (!hadSel.has(id)) changed.add(id)
      for (const id of hadSel) if (!wantSel.has(id)) changed.add(id)
      if (changed.size) {
        const ids = [...changed]
        const reset = changed.size > all.length * 0.5 ? model.resetHighlight(undefined).then(() => [...wantColor.keys(), ...wantSel]) : model.resetHighlight(ids).then(() => ids)
        tasks.push(
          reset.then(async (touched) => {
            const groups = new Map<string, number[]>()
            for (const id of new Set(touched)) {
              if (wantSel.has(id)) continue
              const c = wantColor.get(id)
              if (!c) continue
              if (!groups.has(c)) groups.set(c, [])
              groups.get(c)!.push(id)
            }
            // todas as cores de uma vez (centenas de valores num filtro de cor): esperar uma a uma demorava ~1 s
            await Promise.all(
              [...groups].map(([c, list]) => model.highlight(list, { color: new THREE.Color(c), opacity: 1, transparent: false, renderedFaces: 0 } as FRAGS.MaterialDefinition))
            )
            const sel = [...wantSel].filter((x) => new Set(touched).has(x))
            if (sel.length) await model.highlight(sel, { color: SELECT_COLOR, opacity: 1, transparent: false, renderedFaces: 0 } as FRAGS.MaterialDefinition)
          })
        )
      }

      // 3) transparência
      const wantGhost = want.ghosted.get(modelId) ?? new Set<number>()
      const hadGhost = have.ghosted.get(modelId) ?? new Set<number>()
      if (want.ghostOpacity !== have.ghostOpacity || !sameSet(wantGhost, hadGhost)) {
        tasks.push(model.resetOpacity(undefined).then(() => (wantGhost.size ? model.setOpacity([...wantGhost], want.ghostOpacity) : undefined)))
      }
    }
    await Promise.all(tasks)
    this.applied = cloneVisuals(want)
    await this.fragments.core.update(true)
    this.requestRender()
    if (this.dirty) await this.flush()
  }

  // ---------- Cortes ----------

  private setupClipper() {
    this.clipper = this.components.get(OBC.Clipper)
    this.clipper.enabled = false
    this.clipper.visible = true
    const controls = this.world.camera.controls
    this.clipper.onBeforeDrag.add(() => (controls.enabled = false))
    this.clipper.onAfterDrag.add(() => {
      controls.enabled = true
      this.onClipChange?.()
    })
    this.clipper.onAfterCreate.add(() => this.onClipChange?.())
    this.clipper.onAfterDelete.add(() => this.onClipChange?.())
    try {
      const styler = this.components.get(OBF.ClipStyler)
      styler.world = this.world
    } catch {
      /* sem preenchimento de corte */
    }
  }

  setClipTool(active: boolean) {
    this.clipper.enabled = active
    this.requestRender()
  }

  /** Plano livre na face sob o cursor (duplo clique com a ferramenta de corte). */
  async createPlaneAtCursor() {
    await this.clipper.create(this.world)
    this.requestRender()
  }

  addPlane(normal: THREE.Vector3, point: THREE.Vector3, visible = true) {
    const id = this.clipper.createFromNormalAndCoplanarPoint(this.world, normal, point)
    const plane = this.clipper.list.get(id)
    if (plane) plane.visible = visible
    this.requestRender()
    this.onClipChange?.()
    return id
  }

  addAxisPlane(axis: 'x' | 'y' | 'z') {
    const box = this.sceneBox()
    if (box.isEmpty()) return
    const center = box.getCenter(new THREE.Vector3())
    // eixo Z do IFC = Y do Three
    const normal = axis === 'x' ? new THREE.Vector3(-1, 0, 0) : axis === 'y' ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, -1, 0)
    return this.addPlane(normal, center)
  }

  updatePlane(id: string, normal: THREE.Vector3, point: THREE.Vector3) {
    const plane = this.clipper.list.get(id)
    if (!plane) return
    plane.setFromNormalAndCoplanarPoint(normal, point)
    plane.update()
    this.requestRender()
  }

  setPlaneVisible(id: string, visible: boolean) {
    const p = this.clipper.list.get(id)
    if (p) p.visible = visible
    this.requestRender()
  }

  flipPlane(id: string) {
    const p = this.clipper.list.get(id)
    if (!p) return
    this.updatePlane(id, p.normal.clone().negate(), p.origin.clone())
    this.onClipChange?.()
  }

  async deletePlane(id: string) {
    await this.clipper.delete(this.world, id)
    this.requestRender()
    this.onClipChange?.()
  }

  clearPlanes() {
    this.clipper.deleteAll()
    this.requestRender()
    this.onClipChange?.()
  }

  planes() {
    return [...this.clipper.list].map(([id, p]) => ({ id, normal: p.normal.clone(), point: p.origin.clone(), visible: p.visible }))
  }

  async storeyBox(modelId: string, localIds: number[]) {
    const model = this.fragments.list.get(modelId)
    if (!model || !localIds.length) return null
    return model.getMergedBox(localIds)
  }

  // ---------- Medições ----------

  setMeasureTool(kind: MeasureKind | null) {
    for (const [k, m] of Object.entries(this.measures)) {
      if (k !== kind && m) {
        m.cancelCreation()
        m.enabled = false
      }
    }
    this.activeMeasure = kind
    this.ruler.setEnabled(kind === 'length')
    if (!kind || kind === 'length') return
    let m = this.measures[kind]
    if (!m) {
      m = kind === 'area' ? this.components.get(OBF.AreaMeasurement) : this.components.get(OBF.AngleMeasurement)
      m.world = this.world
      m.color = new THREE.Color('#e6453a')
      try {
        m.units = 'm' as never
        m.rounding = 2
      } catch {
        /* unidades padrão */
      }
      m.list.onItemAdded.add(() => this.onMeasuresChange?.())
      m.list.onItemDeleted.add(() => this.onMeasuresChange?.())
      this.measures[kind] = m
    }
    m.enabled = true
    this.requestRender()
  }

  /**
   * Clique da medição. A biblioteca usa o ponto que o "vertex picker" (seleção pela placa de vídeo)
   * calculou ao mover o mouse; quando ele não acha nada, usa o ponto da seleção comum (raycast do
   * Fragments, que acerta a geometria) — assim a medição nunca "ignora" um clique em cima da peça.
   */
  async measureClick(clientX?: number, clientY?: number, shift = false) {
    if (this.activeMeasure === 'length') {
      if (clientX !== undefined && clientY !== undefined) await this.rulerMove(clientX, clientY, shift)
      this.ruler.click()
      return
    }
    const m = this.activeMeasure ? this.measures[this.activeMeasure] : null
    if (!m) return
    const mm = m as unknown as { lastPick: unknown }
    if (!mm.lastPick && clientX !== undefined && clientY !== undefined) {
      const hit = await this.pick(clientX, clientY)
      if (hit) mm.lastPick = { point: hit.point.clone(), normal: hit.normal?.clone(), localId: hit.localId, distance: hit.point.distanceTo(this.world.camera.three.position) }
    }
    await m.create()
    this.requestRender()
  }

  /** Mouse em cima do modelo com a régua: encaixe + linha ao vivo (a última chamada vence). */
  async rulerMove(clientX: number, clientY: number, shift: boolean) {
    if (this.activeMeasure !== 'length') return
    const seq = ++this.rulerSeq
    const snap = await this.snapPick(clientX, clientY)
    if (seq !== this.rulerSeq) return
    const ray = new THREE.Raycaster()
    const rect = this.world.renderer!.three.domElement.getBoundingClientRect()
    ray.setFromCamera(new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1), this.world.camera.three)
    this.ruler.hover(snap, shift, ray.ray)
  }

  rulerList(): RulerMeasure[] {
    return this.ruler?.list() ?? []
  }

  measureEnd() {
    if (this.activeMeasure === 'length') return this.ruler.cancel()
    const m = this.activeMeasure ? this.measures[this.activeMeasure] : null
    if (!m) return
    m.endCreation()
    this.requestRender()
  }

  measureCancel() {
    if (this.activeMeasure === 'length') return this.ruler.cancel()
    const m = this.activeMeasure ? this.measures[this.activeMeasure] : null
    m?.cancelCreation()
    this.requestRender()
  }

  measureCount() {
    return Object.values(this.measures).reduce((n, m) => n + (m?.list.size ?? 0), 0) + (this.ruler?.list().length ?? 0)
  }

  measureValues(): { kind: MeasureKind; value: string }[] {
    const out: { kind: MeasureKind; value: string }[] = []
    for (const [kind, m] of Object.entries(this.measures) as [MeasureKind, OBF.LengthMeasurement][]) {
      if (!m) continue
      for (const item of m.list) {
        const it = item as unknown as { value?: number; rawValue?: number; label?: { value?: string } }
        const v = it.value ?? it.rawValue
        out.push({ kind, value: typeof v === 'number' ? v.toFixed(2) : (it.label?.value ?? '—') })
      }
    }
    return out
  }

  clearMeasures() {
    for (const m of Object.values(this.measures)) m?.list.clear()
    this.ruler?.clear()
    this.requestRender()
    this.onMeasuresChange?.()
  }

  // ---------- Anotações de texto (presas no 3D) ----------

  addAnnotation(point: THREE.Vector3, text: string, color: string) {
    const el = document.createElement('div')
    el.className = 'po-annotation'
    el.textContent = text
    el.style.setProperty('--ann', color)
    const obj = new CSS2DObject(el)
    obj.position.copy(point)
    obj.userData = { text, color }
    this.world.scene.three.add(obj)
    this.annotations.push(obj)
    this.requestRender()
  }

  annotationsList() {
    return this.annotations.map((a) => ({ point: a.position.toArray() as [number, number, number], text: a.userData.text as string, color: a.userData.color as string }))
  }

  clearAnnotations() {
    for (const a of this.annotations) {
      a.element.remove()
      a.removeFromParent()
    }
    this.annotations = []
    this.requestRender()
  }

  // ---------- Captura ----------

  snapshot(width = 360): string {
    const r = this.world.renderer!
    r.three.render(this.world.scene.three, this.world.camera.three)
    const src = r.three.domElement
    const ratio = src.height / src.width
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = Math.round(width * ratio)
    const ctx = canvas.getContext('2d')!
    const bg = getComputedStyle(this.container)
    const top = bg.getPropertyValue('--viewport-top').trim() || '#ffffff'
    const bottom = bg.getPropertyValue('--viewport-bottom').trim() || '#e7e8ee'
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height)
    grad.addColorStop(0, top)
    grad.addColorStop(1, bottom)
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.82)
  }

  measureFps(ms = 2000): Promise<number> {
    return new Promise((resolve) => {
      let frames = 0
      const start = performance.now()
      const loop = () => {
        frames++
        this.world.renderer!.three.render(this.world.scene.three, this.world.camera.three)
        if (performance.now() - start < ms) requestAnimationFrame(loop)
        else resolve((frames * 1000) / (performance.now() - start))
      }
      requestAnimationFrame(loop)
    })
  }

  resize() {
    this.world.renderer?.resize()
    this.ruler?.updateResolution()
    this.world.camera.updateAspect()
    this.requestRender()
  }

  dispose() {
    this.disposed = true
    this.stopWalkLoop()
    if (this.busyTimer) clearInterval(this.busyTimer)
    this.container?.removeEventListener('pointermove', this.onPointerMove)
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('blur', this.onBlur)
    try {
      this.components.dispose()
    } catch (e) {
      console.warn('[viewer] dispose', e)
    }
  }

  // ---------- auxiliares ----------

  private setupPivot() {
    const geo = new THREE.SphereGeometry(1, 16, 12)
    const mat = new THREE.MeshBasicMaterial({ color: 0xf2a900, depthTest: false, transparent: true, opacity: 0.9 })
    this.pivot = new THREE.Mesh(geo, mat)
    this.pivot.renderOrder = 999
    this.pivot.visible = false
    this.world.scene.three.add(this.pivot)
  }
}

// ---------- utilidades ----------

export function emptyVisuals(): Visuals {
  return { hiddenModels: new Set(), hidden: new Map(), colors: new Map(), ghosted: new Map(), ghostOpacity: 0.15, selection: new Map() }
}

function cloneMap(m: ModelIdMap): ModelIdMap {
  return new Map([...m].map(([k, v]) => [k, new Set(v)]))
}

function cloneVisuals(v: Visuals): Visuals {
  return {
    hiddenModels: new Set(v.hiddenModels),
    hidden: cloneMap(v.hidden),
    colors: new Map([...v.colors].map(([c, m]) => [c, cloneMap(m)])),
    ghosted: cloneMap(v.ghosted),
    ghostOpacity: v.ghostOpacity,
    selection: cloneMap(v.selection)
  }
}

function colorOf(v: Visuals, modelId: string): Map<number, string> {
  const out = new Map<number, string>()
  for (const [c, m] of v.colors) for (const id of m.get(modelId) ?? []) out.set(id, c)
  return out
}

function sameSet(a: Set<number>, b: Set<number>) {
  if (a.size !== b.size) return false
  for (const x of a) if (!b.has(x)) return false
  return true
}

export function toRecord(map: ModelIdMap): OBC.ModelIdMap {
  const out: OBC.ModelIdMap = {}
  for (const [k, v] of map) out[k] = new Set(v)
  return out
}

function findModelIdOf(fragments: OBC.FragmentsManager, obj: THREE.Object3D): string | null {
  let cur: THREE.Object3D | null = obj
  while (cur) {
    for (const [id, model] of fragments.list) if (model.object === cur) return id
    cur = cur.parent
  }
  return null
}

export function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
}

/**
 * Resolução da imagem parada. Na qualidade alta desenha em pelo menos 2× e o navegador reduz
 * para a tela (supersampling): é o que tira o serrilhado de bordas e linhas de contorno.
 * Em movimento a resolução cai (setLowRes), então a fluidez não muda.
 */
export function restPixelRatio(quality: 'alta' | 'media' | 'baixa') {
  const dpr = Math.max(1, window.devicePixelRatio || 1)
  if (quality === 'baixa') return 1
  if (quality === 'media') return Math.min(dpr * 1.5, 2)
  return Math.min(Math.max(dpr * 2, 2), 2.5)
}

export function mapSize(m: ModelIdMap) {
  let n = 0
  for (const [, s] of m) n += s.size
  return n
}
