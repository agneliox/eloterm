// What an extension asks for, read from its package.json before it is installed, and whether it works in Eloterm
// (RFC 0011): Works, Works in part (with what is missing) or Does not work in Eloterm.

// Parts of `contributes` Eloterm supports, by level: 1 needs no extension code, 2 runs it, 3 reaches the assistant.
const SUPPORTED = {
  themes: { level: 1, label: 'colour themes' },
  iconThemes: { level: 1, label: 'icon themes (listed, not drawn yet)', partial: true },
  keybindings: { level: 1, label: 'keyboard shortcuts for its commands' },
  'terminal.profiles': { level: 1, label: 'terminal profiles' },
  commands: { level: 2, label: 'commands' },
  configuration: { level: 2, label: 'settings' },
  menus: { level: 2, label: 'menus (its commands are listed in Extensions)', partial: true },
  languageModelTools: { level: 3, label: 'tools for the assistant' },
  mcpServerDefinitionProviders: { level: 3, label: 'MCP servers for the assistant' },
}

// Parts that need a code editor: an extension built around them does not work in a terminal.
const EDITOR_ONLY = {
  languages: 'language support',
  grammars: 'syntax colouring of files',
  snippets: 'snippets for the editor',
  debuggers: 'a debugger',
  breakpoints: 'breakpoints',
  notebooks: 'notebooks',
  notebookRenderer: 'notebook output',
  customEditors: 'custom editors',
  views: 'side bar views',
  viewsContainers: 'side bar containers',
  viewsWelcome: 'side bar welcome pages',
  webviews: 'web panels',
  walkthroughs: 'walkthroughs',
  semanticTokenTypes: 'semantic colouring',
  jsonValidation: 'JSON checks for the editor',
  taskDefinitions: 'tasks',
  problemMatchers: 'problem matchers',
  codeActions: 'code actions',
  authentication: 'sign-in providers',
  chatParticipants: 'chat participants',
}

// Licensed for Microsoft's own VS Code only (RFC 0011): never offered, even from a file.
const MICROSOFT_ONLY = [
  /^ms-python\.vscode-pylance$/,
  /^ms-vscode-remote\./,
  /^ms-vscode\.remote-/,
  /^github\.copilot/,
  /^ms-vscode\.cpptools/,
  /^ms-dotnettools\.(csharp|csdevkit|vscodeintellicode-csharp)$/,
  /^ms-vsliveshare\./,
  /^visualstudioexptteam\./,
]

function extensionId(manifest) {
  const publisher = String(manifest.publisher || '').trim()
  const name = String(manifest.name || '').trim()
  if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(publisher) || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
    throw new Error('The package has no valid publisher and name.')
  }
  return `${publisher}.${name}`.toLowerCase()
}

function isMicrosoftOnly(id) {
  return MICROSOFT_ONLY.some((pattern) => pattern.test(String(id).toLowerCase()))
}

// The contributed parts, flattened one level for terminal.profiles.
function contributions(manifest) {
  const contributes = manifest.contributes || {}
  const parts = {}
  for (const [key, value] of Object.entries(contributes)) {
    if (key === 'terminal' && value && typeof value === 'object') {
      if (value.profiles) parts['terminal.profiles'] = value.profiles
      continue
    }
    parts[key] = value
  }
  return parts
}

function compatibility(manifest) {
  const id = extensionId(manifest)
  if (isMicrosoftOnly(id)) {
    return { id, verdict: 'none', level: 0, works: [], missing: ['licensed for Microsoft\'s VS Code only'], runsCode: false }
  }
  const parts = contributions(manifest)
  const works = []
  const missing = []
  let level = 0
  for (const [key, value] of Object.entries(parts)) {
    if (value === undefined || (Array.isArray(value) && !value.length)) continue
    if (SUPPORTED[key]) {
      works.push(SUPPORTED[key].label)
      if (SUPPORTED[key].partial) missing.push(SUPPORTED[key].label.replace(/ \(.*/, ''))
      level = Math.max(level, SUPPORTED[key].level)
    } else if (EDITOR_ONLY[key]) missing.push(EDITOR_ONLY[key])
  }
  const runsCode = Boolean(manifest.main) // `browser` alone is a web extension: it needs VS Code for the web
  if (runsCode) level = Math.max(level, 2)
  if (!manifest.main && manifest.browser) missing.push('code that runs only in VS Code for the web')
  const usable = works.length > 0 || runsCode
  let verdict = 'works'
  if (!usable) verdict = 'none'
  else if (missing.length) verdict = 'partial'
  // an extension pack only lists other extensions
  if (!usable && Array.isArray(manifest.extensionPack) && manifest.extensionPack.length) {
    verdict = 'partial'
    works.push(`a pack of ${manifest.extensionPack.length} extensions (install them one by one)`)
  }
  return { id, verdict, level, works, missing, runsCode }
}

const VERDICT_LABELS = { works: 'Works', partial: 'Works in part', none: 'Does not work in Eloterm' }

module.exports = { compatibility, extensionId, isMicrosoftOnly, contributions, VERDICT_LABELS, SUPPORTED, EDITOR_ONLY }
