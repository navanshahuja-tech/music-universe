import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    // deck.gl (2D map + 3D globe layers) is one ~950 kB vendor chunk (~265 kB gzip),
    // cached separately from app code.
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('/node_modules/@deck.gl/') ||
            id.includes('/node_modules/@luma.gl/')
          ) {
            return 'deckgl'
          }
          if (id.includes('/node_modules/@supabase/')) {
            return 'supabase'
          }
          if (
            id.includes('/node_modules/react/') ||
            id.includes('/node_modules/react-dom/') ||
            id.includes('/node_modules/scheduler/')
          ) {
            return 'react-vendor'
          }
        },
      },
    },
  },
})
