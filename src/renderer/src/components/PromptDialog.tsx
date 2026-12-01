import { useEffect, useState } from 'react'
import { Button, Dialog, TextInput } from './ui'

export function PromptDialog({
  open,
  title,
  label,
  initial = '',
  confirmLabel = 'OK',
  onClose,
  onConfirm
}: {
  open: boolean
  title: string
  label: string
  initial?: string
  confirmLabel?: string
  onClose: () => void
  onConfirm: (value: string) => void
}) {
  const [value, setValue] = useState(initial)
  useEffect(() => {
    if (open) setValue(initial)
  }, [open, initial])

  const submit = () => {
    const v = value.trim()
    if (!v) return
    onConfirm(v)
    onClose()
  }

  return (
    <Dialog
      open={open}
      title={title}
      onClose={onClose}
      width={420}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={submit} disabled={!value.trim()}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
        className="flex flex-col gap-1"
      >
        <span className="text-[12px] text-muted">{label}</span>
        <TextInput autoFocus value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} />
      </form>
    </Dialog>
  )
}
