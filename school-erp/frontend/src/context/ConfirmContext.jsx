import { createContext, useContext, useState, useCallback, useRef } from 'react'
import ConfirmDialog from '../components/Shared/ConfirmDialog'

const ConfirmCtx = createContext(null)

export function ConfirmProvider({ children }) {
  const [dialog, setDialog] = useState(null) // { title, message, confirmLabel, cancelLabel, danger }
  const resolver = useRef(null)

  const confirm = useCallback((options) => {
    const opts = typeof options === 'string' ? { message: options } : options
    setDialog({ title: 'Are you sure?', ...opts })
    return new Promise((resolve) => { resolver.current = resolve })
  }, [])

  const handleConfirm = () => {
    setDialog(null)
    resolver.current?.(true)
  }

  const handleCancel = () => {
    setDialog(null)
    resolver.current?.(false)
  }

  return (
    <ConfirmCtx.Provider value={{ confirm }}>
      {children}
      <ConfirmDialog
        open={!!dialog}
        title={dialog?.title}
        message={dialog?.message}
        confirmLabel={dialog?.confirmLabel}
        cancelLabel={dialog?.cancelLabel}
        danger={dialog?.danger}
        onConfirm={handleConfirm}
        onCancel={handleCancel}
      />
    </ConfirmCtx.Provider>
  )
}

export function useConfirm() {
  const ctx = useContext(ConfirmCtx)
  if (!ctx) throw new Error('useConfirm must be used within ConfirmProvider')
  return ctx.confirm
}
