import { useEffect, useState } from 'react'
import { ImagePlus, Trash } from 'lucide-react'
import { Button, Dialog, TextInput } from './ui'
import { ProjectCover } from './ProjectCover'
import type { Project, ProjectInput } from '@shared/types'

const empty: ProjectInput = {
  name: '',
  code: '',
  client: '',
  city: '',
  address: '',
  technicalLead: '',
  startDate: '',
  endDate: '',
  description: '',
  coverDataUrl: undefined
}

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={wide ? 'col-span-2 flex flex-col gap-1' : 'flex flex-col gap-1'}>
      <span className="text-[12px] text-muted">{label}</span>
      {children}
    </label>
  )
}

function readImage(file: File): Promise<string> {
  // Redimensiona a capa para no máximo 640px, para não pesar o banco.
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const scale = Math.min(1, 640 / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(img.src)
      resolve(canvas.toDataURL('image/jpeg', 0.85))
    }
    img.onerror = reject
    img.src = URL.createObjectURL(file)
  })
}

export function ProjectFormDialog({
  open,
  project,
  onClose,
  onSubmit
}: {
  open: boolean
  project?: Project
  onClose: () => void
  onSubmit: (input: ProjectInput) => void
}) {
  const [form, setForm] = useState<ProjectInput>(empty)

  useEffect(() => {
    if (!open) return
    if (project) {
      const { id: _i, favorite: _f, archived: _a, createdAt: _c, createdBy: _cb, updatedAt: _u, lastVisitedAt: _l, ...rest } = project
      setForm({ ...empty, ...rest })
    } else {
      setForm(empty)
    }
  }, [open, project])

  const set = <K extends keyof ProjectInput>(key: K, value: ProjectInput[K]) => setForm((f) => ({ ...f, [key]: value }))
  const text = (key: keyof ProjectInput) => ({
    value: (form[key] as string) ?? '',
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(key, e.target.value)
  })
  const invalidDates = !!form.startDate && !!form.endDate && form.endDate < form.startDate
  const canSave = form.name.trim().length > 0 && !invalidDates

  const submit = () => {
    if (!canSave) return
    onSubmit({ ...form, name: form.name.trim() })
    onClose()
  }

  return (
    <Dialog
      open={open}
      title={project ? 'Editar projeto' : 'Novo projeto'}
      onClose={onClose}
      width={640}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={submit} disabled={!canSave}>
            {project ? 'Salvar' : 'Criar projeto'}
          </Button>
        </>
      }
    >
      <form
        className="flex gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="flex w-40 shrink-0 flex-col gap-2">
          <ProjectCover src={form.coverDataUrl} className="h-32 w-40 rounded-sm border border-border" iconSize={80} />
          <label className="inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-sm bg-btn px-2 text-[12px] text-btn-text hover:bg-btn-hover">
            <ImagePlus size={14} /> Imagem de capa
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                if (file) set('coverDataUrl', await readImage(file))
                e.target.value = ''
              }}
            />
          </label>
          {form.coverDataUrl && (
            <Button variant="ghost" icon={Trash} className="justify-center text-[12px]" onClick={() => set('coverDataUrl', undefined)}>
              Remover capa
            </Button>
          )}
        </div>
        <div className="grid flex-1 grid-cols-2 gap-x-3 gap-y-2.5">
          <Field label="Nome do projeto *" wide>
            <TextInput autoFocus {...text('name')} placeholder="Ex.: 441 - Terra Nuts" />
          </Field>
          <Field label="Código">
            <TextInput {...text('code')} />
          </Field>
          <Field label="Cliente">
            <TextInput {...text('client')} />
          </Field>
          <Field label="Endereço" wide>
            <TextInput {...text('address')} />
          </Field>
          <Field label="Cidade / UF">
            <TextInput {...text('city')} />
          </Field>
          <Field label="Responsável técnico">
            <TextInput {...text('technicalLead')} />
          </Field>
          <Field label="Início previsto">
            <TextInput type="date" {...text('startDate')} />
          </Field>
          <Field label="Término previsto">
            <TextInput type="date" {...text('endDate')} className={invalidDates ? 'border-danger' : undefined} />
          </Field>
          {invalidDates && <p className="col-span-2 -mt-1 text-[12px] text-danger">O término não pode ser antes do início.</p>}
          <Field label="Descrição" wide>
            <textarea
              rows={3}
              value={form.description ?? ''}
              onChange={(e) => set('description', e.target.value)}
              className="resize-none rounded-sm border border-border bg-surface px-2 py-1 text-[13px] text-text outline-none focus:border-accent"
            />
          </Field>
        </div>
        <button type="submit" className="hidden" />
      </form>
    </Dialog>
  )
}
