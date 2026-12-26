// A question an extension asks (RFC 0011): a message with buttons, a quick pick or an input box, shown one at a time
// with the extension's name, so the person always knows who is asking. Escape or Close answers "nothing".
import { useState } from 'react'
import { X } from 'lucide-react'
import type { ExtensionPrompt as Prompt } from '../types'

type Props = { prompt: Prompt; onAnswer: (value: unknown) => void }

export function ExtensionPrompt({ prompt, onAnswer }: Props) {
  const [filter, setFilter] = useState('')
  const [value, setValue] = useState(prompt.kind === 'input-box' ? prompt.value : '')
  const [picked, setPicked] = useState<Set<number>>(() => new Set(prompt.kind === 'quick-pick' ? prompt.items.flatMap((i, n) => (i.picked ? [n] : [])) : []))
  const [active, setActive] = useState(0)
  const cancel = () => onAnswer(null)

  const visible = prompt.kind === 'quick-pick'
    ? prompt.items.map((item, index) => ({ item, index })).filter(({ item }) => item.separator || `${item.label} ${item.description ?? ''} ${item.detail ?? ''}`.toLowerCase().includes(filter.toLowerCase()))
    : []
  const choices = visible.filter(({ item }) => !item.separator)

  return (
    <div className="overlay" role="dialog" aria-label={`${prompt.name} asks`} onMouseDown={cancel} onKeyDown={(e) => { if (e.key === 'Escape') cancel() }}>
      <div className="dialog extension-prompt" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-heading">
          <h2>{prompt.kind === 'message' ? prompt.name : prompt.title || prompt.name}</h2>
          <button className="pane-action" onClick={cancel} aria-label="Close"><X size={16} /></button>
        </div>
        {prompt.kind !== 'message' && prompt.title && <p className="dialog-hint">From {prompt.name}</p>}

        {prompt.kind === 'message' && (
          <>
            <p className={`message-${prompt.level}`}>{prompt.message}</p>
            {prompt.detail && <p className="dialog-hint">{prompt.detail}</p>}
            <div className="row-actions">
              {prompt.items.map((item, index) => (
                <button key={item} autoFocus={index === 0} className={index === 0 ? 'text-button primary' : 'text-button'} onClick={() => onAnswer(index)}>{item}</button>
              ))}
              <button className="text-button" autoFocus={prompt.items.length === 0} onClick={cancel}>{prompt.items.length ? 'Close' : 'OK'}</button>
            </div>
          </>
        )}

        {prompt.kind === 'input-box' && (
          <form onSubmit={(e) => { e.preventDefault(); onAnswer(value) }}>
            {prompt.prompt && <p className="dialog-hint">{prompt.prompt}</p>}
            <div className="filter-row">
              <input className="text-input" autoFocus type={prompt.password ? 'password' : 'text'} value={value} placeholder={prompt.placeholder} aria-label={prompt.prompt || prompt.title || 'Answer'} onChange={(e) => setValue(e.target.value)} />
              <button className="text-button primary" type="submit">OK</button>
            </div>
          </form>
        )}

        {prompt.kind === 'quick-pick' && (
          <>
            <div className="filter-row">
              <input
                className="text-input"
                autoFocus
                value={filter}
                placeholder={prompt.placeholder || 'Type to filter'}
                aria-label={prompt.placeholder || 'Filter'}
                onChange={(e) => { setFilter(e.target.value); setActive(0) }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, choices.length - 1)) }
                  if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
                  if (e.key === 'Enter' && !prompt.canPickMany && choices[active]) onAnswer(choices[active].index)
                }}
              />
              {prompt.canPickMany && <button className="text-button primary" onClick={() => onAnswer([...picked])}>OK</button>}
            </div>
            <div className="quick-pick-list" role="listbox">
              {visible.map(({ item, index }) => item.separator
                ? <p className="quick-pick-separator" key={index}>{item.label}</p>
                : (
                  <button
                    key={index}
                    role="option"
                    aria-selected={prompt.canPickMany ? picked.has(index) : choices[active]?.index === index}
                    className={choices[active]?.index === index ? 'quick-pick-item active' : 'quick-pick-item'}
                    onClick={() => {
                      if (!prompt.canPickMany) return onAnswer(index)
                      setPicked((p) => { const n = new Set(p); if (n.has(index)) n.delete(index); else n.add(index); return n })
                    }}
                  >
                    <span>{prompt.canPickMany ? (picked.has(index) ? '☑ ' : '☐ ') : ''}{item.label} {item.description && <span className="history-meta">{item.description}</span>}</span>
                    {item.detail && <span className="setting-note">{item.detail}</span>}
                  </button>
                ))}
              {choices.length === 0 && <p className="panel-empty">Nothing matches.</p>}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
