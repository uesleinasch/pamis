import { defineConfig, type Plugin } from 'vitest/config'
import { basename, resolve } from 'path'
import { buildSync } from 'esbuild'

// Imita o `?modulePath` do electron-vite: empacota o módulo inteiro (dependências embutidas, como as
// devDependencies no build) num .cjs e devolve o caminho.
function modulePath(): Plugin {
  const outDir = resolve(__dirname, 'node_modules/.cache/vitest-module-path')
  return {
    name: 'test-module-path',
    enforce: 'pre',
    async resolveId(id, importer) {
      if (!id.endsWith('?modulePath')) return null
      const target = await this.resolve(id.slice(0, -'?modulePath'.length), importer)
      return target && `\0module-path:${target.id}`
    },
    load(id) {
      if (!id.startsWith('\0module-path:')) return null
      const entry = id.slice('\0module-path:'.length)
      const outfile = resolve(outDir, `${basename(entry).replace(/\.ts$/, '')}-${process.pid}.cjs`)
      buildSync({
        entryPoints: [entry],
        outfile,
        bundle: true,
        platform: 'node',
        format: 'cjs',
        logLevel: 'silent'
      })
      return `export default ${JSON.stringify(outfile)}`
    }
  }
}

export default defineConfig({
  plugins: [modulePath()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.ts', 'src/**/*.d.ts'],
      reporter: ['text-summary', 'json-summary', 'json'],
      reportsDirectory: 'coverage'
    }
  },
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
      '@renderer': resolve(__dirname, 'src/renderer/src')
    }
  }
})
