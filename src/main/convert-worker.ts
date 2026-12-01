import { parentPort, workerData } from 'node:worker_threads'
import { closeSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs'
import * as FRAGS from '@thatopen/fragments'
import { buildIndex } from './ifc-index'

/**
 * Worker de conversão: IFC -> Fragments (.frag) + índice de propriedades (.index.json).
 * Roda numa thread separada para não travar o app; cada arquivo usa um worker novo
 * (a memória do web-ifc é liberada quando ele termina).
 */

interface Job {
  ifcPath: string
  fragPath: string
  indexPath: string
  wasmDir: string
}

const job = workerData as Job
const post = (msg: unknown) => parentPort?.postMessage(msg)

async function run() {
  // 1) Geometria -> Fragments (0..80%)
  const importer = new FRAGS.IfcImporter()
  importer.wasm = { path: job.wasmDir, absolute: true }
  const fd = openSync(job.ifcPath, 'r')
  const chunk = 4 * 1024 * 1024
  const buf = Buffer.alloc(chunk)
  let lastSent = -1
  let frag: Uint8Array
  try {
    frag = await importer.process({
      readFromCallback: true,
      readCallback: (offset: number) => {
        const n = readSync(fd, buf, 0, chunk, offset)
        return new Uint8Array(buf.subarray(0, n))
      },
      progressCallback: (p: number) => {
        const v = Math.round(p * 80)
        if (v !== lastSent) {
          lastSent = v
          post({ type: 'progress', progress: v, stage: 'Convertendo geometria' })
        }
      }
    })
  } finally {
    closeSync(fd)
  }
  writeFileSync(job.fragPath, frag)
  post({ type: 'progress', progress: 80, stage: 'Lendo propriedades' })

  // 2) Propriedades -> índice (80..100%)
  const bytes = new Uint8Array(readFileSync(job.ifcPath))
  const index = await buildIndex(bytes, job.wasmDir, (p) => {
    const v = 80 + Math.round(p * 19)
    if (v !== lastSent) {
      lastSent = v
      post({ type: 'progress', progress: v, stage: 'Lendo propriedades' })
    }
  })
  writeFileSync(job.indexPath, JSON.stringify(index))
  post({ type: 'done', schema: index.schema, meta: index.meta, elements: index.elements.length })
}

run().catch((err: unknown) => {
  post({ type: 'error', error: err instanceof Error ? err.message : String(err) })
})
