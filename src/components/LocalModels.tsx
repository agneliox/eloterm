// Local models before any provider is chosen (RFC 0008): if Ollama runs on this computer, offer its models in one step;
// if it has none, say how to pull one; if it is not there, say where to get it. Asking only reaches Ollama's address.
import { useCallback, useEffect, useState } from 'react'
import { eloterm } from '../bus'
import type { Settings } from '../types'
import { pickModel } from '../models'

type Found = { running: boolean; baseUrl: string; models: string[] }


export function LocalModels({ settings }: { settings: Settings }) {
  const bridge = eloterm()!
  const [found, setFound] = useState<Found | null>(null)
  const [model, setModel] = useState('')
  const [checking, setChecking] = useState(false)

  const check = useCallback(() => {
    setChecking(true)
    bridge.ai.detectLocal()
      .then((f) => { setFound(f); setModel((m) => (m && f.models.includes(m) ? m : pickModel(f.models))) })
      .catch(() => setFound({ running: false, baseUrl: settings.ai.baseUrls.ollama, models: [] }))
      .finally(() => setChecking(false))
  }, [bridge, settings.ai.baseUrls.ollama])

  useEffect(() => {
    void Promise.resolve().then(check)
  }, [check])

  if (!found) return <p className="setting-note">Looking for local models on this computer…</p>
  const again = <button className="text-button" disabled={checking} onClick={check}>{checking ? 'Checking…' : 'Check again'}</button>

  if (found.running && found.models.length) {
    return (
      <div className="local-models">
        <p><strong>Ollama is running on this computer</strong> with {found.models.length} {found.models.length === 1 ? 'model' : 'models'}. Use it and nothing you ask leaves this computer.</p>
        <label className="setting-row">
          <span>Model</span>
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            {found.models.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>
        <p className="setting-note">Small models answer quickly; agents need a model that can call tools, usually 8B or larger.</p>
        <div className="row-actions">
          <button className="text-button primary" disabled={!model} onClick={() => bridge.settings.update({ ai: { provider: 'ollama', models: { ollama: model } } })}>Use local models</button>
          {again}
        </div>
      </div>
    )
  }

  if (found.running) {
    return (
      <div className="local-models">
        <p><strong>Ollama is running</strong> but has no models yet. Pull one in a terminal, then check again:</p>
        <code className="big-code">ollama pull qwen3.5</code>
        <div className="row-actions">
          <button className="text-button" onClick={() => navigator.clipboard.writeText('ollama pull qwen3.5')}>Copy</button>
          {again}
        </div>
      </div>
    )
  }

  return (
    <div className="local-models">
      <p className="setting-note">No local model found at {found.baseUrl}. With Ollama, models run on this computer and nothing leaves it.</p>
      <div className="row-actions">
        <button className="text-button" onClick={() => bridge.app.openExternal('https://ollama.com/download')}>Get Ollama</button>
        {again}
      </div>
    </div>
  )
}
