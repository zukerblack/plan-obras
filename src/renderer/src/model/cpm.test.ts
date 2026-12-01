import { describe, expect, it } from 'vitest'
import type { ScheduleTask, TaskPred } from '@shared/types'
import { computeSchedule, duration, formatPreds, parsePreds, reschedule, wouldCycle } from './cpm'

let n = 0
const T = (id: string, start: string, end: string, extra: Partial<ScheduleTask> = {}): ScheduleTask => ({ id, projectId: 'p', code: id, name: id, start, end, order: n++, ...extra })
const P = (id: string, type: TaskPred['type'] = 'FS', lag = 0): TaskPred => ({ id, type, lag })

describe('agendamento (MS Project)', () => {
  it('Término-Início: a sucessora começa no dia seguinte ao término', () => {
    const r = computeSchedule([T('a', '2027-01-04', '2027-01-08'), T('b', '2027-01-01', '2027-01-03', { predecessors: [P('a')] })])
    expect(r.dates.get('b')).toEqual({ start: '2027-01-09', end: '2027-01-11' })
  })
  it('defasagem e antecipação', () => {
    const tasks = [T('a', '2027-01-04', '2027-01-08'), T('b', '2027-01-01', '2027-01-01', { predecessors: [P('a', 'FS', 2)] }), T('c', '2027-01-01', '2027-01-01', { predecessors: [P('a', 'FS', -1)] })]
    const r = computeSchedule(tasks)
    expect(r.dates.get('b')!.start).toBe('2027-01-11')
    expect(r.dates.get('c')!.start).toBe('2027-01-08')
  })
  it('Início-Início, Término-Término e Início-Término', () => {
    const a = T('a', '2027-01-10', '2027-01-14') // 5 dias
    const r = computeSchedule([
      a,
      T('ss', '2027-01-01', '2027-01-03', { predecessors: [P('a', 'SS', 1)] }),
      T('ff', '2027-01-01', '2027-01-03', { predecessors: [P('a', 'FF')] }),
      T('sf', '2027-01-01', '2027-01-03', { predecessors: [P('a', 'SF')] })
    ])
    expect(r.dates.get('ss')).toEqual({ start: '2027-01-11', end: '2027-01-13' })
    expect(r.dates.get('ff')).toEqual({ start: '2027-01-12', end: '2027-01-14' })
    expect(r.dates.get('sf')).toEqual({ start: '2027-01-08', end: '2027-01-10' })
  })
  it('várias predecessoras: vale a mais restritiva; "não iniciar antes de" respeitado', () => {
    const tasks = [T('a', '2027-01-01', '2027-01-05'), T('b', '2027-01-01', '2027-01-09'), T('c', '2027-01-01', '2027-01-02', { predecessors: [P('a'), P('b')] })]
    expect(computeSchedule(tasks).dates.get('c')!.start).toBe('2027-01-10')
    tasks[2].notBefore = '2027-01-20'
    expect(computeSchedule(tasks).dates.get('c')).toEqual({ start: '2027-01-20', end: '2027-01-21' })
  })
  it('mudança em cadeia (reschedule só devolve o que mudou)', () => {
    const tasks = [T('a', '2027-01-01', '2027-01-05'), T('b', '2027-01-06', '2027-01-07', { predecessors: [P('a')] }), T('c', '2027-01-08', '2027-01-08', { predecessors: [P('b')] }), T('x', '2027-03-01', '2027-03-02')]
    tasks[0] = { ...tasks[0], end: '2027-01-10' }
    const ch = reschedule(tasks)
    expect(ch.map((t) => [t.id, t.start, t.end])).toEqual([
      ['b', '2027-01-11', '2027-01-12'],
      ['c', '2027-01-13', '2027-01-13']
    ])
  })
  it('tarefa-resumo: datas pelas filhas; dependência da resumo vale para as filhas', () => {
    const tasks = [
      T('a', '2027-01-01', '2027-01-05'),
      T('g', '2027-01-01', '2027-01-01', { predecessors: [P('a')] }),
      T('g1', '2027-01-01', '2027-01-02', { parentId: 'g' }),
      T('g2', '2027-01-03', '2027-01-06', { parentId: 'g', predecessors: [P('g1')] })
    ]
    const r = computeSchedule(tasks)
    expect(r.dates.get('g1')).toEqual({ start: '2027-01-06', end: '2027-01-07' })
    expect(r.dates.get('g2')).toEqual({ start: '2027-01-08', end: '2027-01-11' })
    expect(r.dates.get('g')).toEqual({ start: '2027-01-06', end: '2027-01-11' })
  })
  it('caminho crítico e folga', () => {
    const r = computeSchedule([
      T('a', '2027-01-01', '2027-01-10'),
      T('b', '2027-01-01', '2027-01-03'),
      T('c', '2027-01-01', '2027-01-01', { predecessors: [P('a'), P('b')] })
    ])
    expect([...r.critical].sort()).toEqual(['a', 'c'])
    expect(r.slack.get('b')).toBe(7)
  })
  it('detecta ciclo e ligação mãe-filha', () => {
    const tasks = [T('a', '2027-01-01', '2027-01-02', { predecessors: [P('b')] }), T('b', '2027-01-01', '2027-01-02'), T('m', '2027-01-01', '2027-01-02'), T('f', '2027-01-01', '2027-01-02', { parentId: 'm' })]
    expect(wouldCycle(tasks, 'a', 'b')).toBe(true)
    expect(wouldCycle(tasks, 'b', 'a')).toBe(false)
    expect(wouldCycle(tasks, 'm', 'f')).toBe(true)
    expect(duration(tasks[0])).toBe(2)
  })
  it('coluna Predecessoras: texto ↔ dependências', () => {
    const ids = ['a', 'b', 'c']
    const row = (id: string) => ids.indexOf(id) + 1 || undefined
    expect(formatPreds([P('a'), P('b', 'SS', 2), P('c', 'FF', -1)], row)).toBe('1;2II+2d;3TT-1d')
    const r = parsePreds('1; 2ii+2d ; 3TT-1, 2SS', (n) => ids[n - 1])
    expect(r).toEqual({ preds: [P('a'), P('b', 'SS', 2), P('c', 'FF', -1), P('b', 'SS')] })
    expect('error' in parsePreds('9', (n) => ids[n - 1])).toBe(true)
    expect('error' in parsePreds('2XX', (n) => ids[n - 1])).toBe(true)
  })
})

