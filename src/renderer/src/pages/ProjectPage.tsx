import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { clsx } from 'clsx'
import {
  Boxes,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Download,
  Eye,
  File,
  FilePlus,
  FileUp,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  History,
  Info,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Share,
  TriangleAlert,
  Trash,
  X,
  HardDrive
} from 'lucide-react'
import { TitleBar } from '@/components/TitleBar'
import { Button, Dialog, FloatingMenu, IconButton, TextInput, useMenu, type MenuItem } from '@/components/ui'
import { ProjectCover } from '@/components/ProjectCover'
import { ProjectFormDialog } from '@/components/ProjectFormDialog'
import { PromptDialog } from '@/components/PromptDialog'
import { HEALTH_COLOR, HEALTH_LABEL, TaskDialog, importScheduleFile } from '@/components/schedule'
import { latestVersion, useProjects } from '@/store/projects'
import { useWork } from '@/store/work'
import { formatBytes, formatDate, formatDateTime, uid } from '@/lib/format'
import { resolveLinks, taskHealth, taskProgress, taskTree, todayIso, type TaskHealth } from '@/model/schedule'
import type { Activity, FederatedModel, FolderNode, IfcFile, SavedView, ScheduleTask } from '@shared/types'

type Prompt =
  | { kind: 'new-folder'; parentId: string | null }
  | { kind: 'rename-folder'; folder: FolderNode }
  | { kind: 'rename-file'; file: IfcFile }
  | { kind: 'rename-view'; view: SavedView }

const DISCIPLINES = ['Arquitetura', 'Estrutura', 'Hidráulica', 'Elétrica', 'Mecânica', 'Incêndio', 'Fundação', 'Outros']

