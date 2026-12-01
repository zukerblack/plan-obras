import { describe, expect, it } from 'vitest'
import type { BuiltStatus, IndexElement, ModelIndex } from '@shared/types'
import {
  assemblyItems,
  assemblyMembers,
  assemblyStatus,
  buildAssemblyIndex,
  partFieldFor,
  partsSummary,
  resolveAssemblyRule,
  suggestAssemblyFields,
  suggestPartFields
} from './assembly'

const el = (id: number, c: string, mark?: string): IndexElement => ({ id, g: `G${id}`, c, p: mark ? { 'Tekla Common': { 'Assembly mark': mark } } : {} })

// Dois conjuntos físicos iguais (mesma marca C1) + um conjunto C2 + uma peça solta.
const index: ModelIndex = {
  schema: 'IFC2X3',
  meta: {},
  storeys: [],
  elements: [
    el(10, 'IfcElementAssembly'),
    el(11, 'IfcBeam', 'C1'),
    el(12, 'IfcPlate', 'C1'),
    el(20, 'IfcElementAssembly'),
    el(21, 'IfcBeam', 'C1'),
    el(22, 'IfcPlate', 'C1'),
    el(30, 'IfcElementAssembly'),
    el(31, 'IfcColumn', 'C2'),
    el(40, 'IfcMechanicalFastener'),
    el(50, 'IfcBeam', 'TC1')
  ],
  tree: [
    {
      id: 1,
      c: 'IfcProject',
      ch: [
        {
          id: 2,
          c: 'IfcBuildingStorey',
          ch: [
            {
              id: 10,
              c: 'IfcElementAssembly',
              ch: [
                { id: 11, c: 'IfcBeam' },
                { id: 12, c: 'IfcPlate' }
              ]
            },
            {
              id: 20,
              c: 'IfcElementAssembly',
              ch: [
                { id: 21, c: 'IfcBeam' },
                { id: 22, c: 'IfcPlate' }
              ]
            },
            { id: 30, c: 'IfcElementAssembly', ch: [{ id: 31, c: 'IfcColumn' }] },
            { id: 40, c: 'IfcMechanicalFastener' },
            // conjunto de uma peça só, exportado sem IfcElementAssembly (ex.: terça TC1)
            { id: 50, c: 'IfcBeam' }
          ]
        }
      ]
    }
  ]
}

describe('conjuntos', () => {
  it('agregação do IFC: cada conjunto físico separado', () => {
    const ai = buildAssemblyIndex(index, { mode: 'ifc' })
    // 3 agregações + a peça solta TC1 (o parafuso solto não vira conjunto)
    expect(ai.groups).toHaveLength(4)
    expect(assemblyMembers(ai, 12).sort()).toEqual([10, 11, 12])
    expect(assemblyMembers(ai, 40)).toEqual([40])
    expect(assemblyMembers(ai, 50)).toEqual([50])
    expect(ai.groups.some((g) => g.includes(40))).toBe(false)
  })
  it('por parâmetro: todas as peças com a mesma marca', () => {
    const ai = buildAssemblyIndex(index, { mode: 'param', field: 'Tekla Common.Assembly mark' })
    expect(assemblyMembers(ai, 11).sort()).toEqual([11, 12, 21, 22])
    expect(assemblyMembers(ai, 31)).toEqual([31])
  })
  it('automático prefere a agregação; sem ela, usa o Assembly mark', () => {
    expect(resolveAssemblyRule(undefined, index).method).toBe('ifc')
    const flat = { ...index, tree: [{ id: 1, c: 'IfcProject', ch: index.elements.map((e) => ({ id: e.id, c: e.c })) }] }
    expect(resolveAssemblyRule({ mode: 'auto' }, flat)).toEqual({ method: 'param', field: 'Tekla Common.Assembly mark' })
  })
  it('desligado seleciona só a peça', () => {
    expect(assemblyMembers(buildAssemblyIndex(index, { mode: 'off' }), 11)).toEqual([11])
  })
  it('lista de conjuntos: nome pelo Assembly mark, um item por conjunto físico', () => {
    const ai = buildAssemblyIndex(index, { mode: 'ifc' })
    const items = assemblyItems(index, ai, undefined)
    expect(items.map((i) => i.label)).toEqual(['C1', 'C1', 'C2', 'TC1'])
    expect(items[0].gids.sort()).toEqual(['G10', 'G11', 'G12'])
    const byName = assemblyItems(index, ai, { mode: 'ifc', labelField: '@assembly' })
    expect(byName[0].label).toBe('Conjunto #10')
  })
  it('status do conjunto pelas peças', () => {
    const st = (m: Record<string, BuiltStatus>) => (g: string) => m[g] ?? 'nao-iniciado'
    expect(assemblyStatus(['a', 'b'], st({ a: 'construido', b: 'construido' }))).toBe('construido')
    expect(assemblyStatus(['a', 'b'], st({ a: 'construido' }))).toBe('em-execucao')
    expect(assemblyStatus(['a', 'b'], st({}))).toBe('nao-iniciado')
  })
  it('peça: campo sugerido, configurado ou nenhum; resumo por marca', () => {
    const withPart: ModelIndex = {
      ...index,
      elements: index.elements.map((e) => (e.c === 'IfcBeam' ? { ...e, p: { ...e.p, 'Tekla Common': { ...e.p['Tekla Common'], 'Part mark': 'LL1' } } } : e))
    }
    expect(suggestPartFields(['Tekla Common.Assembly mark', 'Tekla Common.Part mark', 'Dados.Peça'])).toEqual(['Tekla Common.Part mark', 'Dados.Peça'])
    expect(partFieldFor(undefined, withPart)).toBe('Tekla Common.Part mark')
    expect(partFieldFor({ mode: 'auto', partField: '@none' }, withPart)).toBeUndefined()
    expect(partFieldFor({ mode: 'auto', partField: 'Tekla Common.Assembly mark' }, withPart)).toBe('Tekla Common.Assembly mark')
    const els = withPart.elements.filter((e) => [10, 11, 12, 21].includes(e.id))
    expect(partsSummary(els, 'Tekla Common.Part mark')).toEqual([
      { mark: 'IfcPlate', count: 1 },
      { mark: 'LL1', count: 2 }
    ])
  })
  it('sugestão de campos', () => {
    expect(suggestAssemblyFields(['Tekla Common.Part mark', 'Liberação.Conjunto', 'Tekla Common.Assembly mark'])).toEqual(['Tekla Common.Assembly mark', 'Liberação.Conjunto'])
  })
})
