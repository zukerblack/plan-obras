import * as THREE from 'three'
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js'
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js'
import type { SnapKind, SnapResult } from './engine'

/**
 * Régua (medir distância) estilo Trimble Connect:
 * - encaixa em vértice, ponto médio, aresta ou face (marcador mostra o tipo);
 * - mostra a linha "ao vivo" do 1º ponto até o cursor, com a medida;
 * - trava num eixo (linha reta) sozinha quando a linha fica quase alinhada a X, Y ou Z, ou sempre com Shift;
 * - mostra as componentes ΔX, ΔY, ΔZ (coordenadas do IFC: Z para cima) em vermelho, verde e azul.
 */

export type Axis = 'x' | 'y' | 'z'
export interface RulerMeasure {
  id: number
  a: THREE.Vector3
  b: THREE.Vector3
  axis: Axis | null
  /** em metros, no sistema do IFC (Z vertical) */
  total: number
  dx: number
  dy: number
  dz: number
}

// eixos no sistema da cena (Y para cima). IFC: X = x, Y = -z, Z = y
const AXES: Record<Axis, THREE.Vector3> = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 0, -1), z: new THREE.Vector3(0, 1, 0) }
const AXIS_COLOR: Record<Axis, number> = { x: 0xe0342b, y: 0x2e9e3e, z: 0x2f6fd6 }
const AXIS_CSS: Record<Axis, string> = { x: '#e0342b', y: '#2e9e3e', z: '#2f6fd6' }
const MAIN = 0xff7a00
const AUTO_LOCK_DEG = 4

export const fmtM = (v: number) => `${v.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} m`
export function ifcDelta(a: THREE.Vector3, b: THREE.Vector3) {
  const d = b.clone().sub(a)
  return { dx: d.x, dy: -d.z, dz: d.y }
}

function label(text: string, cls: string, color?: string) {
  const outer = document.createElement('div')
  const el = document.createElement('div')
  el.className = cls
  el.textContent = text
  if (color) el.style.setProperty('--c', color)
  outer.appendChild(el)
  return new CSS2DObject(outer)
}

export class Ruler {
  readonly group = new THREE.Group()
  private items: { m: RulerMeasure; obj: THREE.Group }[] = []
  private nextId = 1
  private a: THREE.Vector3 | null = null
  private preview = new THREE.Group()
  private marker: CSS2DObject
  private last: { snap: SnapResult | null; b: THREE.Vector3 | null; axis: Axis | null } = { snap: null, b: null, axis: null }
  enabled = false
  onChange?: () => void

  constructor(
    private resolution: () => THREE.Vector2,
    private render: () => void
  ) {
    this.group.name = 'po-ruler'
    this.group.add(this.preview)
    const outer = document.createElement('div')
    outer.appendChild(document.createElement('div'))
    this.marker = new CSS2DObject(outer)
    this.marker.visible = false
    this.group.add(this.marker)
  }

  get started() {
    return !!this.a
  }

  list(): RulerMeasure[] {
    return this.items.map((i) => i.m)
  }

  private line(points: THREE.Vector3[], color: number, width: number, dashed = false) {
    const g = new LineGeometry()
    g.setPositions(points.flatMap((p) => [p.x, p.y, p.z]))
    const mat = new LineMaterial({ color, linewidth: width, dashed, dashSize: 0.08, gapSize: 0.05, depthTest: false, transparent: true, worldUnits: false })
    mat.resolution.copy(this.resolution())
    const l = new Line2(g, mat)
    if (dashed) l.computeLineDistances()
    l.renderOrder = 999
    return l
  }

  /** Desenha uma medição (linha principal, componentes e rótulos) num grupo. */
  private draw(a: THREE.Vector3, b: THREE.Vector3, axis: Axis | null, live: boolean): THREE.Group {
    const g = new THREE.Group()
    const total = a.distanceTo(b)
    const { dx, dy, dz } = ifcDelta(a, b)
    g.add(this.line([a, b], axis ? AXIS_COLOR[axis] : MAIN, live ? 2.5 : 3))
    g.add(label('', 'po-ruler-dot'))
    g.add(label('', 'po-ruler-dot'))
    ;(g.children[1] as CSS2DObject).position.copy(a)
    ;(g.children[2] as CSS2DObject).position.copy(b)
    const main = label(fmtM(total), 'po-ruler-label', axis ? AXIS_CSS[axis] : '#ff7a00')
    main.position.copy(a).add(b).multiplyScalar(0.5)
    g.add(main)
    // componentes (só quando a linha não é reta num eixo)
    if (!axis && total > 1e-6) {
      const p1 = a.clone().add(AXES.x.clone().multiplyScalar(dx))
      const p2 = p1.clone().add(AXES.y.clone().multiplyScalar(dy))
      const legs: [THREE.Vector3, THREE.Vector3, Axis, number][] = [
        [a, p1, 'x', dx],
        [p1, p2, 'y', dy],
        [p2, b, 'z', dz]
      ]
      for (const [s, e, ax, v] of legs) {
        if (Math.abs(v) < 0.0005) continue
        g.add(this.line([s, e], AXIS_COLOR[ax], 1.5, true))
        const l = label(`Δ${ax.toUpperCase()} ${fmtM(Math.abs(v))}`, 'po-ruler-leg', AXIS_CSS[ax])
        l.position.copy(s).add(e).multiplyScalar(0.5)
        g.add(l)
      }
    }
    return g
  }

