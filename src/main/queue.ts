import { app, BrowserWindow } from 'electron'
import { Worker } from 'node:worker_threads'
import { existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { getEntity, putEntity, addActivity } from './db'
import { cacheDir, fragPath, getSettings, ifcPath, indexPath } from './settings'
import type { FileVersion, IfcFile } from '../shared/types'

/** Fila de conversão IFC -> Fragments. Um arquivo por vez, cada um num worker novo. */

interface QueueItem {
  fileId: string
  version: number
}

const queue: QueueItem[] = []
let running: QueueItem | null = null

/** Pasta dos .wasm do web-ifc: em dev vem do node_modules, no app instalado vem de resources/web-ifc. */
export function wasmDir(): string {
  const packaged = join(process.resourcesPath ?? '', 'web-ifc')
  if (app.isPackaged && existsSync(packaged)) return packaged + '\\'
  return join(app.getAppPath(), 'node_modules', 'web-ifc') + '\\'
}

function broadcast(file: IfcFile) {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('files:updated', file)
}

function patchVersion(fileId: string, version: number, patch: Partial<FileVersion>): IfcFile | null {
  const file = getEntity<IfcFile>('file', fileId)
  if (!file) return null
  file.versions = file.versions.map((v) => (v.version === version ? { ...v, ...patch } : v))
  putEntity('file', file)
  broadcast(file)
  return file
}

export function enqueue(fileId: string, version: number) {
  if (queue.some((q) => q.fileId === fileId && q.version === version)) return
  if (running && running.fileId === fileId && running.version === version) return
  queue.push({ fileId, version })
  patchVersion(fileId, version, { status: 'queued', progress: 0, stage: 'Na fila', error: undefined })
  void next()
}

/** Ao abrir o app, retoma o que ficou na fila ou foi interrompido no meio. */
export function resumePending(files: IfcFile[]) {
  for (const f of files) {
    for (const v of f.versions) {
      const hasOutput = existsSync(fragPath(f.projectId, f.id, v.version)) && existsSync(indexPath(f.projectId, f.id, v.version))
      if (v.status === 'queued' || v.status === 'converting' || (v.status === 'ready' && !hasOutput)) enqueue(f.id, v.version)
    }
  }
}

async function next() {
  if (running || queue.length === 0) return
  running = queue.shift()!
  const { fileId, version } = running
  const file = getEntity<IfcFile>('file', fileId)
  if (!file || !file.versions.some((v) => v.version === version)) {
    running = null
    return next()
  }
  const job = {
    ifcPath: ifcPath(file.projectId, fileId, version),
    fragPath: fragPath(file.projectId, fileId, version),
    indexPath: indexPath(file.projectId, fileId, version),
    wasmDir: wasmDir()
  }
  mkdirSync(cacheDir(file.projectId, fileId), { recursive: true })
  mkdirSync(dirname(job.fragPath), { recursive: true })
  patchVersion(fileId, version, { status: 'converting', progress: 0, stage: 'Iniciando' })
  const started = Date.now()

  await new Promise<void>((resolve) => {
    const worker = new Worker(join(__dirname, 'convert-worker.js'), {
      workerData: job,
      resourceLimits: { maxOldGenerationSizeMb: 6144 }
    })
    let lastBroadcast = 0
    let finished = false
    worker.on('message', (msg: { type: string; progress?: number; stage?: string; error?: string; schema?: string; elements?: number; meta?: FileVersion['meta'] }) => {
      if (msg.type === 'progress') {
        const now = Date.now()
        if (now - lastBroadcast > 250) {
          lastBroadcast = now
          patchVersion(fileId, version, { progress: msg.progress ?? 0, stage: msg.stage })
        }
      } else if (msg.type === 'done') {
        finished = true
        const f = patchVersion(fileId, version, {
          status: 'ready',
          progress: 100,
          stage: undefined,
          schema: msg.schema,
          elements: msg.elements,
          meta: msg.meta
        })
        if (f) addActivity(f.projectId, getSettings().userName, `IFC "${f.name}" v${version} processado em ${Math.round((Date.now() - started) / 1000)} s (${msg.elements} elementos)`)
        void worker.terminate()
      } else if (msg.type === 'error') {
        finished = true
        patchVersion(fileId, version, { status: 'error', stage: undefined, error: msg.error })
        void worker.terminate()
      }
    })
    worker.on('error', (err: Error) => {
      finished = true
      patchVersion(fileId, version, { status: 'error', stage: undefined, error: err.message })
    })
    worker.on('exit', (code) => {
      if (!finished) patchVersion(fileId, version, { status: 'error', stage: undefined, error: `Conversão interrompida (código ${code}). O arquivo pode estar corrompido ou ser grande demais para a memória disponível.` })
      resolve()
    })
  })

  running = null
  void next()
}

export const queueState = () => ({ running, queued: [...queue] })
