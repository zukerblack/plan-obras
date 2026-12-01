import { useMemo } from 'react'
import { Sigma } from 'lucide-react'
import { refsToMap, statusOf, useViewer, type LoadedModel } from '../store'
import { useWork } from '@/store/work'
import { useProjects } from '@/store/projects'
import { fileStatuses, statusDef } from '@/model/statuses'
import { formatSum, numericFields, suggestSumFields, sumByStatus } from '@/model/sum'
import { getValue, toNumber } from '@/model/query'
import type { BuiltStatus } from '@shared/types'

/** Somador de parâmetro por status (ex.: peso construído), com o parâmetro escolhido POR IFC. */
export function SumPanel({ models }: { models: LoadedModel[] }) {
  const files = useProjects((s) => s.files)
  const version = useWork((s) => s.version)

  const blocks = useMemo(
    () =>
      models.map((m) => {
        const file = files.find((f) => f.id === m.fileId)
        const fields = numericFields(m.index).map((f) => f.key)
        const suggested = suggestSumFields(fields)
        const field = file?.built?.sumField ?? suggested[0]
        const result = field ? sumByStatus(m.index.elements, field, statusOf, m.fileName) : null
        return { m, file, fields, suggested, field, result, defs: fileStatuses(file) }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [models, files, version]
  )

  // total geral só faz sentido se todos os IFCs somam o mesmo parâmetro
  const sameField = blocks.length > 1 && blocks.every((b) => b.field && b.field === blocks[0].field)
  const grand = useMemo(() => {
    if (!sameField) return null
    const rows = new Map<BuiltStatus, { count: number; sum: number }>()
    let sum = 0
    let count = 0
    for (const b of blocks)
      for (const [k, r] of b.result!.rows) {
        const g = rows.get(k) ?? { count: 0, sum: 0 }
        g.count += r.count
        g.sum += r.sum
        rows.set(k, g)
        sum += r.sum
        count += r.count
      }
    return { rows, sum, count }
  }, [blocks, sameField])

  return (
    <section className="flex flex-col gap-2" data-testid="sum-panel">
      <h3 className="flex items-center gap-1 font-semibold">
        <Sigma size={13} /> Somatório por status
      </h3>
      {blocks.map((b) => (
        <div key={b.m.modelId} className="rounded-sm border border-border bg-surface p-2" data-testid="sum-model">
          <div className="mb-1 flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 shrink-0 rounded-[2px]" style={{ background: b.m.color }} />
            <span className="truncate font-medium">{b.m.fileName}</span>
          </div>
          <label className="mb-1.5 flex items-center gap-1">
            <span className="whitespace-nowrap text-muted">Somar:</span>
            <select
              aria-label="Parâmetro somado"
              value={b.field ?? ''}
              onChange={(e) => useProjects.getState().updateFile(b.m.fileId, { built: { ...b.file?.built, sumField: e.target.value || undefined } })}
              className="h-6 min-w-0 flex-1 rounded-sm border border-border bg-surface text-text"
            >
              {!b.fields.length && <option value="">(este IFC não tem parâmetros numéricos)</option>}
              {b.suggested.length > 0 && (
                <optgroup label="Sugeridos">
                  {b.suggested.map((f) => (
                    <option key={`s-${f}`} value={f}>
                      {f}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Todos os parâmetros numéricos">
                {b.fields.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
          {b.result && b.field && (
            <SumTable
              defs={b.defs.map((d) => d.key)}
              rows={b.result.rows}
              total={b.result.total}
              onSelect={(status) => {
                const refs = useViewer.getState().refs.filter((r) => r.modelId === b.m.modelId && r.el.c !== 'IfcElementAssembly' && statusOf(r.el.g) === status && toNumber(getValue(r, b.field!)) !== null)
                useViewer.getState().select(refsToMap(refs))
              }}
            />
          )}
          {b.result && b.result.missing > 0 && (
            <p className="mt-1 text-[11px] text-muted">{b.result.missing.toLocaleString('pt-BR')} elementos sem esse parâmetro (não entram na soma).</p>
          )}
        </div>
      ))}
      {grand && (
        <div className="rounded-sm border border-accent/40 bg-accent-soft p-2">
          <div className="mb-1 font-medium">Total dos {blocks.length} IFCs · {blocks[0].field}</div>
          <SumTable defs={[...grand.rows.keys()]} rows={grand.rows} total={{ count: grand.count, sum: grand.sum }} />
        </div>
      )}
      <p className="text-[11px] text-muted">Cada IFC tem seu parâmetro. Os conjuntos (IfcElementAssembly) não entram, para não somar em dobro. Clique num status para selecionar essas peças.</p>
    </section>
  )
}

function SumTable({
  defs,
  rows,
  total,
  onSelect
}: {
  defs: BuiltStatus[]
  rows: Map<BuiltStatus, { count: number; sum: number }>
  total: { count: number; sum: number }
  onSelect?: (status: BuiltStatus) => void
}) {
  // status do IFC na ordem configurada + algum outro presente nos elementos
  const keys = [...defs, ...[...rows.keys()].filter((k) => !defs.includes(k))]
  return (
    <table className="w-full">
      <thead>
        <tr className="bg-btn text-left text-btn-text">
          <th className="px-1.5 py-0.5 font-semibold">Status</th>
          <th className="px-1 py-0.5 text-right font-semibold">Peças</th>
          <th className="px-1.5 py-0.5 text-right font-semibold">Soma</th>
          <th className="w-10 px-1 py-0.5 text-right font-semibold">%</th>
        </tr>
      </thead>
      <tbody>
        {keys.map((k) => {
          const r = rows.get(k) ?? { count: 0, sum: 0 }
          const d = statusDef(k)
          return (
            <tr key={k} className="border-b border-border/60">
              <td className="px-1.5 py-0.5">
                <button type="button" disabled={!onSelect || !r.count} className="flex items-center gap-1.5 text-left enabled:hover:text-accent" onClick={() => onSelect?.(k)}>
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: d.color }} />
                  {d.label}
                </button>
              </td>
              <td className="px-1 text-right text-muted">{r.count.toLocaleString('pt-BR')}</td>
              <td className="px-1.5 text-right font-medium" data-status={k}>
                {formatSum(r.sum)}
              </td>
              <td className="px-1 text-right text-muted">{total.sum ? Math.round((r.sum / total.sum) * 100) : 0}%</td>
            </tr>
          )
        })}
        <tr>
          <td className="px-1.5 py-0.5 font-semibold">Total</td>
          <td className="px-1 text-right text-muted">{total.count.toLocaleString('pt-BR')}</td>
          <td className="px-1.5 text-right font-semibold">{formatSum(total.sum)}</td>
          <td />
        </tr>
      </tbody>
    </table>
  )
}
