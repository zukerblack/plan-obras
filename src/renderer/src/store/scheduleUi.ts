import { create } from 'zustand'

/** Estado de interface do cronograma 4D compartilhado entre o visualizador, o painel e o Gantt expandido. */
interface ScheduleUi {
  /** GlobalIds a adicionar ao cronograma (abre o diálogo quando não é null) */
  addGids: string[] | null
  /** tarefa selecionada (painel lateral e Gantt expandido usam a mesma) */
  taskId: string | null
  /** Gantt expandido aberto embaixo do modelo */
  ganttOpen: boolean
  openAdd: (gids: string[]) => void
  closeAdd: () => void
  setTask: (id: string | null) => void
  setGanttOpen: (open: boolean) => void
}

const readOpen = () => {
  try {
    return localStorage.getItem('viewer-gantt-open') === '1'
  } catch {
    return false
  }
}

export const useScheduleUi = create<ScheduleUi>()((set) => ({
  addGids: null,
  taskId: null,
  ganttOpen: readOpen(),
  openAdd: (gids) => set({ addGids: gids }),
  closeAdd: () => set({ addGids: null }),
  setTask: (taskId) => set({ taskId }),
  setGanttOpen: (ganttOpen) => {
    try {
      localStorage.setItem('viewer-gantt-open', ganttOpen ? '1' : '0')
    } catch {
      /* sem armazenamento: só não lembra */
    }
    set({ ganttOpen })
  }
}))
