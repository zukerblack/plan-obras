import { afterEach, describe, expect, it } from 'vitest'
import type { IndexElement, ScheduleTask } from '@shared/types'
import { fileStatuses, registerStatuses, statusLabel, statusWeight } from './statuses'
import { numericFields, suggestSumFields, sumByStatus } from './sum'
import { summarize } from './built'
import { taskProgress } from './schedule'
import { simulate } from './sim4d'
import { assemblyStatus } from './assembly'
import { colorScale, runFilter } from './query'

const fab = { key: 'st-fab', label: 'Fabricado', color: '#2f6fd6', progress: 30 }
const pint = { key: 'st-pint', label: 'Pintado', color: '#8e44ad', progress: 60 }
const fileA = { built: { statuses: [{ key: 'nao-iniciado', label: 'x', color: '#000', progress: 0 }, fab, pint] } }

afterEach(() => registerStatuses([]))

describe('status criados por IFC', () => {
  it('lista do IFC mantém os 3 padrão (fixos) e acrescenta os criados', () => {
    const l = fileStatuses(fileA)
    expect(l.map((s) => s.key)).toEqual(['nao-iniciado', 'st-fab', 'st-pint', 'em-execucao', 'construido'])
    expect(l[0].label).toBe('Não iniciado') // padrão não é renomeado
    expect(fileStatuses(undefined)).toHaveLength(3)
  })
  it('registro global resolve nome e peso de status criados', () => {
    registerStatuses([fileA])
    expect(statusLabel('st-fab')).toBe('Fabricado')
    expect(statusWeight('st-pint')).toBe(0.6)
    expect(statusWeight('construido')).toBe(1)
    expect(statusLabel('desconhecido')).toBe('desconhecido')
  })
  it('avanço, cronograma, 4D, conjunto e filtro usam o peso/nome do status criado', () => {
    registerStatuses([fileA])
    const st = (g: string) => (g === 'G1' ? 'st-fab' : g === 'G2' ? 'construido' : 'nao-iniciado')
    const refs = [1, 2, 3, 4].map((id) => ({ modelId: 'm', fileName: 'A.ifc', el: { id, g: `G${id}`, c: 'IfcBeam', s: 'T', p: {} } as IndexElement }))
    // (0,3 + 1) / 4
    expect(summarize(refs, st, 'pavimento', 'quantidade').total.percent).toBe(32.5)
    expect(taskProgress(new Set(['G1', 'G2']), st)).toBe(65)
    const task: ScheduleTask = { id: 't', projectId: 'p', code: '1', name: 't', start: '2026-01-01', end: '2026-01-31', order: 0 }
    expect(simulate([task], new Map([['t', new Set(['G1', 'G2'])]]), '2026-03-01', true, st).get('G1')).toBe('atrasado')
    expect(assemblyStatus(['G1', 'G1'], st)).toBe('st-fab')
    expect(assemblyStatus(['G1', 'G3'], st)).toBe('em-execucao')
    expect(runFilter(refs, { mode: 'and', rules: [{ field: '@status', op: 'eq', value: 'Fabricado' }] }, st).map((r) => r.el.id)).toEqual([1])
  })
})

describe('cores por valor', () => {
  it('cada valor tem uma cor própria mesmo com centenas de valores (hex)', () => {
    const values = Array.from({ length: 481 }, (_, i) => ({ value: `EC${i}`, count: 1 }))
    const scale = colorScale(values)
    const colors = [...scale.values()]
    expect(colors.every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true)
    expect(new Set(colors).size).toBe(481)
  })
  it('valores numéricos viram faixa contínua em hex', () => {
    const scale = colorScale(Array.from({ length: 30 }, (_, i) => ({ value: String(i), count: 1 })))
    expect(scale.get('0')).toMatch(/^#[0-9a-f]{6}$/)
    expect(scale.get('0')).not.toBe(scale.get('29'))
  })
})

describe('somador por status', () => {
  const els: IndexElement[] = [
    { id: 1, g: 'G1', c: 'IfcBeam', p: { 'Tekla Quantity': { Weight: 100.5, Length: 3 }, Info: { Ref: 'A1' } } },
    { id: 2, g: 'G2', c: 'IfcBeam', p: { 'Tekla Quantity': { Weight: '49,5' } } },
    { id: 3, g: 'G3', c: 'IfcPlate', p: { 'Tekla Quantity': { Weight: 10 } } },
    { id: 4, g: 'G4', c: 'IfcElementAssembly', p: { 'Tekla Quantity': { Weight: 160 } } },
    { id: 5, g: 'G5', c: 'IfcPlate', p: {} }
  ]
  const index = { schema: 'IFC2X3', meta: {}, storeys: [], tree: [], elements: els }
  it('acha os parâmetros numéricos e sugere o peso primeiro', () => {
    const fields = numericFields(index).map((f) => f.key)
    expect(fields).toEqual(['Tekla Quantity.Length', 'Tekla Quantity.Weight'])
    expect(suggestSumFields(fields)[0]).toBe('Tekla Quantity.Weight')
  })
  it('soma por status, sem o IfcElementAssembly (não soma em dobro)', () => {
    const st = (g: string) => (g === 'G3' ? 'nao-iniciado' : 'construido')
    const r = sumByStatus(els, 'Tekla Quantity.Weight', st)
    expect(r.rows.get('construido')).toEqual({ status: 'construido', count: 2, sum: 150 })
    expect(r.rows.get('nao-iniciado')!.sum).toBe(10)
    expect(r.total.sum).toBe(160)
    expect(r.missing).toBe(1)
  })
})
