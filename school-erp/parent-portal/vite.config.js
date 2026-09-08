import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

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
      buildStart: writeVersionJson,
      configureServer: writeVersionJson,
    },
  ],
  server: {
    port: 5174,
    proxy: {
      '/api': { target: 'http://localhost:5000', changeOrigin: true },
      '/uploads': { target: 'http://localhost:5000', changeOrigin: true },
    },
  },
})
