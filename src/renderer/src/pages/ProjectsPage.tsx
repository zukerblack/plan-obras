import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { clsx } from 'clsx'
import {
  Archive,
  ArchiveRestore,
  FolderInput,
  FolderOpen,
  LayoutGrid,
  List,
  Menu,
  Pencil,
  Search,
  Star,
  Trash,
  View
} from 'lucide-react'
import { TitleBar } from '@/components/TitleBar'
import { Button, Dialog, FloatingMenu, IconButton, TextInput, useMenu } from '@/components/ui'
import { ProjectCover } from '@/components/ProjectCover'
import { ProjectFormDialog } from '@/components/ProjectFormDialog'
import { useProjects } from '@/store/projects'
import { formatDateTime } from '@/lib/format'
import type { Project } from '@shared/types'

type SortKey = 'visit' | 'name' | 'created' | 'updated'

const sortLabels: Record<SortKey, string> = {
  visit: 'Ordenar pela última visita',
  name: 'Ordenar por nome',
  created: 'Ordenar por criação',
  updated: 'Ordenar por modificação'
}

export function ProjectsPage() {
  const navigate = useNavigate()
  const { projects, files, createProject, updateProject, deleteProject, toggleFavorite, toggleArchived } = useProjects()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<SortKey>('visit')
  const [layout, setLayout] = useState<'grid' | 'list'>('grid')
  const [showArchived, setShowArchived] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Project | undefined>()
  const [confirmDelete, setConfirmDelete] = useState<Project | null>(null)
  const menu = useMenu()
  const [menuProject, setMenuProject] = useState<Project | null>(null)

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = projects.filter(
      (p) =>
        p.archived === showArchived &&
        (!q || [p.name, p.code, p.client, p.city].some((v) => v?.toLowerCase().includes(q)))
    )
    const cmp: Record<SortKey, (a: Project, b: Project) => number> = {
      visit: (a, b) => (b.lastVisitedAt ?? b.createdAt).localeCompare(a.lastVisitedAt ?? a.createdAt),
      name: (a, b) => a.name.localeCompare(b.name, 'pt-BR'),
      created: (a, b) => b.createdAt.localeCompare(a.createdAt),
      updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt)
    }
    // Favoritos sempre primeiro, como atalho.
    return list.sort((a, b) => Number(b.favorite) - Number(a.favorite) || cmp[sort](a, b))
  }, [projects, query, sort, showArchived])

  const fileCount = (id: string) => files.filter((f) => f.projectId === id).length
  const open = (id: string) => navigate(`/projetos/${id}`)
  const openViewer = (id: string) => navigate(`/projetos/${id}/visualizador`)

  const openMenu = (e: React.MouseEvent, p: Project) => {
    setMenuProject(p)
    setSelected(p.id)
    menu.openAtEvent(e)
  }

  return (
    <div className="flex h-full flex-col">
      <TitleBar />
      <div className="flex h-12 shrink-0 items-center gap-2 px-2">
        <Button
          onClick={() => {
            setEditing(undefined)
            setFormOpen(true)
          }}
        >
          Novo projeto
        </Button>
        <Button
          icon={FolderInput}
          onClick={async () => {
            try {
              const r = await window.api.project.import()
              if (r) {
                useProjects.getState().replaceAll(r.data)
                setSelected(r.projectId)
              }
            } catch (e) {
              alert(e instanceof Error ? e.message : String(e))
            }
          }}
          title='Importar um projeto exportado (pasta .planobras)'
        >
          Importar projeto
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant={showArchived ? 'primary' : 'ghost'}
            icon={Archive}
            onClick={() => setShowArchived((v) => !v)}
            title="Mostrar projetos arquivados"
          >
            Arquivados
          </Button>
          <div className="relative">
            <TextInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar"
              className="w-48 pr-7"
            />
            <Search size={14} className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-muted" />
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="h-7 rounded-sm border-none bg-btn px-2 text-[12px] text-btn-text outline-none"
          >
            {Object.entries(sortLabels).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <IconButton icon={LayoutGrid} label="Grade" active={layout === 'grid'} size={16} onClick={() => setLayout('grid')} />
          <IconButton icon={List} label="Lista" active={layout === 'list'} size={16} onClick={() => setLayout('list')} />
        </div>
      </div>

      <main className="flex-1 overflow-auto px-12 pt-6 pb-10" onMouseDown={() => setSelected(null)}>
        {visible.length === 0 && (
          <div className="mt-24 text-center text-muted">
            {projects.length === 0 || (!query && !showArchived)
              ? 'Nenhum projeto ainda. Clique em "Novo projeto" para começar.'
              : 'Nenhum projeto encontrado.'}
          </div>
        )}

        {layout === 'grid' ? (
          <div className="grid grid-cols-[repeat(auto-fill,230px)] gap-x-12 gap-y-10">
            {visible.map((p) => (
              <div
                key={p.id}
                onMouseDown={(e) => {
                  e.stopPropagation()
                  setSelected(p.id)
                }}
                onDoubleClick={() => open(p.id)}
                onContextMenu={(e) => openMenu(e, p)}
                className={clsx(
                  'h-[200px] w-[230px] cursor-default overflow-hidden border bg-surface',
                  selected === p.id ? 'border-2 border-accent' : 'border-border hover:border-border-strong'
                )}
              >
                <ProjectCover src={p.coverDataUrl} className="h-[118px]" />
                <div className="px-2.5 pt-2.5">
                  <div className="truncate text-[13px] font-medium text-text" title={p.name}>
                    {p.name}
                  </div>
                  <div className="mt-2.5 flex items-center gap-1">
                    <IconButton
                      icon={Star}
                      label={p.favorite ? 'Remover dos favoritos' : 'Favoritar'}
                      size={16}
                      className={p.favorite ? '[&_svg]:fill-accent [&_svg]:text-accent' : '[&_svg]:text-accent'}
                      onClick={() => toggleFavorite(p.id)}
                    />
                    <IconButton icon={FolderOpen} label="Abrir projeto" size={16} onClick={() => open(p.id)} />
                    <IconButton icon={View} label="Abrir no visualizador 3D" size={16} onClick={() => openViewer(p.id)} />
                    <IconButton icon={Menu} label="Mais ações" size={17} onClick={(e) => openMenu(e, p)} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          visible.length > 0 && (
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="bg-btn text-[12px] text-btn-text">
                  <th className="w-8 px-2 py-1.5" />
                  <th className="px-2 py-1.5 font-semibold">Nome</th>
                  <th className="px-2 py-1.5 font-semibold">Código</th>
                  <th className="px-2 py-1.5 font-semibold">Cliente</th>
                  <th className="px-2 py-1.5 font-semibold">Cidade</th>
                  <th className="px-2 py-1.5 font-semibold">Arquivos</th>
                  <th className="px-2 py-1.5 font-semibold">Modificado</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {visible.map((p) => (
                  <tr
                    key={p.id}
                    onMouseDown={(e) => {
                      e.stopPropagation()
                      setSelected(p.id)
                    }}
                    onDoubleClick={() => open(p.id)}
                    onContextMenu={(e) => openMenu(e, p)}
                    className={clsx(
                      'border-b border-border',
                      selected === p.id ? 'bg-accent-soft' : 'hover:bg-surface'
                    )}
                  >
                    <td className="px-2">
                      <IconButton
                        icon={Star}
                        label="Favoritar"
                        size={14}
                        className={p.favorite ? '[&_svg]:fill-accent [&_svg]:text-accent' : '[&_svg]:text-accent'}
                        onClick={() => toggleFavorite(p.id)}
                      />
                    </td>
                    <td className="px-2 py-1.5 font-medium">{p.name}</td>
                    <td className="px-2 text-muted">{p.code || '—'}</td>
                    <td className="px-2 text-muted">{p.client || '—'}</td>
                    <td className="px-2 text-muted">{p.city || '—'}</td>
                    <td className="px-2 text-muted">{fileCount(p.id)}</td>
                    <td className="px-2 text-muted">{formatDateTime(p.updatedAt)}</td>
                    <td>
                      <IconButton icon={Menu} label="Mais ações" size={15} onClick={(e) => openMenu(e, p)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}
      </main>

      <FloatingMenu
        at={menu.at}
        onClose={menu.close}
        items={
          menuProject
            ? [
                { label: 'Abrir', icon: FolderOpen, onClick: () => open(menuProject.id) },
                { label: 'Abrir no visualizador', icon: View, onClick: () => openViewer(menuProject.id) },
                'sep',
                {
                  label: 'Editar projeto',
                  icon: Pencil,
                  onClick: () => {
                    setEditing(menuProject)
                    setFormOpen(true)
                  }
                },
                {
                  label: menuProject.archived ? 'Desarquivar' : 'Arquivar',
                  icon: menuProject.archived ? ArchiveRestore : Archive,
                  onClick: () => toggleArchived(menuProject.id)
                },
                'sep',
                { label: 'Excluir', icon: Trash, danger: true, onClick: () => setConfirmDelete(menuProject) }
              ]
            : []
        }
      />

      <ProjectFormDialog
        open={formOpen}
        project={editing}
        onClose={() => setFormOpen(false)}
        onSubmit={(input) => {
          if (editing) updateProject(editing.id, input)
          else setSelected(createProject(input))
        }}
      />

      <Dialog
        open={!!confirmDelete}
        title="Excluir projeto"
        onClose={() => setConfirmDelete(null)}
        width={440}
        footer={
          <>
            <Button onClick={() => setConfirmDelete(null)}>Cancelar</Button>
            <Button
              variant="danger"
              onClick={() => {
                if (confirmDelete) deleteProject(confirmDelete.id)
                setConfirmDelete(null)
              }}
            >
              Excluir
            </Button>
          </>
        }
      >
        <p>
          Excluir <b>{confirmDelete?.name}</b>? Os arquivos IFC, vistas, tarefas e status de construído deste projeto
          também serão removidos. Esta ação não pode ser desfeita.
        </p>
      </Dialog>
    </div>
  )
}
