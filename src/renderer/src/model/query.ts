import type { BuiltStatus, FilterGroup, FilterOp, FilterRule, IndexElement } from '@shared/types'
import { statusLabel } from './statuses'

/** Motor de filtro sobre o índice de propriedades. Funções puras (testadas em query.test.ts). */

export interface ElementRef {
  modelId: string
  fileName: string
  el: IndexElement
}

/** Campos fixos (além de "Pset.Propriedade"). */
export const BASE_FIELDS: { key: string; label: string }[] = [
  { key: '@categoria', label: 'Categoria IFC' },
  { key: '@nome', label: 'Nome' },
  { key: '@tipo', label: 'Tipo' },
  { key: '@pavimento', label: 'Pavimento' },
  { key: '@material', label: 'Material' },
  { key: '@tag', label: 'Tag' },
  { key: '@objecttype', label: 'ObjectType' },
  { key: '@guid', label: 'GlobalId' },
  { key: '@modelo', label: 'Modelo (arquivo)' },
  { key: '@status', label: 'Status de construído' }
]

export const OPS: { op: FilterOp; label: string; needsValue: boolean }[] = [
  { op: 'eq', label: '=', needsValue: true },
  { op: 'neq', label: '≠', needsValue: true },
  { op: 'contains', label: 'contém', needsValue: true },
  { op: 'ncontains', label: 'não contém', needsValue: true },
  { op: 'gt', label: '>', needsValue: true },
  { op: 'gte', label: '≥', needsValue: true },
  { op: 'lt', label: '<', needsValue: true },
  { op: 'lte', label: '≤', needsValue: true },
  { op: 'exists', label: 'existe', needsValue: false },
  { op: 'nexists', label: 'não existe', needsValue: false }
]

export function fieldLabel(key: string) {
  return BASE_FIELDS.find((f) => f.key === key)?.label ?? key
}

export type StatusLookup = (gid: string) => BuiltStatus

export function getValue(ref: ElementRef, field: string, status?: StatusLookup): string | number | boolean | undefined {
  const el = ref.el
  switch (field) {
    case '@categoria':
      return el.c
    case '@nome':
      return el.n
    case '@tipo':
      return el.ty
    case '@pavimento':
      return el.s
    case '@material':
      return el.m
    case '@tag':
      return el.tg
    case '@objecttype':
      return el.ot
    case '@guid':
      return el.g
    case '@modelo':
      return ref.fileName
    case '@status':
      return status ? statusLabel(status(el.g)) : undefined
  }
  const dot = field.indexOf('.')
  if (dot < 0) return undefined
  const pset = el.p[field.slice(0, dot)]
  return pset ? pset[field.slice(dot + 1)] : undefined
}

const norm = (v: unknown) =>
  String(v)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()

export function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return null
  const s = String(v).trim().replace(/\s/g, '')
  if (!s) return null
  // aceita "1.234,5" e "1234.5"
  const n = Number(/,\d+$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

function boolMatch(v: unknown, expected: string): boolean | null {
  if (typeof v !== 'boolean') return null
  const e = norm(expected)
  if (['true', 'verdadeiro', 'sim', 'v', '1', 'yes'].includes(e)) return v === true
  if (['false', 'falso', 'nao', 'f', '0', 'no'].includes(e)) return v === false
  return null
}

export function matchRule(ref: ElementRef, rule: FilterRule, status?: StatusLookup): boolean {
  const v = getValue(ref, rule.field, status)
  const has = v !== undefined && v !== null && v !== ''
  switch (rule.op) {
    case 'exists':
      return has
    case 'nexists':
      return !has
  }
  if (!has) return rule.op === 'neq' || rule.op === 'ncontains'
  switch (rule.op) {
    case 'eq': {
      const b = boolMatch(v, rule.value)
      if (b !== null) return b
      const a = toNumber(v)
      const c = toNumber(rule.value)
      if (a !== null && c !== null && typeof v === 'number') return Math.abs(a - c) < 1e-9
      return norm(v) === norm(rule.value)
    }
    case 'neq':
      return !matchRule(ref, { ...rule, op: 'eq' }, status)
    case 'contains':
      return norm(v).includes(norm(rule.value))
    case 'ncontains':
      return !norm(v).includes(norm(rule.value))
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      const a = toNumber(v)
      const c = toNumber(rule.value)
      if (a === null || c === null) return false
      if (rule.op === 'gt') return a > c
      if (rule.op === 'gte') return a >= c
      if (rule.op === 'lt') return a < c
      return a <= c
    }
  }
  return false
}

