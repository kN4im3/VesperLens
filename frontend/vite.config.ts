import path from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Group the long-lived vendor code into stable chunks so an app update doesn't invalidate it.
        // (Function form: the object form only matches bare package names and misses subpaths such as
        // react-dom/client, which silently left React DOM inside the main bundle.)
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return undefined
          if (/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|@tanstack|zustand)\//.test(id)) {
            return 'react-vendor'
          }
          if (/node_modules\/(@radix-ui|sonner|class-variance-authority|clsx|tailwind-merge)\//.test(id)) {
            return 'ui-vendor'
          }
          if (id.includes('node_modules/lucide-react/')) return 'icons'
          return undefined
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8088',
        changeOrigin: true,
      },
    },
  },
})
