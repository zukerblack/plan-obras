import { useState } from 'react'
import { clsx } from 'clsx'
import { ChevronDown, ChevronRight, Eye, EyeOff, Info, Link2, Plus, Save, Search, X, LoaderCircle, TriangleAlert, Group } from 'lucide-react'
import { AssemblyDialog } from '@/components/viewer/AssemblyDialog'
import { useViewer } from '../store'
import { Button, Dialog, TextInput } from '@/components/ui'
import { fileVersion, latestVersion, useProjects } from '@/store/projects'
import { formatBytes, formatDateTime, uid } from '@/lib/format'
import type { IfcFile } from '@shared/types'

export function ModelsPanel({
  projectId,
  projectName,
  onLoad,
  onUnload,
  onVersion,
  onOffset
}: {
  projectId: string
  projectName: string
  onLoad: (ids: string[]) => void
  onUnload: (fileId: string) => void
  onVersion: (fileId: string, version: number) => void
  onOffset: (fileId: string, offset: [number, number, number]) => void
}) {
  const models = useViewer((s) => s.models)
  const loading = useViewer((s) => s.loading)
  const hiddenFiles = useViewer((s) => s.hiddenFiles)
  const { toggleFile, setHiddenFiles } = useViewer()
  const files = useProjects((s) => s.files)
  const saveFedModel = useProjects((s) => s.saveFedModel)
  const [open, setOpen] = useState(true)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [selOpen, setSelOpen] = useState(false)
  const [info, setInfo] = useState<IfcFile | null>(null)
  const [offsetFor, setOffsetFor] = useState<IfcFile | null>(null)
  const [saveOpen, setSaveOpen] = useState(false)
  const [asmOpen, setAsmOpen] = useState(false)
  const [fedName, setFedName] = useState('')

  const loaded = [...models.values()]
  const list = loaded.filter((m) => !query || m.fileName.toLowerCase().includes(query.toLowerCase()))
  const allHidden = loaded.length > 0 && loaded.every((m) => hiddenFiles.has(m.fileId))

  return (
    <div className="flex h-full flex-col text-[12px]">
      <div className="flex items-center gap-2 px-2 pb-2">
        <Button icon={Plus} onClick={() => setSelOpen(true)}>
          Seleção de modelo
        </Button>
        <Button icon={Save} disabled={!loaded.length} onClick={() => setSaveOpen(true)} title="Salvar este conjunto de IFCs como modelo federado">
          Salvar conjunto
        </Button>
        {searching ? (
          <TextInput autoFocus value={query} onChange={(e) => setQuery(e.target.value)} onBlur={() => !query && setSearching(false)} placeholder="Buscar" className="ml-auto w-28" />
        ) : (
          <button type="button" className="ml-auto text-text hover:text-accent" title="Buscar" onClick={() => setSearching(true)}>
            <Search size={17} />
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {loaded.length === 0 && loading.length === 0 && (
          <p className="px-4 py-8 text-center text-muted">Nenhum modelo aberto. Use "Seleção de modelo" para escolher os IFCs do projeto.</p>
        )}
        {(loaded.length > 0 || loading.length > 0) && (
          <div className="flex h-8 items-center gap-1.5 px-2 hover:bg-surface">
            <button type="button" onClick={() => setOpen((o) => !o)} className="text-text" aria-label="Expandir">
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
            <button
              type="button"
              onClick={() => setHiddenFiles(allHidden ? [] : loaded.map((m) => m.fileId))}
              title={allHidden ? 'Mostrar todos' : 'Ocultar todos'}
              className="text-text"
            >
              {allHidden ? <EyeOff size={16} className="text-subtle" /> : <Eye size={16} />}
            </button>
            <span className="grid h-3.5 w-3.5 shrink-0 grid-cols-2 gap-px">
              <span className="bg-[#e23b2e]" />
              <span className="bg-[#2f6fd6]" />
              <span className="bg-[#3fae4a]" />
              <span className="bg-[#f2a900]" />
            </span>
            <span className="ml-1 truncate">{projectName}</span>
          </div>
        )}
        {open &&
          list.map((m) => {
            const file = files.find((f) => f.id === m.fileId)
            const hidden = hiddenFiles.has(m.fileId)
            return (
              <div key={m.modelId} className="group flex h-9 items-center gap-1.5 pr-2 pl-7 hover:bg-surface">
                <button type="button" onClick={() => toggleFile(m.fileId)} title={hidden ? 'Mostrar' : 'Ocultar'} className="text-text">
                  {hidden ? <EyeOff size={16} className="text-subtle" /> : <Eye size={16} />}
                </button>
                <span className="h-3.5 w-3.5 shrink-0 rounded-[2px]" style={{ background: m.color }} />
                <span className={clsx('ml-1 min-w-0 flex-1 truncate', hidden && 'text-subtle')} title={m.fileName}>
                  {m.fileName}
                </span>
                {file && file.versions.length > 1 ? (
                  <select
                    value={m.version}
                    onChange={(e) => onVersion(m.fileId, Number(e.target.value))}
                    className="h-5 rounded-sm border border-border bg-surface text-[11px] text-text"
                    title="Versão aberta"
                  >
                    {file.versions
                      .filter((v) => v.status === 'ready')
                      .map((v) => (
                        <option key={v.version} value={v.version}>
                          v{v.version}
                        </option>
                      ))}
                  </select>
                ) : (
                  <span className="text-[11px] text-muted">v{m.version}</span>
                )}
                <button type="button" title="Conjuntos e peças: qual parâmetro marca o conjunto e a peça neste IFC" className="text-text hover:text-accent" onClick={() => setAsmOpen(true)}>
                  <Group size={15} />
                </button>
                <button type="button" title="Posição / deslocamento do modelo" className="text-text hover:text-accent" onClick={() => file && setOffsetFor(file)}>
                  <Link2 size={15} />
                </button>
                <button type="button" title="Informações do arquivo" className="text-text hover:text-accent" onClick={() => file && setInfo(file)}>
                  <Info size={16} />
                </button>
                <button type="button" title="Fechar este modelo" className="text-muted opacity-0 group-hover:opacity-100 hover:text-danger" onClick={() => onUnload(m.fileId)}>
                  <X size={14} />
                </button>
              </div>
            )
          })}
        {loading.map((l) => (
          <div key={l.fileId} className="flex flex-col gap-1 py-1.5 pr-3 pl-9">
            <div className="flex items-center gap-1.5">
              {l.error ? <TriangleAlert size={14} className="text-danger" /> : <LoaderCircle size={14} className="animate-spin text-accent" />}
              <span className="truncate">{l.name}</span>
            </div>
            {l.error ? (
              <span className="text-[11px] text-danger">{l.error}</span>
            ) : (
              <>
                <span className="text-[11px] text-muted">{l.stage}</span>
                <span className="block h-1 overflow-hidden rounded-full bg-surface-2">
                  <span className="block h-full bg-accent transition-all" style={{ width: `${l.progress}%` }} />
                </span>
              </>
            )}
          </div>
        ))}
      </div>

      <AssemblyDialog open={asmOpen} onClose={() => setAsmOpen(false)} />
      <ModelSelectionDialog
        open={selOpen}
        projectId={projectId}
        loadedIds={loaded.map((m) => m.fileId)}
        onClose={() => setSelOpen(false)}
        onApply={(ids) => {
          for (const m of loaded) if (!ids.includes(m.fileId)) onUnload(m.fileId)
          onLoad(ids.filter((id) => !loaded.some((m) => m.fileId === id)))
        }}
      />

      <Dialog open={!!info} title={info?.name ?? ''} onClose={() => setInfo(null)} width={480}>
        {info && <FileInfo file={info} version={models.get([...models.keys()].find((k) => k.startsWith(info.id)) ?? '')?.version} />}
      </Dialog>

      <OffsetDialog file={offsetFor} onClose={() => setOffsetFor(null)} onApply={onOffset} />

      <Dialog
        open={saveOpen}
        title="Salvar modelo federado"
        onClose={() => setSaveOpen(false)}
        width={420}
        footer={
          <>
            <Button onClick={() => setSaveOpen(false)}>Cancelar</Button>
            <Button
              variant="primary"
              disabled={!fedName.trim()}
              onClick={() => {
                saveFedModel({
                  id: uid(),
                  projectId,
                  name: fedName.trim(),
                  items: loaded.map((m) => ({ fileId: m.fileId, version: null })),
                  createdAt: new Date().toISOString()
                })
                setFedName('')
                setSaveOpen(false)
              }}
            >
              Salvar
            </Button>
          </>
        }
      >
        <p className="mb-2 text-[12px] text-muted">Dá um nome a este conjunto ({loaded.length} IFCs) para abrir de novo com um clique no Explorador.</p>
        <TextInput autoFocus value={fedName} onChange={(e) => setFedName(e.target.value)} placeholder="Ex.: Coordenação geral" className="w-full" />
      </Dialog>
    </div>
  )
}

function FileInfo({ file, version }: { file: IfcFile; version?: number }) {
  const v = fileVersion(file, version)
  const row = (k: string, val?: string | number) => (
    <tr>
      <td className="w-36 py-1 pr-2 text-muted">{k}</td>
      <td className="py-1 break-all">{val ?? '—'}</td>
    </tr>
  )
  return (
    <table className="w-full text-[12px]">
      <tbody>
        {row('Versão aberta', `v${v.version} de ${latestVersion(file).version}`)}
        {row('Arquivo original', v.originalName)}
        {row('Tamanho', formatBytes(v.sizeBytes))}
        {row('Schema', v.schema)}
        {row('Elementos', v.elements?.toLocaleString('pt-BR'))}
        {row('Disciplina', file.discipline)}
        {row('Aplicativo de origem', v.meta?.application)}
        {row('Autor', v.meta?.author)}
        {row('Organização', v.meta?.organization)}
        {row('Data do IFC', v.meta?.timestamp)}
        {row('Enviado em', formatDateTime(v.uploadedAt))}
        {row('Enviado por', v.uploadedBy)}
      </tbody>
    </table>
  )
}

function OffsetDialog({ file, onClose, onApply }: { file: IfcFile | null; onClose: () => void; onApply: (fileId: string, offset: [number, number, number]) => void }) {
  const [vals, setVals] = useState<[string, string, string]>(['0', '0', '0'])
  const [lastFile, setLastFile] = useState<string | null>(null)
  if (file && file.id !== lastFile) {
    setLastFile(file.id)
    const o = file.offset ?? [0, 0, 0]
    setVals([String(o[0]), String(o[2] === undefined ? 0 : -o[2]), String(o[1])])
  }
  // Interface em coordenadas do IFC (X, Y, Z para cima); o Three usa Y para cima.
  const toThree = (): [number, number, number] => [Number(vals[0]) || 0, Number(vals[2]) || 0, -(Number(vals[1]) || 0)]
  return (
    <Dialog
      open={!!file}
      title={`Posição de ${file?.name ?? ''}`}
      onClose={onClose}
      width={420}
      footer={
        <>
          <Button
            onClick={() => {
              if (file) onApply(file.id, [0, 0, 0])
              onClose()
            }}
          >
            Zerar
          </Button>
          <Button onClick={onClose}>Cancelar</Button>
          <Button
            variant="primary"
            onClick={() => {
              if (file) onApply(file.id, toThree())
              onClose()
            }}
          >
            Aplicar
          </Button>
        </>
      }
    >
      <p className="mb-3 text-[12px] text-muted">
        Os IFCs do projeto são alinhados automaticamente pelas coordenadas. Use este ajuste só se um arquivo vier deslocado. Valores em metros.
      </p>
      <div className="grid grid-cols-3 gap-2">
        {(['X', 'Y', 'Z'] as const).map((axis, i) => (
          <label key={axis} className="flex flex-col gap-1 text-[12px]">
            <span className="text-muted">{axis} (m)</span>
            <TextInput type="number" step="0.01" value={vals[i]} onChange={(e) => setVals((v) => v.map((x, j) => (j === i ? e.target.value : x)) as [string, string, string])} />
          </label>
        ))}
      </div>
    </Dialog>
  )
}

export function ModelSelectionDialog({
  open,
  projectId,
  loadedIds,
  onClose,
  onApply
}: {
  open: boolean
  projectId: string
  loadedIds: string[]
  onClose: () => void
  onApply: (ids: string[]) => void
}) {
  const files = useProjects((s) => s.files).filter((f) => f.projectId === projectId)
  const folders = useProjects((s) => s.folders)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [wasOpen, setWasOpen] = useState(false)
  if (open && !wasOpen) {
    setWasOpen(true)
    setChecked(new Set(loadedIds))
  }
  if (!open && wasOpen) setWasOpen(false)

  const folderName = (id: string | null) => (id ? (folders.find((f) => f.id === id)?.name ?? '') : 'Raiz')
  const sorted = [...files].sort((a, b) => folderName(a.folderId).localeCompare(folderName(b.folderId)) || a.name.localeCompare(b.name))

  return (
    <Dialog
      open={open}
      title="Seleção de modelo"
      onClose={onClose}
      width={560}
      footer={
        <>
          <Button onClick={() => setChecked(new Set(files.filter((f) => f.versions.some((v) => v.status === 'ready')).map((f) => f.id)))}>Marcar todos</Button>
          <Button onClick={onClose}>Cancelar</Button>
          <Button
            variant="primary"
            onClick={() => {
              onApply([...checked])
              onClose()
            }}
          >
            Abrir {checked.size} modelo(s)
          </Button>
        </>
      }
    >
      <p className="mb-3 text-[12px] text-muted">Escolha os IFCs do projeto que serão abertos juntos nesta visualização.</p>
      {files.length === 0 && <p className="text-muted">Nenhum IFC neste projeto. Envie arquivos pelo Explorador.</p>}
      <div className="flex max-h-[50vh] flex-col overflow-auto">
        {sorted.map((f) => {
          const ready = f.versions.some((v) => v.status === 'ready')
          const v = latestVersion(f)
          return (
            <label key={f.id} className={clsx('flex h-8 items-center gap-2 rounded-sm px-1', ready ? 'hover:bg-surface' : 'opacity-50')}>
              <input
                type="checkbox"
                disabled={!ready}
                checked={checked.has(f.id)}
                onChange={() =>
                  setChecked((prev) => {
                    const next = new Set(prev)
                    if (next.has(f.id)) next.delete(f.id)
                    else next.add(f.id)
                    return next
                  })
                }
                className="accent-[var(--accent)]"
              />
              <span className="w-24 shrink-0 truncate text-[11px] text-muted">{folderName(f.folderId)}</span>
              <span className="truncate">{f.name}</span>
              <span className="ml-auto shrink-0 text-[11px] text-muted">
                {ready ? `v${v.version} · ${formatBytes(v.sizeBytes)}` : v.status === 'error' ? 'erro na conversão' : `convertendo ${v.progress}%`}
              </span>
            </label>
          )
        })}
      </div>
    </Dialog>
  )
}
