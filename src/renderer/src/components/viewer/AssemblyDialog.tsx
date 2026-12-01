import { useMemo } from 'react'
import { Button, Dialog } from '../ui'
import { useViewer, type LoadedModel } from '@/viewer/store'
import { useProjects } from '@/store/projects'
import {
  assemblyLabelField,
  buildAssemblyIndex,
  describeGroups,
  groupLabel,
  indexFields,
  labelFieldFor,
  partFieldFor,
  partMark,
  suggestAssemblyFields,
  suggestPartFields
} from '@/model/assembly'
import type { AssemblyRule } from '@shared/types'

/**
 * Configura, para cada IFC aberto, como o app reconhece o CONJUNTO (montagem) e a PEÇA.
 * Cada IFC tem a sua configuração (pode vir de softwares/exportações diferentes).
 */
export function AssemblyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const models = useViewer((s) => s.models)
  return (
    <Dialog
      open={open}
      title="Conjuntos e peças por IFC"
      onClose={onClose}
      width={680}
      footer={
        <Button variant="primary" onClick={onClose}>
          Fechar
        </Button>
      }
    >
      <p className="mb-3 text-[12px] text-muted">
        Diga ao app, <b className="text-text">para cada IFC</b>, qual parâmetro marca o <b className="text-text">conjunto</b> e qual identifica a{' '}
        <b className="text-text">peça</b>. Cada arquivo pode ser diferente (outro software, outra exportação). A escolha fica salva no arquivo e vale para as próximas
        versões. É usada na seleção de conjunto, na lista de conjuntos do Construído e nas propriedades.
      </p>
      {models.size === 0 && <div className="text-[13px] text-muted">Nenhum IFC aberto no visualizador.</div>}
      <div className="flex flex-col gap-3">
        {[...models.values()].map((m) => (
          <ModelRow key={m.modelId} model={m} />
        ))}
      </div>
    </Dialog>
  )
}

