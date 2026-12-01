import { useState } from 'react'
import { ArrowDown, ArrowUp, Lock, Plus, Trash2 } from 'lucide-react'
import { Button, Dialog, TextInput } from '../ui'
import type { LoadedModel } from '@/viewer/store'
import { useProjects } from '@/store/projects'
import { useWork } from '@/store/work'
import { BUILTIN_STATUSES, STATUS_PALETTE, fileStatuses } from '@/model/statuses'
import { uid } from '@/lib/format'
import type { StatusDef } from '@shared/types'

/**
 * Status de construído POR IFC: os 3 padrão ficam sempre; cada IFC pode ter status próprios
 * (ex.: Fabricado, Pintado, Entregue), com cor e quanto valem no avanço físico.
 */
export function StatusDialog({ open, onClose, models }: { open: boolean; onClose: () => void; models: LoadedModel[] }) {
  return (
    <Dialog
      open={open}
      title="Status de construído por IFC"
      onClose={onClose}
      width={640}
      footer={
        <Button variant="primary" onClick={onClose}>
          Fechar
        </Button>
      }
    >
      <p className="mb-3 text-[12px] text-muted">
        Crie os status que a obra usa (ex.: <i>Fabricado</i>, <i>Pintado</i>, <i>Entregue</i>, <i>Montado</i>). Cada IFC tem a sua lista. "Avanço" é quanto o status vale
        no avanço físico e no cronograma (100% = pronto). Os 3 padrão não podem ser apagados.
      </p>
      <div className="flex flex-col gap-3">
        {models.map((m) => (
          <ModelStatuses key={m.modelId} model={m} others={models.filter((x) => x.fileId !== m.fileId)} />
        ))}
      </div>
    </Dialog>
  )
}

function ModelStatuses({ model, others }: { model: LoadedModel; others: LoadedModel[] }) {
  const file = useProjects((s) => s.files.find((f) => f.id === model.fileId))
  const files = useProjects((s) => s.files)
  const updateFile = useProjects((s) => s.updateFile)
  const list = fileStatuses(file)
  const [name, setName] = useState('')

  const save = (statuses: StatusDef[]) => updateFile(model.fileId, { built: { ...file?.built, statuses } })
  const patch = (key: string, p: Partial<StatusDef>) => save(list.map((s) => (s.key === key ? { ...s, ...p } : s)))
  const move = (i: number, d: -1 | 1) => {
    const next = [...list]
    const j = i + d
    if (j < 0 || j >= next.length) return
    ;[next[i], next[j]] = [next[j], next[i]]
    save(next)
  }
  const add = () => {
    const label = name.trim()
    if (!label) return
    const used = new Set(list.map((s) => s.color))
    const color = STATUS_PALETTE.find((c) => !used.has(c)) ?? STATUS_PALETTE[list.length % STATUS_PALETTE.length]
    // entra antes do "Construído", com avanço intermediário
    const at = Math.max(0, list.findIndex((s) => s.key === 'construido'))
    const next = [...list]
    next.splice(at, 0, { key: `st-${uid()}`, label, color, progress: 50 })
    save(next)
    setName('')
  }
  const remove = async (s: StatusDef) => {
    // elementos DESTE IFC com o status apagado voltam para "Não iniciado"
    const work = useWork.getState()
    const gids = [...work.statuses.values()].filter((e) => e.status === s.key && model.byGid.has(e.gid)).map((e) => e.gid)
    if (gids.length && !window.confirm(`${gids.length} elemento(s) deste IFC estão como "${s.label}". Apagar o status e voltar esses elementos para "Não iniciado"?`)) return
    save(list.filter((x) => x.key !== s.key))
    if (gids.length) await work.setStatus(gids, 'nao-iniciado')
  }
  const copyFrom = (fileId: string) => {
    const src = files.find((f) => f.id === fileId)
    if (!src) return
    save(fileStatuses(src).map((s) => ({ ...s })))
  }

  return (
    <div className="rounded-sm border border-border bg-surface p-3" data-testid="status-model">
      <div className="mb-2 flex items-center gap-2">
        <span className="h-3 w-3 rounded-[2px]" style={{ background: model.color }} />
        <span className="truncate text-[13px] font-medium">{model.fileName}</span>
        {others.length > 0 && (
          <select
            aria-label="Copiar lista de status de outro IFC"
            value=""
            onChange={(e) => e.target.value && copyFrom(e.target.value)}
            className="ml-auto h-6 rounded-sm border border-border bg-surface text-[12px] text-text"
          >
            <option value="">Copiar lista de…</option>
            {others.map((o) => (
              <option key={o.fileId} value={o.fileId}>
                {o.fileName}
              </option>
            ))}
          </select>
        )}
      </div>
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-muted">
            <th className="w-8 font-normal">Cor</th>
            <th className="font-normal">Nome</th>
            <th className="w-20 font-normal" title="Quanto vale no avanço físico">
              Avanço
            </th>
            <th className="w-20" />
          </tr>
        </thead>
        <tbody>
          {list.map((s, i) => {
            const fixed = BUILTIN_STATUSES.some((b) => b.key === s.key)
            return (
              <tr key={s.key} className="border-t border-border/60">
                <td className="py-1">
                  <input
                    type="color"
                    aria-label={`Cor de ${s.label}`}
                    value={s.color}
                    disabled={fixed}
                    onChange={(e) => patch(s.key, { color: e.target.value })}
                    className="h-6 w-7 cursor-pointer rounded-sm border border-border bg-transparent disabled:cursor-default"
                  />
                </td>
                <td className="py-1 pr-1">
                  {fixed ? (
                    <span className="flex items-center gap-1">
                      {s.label} <Lock size={11} className="text-subtle" />
                    </span>
                  ) : (
                    <TextInput aria-label="Nome do status" defaultValue={s.label} onBlur={(e) => e.target.value.trim() && e.target.value !== s.label && patch(s.key, { label: e.target.value.trim() })} className="h-6 w-full" />
                  )}
                </td>
                <td className="py-1">
                  {fixed ? (
                    <span className="text-muted">{s.progress}%</span>
                  ) : (
                    <span className="flex items-center gap-0.5">
                      <TextInput
                        aria-label="Avanço (%)"
                        type="number"
                        min={0}
                        max={100}
                        defaultValue={s.progress}
                        onBlur={(e) => patch(s.key, { progress: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
                        className="h-6 w-14"
                      />
                      %
                    </span>
                  )}
                </td>
                <td className="py-1 text-right whitespace-nowrap">
                  <button type="button" title="Subir" className="p-0.5 text-muted hover:text-accent disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)}>
                    <ArrowUp size={13} />
                  </button>
                  <button type="button" title="Descer" className="p-0.5 text-muted hover:text-accent disabled:opacity-30" disabled={i === list.length - 1} onClick={() => move(i, 1)}>
                    <ArrowDown size={13} />
                  </button>
                  {!fixed && (
                    <button type="button" title="Apagar status" className="p-0.5 text-muted hover:text-danger" onClick={() => void remove(s)}>
                      <Trash2 size={13} />
                    </button>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <form
        className="mt-2 flex gap-1"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <TextInput aria-label="Nome do novo status" value={name} onChange={(e) => setName(e.target.value)} placeholder="Novo status (ex.: Fabricado)" className="h-7 flex-1" />
        <Button type="submit" icon={Plus} disabled={!name.trim()}>
          Criar status
        </Button>
      </form>
    </div>
  )
}
