import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// On Vercel this is the git commit SHA; locally it's a start-time timestamp
// so dev server never shows a false update notification.
const APP_VERSION = process.env.VERCEL_GIT_COMMIT_SHA || new Date().toISOString()

function writeVersionJson() {
  fs.writeFileSync(
    path.join(__dirname, 'public', 'version.json'),
    JSON.stringify({ v: APP_VERSION })
  )
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  plugins: [
    react(),
    {
      name: 'version-json',
      buildStart: writeVersionJson,   // production build
      configureServer: writeVersionJson, // local dev — keeps version.json in sync
    },
  ],
  server: {
    fs: { allow: [path.resolve(__dirname, '..')] },
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:5000', changeOrigin: true },
      '/uploads': { target: 'http://localhost:5000', changeOrigin: true }
    }
  }
})
