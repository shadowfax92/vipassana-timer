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
      // WKWebView already has the last appearance before navigation. Mirror
      // it before CSS can paint the light default, even on a slow module load.
      // React takes over from this point using the full preferences record.
      transformIndexHtml() {
        return [{
          tag: 'script',
          injectTo: 'head-prepend',
          children: "if (matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.dataset.theme = 'dark'",
        }]
      },
      writeBundle() {
        cpSync(publicDir, outDir, {
          recursive: true,
          filter: source => source !== resolve(publicDir, 'audio'),
        })
      },
    }],
  }
})
