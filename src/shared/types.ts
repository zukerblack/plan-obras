// Tipos compartilhados entre o processo main (banco/arquivos) e a interface.

export type ThemeMode = 'light' | 'dark' | 'system'

export type ProcessingStatus = 'queued' | 'converting' | 'ready' | 'error'

export interface Project {
  id: string
  name: string
  code?: string
  client?: string
  city?: string
  address?: string
  technicalLead?: string
  startDate?: string
  endDate?: string
  description?: string
  coverDataUrl?: string
  favorite: boolean
  archived: boolean
  createdAt: string
  createdBy: string
  updatedAt: string
  lastVisitedAt?: string
}

export type ProjectInput = Omit<
  Project,
  'id' | 'favorite' | 'archived' | 'createdAt' | 'createdBy' | 'updatedAt' | 'lastVisitedAt'
>

export interface FolderNode {
  id: string
  projectId: string
  parentId: string | null
  name: string
}

export interface IfcMeta {
  application?: string
  author?: string
  organization?: string
  timestamp?: string
  description?: string
}

export interface FileVersion {
  version: number
  sizeBytes: number
  uploadedAt: string
  uploadedBy: string
  originalName: string
  status: ProcessingStatus
  progress: number
  stage?: string
  schema?: string
  elements?: number
  error?: string
  meta?: IfcMeta
}

export interface IfcFile {
  id: string
  projectId: string
  folderId: string | null
  name: string
  discipline?: string
  /** Deslocamento manual (metros) para alinhar um IFC exportado fora da origem. */
  offset?: [number, number, number]
  /** Como reconhecer os conjuntos (montagens) deste IFC no modo de seleção de conjunto. */
  assembly?: AssemblyRule
  /** Construído deste IFC: lista de status (padrão + criados) e parâmetro do somador. */
  built?: BuiltConfig
  versions: FileVersion[]
}

/**
 * auto: usa a agregação do IFC se existir, senão um parâmetro conhecido (Assembly mark…);
 * ifc: agregação IfcElementAssembly → peças; param: peças com o mesmo valor do campo; off: só a peça.
 */
export interface AssemblyRule {
  mode: 'auto' | 'ifc' | 'param' | 'off'
  field?: string
  /** Na agregação do IFC: parâmetro usado como nome do conjunto na lista (ex.: Assembly mark); '@assembly' = nome do IfcElementAssembly. */
  labelField?: string
  /** Parâmetro que identifica a peça (ex.: Tekla Common.Part mark); '@none' = não usar. */
  partField?: string
}

/** Conjunto nomeado de IFCs abertos juntos (modelo federado). version null = sempre a última. */
export interface FederatedModel {
  id: string
  projectId: string
  name: string
  items: { fileId: string; version: number | null }[]
  createdAt: string
}

// ---------- Filtros ----------

export type FilterOp = 'eq' | 'neq' | 'contains' | 'ncontains' | 'gt' | 'lt' | 'gte' | 'lte' | 'exists' | 'nexists'

export interface FilterRule {
  field: string
  op: FilterOp
  value: string
}

export interface FilterGroup {
  mode: 'and' | 'or'
  rules: FilterRule[]
}

export interface SavedFilter {
  id: string
  projectId: string
  name: string
  group: FilterGroup
  createdAt: string
  /** 'color' = filtro de cor (uma cor por valor de um parâmetro); padrão: filtro de elementos */
  kind?: 'filter' | 'color'
  color?: { field: string; colors?: Record<string, string> }
}

// ---------- Vistas ----------

export interface ViewState {
  camera: { position: [number, number, number]; target: [number, number, number]; projection: 'Perspective' | 'Orthographic' }
  /** Arquivos carregados (fileId -> versão). */
  files: { fileId: string; version: number }[]
  hiddenFiles: string[]
  /** Elementos ocultos por GlobalId. */
  hiddenGids: string[]
  planes: { normal: [number, number, number]; point: [number, number, number] }[]
  colorBy: ColorMode
  ghost: number
  markups: Markup[]
}

