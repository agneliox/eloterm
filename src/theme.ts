// Terminal colours for both themes (RFC 0004). The interface colours are the CSS names in App.css;
// these are the matching xterm.js themes with the 16 terminal colours.
import type { ITheme } from '@xterm/xterm'

export const darkTerminal: ITheme = {
  background: '#111516',
  foreground: '#e7ece9',
  cursor: '#55bda7',
  cursorAccent: '#111516',
  selectionBackground: '#2c5a50',
  overviewRulerBorder: '#111516',
  black: '#1d2224',
  red: '#e06c6c',
  green: '#55bda7',
  yellow: '#dfa061',
  blue: '#6ea8d8',
  magenta: '#c592d9',
  cyan: '#5fc4c9',
  white: '#cfd6d3',
  brightBlack: '#5c6866',
  brightRed: '#f08a8a',
  brightGreen: '#7fd6c2',
  brightYellow: '#f0bd86',
  brightBlue: '#94c2ea',
  brightMagenta: '#dbb1ea',
  brightCyan: '#8adbe0',
  brightWhite: '#ffffff',
}

export const lightTerminal: ITheme = {
  background: '#ffffff',
  foreground: '#20242a',
  cursor: '#167d69',
  cursorAccent: '#ffffff',
  selectionBackground: '#bfe0d7',
  overviewRulerBorder: '#ffffff',
  black: '#20242a',
  red: '#b83a3a',
  green: '#167d69',
  yellow: '#a8641f',
  blue: '#2f6aa8',
  magenta: '#8a4fa3',
  cyan: '#1f7f86',
  white: '#d7dcde',
  brightBlack: '#717983',
  brightRed: '#d24f4f',
  brightGreen: '#1f9a82',
  brightYellow: '#c27832',
  brightBlue: '#4382c4',
  brightMagenta: '#a466be',
  brightCyan: '#2e98a0',
  brightWhite: '#f8f9f8',
}

export const terminalFont = '"IBM Plex Mono", "Cascadia Mono", "SFMono-Regular", Consolas, monospace'
