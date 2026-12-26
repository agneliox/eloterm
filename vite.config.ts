import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { resolve } from 'node:path'

// Relative asset paths: the desktop app loads dist/index.html from disk (RFC 0002). web.html is the web client, served
// by the Eloterm service at /web/ (RFC 0009).
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    rolldownOptions: {
      input: { app: resolve(import.meta.dirname, 'index.html'), web: resolve(import.meta.dirname, 'web.html') },
    },
  },
})