export type ColorMode =
  | { kind: 'none' }
  | { kind: 'status' }
  /** colors: cores escolhidas pelo usuário para valores específicos (o resto usa a paleta automática) */
  | { kind: 'param'; field: string; colors?: Record<string, string> }
  | { kind: 'model' }

export interface Markup {
  kind: 'free' | 'arrow' | 'cloud' | 'text'
  color: string
  /** Pontos em coordenadas relativas (0..1) do viewport. */
  points: [number, number][]
  text?: string
}

export interface SavedView {
  id: string
  projectId: string
  name: string
  createdAt: string
  state: ViewState
  thumb?: string
}

// ---------- Construído e cronograma ----------

/** Chave do status: os padrão 'nao-iniciado' | 'em-execucao' | 'construido' ou a chave de um status criado. */
export type BuiltStatus = string

export interface StatusDef {
  key: string
  label: string
  color: string
  /** quanto vale no avanço físico (0–100%) */
  progress: number
  builtin?: boolean
}

export interface BuiltConfig {
  /** lista ordenada (os padrão sempre incluídos) */
  statuses?: StatusDef[]
  /** parâmetro numérico somado por status (ex.: Tekla Quantity.Weight) */
  sumField?: string
}

export interface ElementStatus {
  gid: string
  status: BuiltStatus
  date?: string
  note?: string
  updatedAt: string
}

export interface ScheduleTask {
  id: string
  projectId: string
  code: string
  name: string
  start: string
  end: string
  parentId?: string | null
  order: number
  /** Vínculo automático por regra de filtro. */
  linkRule?: FilterGroup
  /** Vínculo automático: elementos cujo valor deste campo é igual ao código da tarefa. */
  linkField?: string
  /** Predecessoras (dependências), como no MS Project. */
  predecessors?: TaskPred[]
  /** "Não iniciar antes de": data mínima de início quando a tarefa tem predecessoras. */
  notBefore?: string
  /** % concluído digitado (só vale para tarefa sem objetos: com objetos o % vem do status deles) */
  percent?: number
}

/** FS = término-início (TI), SS = início-início (II), FF = término-término (TT), SF = início-término (IT). */
export type LinkType = 'FS' | 'SS' | 'FF' | 'SF'
export interface TaskPred {
  id: string
  type: LinkType
  /** defasagem em dias (negativo = antecipação) */
  lag: number
}

export interface TaskLink {
  taskId: string
  gid: string
}

export interface Activity {
  id: string
  projectId: string
  ts: string
  user: string
  text: string
}

export interface AppSettings {
  userName: string
  dataDir: string
  quality: 'alta' | 'media' | 'baixa'
  navSpeed: number
  showEdges: boolean
  /** versão das configurações de imagem (migrações de padrão) */
  renderV?: number
}

export type EntityKind = 'project' | 'folder' | 'file' | 'fedmodel' | 'view' | 'filter' | 'task'

export interface AllData {
  projects: Project[]
  folders: FolderNode[]
  files: IfcFile[]
  fedmodels: FederatedModel[]
  views: SavedView[]
  filters: SavedFilter[]
  tasks: ScheduleTask[]
}

// ---------- Índice de propriedades (gerado na conversão) ----------

export interface IndexElement {
  /** expressID = localId no Fragments */
  id: number
  g: string
  /** categoria, ex.: IfcBeam */
  c: string
  n?: string
  ot?: string
  tg?: string
  ty?: string
  s?: string
  m?: string
  p: Record<string, Record<string, string | number | boolean>>
}

export interface IndexTreeNode {
  id: number
  c: string
  n?: string
  ch?: IndexTreeNode[]
}

export interface ModelIndex {
  schema: string
  meta: IfcMeta
  storeys: { id: number; name: string; elevation?: number }[]
  tree: IndexTreeNode[]
  elements: IndexElement[]
}
