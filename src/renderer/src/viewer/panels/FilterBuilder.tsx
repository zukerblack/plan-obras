import { useId, useMemo } from 'react'
import { Plus, X } from 'lucide-react'
import type { FilterGroup, FilterRule } from '@shared/types'
import { BASE_FIELDS, OPS, collectFields, distinctValues, fieldLabel } from '@/model/query'
import { statusOf, useViewer } from '../store'
import { Button } from '@/components/ui'

const inputCls = 'h-6 min-w-0 rounded-sm border border-border bg-surface px-1.5 text-[12px] text-text outline-none focus:border-accent'

/** Editor de regras (campo / operador / valor) com sugestões vindas do índice dos modelos carregados. */
export function FilterBuilder({ group, onChange }: { group: FilterGroup; onChange: (g: FilterGroup) => void }) {
  const refs = useViewer((s) => s.refs)
  const fields = useMemo(() => collectFields(refs), [refs])
  const listId = useId()

  const setRule = (i: number, patch: Partial<FilterRule>) =>
    onChange({ ...group, rules: group.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) })

  return (
    <div className="flex flex-col gap-1.5 text-[12px]">
      <div className="flex items-center gap-1.5">
        <span className="text-muted">Combinar regras com</span>
        <select value={group.mode} onChange={(e) => onChange({ ...group, mode: e.target.value as 'and' | 'or' })} className={inputCls}>
          <option value="and">E (todas)</option>
          <option value="or">OU (qualquer)</option>
        </select>
      </div>
      <datalist id={listId}>
        {BASE_FIELDS.map((f) => (
          <option key={f.key} value={f.key}>
            {f.label}
          </option>
        ))}
        {fields.map((f) => (
          <option key={f.key} value={f.key}>
            {f.count} elementos
          </option>
        ))}
      </datalist>
      {group.rules.map((r, i) => (
        <RuleRow key={i} rule={r} index={i} mode={group.mode} listId={listId} onChange={(p) => setRule(i, p)} onRemove={() => onChange({ ...group, rules: group.rules.filter((_, j) => j !== i) })} />
      ))}
      <div>
        <Button icon={Plus} className="h-6 text-[12px]" onClick={() => onChange({ ...group, rules: [...group.rules, { field: '@categoria', op: 'eq', value: '' }] })}>
          Regra
        </Button>
      </div>
    </div>
  )
}

function RuleRow({
  rule,
  index,
  mode,
  listId,
  onChange,
  onRemove
}: {
  rule: FilterRule
  index: number
  mode: 'and' | 'or'
  listId: string
  onChange: (p: Partial<FilterRule>) => void
  onRemove: () => void
}) {
  const refs = useViewer((s) => s.refs)
  const valuesId = useId()
  const needsValue = OPS.find((o) => o.op === rule.op)?.needsValue ?? true
  const suggestions = useMemo(() => (rule.field && needsValue ? distinctValues(refs, rule.field, statusOf, 300) : []), [refs, rule.field, needsValue])

  return (
    <div className="rounded-sm border border-border bg-surface/60 p-1.5">
      <div className="mb-1 flex items-center gap-1">
        <span className="w-7 text-[11px] font-semibold text-muted">{index === 0 ? 'ONDE' : mode === 'and' ? 'E' : 'OU'}</span>
        <input list={listId} value={rule.field} onChange={(e) => onChange({ field: e.target.value })} placeholder="Campo (ex.: Pset_WallCommon.IsExternal)" className={`${inputCls} flex-1`} title={fieldLabel(rule.field)} />
        <button type="button" onClick={onRemove} className="text-muted hover:text-danger" title="Remover regra">
          <X size={14} />
        </button>
      </div>
      <div className="flex items-center gap-1 pl-8">
        <select value={rule.op} onChange={(e) => onChange({ op: e.target.value as FilterRule['op'] })} className={`${inputCls} w-24`}>
          {OPS.map((o) => (
            <option key={o.op} value={o.op}>
              {o.label}
            </option>
          ))}
        </select>
        {needsValue && (
          <>
            <input list={valuesId} value={rule.value} onChange={(e) => onChange({ value: e.target.value })} placeholder="Valor" className={`${inputCls} flex-1`} />
            <datalist id={valuesId}>
              {suggestions.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.count}
                </option>
              ))}
            </datalist>
          </>
        )}
      </div>
      {rule.field && !rule.field.startsWith('@') && <div className="mt-0.5 pl-8 text-[10px] text-subtle">{fieldLabel(rule.field)}</div>}
    </div>
  )
}
