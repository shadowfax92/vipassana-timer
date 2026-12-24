import { cpSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  if (mode !== 'native') return { plugins: [react()] }

  // Keep Vite's public URL handling, but never stage the audio library in the
  // web view. Bootstrap copies the selected recordings to a sibling folder.
  const publicDir = resolve(import.meta.dirname, 'public')
  const outDir = resolve(import.meta.dirname, '../ios/Generated/web')
  return {
    build: { outDir, emptyOutDir: true, copyPublicDir: false },
    plugins: [react(), {
      name: 'native-public-files',
      writeBundle() {
        cpSync(publicDir, outDir, {
          recursive: true,
          filter: source => source !== resolve(publicDir, 'audio'),
        })
      },
    }],
  }
})
