// What a terminal sends to its shell (RFC 0003): telling typing from the terminal's own answers to programs, and keeping
// the text typed on the current line for the production guard.

/* eslint-disable no-control-regex -- escape sequences are what these look for */

// Cursor position, device attributes, size and colour reports, focus and mouse events: xterm.js sends them by itself.
const REPLY = /^(?:\x1b\[[?>=]?[\d;]*[cRntyx]|\x1b\[\?[\d;]*\$y|\x1b\[[IO]|\x1b\[<[\d;]+[Mm]|\x1b\[M[\s\S]{3}|\x1b\][\s\S]*(?:\x07|\x1b\\)|\x1bP[\s\S]*\x1b\\)+$/
// F3 with a modifier looks like a cursor position report, whose row 1 it would be; typing F3 is rarer than asking
export const isReply = (data: string) => REPLY.test(data)

// The text of a paste the shell asked to have bracketed, or null for anything else.
export function pastedText(data: string): string | null {
  const m = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(data)
  return m ? m[1] : null
}

const MAX = 20000

// The line so far after these keys: a backspace, Ctrl+W, Ctrl+U and Ctrl+C take text away; arrows and the like are left
// out, since the line on the screen shows their effect.
export function typedSoFar(line: string, data: string): string {
  let text = line
  for (const c of data.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|O.|.)/g, '')) {
    if (c === '\x7f' || c === '\b') text = text.slice(0, -1)
    else if (c === '\x17') text = text.replace(/\S*\s*$/, '')
    else if (c === '\x03' || c === '\x15') text = ''
    else if (c >= ' ' || c === '\r' || c === '\n') text += c
  }
  return text.slice(-MAX)
}
