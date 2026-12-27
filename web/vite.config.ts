import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/**
 * Content hash of each data file in public/, appended to its URL as ?v=… The files are
 * cached by browsers for a day, so without this a deploy with new data (e.g. the era
 * years added to map_points.json) is ignored by anyone who visited recently.
 */
function dataVersions(): Record<string, string> {
  const files = ['map_points.json', 'map_points_sphere.json', 'map_points_world.json', 'world_base.json', 'festivals.json', 'artist_slugs.json', 'map_aliases.json']
  return Object.fromEntries(
    files.map((name) => {
      const path = new URL(`./public/${name}`, import.meta.url)
      const hash = existsSync(path)
        ? createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 12)
        : 'missing'
      return [name, hash]
    }),
  )
}

/**
 * Size in bytes of each data file in public/, so the first load can show real progress
 * (the host compresses the files, so the download's Content-Length can't be used).
 */
function dataSizes(): Record<string, number> {
  const files = ['map_points.json']
  return Object.fromEntries(
    files.map((name) => {
      const path = new URL(`./public/${name}`, import.meta.url)
      return [name, existsSync(path) ? statSync(path).size : 0]
    }),
  )
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  define: {
    __DATA_VERSIONS__: JSON.stringify(dataVersions()),
    __DATA_SIZES__: JSON.stringify(dataSizes()),
  },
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
