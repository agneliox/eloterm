// A git diff as coloured lines (RFC 0007), in the Changes panel and for the agents' copies (RFC 0008).
export function DiffView({ text }: { text: string }) {
  if (!text.trim()) return <p className="panel-empty">No changes to show.</p>
  return (
    <pre className="diff-view">
      {text.split('\n').slice(0, 800).map((line, i) => {
        const kind = line.startsWith('+') && !line.startsWith('+++') ? 'add' : line.startsWith('-') && !line.startsWith('---') ? 'del' : line.startsWith('@@') ? 'hunk' : ''
        return <div key={i} className={kind}>{line || ' '}</div>
      })}
    </pre>
  )
}