export function ProjectPage() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const store = useProjects()
  const project = store.projects.find((p) => p.id === id)
  const folders = useMemo(() => store.folders.filter((f) => f.projectId === id), [store.folders, id])
  const files = useMemo(() => store.files.filter((f) => f.projectId === id), [store.files, id])
  const fedmodels = store.fedmodels.filter((m) => m.projectId === id)
  const views = store.views.filter((v) => v.projectId === id).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const tasks = useMemo(() => store.tasks.filter((t) => t.projectId === id), [store.tasks, id])
  const links = useWork((s) => s.links)
  const workVersion = useWork((s) => s.version)

  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set())
  const [currentFolder, setCurrentFolder] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [details, setDetails] = useState<string | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [dragOver, setDragOver] = useState<string | null>(null)
  const [fedEdit, setFedEdit] = useState<FederatedModel | 'new' | null>(null)
  const [moveFile, setMoveFile] = useState<IfcFile | null>(null)
  const [confirmDel, setConfirmDel] = useState<{ title: string; text: string; run: () => void } | null>(null)
  const [activityOpen, setActivityOpen] = useState(false)
  const [taskQuery, setTaskQuery] = useState('')
  const [taskFilter, setTaskFilter] = useState<'todas' | TaskHealth>('todas')
  const [groupBy, setGroupBy] = useState<'' | 'status'>('')
  const [taskDialog, setTaskDialog] = useState<{ open: boolean; task?: ScheduleTask }>({ open: false })
  const [notice, setNotice] = useState<string | null>(null)
  const scheduleRef = useRef<HTMLInputElement>(null)
  const menu = useMenu()
  const [menuItems, setMenuItems] = useState<(MenuItem | 'sep')[]>([])
  const lastClicked = useRef<string | null>(null)

  useEffect(() => {
    if (id) void useWork.getState().load(id)
  }, [id])

  const today = todayIso()
  const taskRows = useMemo(() => {
    const status = (g: string) => useWork.getState().statuses.get(g)?.status ?? 'nao-iniciado'
    const resolved = resolveLinks(tasks, links, [])
    return taskTree(tasks).map(({ task, depth }) => {
      const gids = resolved.get(task.id) ?? new Set<string>()
      const progress = taskProgress(gids, status)
      return { task, depth, links: gids.size, progress, health: taskHealth(task, progress, today, gids.size > 0) }
    })
  }, [tasks, links, workVersion, today]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!project) {
    return (
      <div className="flex h-full flex-col">
        <TitleBar />
        <div className="m-auto text-center text-muted">
          Projeto não encontrado.
          <div className="mt-3">
            <Button onClick={() => navigate('/')}>Voltar aos projetos</Button>
          </div>
        </div>
      </div>
    )
  }

  const q = search.trim().toLowerCase()
  const matches = (f: IfcFile) => !q || f.name.toLowerCase().includes(q)
  const childFolders = (parentId: string | null) => folders.filter((f) => f.parentId === parentId).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  const folderFiles = (folderId: string | null) => files.filter((f) => f.folderId === folderId && matches(f)).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  const isReady = (f: IfcFile) => f.versions.some((v) => v.status === 'ready')

  const visibleOrder: string[] = []
  const walk = (parentId: string | null) => {
    for (const fo of childFolders(parentId)) if (!collapsed.has(fo.id) || q) walk(fo.id)
    for (const f of folderFiles(parentId)) visibleOrder.push(f.id)
  }
  walk(null)

  const clickFile = (e: React.MouseEvent, f: IfcFile) => {
    setCurrentFolder(f.folderId)
    setSelectedFiles((prev) => {
      if (e.shiftKey && lastClicked.current) {
        const a = visibleOrder.indexOf(lastClicked.current)
        const b = visibleOrder.indexOf(f.id)
        const [lo, hi] = a < b ? [a, b] : [b, a]
        return new Set([...(e.ctrlKey ? prev : []), ...visibleOrder.slice(lo, hi + 1)])
      }
      lastClicked.current = f.id
      if (e.ctrlKey) {
        const next = new Set(prev)
        if (next.has(f.id)) next.delete(f.id)
        else next.add(f.id)
        return next
      }
      return new Set([f.id])
    })
  }

  const openViewer = (ids?: string[]) => {
    const list = (ids ?? [...selectedFiles]).filter((fid) => {
      const f = files.find((x) => x.id === fid)
      return f && isReady(f)
    })
    navigate(`/projetos/${id}/visualizador${list.length ? `?arquivos=${list.join(',')}` : ''}`)
  }

  const upload = async (folderId: string | null, paths: string[], targetFileId?: string) => {
    const ifcs = paths.filter((p) => p.toLowerCase().endsWith('.ifc'))
    if (paths.length && !ifcs.length) setNotice('Só arquivos .ifc podem ser enviados.')
    if (ifcs.length) await store.importFiles(id, folderId, ifcs, targetFileId)
  }

  const pickAndUpload = async (folderId: string | null, targetFileId?: string) => {
    const paths = await window.api.files.pick()
    if (targetFileId && paths.length > 1) setNotice('Para nova versão, escolha um único arquivo. Usei o primeiro.')
    await upload(folderId, targetFileId ? paths.slice(0, 1) : paths, targetFileId)
  }

  const askDelete = (title: string, text: string, run: () => void) => setConfirmDel({ title, text, run })

  const fileMenu = (e: React.MouseEvent, f: IfcFile) => {
    if (!selectedFiles.has(f.id)) setSelectedFiles(new Set([f.id]))
    const v = latestVersion(f)
    setMenuItems([
      { label: 'Visualizar', icon: Eye, disabled: !isReady(f), onClick: () => openViewer(selectedFiles.has(f.id) ? undefined : [f.id]) },
      { label: 'Enviar nova versão…', icon: History, onClick: () => void pickAndUpload(f.folderId, f.id) },
      { label: 'Versões e detalhes', icon: Info, onClick: () => setDetails(f.id) },
      'sep',
      { label: 'Renomear', icon: Pencil, onClick: () => setPrompt({ kind: 'rename-file', file: f }) },
      { label: 'Mover para pasta…', icon: FolderInput, onClick: () => setMoveFile(f) },
      { label: 'Baixar IFC original', icon: Download, onClick: () => void window.api.files.download(f.id, v.version) },
      { label: 'Mostrar no Windows Explorer', icon: HardDrive, onClick: () => void window.api.files.showInFolder(f.id, v.version) },
      ...(v.status === 'error' ? [{ label: 'Tentar converter de novo', icon: RotateCcw, onClick: () => void window.api.files.retry(f.id, v.version) } as MenuItem] : []),
      'sep',
      {
        label: 'Excluir',
        icon: Trash,
        danger: true,
        onClick: () => askDelete('Excluir IFC', `Excluir "${f.name}" e todas as suas ${f.versions.length} versão(ões)? Os status de construído ficam guardados pelo GlobalId.`, () => void store.deleteFile(f.id))
      }
    ])
    menu.openAtEvent(e)
  }

  const folderMenu = (e: React.MouseEvent, fo: FolderNode) => {
    setCurrentFolder(fo.id)
    setMenuItems([
      { label: 'Nova subpasta', icon: FolderPlus, onClick: () => setPrompt({ kind: 'new-folder', parentId: fo.id }) },
      { label: 'Enviar IFC para esta pasta', icon: CloudUpload, onClick: () => void pickAndUpload(fo.id) },
      { label: 'Visualizar todos desta pasta', icon: Eye, onClick: () => openViewer(files.filter((f) => f.folderId === fo.id).map((f) => f.id)) },
      'sep',
      { label: 'Renomear', icon: Pencil, onClick: () => setPrompt({ kind: 'rename-folder', folder: fo }) },
      { label: 'Mover para a raiz', icon: FolderInput, disabled: !fo.parentId, onClick: () => store.moveFolder(fo.id, null) },
      { label: 'Excluir pasta', icon: Trash, danger: true, onClick: () => askDelete('Excluir pasta', `Excluir a pasta "${fo.name}" com todas as subpastas e IFCs dentro dela?`, () => void store.deleteFolder(fo.id)) }
    ])
    menu.openAtEvent(e)
  }

  const fedMenu = (e: React.MouseEvent, m: FederatedModel) => {
    setMenuItems([
      { label: 'Abrir no visualizador', icon: Eye, onClick: () => navigate(`/projetos/${id}/visualizador?modelo=${m.id}`) },
      { label: 'Editar', icon: Pencil, onClick: () => setFedEdit(m) },
      'sep',
      { label: 'Excluir modelo federado', icon: Trash, danger: true, onClick: () => askDelete('Excluir modelo federado', `Excluir "${m.name}"? Os IFCs não são apagados.`, () => store.deleteFedModel(m.id)) }
    ])
    menu.openAtEvent(e)
  }

  const viewMenu = (e: React.MouseEvent, v: SavedView) => {
    setMenuItems([
      { label: 'Abrir no visualizador', icon: Eye, onClick: () => navigate(`/projetos/${id}/visualizador?vista=${v.id}`) },
      { label: 'Renomear', icon: Pencil, onClick: () => setPrompt({ kind: 'rename-view', view: v }) },
      'sep',
      { label: 'Excluir vista', icon: Trash, danger: true, onClick: () => store.deleteView(v.id) }
    ])
    menu.openAtEvent(e)
  }

  const onDropFiles = (e: React.DragEvent, folderId: string | null) => {
    e.preventDefault()
    e.stopPropagation()
    setDragOver(null)
    const moving = e.dataTransfer.getData('application/x-po-file')
    if (moving) {
      store.updateFile(moving, { folderId })
      return
    }
    const paths = [...e.dataTransfer.files].map((f) => window.api.files.pathFor(f)).filter(Boolean)
    void upload(folderId, paths)
  }

  const dropProps = (folderId: string | null, key: string) => ({
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setDragOver(key)
    },
    onDragLeave: (e: React.DragEvent) => {
      e.stopPropagation()
      setDragOver((d) => (d === key ? null : d))
    },
    onDrop: (e: React.DragEvent) => onDropFiles(e, folderId)
  })

  const renderFile = (f: IfcFile, depth: number) => {
    const v = latestVersion(f)
    const sel = selectedFiles.has(f.id)
    const busy = v.status === 'queued' || v.status === 'converting'
    return (
      <div
        key={f.id}
        draggable
        onDragStart={(e) => e.dataTransfer.setData('application/x-po-file', f.id)}
        onMouseDown={(e) => {
          e.stopPropagation()
          if (e.button === 0) clickFile(e, f)
        }}
        onDoubleClick={() => isReady(f) && openViewer([f.id])}
        onContextMenu={(e) => fileMenu(e, f)}
        className={clsx('group flex min-h-9 items-center gap-2 py-0.5 pr-2 text-[12px]', sel ? 'bg-accent-soft' : 'hover:bg-surface')}
        style={{ paddingLeft: 12 + depth * 18 + 18 }}
        title={`${f.name} — v${v.version}, ${formatBytes(v.sizeBytes)}${f.discipline ? ` · ${f.discipline}` : ''}`}
      >
        <File size={22} strokeWidth={1.3} className="shrink-0 text-text" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate">{f.name}</span>
            {f.versions.length > 1 && <span className="shrink-0 rounded-sm bg-btn px-1 text-[10px] text-btn-text">v{v.version}</span>}
            {f.discipline && <span className="shrink-0 text-[10px] text-subtle">{f.discipline}</span>}
          </div>
          {busy && (
            <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-muted">
              <LoaderCircle size={11} className="animate-spin text-accent" />
              <span className="block h-1 w-24 overflow-hidden rounded-full bg-surface-2">
                <span className="block h-full bg-accent transition-all" style={{ width: `${v.progress}%` }} />
              </span>
              <span>
                {v.progress}% · {v.stage ?? (v.status === 'queued' ? 'Na fila' : 'Convertendo')}
              </span>
            </div>
          )}
          {v.status === 'error' && (
            <div className="mt-0.5 flex items-center gap-1 text-[10px] text-danger" title={v.error}>
              <TriangleAlert size={11} /> <span className="truncate">Erro na conversão: {v.error}</span>
              <button type="button" className="ml-1 underline" onClick={() => void window.api.files.retry(f.id, v.version)}>
                tentar de novo
              </button>
            </div>
          )}
        </div>
        {v.status === 'ready' && <span className="shrink-0 text-[11px] text-muted opacity-0 group-hover:opacity-100">{formatBytes(v.sizeBytes)}</span>}
      </div>
    )
  }

  const toggleCollapse = (fid: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(fid)) next.delete(fid)
      else next.add(fid)
      return next
    })

  const renderFolder = (fo: FolderNode, depth: number): React.ReactNode => {
    const isCollapsed = collapsed.has(fo.id) && !q
    const subFolders = childFolders(fo.id)
    const subFiles = folderFiles(fo.id)
    if (q && subFiles.length === 0 && subFolders.every((s) => !files.some((f) => f.folderId === s.id && matches(f)))) return null
    return (
      <div key={fo.id}>
        <div
          {...dropProps(fo.id, fo.id)}
          onMouseDown={(e) => {
            e.stopPropagation()
            setCurrentFolder(fo.id)
          }}
          onContextMenu={(e) => folderMenu(e, fo)}
          onDoubleClick={() => toggleCollapse(fo.id)}
          className={clsx('flex h-8 items-center gap-1 pr-2 text-[12px]', dragOver === fo.id ? 'bg-accent-soft outline outline-1 outline-accent' : currentFolder === fo.id ? 'bg-surface-2' : 'hover:bg-surface')}
          style={{ paddingLeft: 12 + depth * 18 }}
        >
          <button type="button" className="text-muted" onClick={() => toggleCollapse(fo.id)} aria-label="Expandir/recolher">
            {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          </button>
          {isCollapsed ? <Folder size={18} strokeWidth={1.5} className="fill-highlight/40 text-highlight" /> : <FolderOpen size={18} strokeWidth={1.5} className="fill-highlight/40 text-highlight" />}
          <span className="ml-1 truncate font-medium">{fo.name}</span>
          <span className="ml-auto text-[11px] text-subtle">{files.filter((f) => f.folderId === fo.id).length || ''}</span>
        </div>
        {!isCollapsed && (
          <>
            {subFolders.map((s) => renderFolder(s, depth + 1))}
            {subFiles.map((f) => renderFile(f, depth + 1))}
          </>
        )}
      </div>
    )
  }

  const filteredTasks = taskRows.filter(
    (r) => (taskFilter === 'todas' || r.health === taskFilter) && (!taskQuery || `${r.task.code} ${r.task.name}`.toLowerCase().includes(taskQuery.toLowerCase()))
  )
  const taskGroups: [string, typeof filteredTasks][] =
    groupBy === 'status'
      ? (Object.keys(HEALTH_LABEL) as TaskHealth[]).map((s) => [HEALTH_LABEL[s], filteredTasks.filter((t) => t.health === s)] as [string, typeof filteredTasks]).filter(([, l]) => l.length)
      : [['', filteredTasks]]

  const currentFolderName = currentFolder ? folders.find((f) => f.id === currentFolder)?.name : 'raiz do projeto'
  const detailFile = details ? files.find((f) => f.id === details) : undefined

  const projectMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    setMenuItems([
      {
        label: 'Exportar projeto (pasta com IFCs e dados)…',
        icon: Share,
        onClick: async () => {
          const out = await window.api.project.export(id)
          if (out) setNotice(`Projeto exportado para ${out}`)
        }
      },
      { label: 'Abrir pasta de dados do Plan Obras', icon: HardDrive, onClick: () => void window.api.settings.openDataDir() },
      'sep',
      {
        label: 'Excluir projeto',
        icon: Trash,
        danger: true,
        onClick: () =>
          askDelete('Excluir projeto', `Excluir "${project.name}" com todos os IFCs, vistas, tarefas e status? Esta ação não pode ser desfeita.`, () => {
            void store.deleteProject(id)
            navigate('/')
          })
      }
    ])
    menu.openBelow(e.currentTarget)
  }

  return (
    <div className="flex h-full flex-col">
      <TitleBar title={project.name} />

      <div className="flex h-[98px] shrink-0 items-stretch border-b border-border shadow-[var(--shadow)]">
        <button type="button" onClick={() => navigate('/')} className="flex w-10 items-center justify-center bg-accent text-accent-contrast hover:bg-accent-hover" aria-label="Voltar aos projetos" title="Voltar aos projetos">
          <ChevronLeft size={30} strokeWidth={2.4} />
        </button>
        <ProjectCover src={project.coverDataUrl} className="mx-2 w-[140px] self-end" />
        <div className="flex min-w-0 flex-col justify-center py-1">
          <h1 className="truncate text-[22px] leading-[28px] font-light text-accent">{project.name}</h1>
          <dl className="grid grid-cols-[120px_auto] gap-x-2 text-[12px] leading-[18px]">
            <dt>Criado em</dt>
            <dd>{formatDateTime(project.createdAt)}</dd>
            <dt>Criado por</dt>
            <dd>{project.createdBy}</dd>
            <dt>Última modificação</dt>
            <dd>{formatDateTime(project.updatedAt)}</dd>
          </dl>
        </div>
        <div className="ml-6 flex min-w-0 flex-col justify-center gap-1 text-[12px] text-muted">
          {project.code && <span>Código: {project.code}</span>}
          {project.client && <span>Cliente: {project.client}</span>}
          {project.city && <span>{project.city}</span>}
          {(project.startDate || project.endDate) && (
            <span>
              Obra: {formatDate(project.startDate)} → {formatDate(project.endDate)}
            </span>
          )}
        </div>
        <div className="mr-7 ml-auto flex shrink-0 items-center gap-3">
          <Button className="h-9 px-3" onClick={() => openViewer()}>
            Visualizar
          </Button>
          <Button className="h-9 px-3" icon={Pencil} onClick={() => setEditOpen(true)}>
            Editar projeto
          </Button>
          <Button className="h-9 px-3" onClick={() => setActivityOpen(true)}>
            Atividade
          </Button>
          <IconButton icon={MoreHorizontal} label="Mais ações" onClick={projectMenu} />
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 border-b border-border bg-accent-soft px-4 py-1.5 text-[12px]">
          <span className="flex-1">{notice}</span>
          <IconButton icon={X} label="Fechar aviso" size={14} onClick={() => setNotice(null)} />
        </div>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-3">
        <section className={clsx('flex min-h-0 flex-col border-r border-border', dragOver === 'root' && 'bg-accent-soft')} {...dropProps(null, 'root')}>
          <h2 className="px-4 pt-3 pb-2 text-[21px] font-light text-accent">Explorador</h2>
          <div className="flex items-center gap-1 px-4 pb-2">
            <IconButton icon={FolderPlus} label={`Nova pasta em ${currentFolderName}`} size={20} onClick={() => setPrompt({ kind: 'new-folder', parentId: currentFolder })} />
            <IconButton icon={FilePlus} label="Novo modelo federado (vários IFCs juntos)" size={20} onClick={() => setFedEdit('new')} />
            <IconButton icon={CloudUpload} label={`Enviar IFC para ${currentFolderName}`} size={20} onClick={() => void pickAndUpload(currentFolder)} />
            <IconButton
              icon={Download}
              label="Baixar IFC dos selecionados"
              size={20}
              disabled={!selectedFiles.size}
              onClick={async () => {
                for (const fid of selectedFiles) {
                  const f = files.find((x) => x.id === fid)
                  if (f) await window.api.files.download(f.id, latestVersion(f).version)
                }
              }}
            />
            <IconButton icon={RefreshCw} label="Atualizar lista" size={16} onClick={async () => store.replaceAll(await window.api.data.loadAll())} />
            <Button variant="highlight" iconRight={Eye} className="ml-1 h-7" onClick={() => openViewer()} title="Abre os IFCs selecionados juntos (ou todos, se nenhum estiver selecionado)">
              Visualizar
            </Button>
            {searchOpen ? (
              <div className="relative ml-auto">
                <TextInput autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar arquivo" className="w-40 pr-7" />
                <button type="button" className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted" onClick={() => (setSearch(''), setSearchOpen(false))} aria-label="Fechar busca">
                  <X size={14} />
                </button>
              </div>
            ) : (
              <IconButton icon={Search} label="Buscar" size={17} className="ml-auto" onClick={() => setSearchOpen(true)} />
            )}
          </div>
          <div
            className="min-h-0 flex-1 overflow-auto pb-4"
            onMouseDown={() => {
              setSelectedFiles(new Set())
              setCurrentFolder(null)
            }}
          >
            {fedmodels.length > 0 && (
              <div className="mb-1 border-b border-border pb-1">
                <div className="px-4 py-1 text-[11px] font-semibold tracking-wide text-muted uppercase">Modelos federados</div>
                {fedmodels.map((m) => (
                  <div
                    key={m.id}
                    onMouseDown={(e) => e.stopPropagation()}
                    onDoubleClick={() => navigate(`/projetos/${id}/visualizador?modelo=${m.id}`)}
                    onContextMenu={(e) => fedMenu(e, m)}
                    className="flex h-8 items-center gap-2 pr-2 pl-6 text-[12px] hover:bg-surface"
                    title="Duplo clique para abrir"
                  >
                    <Boxes size={18} strokeWidth={1.5} className="text-accent" />
                    <span className="truncate font-medium">{m.name}</span>
                    <span className="ml-auto text-[11px] text-subtle">{m.items.length} IFCs</span>
                  </div>
                ))}
              </div>
            )}
            {childFolders(null).map((fo) => renderFolder(fo, 0))}
            {folderFiles(null).map((f) => renderFile(f, -1))}
            {files.length === 0 && (
              <div className="mx-4 mt-6 rounded-sm border border-dashed border-border-strong p-6 text-center text-muted">
                Arraste arquivos <b>.ifc</b> para cá (ou para uma pasta) ou clique em <CloudUpload size={14} className="inline" /> para enviar.
                <br />
                Arquivos grandes (100 MB+) são convertidos em segundo plano; você pode continuar usando o app.
              </div>
            )}
          </div>
          <div className="border-t border-border px-4 py-1.5 text-[11px] text-muted">
            {selectedFiles.size > 0 ? `${selectedFiles.size} selecionado(s) — Visualizar abre juntos · arraste um arquivo para outra pasta para mover` : `${files.length} arquivo(s) · Ctrl/Shift para selecionar vários`}
          </div>
        </section>

        <section className="flex min-h-0 flex-col border-r border-border">
          <h2 className="px-4 pt-3 pb-2 text-[21px] font-light text-accent">Vistas</h2>
          <div className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,246px)] content-start gap-4 overflow-auto px-5 pt-1 pb-4">
            {views.map((v) => (
              <button
                key={v.id}
                type="button"
                onDoubleClick={() => navigate(`/projetos/${id}/visualizador?vista=${v.id}`)}
                onContextMenu={(e) => viewMenu(e, v)}
                className="h-[180px] overflow-hidden border border-border bg-surface text-left focus:border-2 focus:border-accent"
                title="Duplo clique para abrir no visualizador"
              >
                <div className="h-[150px] bg-placeholder-bg">{v.thumb && <img src={v.thumb} alt="" className="h-full w-full object-cover" draggable={false} />}</div>
                <div className="truncate px-2 pt-1 text-[12px]">{v.name}</div>
              </button>
            ))}
            {views.length === 0 && <p className="col-span-full mt-6 text-center text-muted">Nenhuma vista salva. No visualizador, use o botão de câmera no painel de vistas.</p>}
          </div>
        </section>

        <section className="flex min-h-0 flex-col">
          <div className="flex items-center px-4 pt-3 pb-2">
            <h2 className="text-[21px] font-light text-accent">Tarefas</h2>
            <div className="ml-auto flex gap-1">
              <IconButton icon={Plus} label="Nova tarefa" size={18} onClick={() => setTaskDialog({ open: true })} />
              <IconButton icon={FileUp} label="Importar cronograma (MS Project XML ou CSV)" size={18} onClick={() => scheduleRef.current?.click()} />
              <input
                ref={scheduleRef}
                type="file"
                accept=".xml,.csv,.txt"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (!f) return
                  try {
                    const imported = await importScheduleFile(f, id)
                    if (tasks.length && !confirm(`Substituir as ${tasks.length} tarefas atuais pelas ${imported.length} do arquivo?`)) return
                    await store.replaceTasks(id, imported)
                    await useWork.getState().load(id)
                    void window.api.activity.add(id, `Cronograma importado de "${f.name}" (${imported.length} tarefas)`)
                    setNotice(`${imported.length} tarefas importadas. Vincule os elementos no visualizador (painel Cronograma 4D).`)
                  } catch (err) {
                    setNotice(err instanceof Error ? err.message : String(err))
                  }
                }}
              />
            </div>
          </div>
          <div className="flex items-center gap-2 px-4 pb-2 text-[12px]">
            <span>Exibir</span>
            <select value={taskFilter} onChange={(e) => setTaskFilter(e.target.value as typeof taskFilter)} className="h-6 rounded-sm border border-border bg-surface px-1 text-[12px] text-text outline-none">
              <option value="todas">Todas</option>
              {(Object.keys(HEALTH_LABEL) as TaskHealth[]).map((s) => (
                <option key={s} value={s}>
                  {HEALTH_LABEL[s]}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2 px-4 pb-2 text-[12px]">
            <div className="relative flex-1">
              <TextInput value={taskQuery} onChange={(e) => setTaskQuery(e.target.value)} placeholder="Buscar" className="h-6 w-full pr-7" />
              <Search size={13} className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-muted" />
            </div>
            <span>Agrupar por:</span>
            <select value={groupBy} onChange={(e) => setGroupBy(e.target.value as typeof groupBy)} className="h-6 w-36 rounded-sm border border-border bg-surface px-1 text-[12px] text-text outline-none">
              <option value="">(nenhum)</option>
              <option value="status">Status</option>
            </select>
          </div>
          <div className="min-h-0 flex-1 overflow-auto px-4 pb-4">
            <table className="w-full border-separate border-spacing-0 text-[12px]">
              <thead className="sticky top-0">
                <tr className="bg-btn text-left text-btn-text">
                  <th className="border-r border-bg px-1.5 py-1 font-semibold">Tarefa</th>
                  <th className="border-r border-bg px-1.5 py-1 font-semibold">Início</th>
                  <th className="border-r border-bg px-1.5 py-1 font-semibold">Fim</th>
                  <th className="border-r border-bg px-1.5 py-1 font-semibold">%</th>
                  <th className="border-r border-bg px-1.5 py-1 font-semibold">Status</th>
                  <th className="px-1.5 py-1 font-semibold" title="Elementos vinculados">
                    Elem.
                  </th>
                </tr>
              </thead>
              <tbody>
                {taskGroups.map(([group, list]) => (
                  <TaskRows key={group || 'all'} group={group} list={list} onEdit={(t) => setTaskDialog({ open: true, task: t })} />
                ))}
              </tbody>
            </table>
            {filteredTasks.length === 0 && (
              <p className="mt-6 text-center text-muted">{tasks.length ? 'Nenhuma tarefa com esse filtro.' : 'Sem cronograma. Importe um MS Project (XML) ou CSV, ou crie tarefas no botão +.'}</p>
            )}
          </div>
        </section>
      </div>

      <FloatingMenu at={menu.at} items={menuItems} onClose={menu.close} />

      <PromptDialog
        open={!!prompt}
        title={prompt?.kind === 'new-folder' ? 'Nova pasta' : 'Renomear'}
        label={prompt?.kind === 'new-folder' ? 'Nome da pasta' : 'Novo nome'}
        confirmLabel={prompt?.kind === 'new-folder' ? 'Criar' : 'Renomear'}
        initial={prompt?.kind === 'rename-folder' ? prompt.folder.name : prompt?.kind === 'rename-file' ? prompt.file.name : prompt?.kind === 'rename-view' ? prompt.view.name : ''}
        onClose={() => setPrompt(null)}
        onConfirm={(value) => {
          if (!prompt) return
          if (prompt.kind === 'new-folder') store.createFolder(id, value, prompt.parentId)
          if (prompt.kind === 'rename-folder') store.renameFolder(prompt.folder.id, value)
          if (prompt.kind === 'rename-file') store.updateFile(prompt.file.id, { name: /\.ifc$/i.test(value) ? value : `${value}.ifc` })
          if (prompt.kind === 'rename-view') store.saveView({ ...prompt.view, name: value })
        }}
      />

      <Dialog open={!!detailFile} title={detailFile?.name ?? ''} onClose={() => setDetails(null)} width={780}>
        {detailFile && (
          <FileDetails
            file={detailFile}
            onOpen={(version) => navigate(`/projetos/${id}/visualizador?arquivos=${detailFile.id}&versao=${version}`)}
            onNewVersion={() => void pickAndUpload(detailFile.folderId, detailFile.id)}
            askDelete={askDelete}
          />
        )}
      </Dialog>

      <Dialog open={!!moveFile} title={`Mover "${moveFile?.name ?? ''}"`} onClose={() => setMoveFile(null)} width={380}>
        <div className="flex flex-col">
          {[{ id: null as string | null, name: '(raiz do projeto)' }, ...folders].map((fo) => (
            <button
              key={fo.id ?? 'root'}
              type="button"
              disabled={moveFile?.folderId === fo.id}
              onClick={() => {
                if (moveFile) store.updateFile(moveFile.id, { folderId: fo.id })
                setMoveFile(null)
              }}
              className="flex h-8 items-center gap-2 rounded-sm px-2 text-left hover:bg-surface disabled:opacity-40"
            >
              <Folder size={16} className="text-highlight" /> {fo.name}
            </button>
          ))}
        </div>
      </Dialog>

      <FedModelDialog value={fedEdit} projectId={id} files={files} onClose={() => setFedEdit(null)} onSave={(m) => store.saveFedModel(m)} />
      <ActivityDialog open={activityOpen} projectId={id} onClose={() => setActivityOpen(false)} />
      <TaskDialog open={taskDialog.open} task={taskDialog.task} tasks={tasks} projectId={id} onClose={() => setTaskDialog({ open: false })} onSave={store.saveTask} />

      <Dialog
        open={!!confirmDel}
        title={confirmDel?.title ?? ''}
        onClose={() => setConfirmDel(null)}
        width={440}
        footer={
          <>
            <Button onClick={() => setConfirmDel(null)}>Cancelar</Button>
            <Button
              variant="danger"
              onClick={() => {
                confirmDel?.run()
                setConfirmDel(null)
              }}
            >
              Excluir
            </Button>
          </>
        }
      >
        <p>{confirmDel?.text}</p>
      </Dialog>

      <ProjectFormDialog open={editOpen} project={project} onClose={() => setEditOpen(false)} onSubmit={(input) => store.updateProject(project.id, input)} />
    </div>
  )
}

function TaskRows({
  group,
  list,
  onEdit
}: {
  group: string
  list: { task: ScheduleTask; depth: number; links: number; progress: number; health: TaskHealth }[]
  onEdit: (t: ScheduleTask) => void
}) {
  return (
    <>
      {group && (
        <tr>
          <td colSpan={6} className="bg-surface-2 px-1.5 py-1 font-semibold">
            {group} ({list.length})
          </td>
        </tr>
      )}
      {list.map(({ task: t, depth, links, progress, health }) => (
        <tr key={t.id} className="hover:bg-surface" onDoubleClick={() => onEdit(t)} title="Duplo clique para editar">
          <td className="border-b border-border px-1.5 py-1.5" style={{ paddingLeft: 6 + (group ? 0 : depth * 12) }}>
            <span className="text-muted">{t.code}</span> {t.name}
          </td>
          <td className="border-b border-border px-1.5 whitespace-nowrap">{formatDate(t.start)}</td>
          <td className="border-b border-border px-1.5 whitespace-nowrap">{formatDate(t.end)}</td>
          <td className="border-b border-border px-1.5">
            <div className="flex items-center gap-1">
              <div className="h-1.5 w-12 overflow-hidden rounded-full bg-surface-2">
                <div className={clsx('h-full', HEALTH_COLOR[health])} style={{ width: `${progress}%` }} />
              </div>
              {progress}%
            </div>
          </td>
          <td className="border-b border-border px-1.5">
            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <span className={clsx('h-2 w-2 rounded-full', HEALTH_COLOR[health])} />
              {HEALTH_LABEL[health]}
            </span>
          </td>
          <td className="border-b border-border px-1.5 text-muted">{links}</td>
        </tr>
      ))}
    </>
  )
}

function FileDetails({
  file,
  onOpen,
  onNewVersion,
  askDelete
}: {
  file: IfcFile
  onOpen: (version: number) => void
  onNewVersion: () => void
  askDelete: (title: string, text: string, run: () => void) => void
}) {
  const { updateFile, deleteVersion } = useProjects()
  const meta = latestVersion(file).meta
  return (
    <div className="flex flex-col gap-3 text-[12px]">
      <div className="flex items-center gap-2">
        <span className="text-muted">Disciplina</span>
        <select value={file.discipline ?? ''} onChange={(e) => updateFile(file.id, { discipline: e.target.value || undefined })} className="h-7 rounded-sm border border-border bg-surface px-1 text-text">
          <option value="">(não definida)</option>
          {DISCIPLINES.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </select>
        <Button icon={History} className="ml-auto" onClick={onNewVersion}>
          Enviar nova versão
        </Button>
      </div>
      <table className="w-full">
        <thead>
          <tr className="bg-btn text-left text-btn-text">
            <th className="px-2 py-1">Versão</th>
            <th className="px-2 py-1">Tamanho</th>
            <th className="px-2 py-1">Schema</th>
            <th className="px-2 py-1">Elementos</th>
            <th className="px-2 py-1">Origem</th>
            <th className="px-2 py-1">Enviado</th>
            <th className="px-2 py-1">Status</th>
            <th className="px-2 py-1" />
          </tr>
        </thead>
        <tbody>
          {[...file.versions].reverse().map((v) => (
            <tr key={v.version} className="border-b border-border align-middle">
              <td className="px-2 py-1.5 font-semibold">v{v.version}</td>
              <td className="px-2">{formatBytes(v.sizeBytes)}</td>
              <td className="px-2">{v.schema ?? '—'}</td>
              <td className="px-2">{v.elements?.toLocaleString('pt-BR') ?? '—'}</td>
              <td className="max-w-40 truncate px-2" title={v.meta?.application}>
                {v.meta?.application ?? '—'}
              </td>
              <td className="px-2 whitespace-nowrap">
                {formatDateTime(v.uploadedAt)}
                <div className="text-subtle">{v.uploadedBy}</div>
              </td>
              <td className="px-2">
                {v.status === 'ready' ? (
                  'Pronto'
                ) : v.status === 'error' ? (
                  <span className="text-danger" title={v.error}>
                    Erro
                  </span>
                ) : (
                  `${v.progress}% ${v.stage ?? ''}`
                )}
              </td>
              <td className="px-1 whitespace-nowrap">
                <IconButton icon={Eye} label="Abrir esta versão" size={14} disabled={v.status !== 'ready'} onClick={() => onOpen(v.version)} />
                <IconButton icon={Download} label="Baixar IFC" size={14} onClick={() => void window.api.files.download(file.id, v.version)} />
                <IconButton icon={RotateCcw} label="Reprocessar" size={14} onClick={() => void window.api.files.retry(file.id, v.version)} />
                <IconButton
                  icon={Trash}
                  label="Excluir versão"
                  size={14}
                  onClick={() =>
                    askDelete('Excluir versão', `Excluir a v${v.version} de "${file.name}"?${file.versions.length === 1 ? ' É a única versão: o arquivo inteiro será excluído.' : ''}`, () => void deleteVersion(file.id, v.version))
                  }
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {meta && (
        <p className="text-muted">
          Autor: {meta.author || '—'} · Organização: {meta.organization || '—'} · Data do IFC: {meta.timestamp || '—'}
        </p>
      )}
    </div>
  )
}

function FedModelDialog({
  value,
  projectId,
  files,
  onClose,
  onSave
}: {
  value: FederatedModel | 'new' | null
  projectId: string
  files: IfcFile[]
  onClose: () => void
  onSave: (m: FederatedModel) => void
}) {
  const [name, setName] = useState('')
  const [items, setItems] = useState<Map<string, number | null>>(new Map())
  useEffect(() => {
    if (!value) return
    if (value === 'new') {
      setName('')
      setItems(new Map())
    } else {
      setName(value.name)
      setItems(new Map(value.items.map((i) => [i.fileId, i.version])))
    }
  }, [value])
  return (
    <Dialog
      open={!!value}
      title={value === 'new' ? 'Novo modelo federado' : 'Editar modelo federado'}
      onClose={onClose}
      width={560}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button
            variant="primary"
            disabled={!name.trim() || !items.size}
            onClick={() => {
              onSave({
                id: value && value !== 'new' ? value.id : uid(),
                projectId,
                name: name.trim(),
                items: [...items].map(([fileId, version]) => ({ fileId, version })),
                createdAt: value && value !== 'new' ? value.createdAt : new Date().toISOString()
              })
              onClose()
            }}
          >
            Salvar
          </Button>
        </>
      }
    >
      <p className="mb-2 text-[12px] text-muted">Um modelo federado abre vários IFCs juntos (ex.: ARQ + EST + HID), alinhados pelas coordenadas.</p>
      <TextInput autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome (ex.: Coordenação geral)" className="mb-3 w-full" />
      <div className="flex max-h-[45vh] flex-col overflow-auto">
        {files.map((f) => (
          <label key={f.id} className="flex h-8 items-center gap-2 rounded-sm px-1 text-[12px] hover:bg-surface">
            <input
              type="checkbox"
              checked={items.has(f.id)}
              onChange={() =>
                setItems((prev) => {
                  const next = new Map(prev)
                  if (next.has(f.id)) next.delete(f.id)
                  else next.set(f.id, null)
                  return next
                })
              }
              className="accent-[var(--accent)]"
            />
            <span className="flex-1 truncate">{f.name}</span>
            {items.has(f.id) && (
              <select
                value={items.get(f.id) ?? ''}
                onChange={(e) => setItems((prev) => new Map(prev).set(f.id, e.target.value ? Number(e.target.value) : null))}
                className="h-6 rounded-sm border border-border bg-surface text-[11px] text-text"
              >
                <option value="">Sempre a última versão</option>
                {f.versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    Fixar v{v.version}
                  </option>
                ))}
              </select>
            )}
          </label>
        ))}
        {files.length === 0 && <p className="text-muted">Envie IFCs para o projeto primeiro.</p>}
      </div>
    </Dialog>
  )
}

function ActivityDialog({ open, projectId, onClose }: { open: boolean; projectId: string; onClose: () => void }) {
  const [items, setItems] = useState<Activity[]>([])
  useEffect(() => {
    if (open) void window.api.activity.list(projectId).then(setItems)
  }, [open, projectId])
  return (
    <Dialog open={open} title="Atividade do projeto" onClose={onClose} width={620}>
      {items.length === 0 && <p className="text-muted">Nenhuma atividade registrada ainda.</p>}
      <ul className="flex flex-col text-[12px]">
        {items.map((a) => (
          <li key={a.id} className="flex gap-3 border-b border-border py-1.5">
            <span className="w-36 shrink-0 text-muted">{formatDateTime(a.ts)}</span>
            <span className="w-24 shrink-0 truncate text-muted">{a.user}</span>
            <span>{a.text}</span>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
