// Terminal colours for both themes (RFC 0004). The interface colours are the CSS names in App.css;
// these are the matching xterm.js themes with the 16 terminal colours, and the colour schemes a person can choose
// instead. Every scheme has a dark and a light variant, so the theme still switches the interface and the terminal
// together.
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

// The person's font first, then the usual stack, so a font that is not installed falls back quietly.
export function fontStack(family: string | null | undefined): string {
  const name = String(family ?? '').replace(/["\\;{}]/g, '').trim()
  return name ? `"${name}", ${terminalFont}` : terminalFont
}

type Palette = { bg: string; fg: string; cursor: string; selection: string; ansi: string[] }

function fromPalette({ bg, fg, cursor, selection, ansi }: Palette): ITheme {
  const [black, red, green, yellow, blue, magenta, cyan, white, brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite] = ansi
  return {
    background: bg, foreground: fg, cursor, cursorAccent: bg, selectionBackground: selection, overviewRulerBorder: bg,
    black, red, green, yellow, blue, magenta, cyan, white,
    brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite,
  }
}

// Solarized by Ethan Schoonover, Gruvbox by Pavel Pertsev and Tomorrow by Chris Kempson are published under the MIT
// licence; the high-contrast pair is Eloterm's own.
export const SCHEMES: { id: string; name: string; dark: ITheme; light: ITheme }[] = [
  { id: 'orbit', name: 'Eloterm', dark: darkTerminal, light: lightTerminal },
  {
    id: 'solarized',
    name: 'Solarized',
    dark: fromPalette({ bg: '#002b36', fg: '#839496', cursor: '#93a1a1', selection: '#073642', ansi: ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5', '#002b36', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3'] }),
    light: fromPalette({ bg: '#fdf6e3', fg: '#657b83', cursor: '#586e75', selection: '#eee8d5', ansi: ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5', '#002b36', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3'] }),
  },
  {
    id: 'gruvbox',
    name: 'Gruvbox',
    dark: fromPalette({ bg: '#282828', fg: '#ebdbb2', cursor: '#ebdbb2', selection: '#504945', ansi: ['#282828', '#cc241d', '#98971a', '#d79921', '#458588', '#b16286', '#689d6a', '#a89984', '#928374', '#fb4934', '#b8bb26', '#fabd2f', '#83a598', '#d3869b', '#8ec07c', '#ebdbb2'] }),
    light: fromPalette({ bg: '#fbf1c7', fg: '#3c3836', cursor: '#3c3836', selection: '#d5c4a1', ansi: ['#fbf1c7', '#cc241d', '#98971a', '#d79921', '#458588', '#b16286', '#689d6a', '#7c6f64', '#928374', '#9d0006', '#79740e', '#b57614', '#076678', '#8f3f71', '#427b58', '#3c3836'] }),
  },
  {
    id: 'tomorrow',
    name: 'Tomorrow',
    dark: fromPalette({ bg: '#1d1f21', fg: '#c5c8c6', cursor: '#c5c8c6', selection: '#373b41', ansi: ['#1d1f21', '#cc6666', '#b5bd68', '#f0c674', '#81a2be', '#b294bb', '#8abeb7', '#c5c8c6', '#969896', '#d54e53', '#b9ca4a', '#e7c547', '#7aa6da', '#c397d8', '#70c0b1', '#eaeaea'] }),
    light: fromPalette({ bg: '#ffffff', fg: '#4d4d4c', cursor: '#4d4d4c', selection: '#d6d6d6', ansi: ['#1d1f21', '#c82829', '#718c00', '#eab700', '#4271ae', '#8959a8', '#3e999f', '#d6d6d6', '#8e908c', '#c82829', '#718c00', '#eab700', '#4271ae', '#8959a8', '#3e999f', '#ffffff'] }),
  },
  {
    id: 'contrast',
    name: 'High contrast',
    dark: fromPalette({ bg: '#000000', fg: '#ffffff', cursor: '#ffff00', selection: '#264f78', ansi: ['#000000', '#ff5f5f', '#5fff5f', '#ffff5f', '#5fafff', '#ff87ff', '#5fffff', '#e4e4e4', '#808080', '#ff8787', '#87ff87', '#ffff87', '#87d7ff', '#ffafff', '#87ffff', '#ffffff'] }),
    light: fromPalette({ bg: '#ffffff', fg: '#000000', cursor: '#000000', selection: '#add6ff', ansi: ['#000000', '#a00000', '#006b00', '#6b5200', '#0037a6', '#7a0080', '#005f66', '#4d4d4d', '#404040', '#c00000', '#007f00', '#7f6100', '#0047d6', '#9400a0', '#00737a', '#1a1a1a'] }),
  },
]

// Colour themes from VS Code extensions (RFC 0011): one variant each, dark or light. Their terminal colours fill a
// scheme on top of Eloterm's own; their interface colours set Eloterm's colour names, and only when the theme's
// variant matches the window's, so a light window never gets half a dark theme (RFC 0004).
export type ExtensionScheme = { id: string; label: string; dark: boolean; terminal: Partial<ITheme>; interface: Record<string, string> }
let extensionSchemes: ExtensionScheme[] = []

export function setExtensionSchemes(list: ExtensionScheme[]) {
  extensionSchemes = list
}

export function listExtensionSchemes(): ExtensionScheme[] {
  return extensionSchemes
}

export function terminalTheme(scheme: string | null | undefined, dark: boolean): ITheme {
  const extension = extensionSchemes.find((s) => s.id === scheme)
  if (extension) {
    const base = extension.dark ? darkTerminal : lightTerminal
    const background = extension.terminal.background ?? base.background
    return { ...base, cursorAccent: background, overviewRulerBorder: background, ...extension.terminal }
  }
  const found = SCHEMES.find((s) => s.id === scheme) ?? SCHEMES[0]
  return dark ? found.dark : found.light
}

// The colour names an extension theme sets on the window, as CSS custom properties.
export function interfaceColours(scheme: string | null | undefined, dark: boolean): Record<string, string> {
  const extension = extensionSchemes.find((s) => s.id === scheme)
  if (!extension || extension.dark !== dark) return {}
  return Object.fromEntries(Object.entries(extension.interface).map(([name, value]) => [`--${name}`, value]))
}
