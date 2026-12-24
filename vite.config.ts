import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Relative asset paths: the desktop app loads dist/index.html from disk (RFC 0002).
export default defineConfig({
  base: './',
  plugins: [react()],
})
