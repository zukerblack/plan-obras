import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { useNavigate } from 'react-router-dom'
import { FolderOpen, HardDrive } from 'lucide-react'
import { Button, Dialog, TextInput } from './ui'
import { ConfigShare } from './ConfigShare'
import { useSettings } from '@/store/settings'
import { useProjects } from '@/store/projects'
import { useTheme } from '@/store/theme'
import type { ThemeMode } from '@shared/types'

/** Diálogos acessíveis de qualquer tela (barra de título) + abertura de .ifc pelo Windows. */

type DialogId = 'settings' | 'user' | 'help' | null

export const useUi = create<{ dialog: DialogId; open: (d: DialogId) => void }>()((set) => ({
  dialog: null,
  open: (dialog) => set({ dialog })
}))

export function GlobalDialogs() {
  const dialog = useUi((s) => s.dialog)
  const close = () => useUi.getState().open(null)
  return (
    <>
      <SettingsDialog open={dialog === 'settings'} onClose={close} />
      <UserDialog open={dialog === 'user'} onClose={close} />
      <HelpDialog open={dialog === 'help'} onClose={close} />
      <OpenIfcDialog />
    </>
  )
}

function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { settings, update, setLocal } = useSettings()
  const { mode, setMode } = useTheme()
  const replaceAll = useProjects((s) => s.replaceAll)
  const [version, setVersion] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    if (open) void window.api.app.version().then(setVersion)
  }, [open])
  if (!settings) return null
  return (
    <Dialog open={open} title="Configurações" onClose={onClose} width={560}>
      <div className="flex flex-col gap-4 text-[12px]">
        <label className="flex flex-col gap-1">
          <span className="font-semibold">Tema</span>
          <select value={mode} onChange={(e) => setMode(e.target.value as ThemeMode)} className="h-7 w-48 rounded-sm border border-border bg-surface px-1 text-text">
            <option value="light">Claro</option>
            <option value="dark">Escuro</option>
            <option value="system">Seguir o Windows</option>
          </select>
        </label>
        <div className="flex flex-col gap-1">
          <span className="font-semibold">Pasta de dados (projetos, IFCs e banco)</span>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-sm bg-surface-2 px-2 py-1" title={settings.dataDir}>
              {settings.dataDir}
            </code>
            <Button icon={HardDrive} onClick={() => void window.api.settings.openDataDir()}>
              Abrir
            </Button>
            <Button
              icon={FolderOpen}
              onClick={async () => {
                const r = await window.api.settings.chooseDataDir()
                if (r) {
                  setLocal(r.settings)
                  replaceAll(r.data)
                  setMsg('Pasta de dados alterada.')
                }
              }}
            >
              Trocar…
            </Button>
          </div>
          <span className="text-muted">Para backup, copie esta pasta inteira. Para levar para outro PC, aponte o app para a cópia.</span>
        </div>
        <label className="flex flex-col gap-1">
          <span className="font-semibold">Qualidade padrão do 3D</span>
          <select value={settings.quality} onChange={(e) => void update({ quality: e.target.value as 'alta' | 'media' | 'baixa' })} className="h-7 w-48 rounded-sm border border-border bg-surface px-1 text-text">
            <option value="alta">Alta</option>
            <option value="media">Média</option>
            <option value="baixa">Baixa</option>
          </select>
        </label>
        <ConfigShare open={open} />
        {msg && <p className="text-success">{msg}</p>}
        <p className="text-subtle">Plan Obras v{version} · funciona 100% offline, nada sai deste computador.</p>
      </div>
    </Dialog>
  )
}

function UserDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { settings, update } = useSettings()
  const [name, setName] = useState('')
  useEffect(() => {
    if (open && settings) setName(settings.userName)
  }, [open, settings])
  return (
    <Dialog
      open={open}
      title="Usuário"
      onClose={onClose}
      width={400}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button
            variant="primary"
            disabled={!name.trim()}
            onClick={() => {
              void update({ userName: name.trim() })
              onClose()
            }}
          >
            Salvar
          </Button>
        </>
      }
    >
      <label className="flex flex-col gap-1 text-[12px]">
        <span className="text-muted">Seu nome (aparece em "Criado por", versões de IFC e atividade)</span>
        <TextInput autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </label>
    </Dialog>
  )
}

function HelpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const row = (k: string, v: string) => (
    <tr className="border-b border-border">
      <td className="w-56 py-1 pr-3 font-semibold">{k}</td>
      <td className="py-1">{v}</td>
    </tr>
  )
  return (
    <Dialog open={open} title="Ajuda rápida" onClose={onClose} width={640}>
      <div className="flex flex-col gap-3 text-[12px]">
        <p>
          <b>Fluxo:</b> crie um projeto → envie os IFCs no Explorador (arrastar e soltar) → aguarde a conversão → selecione um ou vários e clique em <b>Visualizar</b>.
        </p>
        <table className="w-full">
          <tbody>
            {row('Girar', 'Botão esquerdo (gira em torno do ponto clicado)')}
            {row('Mover (pan)', 'Botão do meio ou direito')}
            {row('Zoom', 'Roda do mouse (vai na direção do cursor)')}
            {row('Selecionar', 'Clique · Ctrl+clique soma/tira · janela: ferramenta de seleção por janela')}
            {row('Enquadrar', 'F (tudo ou seleção) · duplo clique num elemento')}
            {row('Ocultar / Isolar', 'H / I · Shift+S mostra tudo · Ctrl+Z desfaz')}
            {row('Caminhar', 'Modo caminhar (ícone de pegadas): W A S D, Shift corre, Q/E')}
            {row('Cortes', 'Painel Cortes: planos X/Y/Z, plano livre, caixa de corte, planta por pavimento')}
            {row('Filtros', 'Painel Filtros: qualquer propriedade do IFC, com E/OU, salvar e exportar CSV')}
            {row('Construído', 'Selecione elementos → painel Construído → marque o status')}
            {row('4D', 'Importe o cronograma (MS Project XML ou CSV), vincule elementos e ligue a simulação')}
          </tbody>
        </table>
        <p className="text-muted">
          CSV de cronograma: colunas <code>codigo; nome; inicio; fim; pai</code> com datas em AAAA-MM-DD ou DD/MM/AAAA.
        </p>
      </div>
    </Dialog>
  )
}

/** Duplo clique num .ifc no Windows: pergunta em qual projeto importar. */
function OpenIfcDialog() {
  const [paths, setPaths] = useState<string[]>([])
  const [target, setTarget] = useState('')
  const [newName, setNewName] = useState('')
  const projects = useProjects((s) => s.projects).filter((p) => !p.archived)
  const { createProject, importFiles } = useProjects()
  const navigate = useNavigate()

  useEffect(() => {
    const take = async () => {
      const list = await window.api.app.takePendingOpen()
      if (list.length) setPaths((p) => [...p, ...list])
    }
    void take()
    return window.api.app.onOpenIfc(() => void take())
  }, [])

  const close = () => {
    setPaths([])
    setTarget('')
    setNewName('')
  }

  return (
    <Dialog
      open={paths.length > 0}
      title="Abrir IFC no Plan Obras"
      onClose={close}
      width={520}
      footer={
        <>
          <Button onClick={close}>Cancelar</Button>
          <Button
            variant="primary"
            disabled={!target || (target === 'new' && !newName.trim())}
            onClick={async () => {
              const pid = target === 'new' ? createProject({ name: newName.trim() }) : target
              await importFiles(pid, null, paths)
              close()
              navigate(`/projetos/${pid}`)
            }}
          >
            Importar
          </Button>
        </>
      }
    >
      <p className="mb-2 text-[12px]">{paths.length} arquivo(s): {paths.map((p) => p.split(/[\\/]/).pop()).join(', ')}</p>
      <select value={target} onChange={(e) => setTarget(e.target.value)} className="mb-2 h-8 w-full rounded-sm border border-border bg-surface px-1 text-[13px] text-text">
        <option value="">Escolha o projeto…</option>
        <option value="new">+ Novo projeto</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {target === 'new' && <TextInput autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Nome do novo projeto" className="w-full" />}
    </Dialog>
  )
}
