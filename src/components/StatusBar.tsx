// The status bar (RFC 0003): branch and changes (RFC 0007), shell, encoding, folder, integration state.
import { GitBranch } from 'lucide-react'
import { shortPath } from '../bus'
import type { GitStatus, SessionInfo } from '../types'

type Props = {
  session: SessionInfo | null
  cwd: string | null
  home: string
  git: GitStatus | null
  aiTool: string | null
  onGitClick: () => void
}

export function StatusBar({ session, cwd, home, git, aiTool, onGitClick }: Props) {
  const changed = git?.files?.length ?? 0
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
      <span className="status-spacer" />
      <span title={cwd ?? ''}>{shortPath(cwd, home)}</span>
    </footer>
  )
}