export function matchGroup(ref: ElementRef, group: FilterGroup, status?: StatusLookup): boolean {
  const rules = group.rules.filter((r) => r.field)
  if (!rules.length) return true
  return group.mode === 'and' ? rules.every((r) => matchRule(ref, r, status)) : rules.some((r) => matchRule(ref, r, status))
}

export function runFilter(refs: ElementRef[], group: FilterGroup, status?: StatusLookup): ElementRef[] {
  return refs.filter((r) => matchGroup(r, group, status))
}

/** Lista todos os campos "Pset.Propriedade" existentes, com contagem, para o seletor de campos. */
export function collectFields(refs: ElementRef[]): { key: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const { el } of refs) {
    for (const [pset, props] of Object.entries(el.p)) {
      for (const prop of Object.keys(props)) {
        const k = `${pset}.${prop}`
        counts.set(k, (counts.get(k) ?? 0) + 1)
      }
    }
  }
  return [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => a.key.localeCompare(b.key, 'pt-BR'))
}

/** Valores distintos de um campo (para sugestões e para colorir por parâmetro). */
export function distinctValues(refs: ElementRef[], field: string, status?: StatusLookup, limit = 500): { value: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const r of refs) {
    const v = getValue(r, field, status)
    if (v === undefined || v === '') continue
    const s = typeof v === 'boolean' ? (v ? 'Verdadeiro' : 'Falso') : String(v)
    counts.set(s, (counts.get(s) ?? 0) + 1)
  }
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => {
      const na = Number(a.value)
      const nb = Number(b.value)
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb
      return a.value.localeCompare(b.value, 'pt-BR', { numeric: true })
    })
    .slice(0, limit)
}

export function toCsv(refs: ElementRef[], fields: string[], status?: StatusLookup): string {
  const esc = (v: unknown) => {
    const s = v === undefined || v === null ? '' : typeof v === 'boolean' ? (v ? 'Verdadeiro' : 'Falso') : String(v)
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const header = ['Modelo', 'GlobalId', 'Categoria', 'Nome', ...fields.filter((f) => !['@modelo', '@guid', '@categoria', '@nome'].includes(f)).map(fieldLabel)]
  const extra = fields.filter((f) => !['@modelo', '@guid', '@categoria', '@nome'].includes(f))
  const lines = [header.map(esc).join(';')]
  for (const r of refs) {
    lines.push([r.fileName, r.el.g, r.el.c, r.el.n, ...extra.map((f) => getValue(r, f, status))].map(esc).join(';'))
  }
  // BOM para o Excel abrir com acentos corretos
  return '﻿' + lines.join('\r\n')
}

/** Paleta para colorir por valor. */
export const PALETTE = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#bfef45', '#469990', '#9a6324', '#800000', '#808000', '#000075', '#fabed4', '#ffe119', '#aaffc3', '#dcbeff', '#a9a9a9']

export function colorScale(values: { value: string; count: number }[]): Map<string, string> {
  const numeric = values.length > PALETTE.length && values.every((v) => Number.isFinite(Number(v.value)))
  const out = new Map<string, string>()
  if (numeric) {
    // faixa contínua azul -> vermelho
    const nums = values.map((v) => Number(v.value))
    const min = Math.min(...nums)
    const max = Math.max(...nums)
    for (const v of values) {
      const t = max === min ? 0.5 : (Number(v.value) - min) / (max - min)
      out.set(v.value, hslToHex(220 - 220 * t, 0.75, 0.5))
    }
  } else {
    // até 18 valores: paleta de cores bem distintas; acima disso, matizes espalhados pelo
    // "ângulo áureo" (cada valor com uma cor própria, sem repetir)
    values.forEach((v, i) => out.set(v.value, i < PALETTE.length ? PALETTE[i] : distinctColor(i - PALETTE.length)))
  }
  return out
}

/** Cor distinta n (hex), variando matiz pelo ângulo áureo e alternando luminosidade/saturação. */
export function distinctColor(n: number): string {
  const h = (n * 137.508 + 15) % 360
  const s = [0.72, 0.55, 0.85][n % 3]
  const l = [0.5, 0.38, 0.62][Math.floor(n / 3) % 3]
  return hslToHex(h, s, l)
}

export function hslToHex(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  const hex = (x: number) =>
    Math.round(x * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`
}
