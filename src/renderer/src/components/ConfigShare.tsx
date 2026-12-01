import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Download, Upload } from 'lucide-react'
import { Button } from './ui'
import { useSettings } from '@/store/settings'
import { useProjects } from '@/store/projects'
import { useTheme } from '@/store/theme'
import { uid } from '@/lib/format'
import { buildConfig, describeConfig, parseConfig, planProjectImport, type ConfigBundle } from '@/model/configFile'

/** Todo o localStorage (preferências de tela: árvore, Gantt, painéis, tamanhos, tema…). */
function readUi(): Record<string, string> {
  const out: Record<string, string> = {}
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k) out[k] = localStorage.getItem(k) ?? ''
    }
  } catch {
    /* sem localStorage */
  }
  return out
}

const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'projeto'

/** Exportar / importar um arquivo .planobras-config.json com todas as configurações. */
export function ConfigShare({ open }: { open: boolean }) {
  const loc = useLocation()
  const projects = useProjects((s) => s.projects).filter((p) => !p.archived)
  const current = /^\/projetos\/([^/]+)/.exec(loc.pathname)?.[1] ?? ''
  const [pid, setPid] = useState('')
  const [pending, setPending] = useState<{ name: string; bundle: ConfigBundle } | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (open) {
      setPid(current || projects[0]?.id || '')
      setPending(null)
      setMsg(null)
    }
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const doExport = async () => {
    const settings = useSettings.getState().settings
    if (!settings) return
    const s = useProjects.getState()
    const p = s.projects.find((x) => x.id === pid)
    const bundle = buildConfig({
      settings,
      theme: useTheme.getState().mode,
      ui: readUi(),
      project: p && {
        name: p.name,
        filters: s.filters.filter((f) => f.projectId === p.id),
        views: s.views.filter((v) => v.projectId === p.id),
        files: s.files.filter((f) => f.projectId === p.id),
        statuses: await window.api.statuses.list(p.id)
      }
    })
    const name = `${fileSafe(p?.name ?? 'Plan Obras')}.planobras-config.json`
    const out = await window.api.config.save(JSON.stringify(bundle, null, 2), name)
    if (out) setMsg({ ok: true, text: `Configurações exportadas para ${out}` })
  }

  const doPick = async () => {
    setMsg(null)
    const r = await window.api.config.open()
    if (!r) return
    try {
      setPending({ name: r.path.split(/[\\/]/).pop() ?? r.path, bundle: parseConfig(r.text) })
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    }
  }

  const doApply = async () => {
    if (!pending) return
    const b = pending.bundle
    // app e tema
    const patch = Object.fromEntries(Object.entries(b.app ?? {}).filter(([, v]) => v !== undefined))
    if (Object.keys(patch).length) await useSettings.getState().update(patch)
    // preferências de tela
    try {
      for (const [k, v] of Object.entries(b.ui)) localStorage.setItem(k, v)
    } catch {
      /* sem localStorage */
    }
    if (b.theme) useTheme.getState().setMode(b.theme)
    // projeto
    let extra = ''
    if (b.project && pid) {
      const s = useProjects.getState()
      const plan = planProjectImport(b, { projectId: pid, filters: s.filters, views: s.views, files: s.files, statuses: await window.api.statuses.list(pid) }, uid)
      for (const f of plan.filters) s.saveFilter(f)
      for (const v of plan.views) s.saveView(v)
      for (const f of plan.files) s.updateFile(f.id, f.patch)
      if (plan.statuses.length) await window.api.statuses.set(pid, plan.statuses)
      extra = ` ${plan.filters.length} filtro(s), ${plan.views.length} vista(s), ${plan.files.length} IFC(s) configurados e status de ${plan.statuses.length} peça(s).`
      if (plan.missingFiles.length) extra += ` IFCs não encontrados neste projeto (configure depois de enviá-los): ${plan.missingFiles.join(', ')}.`
    }
    setPending(null)
    setMsg({ ok: true, text: `Configurações importadas.${extra} A tela será recarregada para aplicar tudo…` })
    // dá tempo de gravar no banco e recarrega para as preferências de tela valerem
    setTimeout(() => location.reload(), 2500)
  }

  return (
    <div className="flex flex-col gap-2 rounded-sm border border-border p-3" data-testid="config-share">
      <span className="font-semibold">Compartilhar configurações</span>
      <span className="text-muted">
        Gera um arquivo com todas as configurações (preferências do app, tema, árvore de objetos, Gantt, painéis, filtros, filtros de cor, vistas salvas, status do Construído,
        regras de conjuntos, deslocamentos dos IFCs e o status de cada peça) para importar em outro computador. Os IFCs e o cronograma não vão no arquivo.
      </span>
      <label className="flex items-center gap-2">
        <span className="w-28 shrink-0">Projeto</span>
        <select
          aria-label="Projeto das configurações"
          value={pid}
          onChange={(e) => setPid(e.target.value)}
          className="h-7 min-w-0 flex-1 rounded-sm border border-border bg-surface px-1 text-text"
        >
          <option value="">Nenhum (só app e telas)</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <div className="flex gap-2">
        <Button icon={Download} onClick={() => void doExport()}>
          Exportar configurações…
        </Button>
        <Button icon={Upload} onClick={() => void doPick()}>
          Importar configurações…
        </Button>
      </div>
      {pending && (
        <div className="flex flex-col gap-1 rounded-sm bg-surface-2 p-2" data-testid="config-preview">
          <span>
            <b>{pending.name}</b>
            {pending.bundle.project && ` (projeto de origem: ${pending.bundle.project.name})`}
          </span>
          <ul className="list-disc pl-5">
            {describeConfig(pending.bundle).map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          {pending.bundle.project && !pid && <span className="text-warning">Escolha o projeto acima para receber filtros, vistas e configurações dos IFCs.</span>}
          {pending.bundle.project && pid && (
            <span className="text-muted">Filtros e vistas com o mesmo nome serão substituídos; os IFCs são reconhecidos pelo nome do arquivo.</span>
          )}
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => void doApply()}>
              Aplicar configurações
            </Button>
            <Button onClick={() => setPending(null)}>Cancelar</Button>
          </div>
        </div>
      )}
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'text-success' : 'text-danger'}>
          {msg.text}
        </p>
      )}
    </div>
  )
}
