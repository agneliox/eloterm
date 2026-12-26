// The status bar (RFC 0003): branch and changes (RFC 0007), shell, encoding, folder, integration state.
import { GitBranch } from 'lucide-react'
import { shortPath } from '../bus'
import type { ExtensionStatusItem, GitStatus, SessionInfo } from '../types'

type Props = {
  session: SessionInfo | null
  cwd: string | null
  home: string
  git: GitStatus | null
  aiTool: string | null
  onGitClick: () => void
  extensionItems?: ExtensionStatusItem[]
  onExtensionItem?: (item: ExtensionStatusItem) => void
}

// VS Code writes icons as $(name) in status bar text; Eloterm shows the words only.
const plain = (text: string) => text.replace(/\$\([a-z0-9~-]+\)\s*/gi, '').trim()

export function StatusBar({ session, cwd, home, git, aiTool, onGitClick, extensionItems = [], onExtensionItem }: Props) {
  const changed = git?.files?.length ?? 0
  const sorted = [...extensionItems].filter((i) => plain(i.text)).sort((a, b) => b.priority - a.priority)
  // items from extensions (RFC 0011) are secondary: narrow windows hide them (RFC 0004)
  const item = (i: ExtensionStatusItem) => i.command
    ? <button key={i.id} className="status-item status-extension" title={i.tooltip || i.name} onClick={() => onExtensionItem?.(i)}>{plain(i.text)}</button>
    : <span key={i.id} className="status-extension" title={i.tooltip || i.name}>{plain(i.text)}</span>
  return (
    <footer className="statusbar">
      {git?.repo ? (
        <button className="status-item" onClick={onGitClick} title="Show changes">
          <GitBranch size={12} />
          {git.branch ?? 'detached'}
          {changed > 0 && ` · ${changed} changed`}
          {(git.ahead ?? 0) > 0 && ` ↑${git.ahead}`}
          {(git.behind ?? 0) > 0 && ` ↓${git.behind}`}
        </button>
      ) : (
        <span>no repository</span>
      )}
      <span className="status-shell">{session?.ssh ? `ssh ${session.ssh}` : session?.shell ?? '—'}</span>
      <span className="status-encoding">UTF-8</span>
      {session && !session.integrated && !session.ssh && <span title="Command history and marks need shell integration">shell integration off</span>}
      {session?.private && <span>private</span>}
      {aiTool && <span className="status-ai">{aiTool} running</span>}
      {sorted.filter((i) => i.alignment !== 2).map(item)}
      <span className="status-spacer" />
      {sorted.filter((i) => i.alignment === 2).map(item)}
      <span title={cwd ?? ''}>{shortPath(cwd, home)}</span>
    </footer>
  )
}