function ModelRow({ model }: { model: LoadedModel }) {
  const file = useProjects((s) => s.files.find((f) => f.id === model.fileId))
  const updateFile = useProjects((s) => s.updateFile)
  const rule: AssemblyRule = file?.assembly ?? { mode: 'auto' }
  const fields = useMemo(() => indexFields(model.index), [model.index])
  const suggested = useMemo(() => suggestAssemblyFields(fields), [fields])
  const suggestedPart = useMemo(() => suggestPartFields(fields), [fields])
  const ruleKey = JSON.stringify(rule)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ai = useMemo(() => buildAssemblyIndex(model.index, rule, model.fileName), [model.index, model.fileName, ruleKey])
  const stats = describeGroups(ai.groups)
  const ifcCount = useMemo(() => buildAssemblyIndex(model.index, { mode: 'ifc' }).groups.length, [model.index])

  /** mescla, para não perder o que foi configurado na outra parte */
  const set = (patch: Partial<AssemblyRule>) => updateFile(model.fileId, { assembly: { ...rule, ...patch } })

  const partField = partFieldFor(rule, model.index)
  // exemplos para conferir a escolha
  const examples = useMemo(() => {
    const labelField = assemblyLabelField(ai, rule, model.index)
    const asm = [...new Set(ai.groups.slice(0, 400).map((g) => groupLabel(model.byId, g, labelField, model.fileName)))].slice(0, 6)
    const parts: string[] = []
    for (const el of model.index.elements) {
      const p = partMark(el, partField, model.fileName)
      if (p && !parts.includes(p)) parts.push(p)
      if (parts.length >= 6) break
    }
    const withPart = partField ? model.index.elements.filter((el) => partMark(el, partField, model.fileName)).length : 0
    return { asm, parts, withPart }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ai, partField, model])

  const methodText =
    ai.method === 'ifc' ? 'agregação do IFC (IfcElementAssembly)' : ai.method === 'param' ? `parâmetro "${ai.field}"` : 'nenhum (seleciona só a peça)'

  return (
    <div className="rounded-sm border border-border bg-surface p-3" data-testid="assembly-model">
      <div className="mb-2 flex items-center gap-2">
        <span className="h-3 w-3 rounded-[2px]" style={{ background: model.color }} />
        <span className="truncate text-[13px] font-medium">{model.fileName}</span>
        <span className="ml-auto text-[11px] text-muted">v{model.version}</span>
      </div>

      {/* ---------- CONJUNTO ---------- */}
      <h4 className="mb-1 text-[12px] font-semibold tracking-wide text-accent uppercase">Conjunto (montagem)</h4>
      <div className="flex flex-col gap-1.5 text-[13px]">
        <Radio checked={rule.mode === 'auto'} onChange={() => set({ mode: 'auto' })}>
          Automático <span className="text-muted">(usa a agregação do IFC; se não houver, um parâmetro como "Assembly mark")</span>
        </Radio>
        <Radio checked={rule.mode === 'ifc'} onChange={() => set({ mode: 'ifc' })}>
          Agregação do IFC{' '}
          <span className="text-muted">
            — cada conjunto físico (IfcElementAssembly). {ifcCount ? `${ifcCount.toLocaleString('pt-BR')} conjuntos neste arquivo` : 'este arquivo não tem agregação'}
          </span>
        </Radio>
        <Radio checked={rule.mode === 'param'} onChange={() => set({ mode: 'param', field: rule.field ?? suggested[0] ?? fields[0] })}>
          Por parâmetro <span className="text-muted">— peças com o mesmo valor do campo formam o conjunto</span>
        </Radio>
        {rule.mode === 'param' && (
          <FieldSelect label="Parâmetro que marca o conjunto" className="ml-6" value={rule.field ?? ''} onChange={(v) => set({ field: v })} suggested={suggested} fields={fields} />
        )}
        <Radio checked={rule.mode === 'off'} onChange={() => set({ mode: 'off' })}>
          Desligado <span className="text-muted">— seleciona só a peça clicada</span>
        </Radio>
      </div>
      {ai.method === 'ifc' && (
        <label className="mt-2 flex items-center gap-2 text-[13px]">
          <span className="whitespace-nowrap">Nome do conjunto:</span>
          <FieldSelect
            label="Parâmetro usado como nome do conjunto"
            className="min-w-0 flex-1"
            value={labelFieldFor(rule, model.index) ?? '@assembly'}
            onChange={(v) => set({ labelField: v })}
            suggested={suggested}
            fields={fields}
            extra={{ value: '@assembly', label: '(nome do IfcElementAssembly)' }}
          />
        </label>
      )}
      <div className="mt-1.5 text-[12px] text-muted">
        Em uso: <span className="text-text">{methodText}</span>
        {stats.count > 0 && (
          <>
            {' '}
            · {stats.count.toLocaleString('pt-BR')} conjuntos, média de {stats.avg.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} peças (maior:{' '}
            {stats.max.toLocaleString('pt-BR')})
          </>
        )}
        {examples.asm.length > 0 && (
          <div>
            Exemplos: <span className="text-text">{examples.asm.join(', ')}</span>
          </div>
        )}
        {ai.method === 'param' && ifcCount > 0 && stats.count < ifcCount && (
          <div className="mt-1 text-warning">
            Atenção: este parâmetro tem menos valores ({stats.count}) que conjuntos físicos ({ifcCount}). Conjuntos iguais (mesma marca) serão selecionados todos juntos.
          </div>
        )}
      </div>

      {/* ---------- PEÇA ---------- */}
      <h4 className="mt-3 mb-1 border-t border-border pt-2 text-[12px] font-semibold tracking-wide text-accent uppercase">Peça</h4>
      <label className="flex items-center gap-2 text-[13px]">
        <span className="whitespace-nowrap">Parâmetro que identifica a peça:</span>
        <FieldSelect
          label="Parâmetro que identifica a peça"
          className="min-w-0 flex-1"
          value={rule.partField ?? partField ?? '@none'}
          onChange={(v) => set({ partField: v })}
          suggested={suggestedPart}
          fields={fields}
          extra={{ value: '@none', label: '(nenhum — usar o nome do elemento)' }}
        />
      </label>
      <div className="mt-1.5 text-[12px] text-muted">
        {partField ? (
          <>
            {examples.withPart.toLocaleString('pt-BR')} elementos com esse parâmetro.{' '}
            {examples.parts.length > 0 && (
              <>
                Exemplos: <span className="text-text">{examples.parts.join(', ')}</span>
              </>
            )}
          </>
        ) : (
          'Sem parâmetro de peça: as listas mostram o nome do elemento.'
        )}
      </div>
    </div>
  )
}

function FieldSelect({
  label,
  value,
  onChange,
  suggested,
  fields,
  extra,
  className
}: {
  label: string
  value: string
  onChange: (v: string) => void
  suggested: string[]
  fields: string[]
  extra?: { value: string; label: string }
  className?: string
}) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`h-7 rounded-sm border border-border bg-surface px-1 text-[13px] text-text ${className ?? ''}`}>
      {extra && <option value={extra.value}>{extra.label}</option>}
      {suggested.length > 0 && (
        <optgroup label="Sugeridos">
          {suggested.map((f) => (
            <option key={`s-${f}`} value={f}>
              {f}
            </option>
          ))}
        </optgroup>
      )}
      <optgroup label="Todos os parâmetros">
        {fields.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
      </optgroup>
    </select>
  )
}

function Radio({ checked, onChange, children }: { checked: boolean; onChange: () => void; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-2">
      <input type="radio" checked={checked} onChange={onChange} className="mt-[3px] accent-[var(--accent)]" />
      <span>{children}</span>
    </label>
  )
}
