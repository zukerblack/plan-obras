import { describe, expect, it } from 'vitest'
import type { IndexElement, ScheduleTask } from '@shared/types'
import { colorScale, distinctValues, matchGroup, runFilter, toCsv, type ElementRef } from './query'
import { parseCsvSchedule, parseMsProjectXml, resolveLinks, taskHealth, taskProgress, taskTree, toScheduleTasks } from './schedule'
import { simulate, scheduleRange } from './sim4d'
import { summarize } from './built'

const el = (id: number, c: string, extra: Partial<IndexElement> = {}): IndexElement => ({ id, g: `G${id}`, c, p: {}, ...extra })
const ref = (e: IndexElement, fileName = 'EST.ifc'): ElementRef => ({ modelId: 'm1', fileName, el: e })

const refs: ElementRef[] = [
  ref(el(1, 'IfcWall', { s: 'Térreo', p: { Pset_WallCommon: { IsExternal: true, Reference: 'P-01' }, Qto: { NetVolume: 2.5 } } })),
  ref(el(2, 'IfcWall', { s: 'Térreo', p: { Pset_WallCommon: { IsExternal: false }, Qto: { NetVolume: 1 } } })),
  ref(el(3, 'IfcBeam', { s: '1º Pavimento', n: 'Viga V1', p: { Qto: { NetVolume: 0.4 } } })),
  ref(el(4, 'IfcSlab', { s: '1º Pavimento', p: { Dados: { Etapa: '1.2', Área: '1.234,5' } } }), 'ARQ.ifc')
]

describe('filtros', () => {
  it('categoria igual, sem diferenciar maiúsculas/acentos', () => {
    expect(runFilter(refs, { mode: 'and', rules: [{ field: '@categoria', op: 'eq', value: 'ifcwall' }] })).toHaveLength(2)
    expect(runFilter(refs, { mode: 'and', rules: [{ field: '@pavimento', op: 'eq', value: 'terreo' }] })).toHaveLength(2)
  })
  it('booleano aceita Verdadeiro/true/sim', () => {
    for (const v of ['Verdadeiro', 'true', 'sim']) {
      expect(runFilter(refs, { mode: 'and', rules: [{ field: 'Pset_WallCommon.IsExternal', op: 'eq', value: v }] }).map((r) => r.el.id)).toEqual([1])
    }
  })
  it('E / OU', () => {
    const and = { mode: 'and' as const, rules: [{ field: '@categoria', op: 'eq' as const, value: 'IfcWall' }, { field: 'Qto.NetVolume', op: 'gt' as const, value: '2' }] }
    const or = { ...and, mode: 'or' as const }
    expect(runFilter(refs, and).map((r) => r.el.id)).toEqual([1])
    expect(runFilter(refs, or).map((r) => r.el.id)).toEqual([1, 2])
  })
  it('números com vírgula decimal e milhar', () => {
    expect(matchGroup(refs[3], { mode: 'and', rules: [{ field: 'Dados.Área', op: 'gt', value: '1000' }] })).toBe(true)
    expect(matchGroup(refs[2], { mode: 'and', rules: [{ field: 'Qto.NetVolume', op: 'lte', value: '0,4' }] })).toBe(true)
  })
  it('existe / não existe / contém', () => {
    expect(runFilter(refs, { mode: 'and', rules: [{ field: 'Pset_WallCommon.Reference', op: 'exists', value: '' }] })).toHaveLength(1)
    expect(runFilter(refs, { mode: 'and', rules: [{ field: 'Pset_WallCommon.Reference', op: 'nexists', value: '' }] })).toHaveLength(3)
    expect(runFilter(refs, { mode: 'and', rules: [{ field: '@nome', op: 'contains', value: 'v1' }] })).toHaveLength(1)
  })
  it('regras vazias não filtram nada', () => {
    expect(runFilter(refs, { mode: 'and', rules: [] })).toHaveLength(4)
  })
  it('status de construído como campo', () => {
    const status = (g: string): 'construido' | 'nao-iniciado' => (g === 'G3' ? 'construido' : 'nao-iniciado')
    expect(runFilter(refs, { mode: 'and', rules: [{ field: '@status', op: 'eq', value: 'Construído' }] }, status).map((r) => r.el.id)).toEqual([3])
  })
  it('valores distintos, escala de cores e CSV', () => {
    const d = distinctValues(refs, '@categoria')
    expect(d).toEqual([
      { value: 'IfcBeam', count: 1 },
      { value: 'IfcSlab', count: 1 },
      { value: 'IfcWall', count: 2 }
    ])
    expect(colorScale(d).size).toBe(3)
    const csv = toCsv(refs.slice(0, 1), ['Pset_WallCommon.IsExternal'])
    expect(csv.startsWith('﻿')).toBe(true)
    expect(csv).toContain('G1;IfcWall;;Verdadeiro')
  })
})

