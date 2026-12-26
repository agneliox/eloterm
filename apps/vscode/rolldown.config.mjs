// Bundles Eloterm for VS Code into one file (RFC 0012): the extension's own code and the desktop app's shared modules
// (electron/lib, electron/ai, electron/features) it uses. `vscode` and Node's own modules stay outside.
import { defineConfig } from 'rolldown'
import { builtinModules } from 'node:module'

export default defineConfig({
  input: 'apps/vscode/src/extension.cjs',
  platform: 'node',
  external: ['vscode', 'electron', 'bufferutil', 'utf-8-validate', ...builtinModules, ...builtinModules.map((m) => `node:${m}`), /^node:/],
  output: { file: 'apps/vscode/dist/extension.js', format: 'cjs', sourcemap: false, minify: true },
})
