// Full themes (RFC 0004) are dark or light: the window tells Electron which, so menus, scroll bars and dialogs match.
// The colours themselves are in src/theme.ts and src/App.css; tests/unit.test.cjs checks this list against them.
const LOOK_VARIANTS = { phosphor: 'dark', amber: 'dark', neon: 'dark', paper: 'light' }

// The value for Electron's nativeTheme.themeSource, which accepts only 'system', 'dark' and 'light'.
function themeSource(theme) {
  if (theme === 'dark' || theme === 'light' || theme === 'system') return theme
  return LOOK_VARIANTS[theme] ?? 'system'
}

module.exports = { LOOK_VARIANTS, themeSource }