  private clearGroup(g: THREE.Group) {
    g.traverse((o) => {
      if (o instanceof CSS2DObject) o.element.remove()
      if (o instanceof Line2) {
        o.geometry.dispose()
        ;(o.material as LineMaterial).dispose()
      }
    })
    g.clear()
  }

  private setMarker(snap: SnapResult | null, axis: Axis | null) {
    if (!snap) {
      this.marker.visible = false
      return
    }
    this.marker.visible = true
    this.marker.position.copy(snap.point)
    const el = this.marker.element.firstElementChild as HTMLDivElement
    el.className = `po-snap po-snap-${snap.kind}`
    el.title = SNAP_LABEL[snap.kind]
    el.style.setProperty('--c', axis ? AXIS_CSS[axis] : '#ff7a00')
  }

  /** Aplica a trava de eixo: automática perto de um eixo ou forçada (Shift). */
  constrain(a: THREE.Vector3, p: THREE.Vector3, force: boolean, ray?: THREE.Ray): { b: THREE.Vector3; axis: Axis | null } {
    const d = p.clone().sub(a)
    const len = d.length()
    if (len < 1e-9) return { b: p.clone(), axis: null }
    let best: Axis = 'x'
    let bestDot = -1
    for (const ax of ['x', 'y', 'z'] as Axis[]) {
      const dot = Math.abs(d.dot(AXES[ax])) / len
      if (dot > bestDot) (bestDot = dot), (best = ax)
    }
    const near = Math.acos(Math.min(1, bestDot)) * (180 / Math.PI) <= AUTO_LOCK_DEG
    if (!force && !near) return { b: p.clone(), axis: null }
    const dir = AXES[best]
    let t = d.dot(dir)
    // forçado e cursor no vazio: ponto da reta do eixo mais perto do raio do cursor
    if (force && ray && !near) {
      const w0 = a.clone().sub(ray.origin)
      const bb = dir.dot(ray.direction)
      const denom = 1 - bb * bb
      if (denom > 1e-6) t = (bb * ray.direction.dot(w0) - dir.dot(w0)) / denom
    }
    return { b: a.clone().add(dir.clone().multiplyScalar(t)), axis: best }
  }

  /** Movimento do mouse: marcador de encaixe e linha ao vivo. */
  hover(snap: SnapResult | null, force: boolean, ray?: THREE.Ray) {
    if (!this.enabled) return
    let b: THREE.Vector3 | null = null
    let axis: Axis | null = null
    if (this.a && (snap || (force && ray))) {
      // sem peça sob o cursor: ponto do raio do cursor na profundidade do 1º ponto
      const p = snap?.point ?? ray!.closestPointToPoint(this.a, new THREE.Vector3())
      const r = this.constrain(this.a, p, force, ray)
      b = r.b
      axis = r.axis
    }
    this.last = { snap, b, axis }
    this.setMarker(snap ? { ...snap, point: b ?? snap.point } : null, axis)
    this.clearGroup(this.preview)
    if (this.a && b) this.preview.add(this.draw(this.a, b, axis, true))
    this.render()
  }

  /** Clique: 1º ponto ou fecha a medição. Devolve true quando criou uma medição. */
  click(): boolean {
    const { snap, b, axis } = this.last
    if (!this.a) {
      if (!snap) return false
      this.a = snap.point.clone()
      return false
    }
    if (!b || b.distanceTo(this.a) < 1e-6) return false
    const { dx, dy, dz } = ifcDelta(this.a, b)
    const m: RulerMeasure = { id: this.nextId++, a: this.a.clone(), b: b.clone(), axis, total: this.a.distanceTo(b), dx, dy, dz }
    const obj = this.draw(m.a, m.b, axis, false)
    this.group.add(obj)
    this.items.push({ m, obj })
    this.a = null
    this.clearGroup(this.preview)
    this.render()
    this.onChange?.()
    return true
  }

  cancel() {
    this.a = null
    this.clearGroup(this.preview)
    this.render()
  }

  setEnabled(on: boolean) {
    this.enabled = on
    if (!on) {
      this.cancel()
      this.marker.visible = false
    }
    this.render()
  }

  remove(id: number) {
    const i = this.items.findIndex((x) => x.m.id === id)
    if (i < 0) return
    this.clearGroup(this.items[i].obj)
    this.items[i].obj.removeFromParent()
    this.items.splice(i, 1)
    this.render()
    this.onChange?.()
  }

  clear() {
    for (const it of this.items) {
      this.clearGroup(it.obj)
      it.obj.removeFromParent()
    }
    this.items = []
    this.cancel()
    this.onChange?.()
  }

  /** Atualiza a espessura das linhas quando a janela muda de tamanho. */
  updateResolution() {
    const r = this.resolution()
    this.group.traverse((o) => {
      if (o instanceof Line2) (o.material as LineMaterial).resolution.copy(r)
    })
  }
}

export const SNAP_LABEL: Record<SnapKind, string> = { vertice: 'Vértice', meio: 'Ponto médio', aresta: 'Aresta', face: 'Face' }
