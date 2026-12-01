import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Ruler, ifcDelta } from './ruler'

const constrain = (a: THREE.Vector3, p: THREE.Vector3, force = false, ray?: THREE.Ray) => Ruler.prototype.constrain.call({}, a, p, force, ray)

describe('régua', () => {
  it('ΔX/ΔY/ΔZ no sistema do IFC (Z para cima)', () => {
    const d = ifcDelta(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 2, -3))
    expect(d).toEqual({ dx: 1, dy: 3, dz: 2 })
  })
  it('fica reta sozinha quando quase alinhada a um eixo', () => {
    const a = new THREE.Vector3(1, 1, 1)
    const r = constrain(a, new THREE.Vector3(5, 1.1, 1))
    expect(r.axis).toBe('x')
    expect(r.b.y).toBeCloseTo(1)
    expect(r.b.x).toBeCloseTo(5)
    const v = constrain(a, new THREE.Vector3(1.05, 4, 1))
    expect(v.axis).toBe('z')
    expect(v.b.toArray().map((n) => +n.toFixed(6))).toEqual([1, 4, 1])
  })
  it('não trava quando está longe dos eixos', () => {
    const r = constrain(new THREE.Vector3(), new THREE.Vector3(3, 2, 1))
    expect(r.axis).toBeNull()
  })
  it('Shift força o eixo mais próximo', () => {
    const r = constrain(new THREE.Vector3(), new THREE.Vector3(3, 2, 1), true)
    expect(r.axis).toBe('x')
    expect(r.b.toArray()).toEqual([3, 0, 0])
  })
  it('Shift com o cursor no vazio usa o ponto da reta mais perto do raio', () => {
    // raio vertical passando por x = 4: o ponto mais perto no eixo X a partir da origem é x = 4
    const ray = new THREE.Ray(new THREE.Vector3(4, 10, 0.5), new THREE.Vector3(0, -1, 0))
    const r = constrain(new THREE.Vector3(), new THREE.Vector3(3, 2, 1), true, ray)
    expect(r.axis).toBe('x')
    expect(r.b.x).toBeCloseTo(4)
  })
})