describe('importar MS Project XML com dependências', () => {
  it('lê PredecessorLink (tipo e defasagem)', async () => {
    const { parseMsProjectXml, toScheduleTasks } = await import('./schedule')
    const xml = `<Project><Tasks>
      <Task><UID>1</UID><ID>1</ID><Name>A</Name><OutlineLevel>1</OutlineLevel><Start>2027-01-04T08:00:00</Start><Finish>2027-01-08T17:00:00</Finish></Task>
      <Task><UID>2</UID><ID>2</ID><Name>B</Name><OutlineLevel>1</OutlineLevel><Start>2027-01-11T08:00:00</Start><Finish>2027-01-12T17:00:00</Finish>
        <PredecessorLink><PredecessorUID>1</PredecessorUID><Type>1</Type><LinkLag>9600</LinkLag></PredecessorLink></Task>
      <Task><UID>3</UID><ID>3</ID><Name>C</Name><OutlineLevel>1</OutlineLevel><Start>2027-01-04T08:00:00</Start><Finish>2027-01-05T17:00:00</Finish>
        <PredecessorLink><PredecessorUID>1</PredecessorUID><Type>3</Type></PredecessorLink>
        <PredecessorLink><PredecessorUID>2</PredecessorUID><Type>0</Type></PredecessorLink></Task>
    </Tasks></Project>`
    let i = 0
    const tasks = toScheduleTasks('p', parseMsProjectXml(xml), () => `t${++i}`)
    expect(tasks[1].predecessors).toEqual([{ id: 't1', type: 'FS', lag: 2 }])
    expect(tasks[2].predecessors).toEqual([
      { id: 't1', type: 'SS', lag: 0 },
      { id: 't2', type: 'FF', lag: 0 }
    ])
  })
})

describe('digitação na grade', async () => {
  const { parseBrDate, parseDuration } = await import('./cpm')
  it('datas no formato brasileiro', () => {
    expect(parseBrDate('15/12/2026', '2026-01-01')).toBe('2026-12-15')
    expect(parseBrDate('15/12/26', '2026-01-01')).toBe('2026-12-15')
    expect(parseBrDate('5/3', '2027-08-10')).toBe('2027-03-05')
    expect(parseBrDate('20', '2027-08-10')).toBe('2027-08-20')
    expect(parseBrDate('15-12-26', '2026-01-01')).toBe('2026-12-15')
    expect(parseBrDate('2026-12-15', '2020-01-01')).toBe('2026-12-15')
    expect(parseBrDate('31/02/27', '2027-01-01')).toBeNull()
    expect(parseBrDate('abc', '2027-01-01')).toBeNull()
  })
  it('duração em dias ou semanas', () => {
    expect(parseDuration('5')).toBe(5)
    expect(parseDuration('5d')).toBe(5)
    expect(parseDuration('5 dias')).toBe(5)
    expect(parseDuration('2s')).toBe(14)
    expect(parseDuration('2 semanas')).toBe(14)
    expect(parseDuration('0')).toBeNull()
    expect(parseDuration('x')).toBeNull()
  })
})
