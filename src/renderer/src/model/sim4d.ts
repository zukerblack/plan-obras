import type { BuiltStatus, ScheduleTask } from '@shared/types'
import { statusWeight } from './statuses'

/**
 * Simulação 4D: estado de cada elemento (por GlobalId) numa data.
 * - futuro: tarefa ainda não começou (oculto ou transparente)
 * - andamento: tarefa em execução nessa data (amarelo)
 * - concluido: tarefa já terminou (cor real)
 * - atrasado: pelo plano já devia estar pronto, mas o status real não é "construído" (vermelho; só no modo planejado x real)
 * Elementos sem tarefa ficam fora (null).
 */

export type SimState = 'futuro' | 'andamento' | 'concluido' | 'atrasado'

export function simulate(
  tasks: ScheduleTask[],
  links: Map<string, Set<string>>,
  date: string,
  compareActual: boolean,
  status: (gid: string) => BuiltStatus
): Map<string, SimState> {
  const out = new Map<string, SimState>()
  const rank: Record<SimState, number> = { futuro: 0, concluido: 1, andamento: 2, atrasado: 3 }
  // só folhas (tarefas-mãe herdam elementos, e repetir distorceria o estado)
  const parents = new Set(tasks.map((t) => t.parentId).filter(Boolean) as string[])
  for (const t of tasks) {
    if (parents.has(t.id)) continue
    const gids = links.get(t.id)
    if (!gids?.size) continue
    const base: SimState = date < t.start ? 'futuro' : date > t.end ? 'concluido' : 'andamento'
    for (const g of gids) {
      let s: SimState = base
      // atrasado = status real ainda não vale 100% (vale também para status criados)
      if (compareActual && base === 'concluido' && statusWeight(status(g)) < 1) s = 'atrasado'
      const prev = out.get(g)
      // elemento em várias tarefas: vale o estado "mais ativo"
      if (!prev || rank[s] > rank[prev]) out.set(g, s)
    }
  }
  return out
}

export function scheduleRange(tasks: ScheduleTask[]): { start: string; end: string } | null {
  if (!tasks.length) return null
  let start = tasks[0].start
  let end = tasks[0].end
  for (const t of tasks) {
    if (t.start < start) start = t.start
    if (t.end > end) end = t.end
  }
  return { start, end }
}
