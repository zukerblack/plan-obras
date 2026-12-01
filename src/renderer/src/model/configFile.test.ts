import { describe, expect, it } from 'vitest'
import type { AppSettings, IfcFile, SavedFilter, SavedView } from '@shared/types'
import { buildConfig, describeConfig, parseConfig, planProjectImport } from './configFile'

const settings: AppSettings = { userName: 'Ana', dataDir: 'C:\\dados', quality: 'media', navSpeed: 1.5, showEdges: true, renderV: 2 }
const file = (id: string, projectId: string, name: string, extra: Partial<IfcFile> = {}): IfcFile => ({
  id,
  projectId,
  folderId: null,
  name,
  versions: [{ version: 1 } as IfcFile['versions'][number], { version: 2 } as IfcFile['versions'][number]],
  ...extra
})
const filter = (id: string, projectId: string, name: string, kind?: 'color'): SavedFilter => ({
  id,
  projectId,
  name,
  group: { mode: 'and', rules: [{ field: 'Categoria', op: 'eq', value: 'IfcBeam' }] },
  createdAt: '2026-01-01',
  ...(kind ? { kind, color: { field: 'Liberação 441.Status', colors: { OK: '#00ff00' } } } : {})
})
const view = (id: string, projectId: string, name: string, fileId: string): SavedView => ({
  id,
  projectId,
  name,
  createdAt: '2026-01-01',
  state: {
    camera: { position: [1, 2, 3], target: [0, 0, 0], projection: 'Perspective' },
    files: [{ fileId, version: 2 }],
    hiddenFiles: [fileId],
    hiddenGids: ['g1'],
    planes: [],
    colorBy: { kind: 'status' },
    ghost: 0,
    markups: []
  }
})

const srcFiles = [
  file('a', 'P', 'EST.ifc', {
    assembly: { mode: 'param', field: 'Tekla.Assembly mark' },
    built: { sumField: 'Tekla Quantity.Weight', statuses: [{ key: 'x', label: 'Liberado', color: '#123456', progress: 50 }] },
    offset: [1, 0, 0]
  }),
  file('b', 'P', 'ARQ.ifc')
]
const bundle = buildConfig(
  {
    settings,
    theme: 'dark',
    ui: { 'tree-levels': '["Pavimento"]', 'gantt-zoom-v2': '"dia"' },
    project: {
      name: 'Obra 1',
      filters: [filter('f1', 'P', 'Vigas'), filter('f2', 'P', 'Liberação', 'color')],
      views: [view('v1', 'P', 'Fachada', 'a')],
      files: srcFiles,
      statuses: [
        { gid: 'g1', status: 'construido', date: '2026-11-30', updatedAt: '2026-11-30T10:00:00Z' },
        { gid: 'g2', status: 'em-execucao', updatedAt: '2026-11-01T10:00:00Z' },
        { gid: 'g3', status: 'liberado', note: 'ok', updatedAt: '2026-11-15T10:00:00Z' }
      ]
    }
  },
  '2026-12-01T00:00:00Z'
)

describe('arquivo de configurações', () => {
  it('leva preferências, tela e o projeto sem dados da máquina', () => {
    expect(bundle.app).toEqual({ quality: 'media', navSpeed: 1.5, showEdges: true })
    expect(JSON.stringify(bundle)).not.toContain('C:\\\\dados')
    expect(JSON.stringify(bundle)).not.toContain('Ana')
    expect(bundle.ui['tree-levels']).toBe('["Pavimento"]')
    expect(bundle.project!.filters[0]).not.toHaveProperty('id')
    expect(bundle.project!.views[0].state.files).toEqual([{ file: 'EST.ifc', version: 2 }])
    expect(bundle.project!.files[0].built?.sumField).toBe('Tekla Quantity.Weight')
    expect(describeConfig(bundle)).toContain('1 filtro(s) e 1 filtro(s) de cor')
  })

  it('valida o arquivo', () => {
    expect(() => parseConfig('{x')).toThrow(/JSON/)
    expect(() => parseConfig('{"format":"outro"}')).toThrow(/não é uma configuração/)
    expect(() => parseConfig(JSON.stringify({ ...bundle, version: 99 }))).toThrow(/mais nova/)
    expect(parseConfig(JSON.stringify(bundle)).project!.name).toBe('Obra 1')
  })

  it('aplica em outro projeto: IFC pelo nome, substitui filtro de mesmo nome, avisa IFC que falta', () => {
    let n = 0
    const plan = planProjectImport(
      parseConfig(JSON.stringify(bundle)),
      {
        projectId: 'Q',
        filters: [filter('old', 'Q', 'vigas'), filter('other', 'P', 'Liberação', 'color')],
        views: [],
        statuses: [
          { gid: 'g2', status: 'construido', updatedAt: '2026-11-20T10:00:00Z' },
          { gid: 'g3', status: 'em-execucao', updatedAt: '2026-11-01T10:00:00Z' }
        ],
        files: [file('z', 'Q', 'est.IFC', { versions: [{ version: 1 } as IfcFile['versions'][number]] }), file('a', 'P', 'ARQ.ifc')]
      },
      () => `new${++n}`
    )
    expect(plan.filters.map((f) => [f.id, f.projectId])).toEqual([
      ['old', 'Q'],
      ['new1', 'Q']
    ])
    expect(plan.files).toEqual([{ id: 'z', patch: { offset: [1, 0, 0], assembly: srcFiles[0].assembly, built: srcFiles[0].built } }])
    expect(plan.missingFiles).toEqual(['ARQ.ifc'])
    // status das peças: novo entra, o mais recente vence
    expect(plan.statuses.map((x) => `${x.gid}:${x.status}`)).toEqual(['g1:construido', 'g3:liberado'])
    expect(plan.statuses[0].date).toBe('2026-11-30')
    // vista: arquivo remapeado e versão inexistente cai na última
    expect(plan.views[0].state.files).toEqual([{ fileId: 'z', version: 1 }])
    expect(plan.views[0].state.hiddenFiles).toEqual(['z'])
    expect(plan.views[0].state.hiddenGids).toEqual(['g1'])
  })
})
