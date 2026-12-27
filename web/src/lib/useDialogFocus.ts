import { useEffect, type RefObject } from 'react'

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), summary, [tabindex]:not([tabindex="-1"])'

/**
 * Keeps the Tab key inside an open dialog, and gives focus back to whatever opened it
 * when it closes. The dialog still chooses what to focus first.
 */
export function useDialogFocus(dialogRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const opener = document.activeElement
    const onKey = (event: KeyboardEvent) => {
      const dialog = dialogRef.current
      if (event.key !== 'Tab' || !dialog) return
      const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((item) => item.offsetParent !== null)
      if (!items.length) return
      const active = document.activeElement
      const edge = event.shiftKey ? items[0] : items[items.length - 1]
      if (active !== edge && dialog.contains(active)) return
      event.preventDefault()
      ;(event.shiftKey ? items[items.length - 1] : items[0]).focus()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [dialogRef])
}
