import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

export default defineConfig({
  main: {
    // @anthropic-ai/claude-agent-sdk is ESM-only (sdk.mjs). Default
    // externalizeDepsPlugin() leaves it as a runtime require() which
    // fails with ERR_REQUIRE_ESM in CJS-bundled main. Excluding it forces
    // Vite/Rollup to inline it into the main bundle and emit CJS for it.
    // Other deps stay externalized.
    plugins: [
      externalizeDepsPlugin({ exclude: ['@anthropic-ai/claude-agent-sdk'] })
    ],
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared')
      }
    },
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'src/main/index.ts')
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared')
      }
    },
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'src/preload/index.ts')
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [react()],
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared'),
        '@': resolve(__dirname, 'src/renderer')
      }
    },
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'src/renderer/index.html')
      }
    }
  }
})
