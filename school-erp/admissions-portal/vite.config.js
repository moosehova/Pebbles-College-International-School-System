import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5175,
    proxy: {
      // Used when VITE_API_URL is not set (local dev without env file)
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: './src/setupTests.js',
    css: false,
    // Raised from 5000ms: userEvent.type across multiple fields fires 60+ keyboard
    // events; under heavy parallel-worker load those events can exceed 5000ms without
    // any change to what is being asserted.
    testTimeout: 15000,
  },
})
