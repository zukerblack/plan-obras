import type { IfcFile, IndexElement, ModelIndex } from '@shared/types'
import { fragUrl, indexUrl } from '@/store/projects'
import { useViewer, type LoadedModel } from './store'

export const MODEL_COLORS = ['#e23b2e', '#2f6fd6', '#3fae4a', '#f2a900', '#8e44ad', '#16a2b8', '#d35400', '#7f8c8d']

export const modelIdOf = (fileId: string, version: number) => `${fileId}@${version}`

async function fetchWithProgress(url: string, onProgress: (p: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`Arquivo convertido não encontrado (${res.status}). Reprocesse o IFC no Explorador.`)
  const total = Number(res.headers.get('content-length')) || 0
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    got += value.length
    if (total) onProgress(got / total)
  }
  const out = new Uint8Array(got)
  let off = 0
  for (const c of chunks) {
    out.set(c, off)
    off += c.length
  }
  return out.buffer
}

/** Carrega (ou troca a versão de) um IFC convertido no viewer. */
export async function loadFile(file: IfcFile, version: number, colorIndex: number) {
  const { engine, models, setLoading, addModel, removeModel } = useViewer.getState()
  if (!engine) return
  const modelId = modelIdOf(file.id, version)
  if (models.has(modelId)) return
  // outra versão do mesmo arquivo já aberta? troca.
  for (const m of models.values()) {
    if (m.fileId === file.id) {
      await engine.unloadModel(m.modelId)
      removeModel(m.modelId)
    }
  }
  const upd = (patch: Partial<{ stage: string; progress: number; error: string }>) =>
    setLoading((prev) => prev.map((x) => (x.fileId === file.id ? { ...x, ...patch } : x)))
  setLoading((prev) => [...prev.filter((x) => x.fileId !== file.id), { fileId: file.id, name: file.name, stage: 'Baixando geometria', progress: 0 }])
  try {
    const [buffer, index] = await Promise.all([
      fetchWithProgress(fragUrl(file.projectId, file.id, version), (p) => upd({ progress: Math.round(p * 60) })),
      fetch(indexUrl(file.projectId, file.id, version)).then((r) => {
        if (!r.ok) throw new Error('Índice de propriedades não encontrado. Reprocesse o IFC.')
        return r.json() as Promise<ModelIndex>
      })
    ])
    upd({ stage: 'Montando modelo 3D', progress: 65 })
    await engine.loadModel(modelId, buffer, file.offset)
    const byId = new Map<number, IndexElement>()
    const byGid = new Map<string, number>()
    const storeyIds = new Map<string, number[]>()
    for (const el of index.elements) {
      byId.set(el.id, el)
      if (el.g) byGid.set(el.g, el.id)
      if (el.s) {
        if (!storeyIds.has(el.s)) storeyIds.set(el.s, [])
        storeyIds.get(el.s)!.push(el.id)
      }
    }
    const loaded: LoadedModel = {
      modelId,
      fileId: file.id,
      version,
      fileName: file.name,
      color: MODEL_COLORS[colorIndex % MODEL_COLORS.length],
      index,
      byId,
      byGid,
      storeyIds
    }
    addModel(loaded)
    setLoading((prev) => prev.filter((x) => x.fileId !== file.id))
    return loaded
  } catch (err) {
    upd({ stage: 'Erro', error: err instanceof Error ? err.message : String(err) })
    return undefined
  }
}

export async function unloadFile(fileId: string) {
  const { engine, models, removeModel } = useViewer.getState()
  for (const m of models.values()) {
    if (m.fileId === fileId) {
      await engine?.unloadModel(m.modelId)
      removeModel(m.modelId)
    }
  }
}
