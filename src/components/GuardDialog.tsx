// The question before a destructive command on a production host (RFC 0003). Cancel has the focus, so an Enter typed
// too fast does not run it.
import { useEffect, useRef } from 'react'

type Props = { host: string; command: string; reason: string; onAnswer: (run: boolean) => void }

export function GuardDialog({ host, command, reason, onAnswer }: Props) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.querySelector('button')?.focus()
  }, [])
  return (
    <div className="overlay" onMouseDown={() => onAnswer(false)}>
      <div
        ref={box}
        className="dialog guard-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="guard-title"
        aria-describedby="guard-reason"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onAnswer(false)
          if (e.key === 'Tab') {
            e.preventDefault()
            const buttons = [...(box.current?.querySelectorAll('button') ?? [])]
            buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + 1) % buttons.length]?.focus()
          }
        }}
      >
        <h2 id="guard-title">Run this on {host}?</h2>
        <p id="guard-reason">{reason}. This host is marked as production.</p>
        <pre className="setting-code">{command}</pre>
        <div className="dialog-actions">
          <button className="text-button" onClick={() => onAnswer(false)}>Cancel</button>
          <button className="text-button danger" onClick={() => onAnswer(true)}>Run it</button>
        </div>
      </div>
    </div>
  )
}