describe('cronograma', () => {
  it('CSV com ; e datas brasileiras', () => {
    const t = parseCsvSchedule('Código;Nome;Início;Término;Pai\n1;Fundação;01/12/2026;20/01/2027;\n1.1;Estacas;01/12/2026;15/12/2026;1\n')
    expect(t).toEqual([
      { uid: '1', code: '1', name: 'Fundação', start: '2026-12-01', end: '2027-01-20', parentUid: null },
      { uid: '1.1', code: '1.1', name: 'Estacas', start: '2026-12-01', end: '2026-12-15', parentUid: '1' }
    ])
  })
  it('CSV sem colunas obrigatórias dá erro claro', () => {
    expect(() => parseCsvSchedule('a,b\n1,2')).toThrow(/nome, inicio e fim/)
  })
  it('MS Project XML com hierarquia por OutlineLevel', () => {
    const xml = `<?xml version="1.0"?><Project><Tasks>
      <Task><UID>0</UID><Name>Projeto</Name><OutlineLevel>0</OutlineLevel><Start>2026-12-01T08:00:00</Start><Finish>2027-03-01T17:00:00</Finish></Task>
      <Task><UID>1</UID><WBS>1</WBS><Name>Estrutura</Name><OutlineLevel>1</OutlineLevel><Start>2026-12-01T08:00:00</Start><Finish>2027-03-01T17:00:00</Finish></Task>
      <Task><UID>2</UID><WBS>1.1</WBS><Name>Pilares</Name><OutlineLevel>2</OutlineLevel><Start>2026-12-01T08:00:00</Start><Finish>2027-01-10T17:00:00</Finish></Task>
      <Task><UID>3</UID><WBS>2</WBS><Name>Cobertura</Name><OutlineLevel>1</OutlineLevel><Start>2027-01-11T08:00:00</Start><Finish>2027-03-01T17:00:00</Finish></Task>
    </Tasks></Project>`
    const t = parseMsProjectXml(xml)
    expect(t.map((x) => [x.code, x.parentUid])).toEqual([
      ['1', null],
      ['1.1', '1'],
      ['2', null]
    ])
    const tasks = toScheduleTasks('p', t, (() => {
      let i = 0
      return () => `id${i++}`
    })())
    expect(tasks[1].parentId).toBe(tasks[0].id)
    expect(taskTree(tasks).map((r) => r.depth)).toEqual([0, 1, 0])
  })
  it('vínculos: manual + regra + campo = código, e tarefa-mãe herda', () => {
    const tasks: ScheduleTask[] = [
      { id: 'a', projectId: 'p', code: '1', name: 'Mãe', start: '2026-01-01', end: '2026-12-31', order: 0 },
      { id: 'b', projectId: 'p', code: '1.1', name: 'Paredes', start: '2026-01-01', end: '2026-06-30', parentId: 'a', order: 1, linkRule: { mode: 'and', rules: [{ field: '@categoria', op: 'eq', value: 'IfcWall' }] } },
      { id: 'c', projectId: 'p', code: '1.2', name: 'Laje', start: '2026-07-01', end: '2026-12-31', parentId: 'a', order: 2, linkField: 'Dados.Etapa' }
    ]
    const links = resolveLinks(tasks, new Map([['c', new Set(['G3'])]]), refs)
    expect([...links.get('b')!].sort()).toEqual(['G1', 'G2'])
    expect([...links.get('c')!].sort()).toEqual(['G3', 'G4'])
    expect(links.get('a')!.size).toBe(4)
  })
  it('progresso e saúde da tarefa', () => {
    const status = (g: string) => (g === 'G1' ? 'construido' : g === 'G2' ? 'em-execucao' : 'nao-iniciado') as never
    expect(taskProgress(new Set(['G1', 'G2']), status)).toBe(75)
    const t: ScheduleTask = { id: 'x', projectId: 'p', code: '1', name: 'x', start: '2026-01-01', end: '2026-02-01', order: 0 }
    expect(taskHealth(t, 100, '2026-03-01', true)).toBe('concluido')
    expect(taskHealth(t, 50, '2026-03-01', true)).toBe('atrasado')
    expect(taskHealth(t, 50, '2026-01-15', true)).toBe('em-execucao')
    expect(taskHealth(t, 0, '2025-12-01', true)).toBe('nao-iniciado')
  })
})

describe('simulação 4D', () => {
  const tasks: ScheduleTask[] = [
    { id: 'a', projectId: 'p', code: '1', name: 'A', start: '2026-01-01', end: '2026-01-31', order: 0 },
    { id: 'b', projectId: 'p', code: '2', name: 'B', start: '2026-02-01', end: '2026-02-28', order: 1 }
  ]
  const links = new Map([
    ['a', new Set(['G1'])],
    ['b', new Set(['G2'])]
  ])
  it('estados por data', () => {
    const s = simulate(tasks, links, '2026-02-10', false, () => 'nao-iniciado')
    expect(s.get('G1')).toBe('concluido')
    expect(s.get('G2')).toBe('andamento')
    expect(simulate(tasks, links, '2025-12-01', false, () => 'nao-iniciado').get('G2')).toBe('futuro')
  })
  it('planejado x real marca atraso', () => {
    const s = simulate(tasks, links, '2026-02-10', true, (g) => (g === 'G1' ? 'em-execucao' : 'nao-iniciado'))
    expect(s.get('G1')).toBe('atrasado')
  })
  it('intervalo do cronograma', () => {
    expect(scheduleRange(tasks)).toEqual({ start: '2026-01-01', end: '2026-02-28' })
  })
})

describe('avanço físico', () => {
  const status = (g: string) => (g === 'G1' ? 'construido' : g === 'G3' ? 'em-execucao' : 'nao-iniciado') as never
  it('por quantidade', () => {
    const r = summarize(refs, status, 'pavimento', 'quantidade')
    expect(r.total.percent).toBe(37.5)
    expect(r.rows.find((x) => x.key === 'Térreo')!.percent).toBe(50)
  })
  it('por volume (Qto)', () => {
    const r = summarize(refs, status, 'categoria', 'volume')
    // (2,5 + 0,4*0,5) / (2,5 + 1 + 0,4) = 2,7 / 3,9
    expect(r.total.percent).toBeCloseTo(69.2, 1)
  })
})
